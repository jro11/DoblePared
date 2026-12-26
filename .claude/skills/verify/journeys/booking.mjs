/** Full player booking journey: pick a slot, fill details, pay, confirm, inspect detail, and cancel. */
export default async function booking({ page, shot, expect, lang }) {
  const texts = {
    es: {
      book: 'Reservar',
      checkoutHeading: 'Tus datos y seña',
      payDeposit: /^Pagar seña de/,
      fakePay: 'Pagar',
      confirmedHeading: 'Reserva confirmada',
      viewBooking: 'Ver o cancelar reserva',
      detailHeading: 'Detalle de tu reserva',
      cancelBooking: 'Cancelar reserva',
      cancelConfirm: 'Sí, cancelar reserva',
      cancelledNotice: 'Cancelaste esta reserva.',
    },
    en: {
      book: 'Book',
      checkoutHeading: 'Your details and deposit',
      payDeposit: /^Pay .* deposit$/,
      fakePay: 'Pay',
      confirmedHeading: 'Booking confirmed',
      viewBooking: 'View or cancel booking',
      detailHeading: 'Booking details',
      cancelBooking: 'Cancel booking',
      cancelConfirm: 'Yes, cancel booking',
      cancelledNotice: 'You cancelled this booking.',
    },
  }[lang];

  await page.goto('/clubes');
  const clubLink = page.locator('main li', { has: page.getByRole('heading', { name: 'Club Demo' }) }).getByRole('link');
  await expect(clubLink).toBeVisible();
  await clubLink.click();
  await expect(page).toHaveURL(/\/c\/club-demo/);

  // Pick a day two days ahead so every slot is inside the guest window and eligible for full refund on cancel.
  const dayOptions = page.locator('app-date-strip [role="option"]');
  await expect(dayOptions.nth(2)).toBeVisible();
  await dayOptions.nth(2).click();

  const firstFreeSlot = page.locator('app-slot-button button').first();
  await expect(firstFreeSlot).toBeVisible();
  await firstFreeSlot.click();

  await page.getByRole('button', { name: texts.book, exact: true }).click();
  await expect(page).toHaveURL(/\/reservar\?club=club-demo/);
  await expect(page.getByRole('heading', { level: 1, name: texts.checkoutHeading })).toBeVisible();

  const inputs = page.locator('main form input');
  await inputs.nth(0).fill('Ana Pérez');
  await inputs.nth(1).fill('ana@example.com');
  await inputs.nth(2).fill('+54 351 555 0199');
  await shot('reservar');

  await page.getByRole('button', { name: texts.payDeposit }).click();
  await expect(page).toHaveURL(/\/dev\/checkout\//);

  await page.getByRole('button', { name: texts.fakePay, exact: true }).click();
  await expect(page).toHaveURL(/\/reserva\/[A-Z0-9]+\/estado/);
  await expect(page.getByRole('heading', { level: 1, name: texts.confirmedHeading })).toBeVisible();
  await shot('confirmed');

  await page.getByRole('link', { name: texts.viewBooking }).click();
  await expect(page).toHaveURL(/\/reserva\/[A-Z0-9]+$/);
  await expect(page.getByRole('heading', { level: 1, name: texts.detailHeading })).toBeVisible();
  await shot('detail');

  await page.getByRole('button', { name: texts.cancelBooking }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await shot('cancel-dialog');

  await dialog.getByRole('button', { name: texts.cancelConfirm }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(texts.cancelledNotice)).toBeVisible();
  await shot('cancelled');
}
