import { expect, Locator, test } from '@playwright/test';
import {
  backdateHoldExpiryInDb,
  dateOptionLocator,
  extractReferenceFromCheckoutUrl,
  getBookingOnServer,
  getBookingPaymentStateInDb,
  getSlotStatusOnServer,
  pickAvailableSlot,
  readManageTokenFromStorage,
  slotButtonLocator,
  trackBrowserErrors,
  unavailableSlotLocator,
  uniqueGuestEmail,
} from './helpers';

test.describe('Player booking journeys (Round 1)', () => {
  test('@smoke guest books, pays, gets confirmed, cancels and is refunded', async ({
    page,
    request,
  }, testInfo) => {
    // Allow up to 95s so the real 1-minute RefundSender scheduled job can finish the refund.
    test.setTimeout(95_000);

    const errors = trackBrowserErrors(page);
    const dayOffsets = testInfo.project.name === 'desktop' ? [2, 6] : [3, 6];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Cancha 1',
      dayOffsets,
    });
    const email = uniqueGuestEmail('full-journey', testInfo.project.name);

    await page.goto('/clubes');
    const clubLink = page
      .locator('main li', { has: page.getByRole('heading', { name: 'Club Demo' }) })
      .getByRole('link');
    await expect(clubLink).toBeVisible();
    await clubLink.click();
    await expect(page).toHaveURL(/\/c\/club-demo/);

    await dateOptionLocator(page, picked.date).click();
    const chosenSlot = slotButtonLocator(page, picked.hourLabel, picked.courtName);
    await expect(chosenSlot).toBeVisible();
    await chosenSlot.click();

    await page.getByRole('button', { name: 'Reservar', exact: true }).click();
    await expect(page).toHaveURL(/\/reservar\?club=club-demo/);
    await expect(page.getByRole('heading', { level: 1, name: 'Tus datos y seña' })).toBeVisible();

    const inputs = page.locator('main form input');
    await inputs.nth(0).fill('Ana Pérez');
    await inputs.nth(1).fill(email);
    await inputs.nth(2).fill('+54 351 555 0199');

    await page.getByRole('button', { name: /^Pagar seña de/ }).click();
    await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

    const reference = extractReferenceFromCheckoutUrl(page.url());
    const manageToken = await readManageTokenFromStorage(page, reference);

    // Server check before paying: booking is held, payment is CREATED, slot is HELD.
    const beforePay = await getBookingOnServer(request, reference, manageToken);
    expect(beforePay.status).toBe('PENDING_PAYMENT');
    expect(beforePay.depositCents).toBe(picked.depositCents);
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('HELD');
    expect((await getBookingPaymentStateInDb(reference)).paymentStatus).toBe('CREATED');

    await page.getByRole('button', { name: 'Pagar', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/reserva/${reference}/estado$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Reserva confirmada' })).toBeVisible();

    // Server check after paying: booking is CONFIRMED, payment is PAID, slot is TAKEN.
    const afterPay = await getBookingOnServer(request, reference, manageToken);
    expect(afterPay.status).toBe('CONFIRMED');
    expect(afterPay.canCancel).toBe(true);
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('TAKEN');
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      refundStatus: null,
    });

    // Navigate to booking detail and cancel.
    await page.getByRole('link', { name: 'Ver o cancelar reserva' }).click();
    await expect(page).toHaveURL(new RegExp(`/reserva/${reference}$`));
    await expect(
      page.getByRole('heading', { level: 1, name: 'Detalle de tu reserva' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Cancelar reserva' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('devolver la seña completa');

    await dialog.getByRole('button', { name: 'Sí, cancelar reserva' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Cancelaste esta reserva.')).toBeVisible();

    // Server check immediately after cancel: CANCELLED, refund created, and slot free again.
    const rightAfterCancel = await getBookingOnServer(request, reference, manageToken);
    expect(rightAfterCancel.status).toBe('CANCELLED');
    expect(rightAfterCancel.cancelledBy).toBe('CUSTOMER');
    expect(rightAfterCancel.refund?.amountCents).toBe(picked.depositCents);
    expect(['PENDING', 'SUCCEEDED']).toContain(rightAfterCancel.refund?.status);
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('AVAILABLE');

    // Wait for the real RefundSender scheduled job (every 1 minute) without fixed sleeps.
    await expect
      .poll(
        async () => {
          const latest = await getBookingOnServer(request, reference, manageToken);
          return latest.refund?.status ?? null;
        },
        {
          timeout: 75_000,
          intervals: [1_000],
          message: `Refund for booking ${reference} should reach SUCCEEDED`,
        },
      )
      .toBe('SUCCEEDED');

    const afterRefund = await getBookingOnServer(request, reference, manageToken);
    expect(afterRefund.refund?.completedAt).toBeTruthy();
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'CANCELLED',
      paymentStatus: 'REFUNDED',
      refundStatus: 'SUCCEEDED',
      refundReason: 'CUSTOMER_CANCELLED',
      refundAmountCents: picked.depositCents,
    });

    await page.reload();
    await expect(page.getByText(/Devolvimos \$/)).toBeVisible();

    errors.assertNoErrors();
  });

  test('@smoke expired hold frees the slot and lets another guest book it', async ({
    browser,
    request,
  }, testInfo) => {
    const dayOffsets = testInfo.project.name === 'desktop' ? [4, 6] : [5, 6];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Cancha 1',
      dayOffsets,
    });
    const viewport =
      testInfo.project.name === 'desktop'
        ? { width: 1280, height: 800 }
        : { width: 390, height: 844 };

    const contextA = await browser.newContext({ locale: 'es-AR', viewport });
    const contextB = await browser.newContext({ locale: 'es-AR', viewport });

    try {
      const pageA = await contextA.newPage();
      const pageB = await contextB.newPage();
      const errorsA = trackBrowserErrors(pageA);
      const errorsB = trackBrowserErrors(pageB);

      // Guest A creates a hold and stops at the payment simulator without paying.
      await pageA.goto(`/c/${picked.slug}`);
      await dateOptionLocator(pageA, picked.date).click();
      await slotButtonLocator(pageA, picked.hourLabel, picked.courtName).click();
      await pageA.getByRole('button', { name: 'Reservar', exact: true }).click();
      await expect(pageA).toHaveURL(/\/reservar\?club=club-demo/);

      const inputsA = pageA.locator('main form input');
      await inputsA.nth(0).fill('Lucas Hold');
      await inputsA.nth(1).fill(uniqueGuestEmail('expired-a', testInfo.project.name));
      await inputsA.nth(2).fill('+54 351 555 0101');
      await pageA.getByRole('button', { name: /^Pagar seña de/ }).click();
      await expect(pageA).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

      const refA = extractReferenceFromCheckoutUrl(pageA.url());
      const tokenA = await readManageTokenFromStorage(pageA, refA);

      expect((await getBookingOnServer(request, refA, tokenA)).status).toBe('PENDING_PAYMENT');
      expect(
        await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
      ).toBe('HELD');

      // Guest B sees the slot held and not bookable while Guest A's hold is still active.
      await pageB.goto(`/c/${picked.slug}?dia=${picked.date}`);
      await expect(slotButtonLocator(pageB, picked.hourLabel, picked.courtName)).toHaveCount(0);
      await expect(
        unavailableSlotLocator(pageB, picked.startsAt, picked.courtName, 'Reservándose'),
      ).toBeVisible();

      // A club's shortest hold is 5 minutes; backdate hold_expires_at in PostgreSQL and let the
      // real backend availability calculation and booking request expire the overdue hold.
      await backdateHoldExpiryInDb(refA);

      expect(
        await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
      ).toBe('AVAILABLE');

      // Guest B refreshes and books the now-free slot end to end.
      await pageB.reload();
      const reopenedSlot = slotButtonLocator(pageB, picked.hourLabel, picked.courtName);
      await expect(reopenedSlot).toBeVisible();
      await reopenedSlot.click();
      await pageB.getByRole('button', { name: 'Reservar', exact: true }).click();
      await expect(pageB).toHaveURL(/\/reservar\?club=club-demo/);

      const inputsB = pageB.locator('main form input');
      await inputsB.nth(0).fill('Sofía Rebook');
      await inputsB.nth(1).fill(uniqueGuestEmail('expired-b', testInfo.project.name));
      await inputsB.nth(2).fill('+54 351 555 0102');
      await pageB.getByRole('button', { name: /^Pagar seña de/ }).click();
      await expect(pageB).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

      const refB = extractReferenceFromCheckoutUrl(pageB.url());
      const tokenB = await readManageTokenFromStorage(pageB, refB);

      await pageB.getByRole('button', { name: 'Pagar', exact: true }).click();
      await expect(pageB).toHaveURL(new RegExp(`/reserva/${refB}/estado$`));
      await expect(
        pageB.getByRole('heading', { level: 1, name: 'Reserva confirmada' }),
      ).toBeVisible();

      // Server checks: Guest B is CONFIRMED + PAID, Guest A was transitioned to EXPIRED with no payment.
      expect((await getBookingOnServer(request, refB, tokenB)).status).toBe('CONFIRMED');
      expect(await getBookingPaymentStateInDb(refB)).toMatchObject({
        bookingStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
        refundStatus: null,
      });

      expect((await getBookingOnServer(request, refA, tokenA)).status).toBe('EXPIRED');
      expect(await getBookingPaymentStateInDb(refA)).toMatchObject({
        bookingStatus: 'EXPIRED',
        paymentStatus: 'CREATED',
        refundStatus: null,
      });

      errorsA.assertNoErrors();
      errorsB.assertNoErrors();
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('@smoke AC-07-01: guest books from the club link on 360x740 in at most 6 taps', async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const errors = trackBrowserErrors(page);

    const dayOffsets = testInfo.project.name === 'desktop' ? [2, 6] : [3, 6];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Cancha 2',
      dayOffsets,
    });

    let taps = 0;
    const tap = async (target: Locator): Promise<void> => {
      await expect(target).toBeVisible();
      taps += 1;
      await target.click();
    };

    // Start directly at the club link (as shared over WhatsApp).
    await page.goto(`/c/${picked.slug}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Club Demo' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);

    // Tap 1: pick a day in the date strip.
    await tap(dateOptionLocator(page, picked.date));

    // Tap 2: pick an available slot.
    await tap(slotButtonLocator(page, picked.hourLabel, picked.courtName));

    // Tap 3: press "Reservar" in the bottom bar.
    await tap(page.getByRole('button', { name: 'Reservar', exact: true }));
    await expect(page).toHaveURL(/\/reservar\?club=club-demo/);
    await expect(page.getByRole('heading', { level: 1, name: 'Tus datos y seña' })).toBeVisible();

    // Typing guest details does not count as taps under AC-07-01.
    const inputs = page.locator('main form input');
    await inputs.nth(0).fill('Martín López');
    await inputs.nth(1).fill(uniqueGuestEmail('ac-07-01', testInfo.project.name));
    await inputs.nth(2).fill('+54 351 555 0144');

    // Tap 4: submit to start payment.
    await tap(page.getByRole('button', { name: /^Pagar seña de/ }));
    await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);

    const reference = extractReferenceFromCheckoutUrl(page.url());
    const manageToken = await readManageTokenFromStorage(page, reference);

    // Tap 5: approve the simulated payment.
    await tap(page.getByRole('button', { name: 'Pagar', exact: true }));
    await expect(page).toHaveURL(new RegExp(`/reserva/${reference}/estado$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Reserva confirmada' })).toBeVisible();

    expect(taps, 'total taps from club link to confirmation on 360x740').toBeLessThanOrEqual(6);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth),
    ).toBe(false);

    // Confirm on the server as well as on screen.
    expect((await getBookingOnServer(request, reference, manageToken)).status).toBe('CONFIRMED');
    expect(await getBookingPaymentStateInDb(reference)).toMatchObject({
      bookingStatus: 'CONFIRMED',
      paymentStatus: 'PAID',
      refundStatus: null,
    });
    expect(
      await getSlotStatusOnServer(request, picked.slug, picked.date, picked.courtId, picked.startsAt),
    ).toBe('TAKEN');

    errors.assertNoErrors();
  });

  test('@smoke AC-07-05: two people fighting for the same slot show a clear message and other hours to the second', async ({
    browser,
    request,
  }, testInfo) => {
    const dayOffsets = testInfo.project.name === 'desktop' ? [4, 6] : [5, 6];
    const picked = await pickAvailableSlot(request, {
      slug: 'club-demo',
      courtName: 'Cancha 2',
      dayOffsets,
    });
    expect(picked.otherAvailableCount, 'other free slots on the same day').toBeGreaterThan(0);

    const viewport =
      testInfo.project.name === 'desktop'
        ? { width: 1280, height: 800 }
        : { width: 390, height: 844 };

    const contextFirst = await browser.newContext({ locale: 'es-AR', viewport });
    const contextSecond = await browser.newContext({ locale: 'es-AR', viewport });

    try {
      const pageFirst = await contextFirst.newPage();
      const pageSecond = await contextSecond.newPage();
      const errorsFirst = trackBrowserErrors(pageFirst);
      const errorsSecond = trackBrowserErrors(pageSecond, {
        // Chromium logs an error for the expected 409 SLOT_TAKEN response on createBooking.
        ignoreConsole: (text, url) =>
          url.endsWith(`/api/v1/clubs/${picked.slug}/bookings`) && text.includes('409'),
      });

      const secondName = 'Carla Segunda';
      const secondEmail = uniqueGuestEmail('ac-07-05-second', testInfo.project.name);
      const secondPhone = '+54 351 555 0222';

      // Both players select the exact same slot and fill their details on /reservar.
      for (const [playerPage, name, email, phone] of [
        [
          pageFirst,
          'Diego Primero',
          uniqueGuestEmail('ac-07-05-first', testInfo.project.name),
          '+54 351 555 0111',
        ],
        [pageSecond, secondName, secondEmail, secondPhone],
      ] as const) {
        await playerPage.goto(`/c/${picked.slug}`);
        await dateOptionLocator(playerPage, picked.date).click();
        await slotButtonLocator(playerPage, picked.hourLabel, picked.courtName).click();
        await playerPage.getByRole('button', { name: 'Reservar', exact: true }).click();
        await expect(playerPage).toHaveURL(/\/reservar\?club=club-demo/);
        await expect(
          playerPage.getByRole('heading', { level: 1, name: 'Tus datos y seña' }),
        ).toBeVisible();

        const inputs = playerPage.locator('main form input');
        await inputs.nth(0).fill(name);
        await inputs.nth(1).fill(email);
        await inputs.nth(2).fill(phone);
      }

      // Player 1 pays first and gets confirmed.
      await pageFirst.getByRole('button', { name: /^Pagar seña de/ }).click();
      await expect(pageFirst).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-HJ-NP-Z2-9]{8}/);
      const refFirst = extractReferenceFromCheckoutUrl(pageFirst.url());
      const tokenFirst = await readManageTokenFromStorage(pageFirst, refFirst);

      await pageFirst.getByRole('button', { name: 'Pagar', exact: true }).click();
      await expect(pageFirst).toHaveURL(new RegExp(`/reserva/${refFirst}/estado$`));
      await expect(
        pageFirst.getByRole('heading', { level: 1, name: 'Reserva confirmada' }),
      ).toBeVisible();

      expect((await getBookingOnServer(request, refFirst, tokenFirst)).status).toBe('CONFIRMED');
      expect(await getBookingPaymentStateInDb(refFirst)).toMatchObject({
        bookingStatus: 'CONFIRMED',
        paymentStatus: 'PAID',
      });

      // Player 2 tries to pay for the same slot -> SLOT_TAKEN -> returned to club schedule with toast.
      await pageSecond.getByRole('button', { name: /^Pagar seña de/ }).click();
      await expect(pageSecond).toHaveURL(
        new RegExp(`/c/${picked.slug}\\?.*dia=${picked.date}.*deporte=padel`),
      );
      await expect(
        pageSecond.getByText('Alguien reservó ese horario recién. Elegí otro.'),
      ).toBeVisible();

      // The contested slot is now taken (no clickable button), and other free hours are offered.
      await expect(slotButtonLocator(pageSecond, picked.hourLabel, picked.courtName)).toHaveCount(
        0,
      );
      await expect(
        unavailableSlotLocator(pageSecond, picked.startsAt, picked.courtName, 'Ocupado'),
      ).toBeVisible();

      const otherFreeButtons = pageSecond
        .locator('app-slot-button', { hasText: picked.courtName })
        .locator('button');
      await expect(otherFreeButtons.first()).toBeVisible();
      expect(await otherFreeButtons.count()).toBeGreaterThan(0);

      // Picking another hour on this test's court keeps Player 2's typed details in memory.
      await otherFreeButtons.first().click();
      await pageSecond.getByRole('button', { name: 'Reservar', exact: true }).click();
      await expect(pageSecond).toHaveURL(/\/reservar\?club=club-demo/);
      const preservedInputs = pageSecond.locator('main form input');
      await expect(preservedInputs.nth(0)).toHaveValue(secondName);
      await expect(preservedInputs.nth(1)).toHaveValue(secondEmail);
      await expect(preservedInputs.nth(2)).toHaveValue(secondPhone);

      errorsFirst.assertNoErrors();
      errorsSecond.assertNoErrors();
    } finally {
      await contextFirst.close();
      await contextSecond.close();
    }
  });
});
