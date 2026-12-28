import { randomUUID } from 'node:crypto';

const DAY_MS = 24 * 60 * 60 * 1_000;

/** The first free slot from tomorrow on, inside the 7 days a guest can book. */
async function freeSlot(api) {
  for (let day = 1; day <= 6; day += 1) {
    const date = new Date(Date.now() + day * DAY_MS).toISOString().slice(0, 10);
    const { courts } = await api('GET', `/clubs/club-demo/availability?date=${date}`);
    for (const { court, slots } of courts) {
      const slot = slots.find(({ status }) => status === 'AVAILABLE');
      if (slot) {
        return { courtId: court.id, startsAt: slot.startsAt };
      }
    }
  }
  throw new Error('No free slot in the next 6 days. Start again with an empty database (stop --wipe).');
}

/**
 * The simulated checkout with a real booking: paying confirms it and rejecting frees the slot.
 * The booking is made through the API, because the screen to book does not exist yet.
 */
export default async function payment({ page, api, shot, expect, lang }) {
  const texts = {
    es: {
      pay: 'Pagar',
      reject: 'Simular tarjeta rechazada',
      rejectedToast: 'No se completó el pago. El horario volvió a quedar libre.',
    },
    en: {
      pay: 'Pay',
      reject: 'Simulate declined card',
      rejectedToast: 'Payment was not completed. The time slot is available again.',
    },
  }[lang];

  for (const [button, status] of [[texts.reject, 'EXPIRED'], [texts.pay, 'CONFIRMED']]) {
    const booking = await api('POST', '/clubs/club-demo/bookings', {
      headers: { 'Idempotency-Key': randomUUID() },
      data: {
        ...(await freeSlot(api)),
        customer: { name: 'Ana Pérez', email: 'ana@example.com', phone: '+54 351 555 0199' },
        locale: lang,
      },
    });
    const current = () =>
      api('GET', `/bookings/${booking.reference}`, { headers: { 'X-Manage-Token': booking.manageToken } });
    expect((await current()).status).toBe('PENDING_PAYMENT');

    await page.goto(booking.checkoutUrl);
    await page.evaluate(
      ({ reference, manageToken }) => {
        const key = 'doblepared.booking.manageTokens';
        const existing = JSON.parse(localStorage.getItem(key) || '{}');
        existing[reference] = { token: manageToken, expiresAt: Date.now() + 24 * 60 * 60 * 1000 };
        localStorage.setItem(key, JSON.stringify(existing));
      },
      { reference: booking.reference, manageToken: booking.manageToken },
    );
    await expect(page.getByRole('button', { name: button, exact: true })).toBeVisible();
    await shot(`checkout-${status.toLowerCase()}`);
    await page.getByRole('button', { name: button, exact: true }).click();
    if (status === 'EXPIRED') {
      await expect(page).toHaveURL(/\/c\/club-demo\?dia=\d{4}-\d{2}-\d{2}&deporte=/);
      await expect(page.getByText(texts.rejectedToast)).toBeVisible();
    } else {
      await expect(page).toHaveURL(new RegExp(`/reserva/${booking.reference}/estado`));
    }
    await expect.poll(async () => (await current()).status).toBe(status);
  }
}
