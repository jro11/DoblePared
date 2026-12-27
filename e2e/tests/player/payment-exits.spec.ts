import { expect, test } from '@playwright/test';
import {
  approveFakePaymentOnServer,
  dateOptionLocator,
  extractOrderIdFromCheckoutUrl,
  extractReferenceFromCheckoutUrl,
  getBookingOnServer,
  getBookingPaymentStateInDb,
  getSlotStatusOnServer,
  pickAvailableSlot,
  readManageTokenFromStorage,
  slotButtonLocator,
  sportToQueryParam,
  trackBrowserErrors,
  unavailableSlotLocator,
  uniqueGuestEmail,
} from './helpers';

test.describe('Player payment exits and going back (Round 2)', () => {
  test('@smoke AC-07-13: rejected payment returns automatically to schedule, frees slot, and browser back does not reopen payment', async ({
    page,
    request,
  }, testInfo) => {
    const errors = trackBrowserErrors(page);
    const dayOffsets = testInfo.project.name === 'desktop' ? [2] : [3];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Fútbol 5',
      dayOffsets,
    });
    const sportParam = sportToQueryParam(picked.sport);

    await page.goto(`/c/${picked.slug}`);
    await dateOptionLocator(page, picked.date).click();
    await page.getByRole('button', { name: 'Fútbol 5', exact: true }).click();
    await slotButtonLocator(page, picked.hourLabel, picked.courtName).click();
    await page.getByRole('button', { name: 'Reservar', exact: true }).click();
    await expect(page).toHaveURL(/\/reservar\?club=club-demo/);

    const inputs = page.locator('main form input');
    await inputs.nth(0).fill('Lucía Rechazo');
    await inputs.nth(1).fill(uniqueGuestEmail('rejected', testInfo.project.name));
    await inputs.nth(2).fill('+54 351 555 0210');

    await page.getByRole('button', { name: /^Pagar seña de/ }).click();
    await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

    const reference = extractReferenceFromCheckoutUrl(page.url());
    const manageToken = await readManageTokenFromStorage(page, reference);

    // Click "Simular tarjeta rechazada": returns to the schedule of that day and sport automatically.
    await page.getByRole('button', { name: 'Simular tarjeta rechazada', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );
    await expect(
      page.getByText('No se completó el pago. El horario volvió a quedar libre.'),
    ).toBeVisible();
    await expect(slotButtonLocator(page, picked.hourLabel, picked.courtName)).toBeVisible();

    // Server verification: booking is EXPIRED, payment FAILED with no refund, and slot is AVAILABLE.
    expect((await getBookingOnServer(request, reference, manageToken)).status).toBe('EXPIRED');
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'EXPIRED',
      paymentStatus: 'FAILED',
      refundStatus: null,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    // Browser Back must not return to the payment simulator.
    await page.goBack();
    await expect(page).not.toHaveURL(/\/dev\/checkout\//);

    errors.assertNoErrors();
  });

  test('@smoke AC-07-12: going back from checkout without paying leaves player untrapped with slot held and nothing charged', async ({
    page,
    request,
  }, testInfo) => {
    const errors = trackBrowserErrors(page);
    const dayOffsets = testInfo.project.name === 'desktop' ? [4] : [5];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Fútbol 5',
      dayOffsets,
    });
    const sportParam = sportToQueryParam(picked.sport);

    await page.goto(`/c/${picked.slug}`);
    await dateOptionLocator(page, picked.date).click();
    await page.getByRole('button', { name: 'Fútbol 5', exact: true }).click();
    await slotButtonLocator(page, picked.hourLabel, picked.courtName).click();
    await page.getByRole('button', { name: 'Reservar', exact: true }).click();
    await expect(page).toHaveURL(/\/reservar\?club=club-demo/);

    // First verify the top-left "Horarios" back link (by role and name) returns to the same day & sport.
    const scheduleBack = page.getByRole('link', { name: 'Horarios', exact: true });
    await expect(scheduleBack).toBeVisible();
    await scheduleBack.click();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );

    // Re-enter /reservar, submit to create a hold, and reach the payment simulator.
    await slotButtonLocator(page, picked.hourLabel, picked.courtName).click();
    await page.getByRole('button', { name: 'Reservar', exact: true }).click();
    await expect(page).toHaveURL(/\/reservar\?club=club-demo/);

    const inputs = page.locator('main form input');
    await inputs.nth(0).fill('Tomás Back');
    await inputs.nth(1).fill(uniqueGuestEmail('checkout-back', testInfo.project.name));
    await inputs.nth(2).fill('+54 351 555 0211');

    await page.getByRole('button', { name: /^Pagar seña de/ }).click();
    await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

    const reference = extractReferenceFromCheckoutUrl(page.url());
    const manageToken = await readManageTokenFromStorage(page, reference);

    // Leave the simulator with browser Back without paying.
    await page.goBack();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );
    await expect(
      unavailableSlotLocator(page, picked.startsAt, picked.courtName, 'Reservándose'),
    ).toBeVisible();

    // Server verification: slot is still HELD for the player, booking PENDING_PAYMENT, nothing charged.
    expect((await getBookingOnServer(request, reference, manageToken)).status).toBe(
      'PENDING_PAYMENT',
    );
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'PENDING_PAYMENT',
      paymentStatus: 'CREATED',
      refundStatus: null,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('HELD');

    // Confirm the player is not trapped: can navigate onward via the "Clubes" back link (by role & name).
    const clubsBack = page
      .locator('app-back-link')
      .getByRole('link', { name: 'Clubes', exact: true });
    await expect(clubsBack).toBeVisible();
    await clubsBack.click();
    await expect(page).toHaveURL(/\/clubes$/);

    errors.assertNoErrors();
  });

  test('@smoke AC-07-14: cancelling before paying from the simulator and from the waiting screen frees the slot with no refund', async ({
    page,
    request,
  }, testInfo) => {
    const errors = trackBrowserErrors(page);
    const dayOffsets = testInfo.project.name === 'desktop' ? [2] : [3];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-norte',
      courtName: 'Tenis 1',
      dayOffsets,
    });
    const sportParam = sportToQueryParam(picked.sport);

    async function holdSlotAndReachSimulator(emailTag: string): Promise<{
      reference: string;
      manageToken: string;
    }> {
      await page.goto(`/c/${picked.slug}`);
      await dateOptionLocator(page, picked.date).click();
      await page.getByRole('button', { name: 'Tenis', exact: true }).click();
      await slotButtonLocator(page, picked.hourLabel, picked.courtName).click();
      await page.getByRole('button', { name: 'Reservar', exact: true }).click();
      await expect(page).toHaveURL(/\/reservar\?club=club-norte/);

      const inputs = page.locator('main form input');
      await inputs.nth(0).fill('Mateo Sin Pagar');
      await inputs.nth(1).fill(uniqueGuestEmail(emailTag, testInfo.project.name));
      await inputs.nth(2).fill('+54 351 555 0212');

      await page.getByRole('button', { name: /^Pagar seña de/ }).click();
      await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

      const reference = extractReferenceFromCheckoutUrl(page.url());
      const manageToken = await readManageTokenFromStorage(page, reference);
      return { reference, manageToken };
    }

    // Path 1: cancel before paying directly from the simulator.
    const sim = await holdSlotAndReachSimulator('cancel-unpaid-sim');
    await page.getByRole('button', { name: 'Cancelar y elegir otro horario', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );
    await expect(slotButtonLocator(page, picked.hourLabel, picked.courtName)).toBeVisible();

    const simServer = await getBookingOnServer(request, sim.reference, sim.manageToken);
    expect(simServer.status).toBe('CANCELLED');
    expect(simServer.cancelledBy).toBe('CUSTOMER');
    expect(simServer.refund ?? null).toBeNull();
    expect(await getBookingPaymentStateInDb(sim.reference)).toMatchObject({
      bookingStatus: 'CANCELLED',
      paymentStatus: 'CREATED',
      refundStatus: null,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    // Path 2: cancel before paying from the waiting screen (/reserva/:ref/estado).
    const wait = await holdSlotAndReachSimulator('cancel-unpaid-wait');
    await page.goto(`/reserva/${wait.reference}/estado`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Estamos confirmando tu pago' }),
    ).toBeVisible();
    await expect(
      page.getByText('Si ya pagaste, te devolvemos la seña completa.'),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Cancelar y elegir otro horario', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );
    await expect(slotButtonLocator(page, picked.hourLabel, picked.courtName)).toBeVisible();

    const waitServer = await getBookingOnServer(request, wait.reference, wait.manageToken);
    expect(waitServer.status).toBe('CANCELLED');
    expect(waitServer.cancelledBy).toBe('CUSTOMER');
    expect(waitServer.refund ?? null).toBeNull();
    expect(await getBookingPaymentStateInDb(wait.reference)).toMatchObject({
      bookingStatus: 'CANCELLED',
      paymentStatus: 'CREATED',
      refundStatus: null,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    errors.assertNoErrors();
  });

  test('@smoke AC-03-19 AC-07-15: payment arriving after unpaid cancellation is refunded in full, booking stays CANCELLED, and neither page shows Saldo en el club', async ({
    page,
    request,
  }, testInfo) => {
    // Allow up to 95s so the real 1-minute RefundSender scheduled job completes the refund.
    test.setTimeout(95_000);

    const errors = trackBrowserErrors(page);
    const dayOffsets = testInfo.project.name === 'desktop' ? [4] : [5];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-norte',
      courtName: 'Cancha Norte 1',
      dayOffsets,
    });
    const sportParam = sportToQueryParam(picked.sport);

    await page.goto(`/c/${picked.slug}`);
    await dateOptionLocator(page, picked.date).click();
    await slotButtonLocator(page, picked.hourLabel, picked.courtName).click();
    await page.getByRole('button', { name: 'Reservar', exact: true }).click();
    await expect(page).toHaveURL(/\/reservar\?club=club-norte/);

    const inputs = page.locator('main form input');
    await inputs.nth(0).fill('Valentina Tardía');
    await inputs.nth(1).fill(uniqueGuestEmail('cancel-then-paid', testInfo.project.name));
    await inputs.nth(2).fill('+54 351 555 0213');

    await page.getByRole('button', { name: /^Pagar seña de/ }).click();
    await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

    const orderId = extractOrderIdFromCheckoutUrl(page.url());
    const reference = extractReferenceFromCheckoutUrl(page.url());
    const manageToken = await readManageTokenFromStorage(page, reference);

    // Cancel before paying from the waiting screen.
    await page.goto(`/reserva/${reference}/estado`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Estamos confirmando tu pago' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cancelar y elegir otro horario', exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=${sportParam}`),
    );
    expect((await getBookingOnServer(request, reference, manageToken)).status).toBe('CANCELLED');
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    // Now the payment approval arrives after the booking was already cancelled.
    await approveFakePaymentOnServer(request, orderId);

    // Wait for the real RefundSender job to refund the deposit in full.
    await expect
      .poll(
        async () => {
          const latest = await getBookingOnServer(request, reference, manageToken);
          return latest.refund?.status ?? null;
        },
        {
          timeout: 75_000,
          intervals: [1_000],
          message: `Late-payment refund after unpaid cancel for ${reference} should reach SUCCEEDED`,
        },
      )
      .toBe('SUCCEEDED');

    const afterRefund = await getBookingOnServer(request, reference, manageToken);
    expect(afterRefund.status).toBe('CANCELLED');
    expect(afterRefund.refund?.amountCents).toBe(picked.depositCents);
    expect(afterRefund.refund?.completedAt).toBeTruthy();
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'CANCELLED',
      paymentStatus: 'REFUNDED',
      refundStatus: 'SUCCEEDED',
      refundAmountCents: picked.depositCents,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    // Page 1 (/reserva/:ref/estado): shows cancelled + refunded message and NEVER "Saldo en el club".
    await page.goto(`/reserva/${reference}/estado`);
    await expect(page.getByRole('heading', { level: 1, name: 'Reserva cancelada' })).toBeVisible();
    await expect(
      page.getByText(/Recibimos tu pago después de cancelar la reserva\. Ya devolvimos tu seña/),
    ).toBeVisible();
    await expect(page.getByText('Saldo en el club')).toHaveCount(0);

    // Page 2 (/reserva/:ref): shows cancelled detail, club back link (by role & name), and NEVER "Saldo en el club".
    await page.getByRole('link', { name: 'Ver detalle de la reserva', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/reserva/${reference}$`));
    await expect(
      page.getByRole('heading', { level: 1, name: 'Detalle de tu reserva' }),
    ).toBeVisible();
    await expect(
      page.locator('app-back-link').getByRole('link', { name: 'Club Norte', exact: true }),
    ).toBeVisible();
    await expect(page.getByText(/Devolvimos \$/)).toBeVisible();
    await expect(page.getByText('Saldo en el club')).toHaveCount(0);

    errors.assertNoErrors();
  });
});
