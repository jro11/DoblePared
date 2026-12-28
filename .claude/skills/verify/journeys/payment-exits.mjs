/**
 * Covers T-111: going-back arrows and all three ways out of a payment
 * (rejected card, cancelled in the simulator, cancelled while waiting),
 * plus verifying a cancelled booking hides the club balance.
 */
export default async function paymentExits({ page, shot, expect, lang }) {
  const texts = {
    es: {
      clubsBack: 'Clubes',
      scheduleBack: 'Horarios',
      homeBack: 'Inicio',
      footballTab: 'Fútbol 5',
      book: 'Reservar',
      checkoutHeading: 'Tus datos y seña',
      payDeposit: /^Pagar seña de/,
      rejectCard: 'Simular tarjeta rechazada',
      cancelAndChoose: 'Cancelar y elegir otro horario',
      refundReassurance: 'Si ya pagaste, te devolvemos la seña completa.',
      rejectedToast: 'No se completó el pago. El horario volvió a quedar libre.',
      waitingHeading: 'Estamos confirmando tu pago',
      balanceAtClub: 'Saldo en el club',
    },
    en: {
      clubsBack: 'Clubs',
      scheduleBack: 'Schedule',
      homeBack: 'Home',
      footballTab: '5-a-side football',
      book: 'Book',
      checkoutHeading: 'Your details and deposit',
      payDeposit: /^Pay .* deposit$/,
      rejectCard: 'Simulate declined card',
      cancelAndChoose: 'Cancel and pick another time slot',
      refundReassurance: "If you already paid, we'll refund your full deposit.",
      rejectedToast: 'Payment was not completed. The time slot is available again.',
      waitingHeading: 'Confirming your payment',
      balanceAtClub: 'Balance at the club',
    },
  }[lang];

  async function startPaymentOnDay2Football() {
    const dayOptions = page.locator('app-date-strip [role="option"]');
    await expect(dayOptions.nth(2)).toBeVisible();
    await dayOptions.nth(2).click();

    await page.getByRole('button', { name: texts.footballTab, exact: true }).click();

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
  }

  // 1) Going-back arrows from direct links: Club page -> /clubes, /ingresar -> / and returnUrl, /reservar -> schedule
  await page.goto('/c/club-demo');
  const clubsBack = page.locator('app-back-link a', { hasText: texts.clubsBack });
  await expect(clubsBack).toBeVisible();
  await shot('club-back-link');
  await clubsBack.click();
  await expect(page).toHaveURL(/\/clubes$/);

  await page.goto('/ingresar');
  await expect(page.locator('app-back-link a', { hasText: texts.homeBack })).toBeVisible();
  await shot('login-back-link');

  await page.goto('/c/club-demo');
  await startPaymentOnDay2Football();
  const scheduleBack = page.locator('app-back-link a', { hasText: texts.scheduleBack });
  await expect(scheduleBack).toBeVisible();
  await shot('reservar-back-link');
  await scheduleBack.click();
  await expect(page).toHaveURL(/\/c\/club-demo\?dia=\d{4}-\d{2}-\d{2}&deporte=futbol5/);

  // 2) Way out #1: Simulated declined card -> automatic redirect to schedule of that day and sport with toast
  await startPaymentOnDay2Football();
  await page.getByRole('button', { name: texts.payDeposit }).click();
  await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-Z0-9]{8}/);
  await expect(page.getByRole('button', { name: texts.rejectCard, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: texts.cancelAndChoose, exact: true })).toBeVisible();
  await shot('simulator');

  await page.getByRole('button', { name: texts.rejectCard, exact: true }).click();
  await expect(page).toHaveURL(/\/c\/club-demo\?dia=\d{4}-\d{2}-\d{2}&deporte=futbol5/);
  await expect(page.getByText(texts.rejectedToast)).toBeVisible();
  await shot('after-rejected');

  // 3) Way out #2: Cancelled directly in the simulator -> back to schedule of that day and sport, slot free
  await startPaymentOnDay2Football();
  await page.getByRole('button', { name: texts.payDeposit }).click();
  await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-Z0-9]{8}/);
  await page.getByRole('button', { name: texts.cancelAndChoose, exact: true }).click();
  await expect(page).toHaveURL(/\/c\/club-demo\?dia=\d{4}-\d{2}-\d{2}&deporte=futbol5/);
  await expect(page.locator('app-slot-button button').first()).toBeVisible();
  await shot('after-simulator-cancel');

  // 4) Way out #3: Cancelled while waiting on /reserva/:ref/estado -> schedule of that day and sport, slot free
  await startPaymentOnDay2Football();
  await page.getByRole('button', { name: texts.payDeposit }).click();
  await expect(page).toHaveURL(/\/dev\/checkout\/.+\?reference=[A-Z0-9]{8}/);
  const reference = new URL(page.url()).searchParams.get('reference');
  expect(reference).toMatch(/^[A-Z0-9]{8}$/);

  await page.goto(`/reserva/${reference}/estado`);
  await expect(page.getByRole('heading', { level: 1, name: texts.waitingHeading })).toBeVisible();
  await expect(page.getByText(texts.refundReassurance)).toBeVisible();
  await shot('waiting-screen');

  await page.getByRole('button', { name: texts.cancelAndChoose, exact: true }).click();
  await expect(page).toHaveURL(/\/c\/club-demo\?dia=\d{4}-\d{2}-\d{2}&deporte=futbol5/);
  await expect(page.locator('app-slot-button button').first()).toBeVisible();
  await shot('after-waiting-cancel');

  // 5) Cancelled booking detail page: club back-link present, balance at club hidden (AC-07-12, AC-07-15)
  await page.goto(`/reserva/${reference}`);
  await expect(page.locator('app-back-link a', { hasText: 'Club Demo' })).toBeVisible();
  await expect(page.getByText(texts.balanceAtClub)).toHaveCount(0);
  await shot('cancelled-detail');
}
