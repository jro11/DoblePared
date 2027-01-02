/** Admin agenda and bookings journey: sign in as owner, create a manual booking, inspect/note/cancel in the side panel, and search in bookings. */
export default async function adminAgenda({ page, api, shot, expect, lang, width }) {
  const texts = {
    es: {
      agendaHeading: 'Agenda del día',
      bookingsHeading: 'Reservas del club',
      bookingsNav: 'Reservas',
      openMenu: 'Abrir menú',
      enToggle: /English|^EN$/i,
    },
    en: {
      agendaHeading: 'Daily agenda',
      bookingsHeading: 'Club bookings',
      bookingsNav: 'Bookings',
      openMenu: 'Open menu',
      enToggle: /English|^EN$/i,
    },
  }[lang];

  // Authenticate as the seeded club owner (owner@example.com)
  await api('POST', '/auth/login', {
    data: { email: 'owner@example.com', password: 'demo-password' },
  });

  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/agenda/);

  const langToggle = page.getByRole('button', {
    name: lang === 'en' ? /English|^EN$/i : /Español|^ES$/i,
  });
  await expect(langToggle).toBeVisible();
  if ((await langToggle.getAttribute('aria-pressed')) !== 'true') {
    await langToggle.click();
  }

  await expect(page.getByRole('heading', { level: 1, name: texts.agendaHeading })).toBeVisible();

  // Move to tomorrow so every daytime slot is free and predictable regardless of local hour
  await page.getByRole('button', { name: lang === 'en' ? 'Next day' : 'Día siguiente' }).click();

  const scope = page.locator(
    width < 768 ? '[data-testid="agenda-phone-view"]' : '[data-testid="agenda-desktop-grid"]',
  );
  const freeSlot = scope.locator('button[data-testid="agenda-empty-slot"]').first();
  await expect(freeSlot).toBeVisible();
  await freeSlot.click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const customerName = `Lucía ${width}-${lang}`;
  await dialog.getByTestId('new-booking-name').fill(customerName);
  await shot('new-booking-dialog');

  await dialog.getByTestId('new-booking-submit').click();
  await expect(dialog).toHaveCount(0);

  const createdBlock = scope.locator('button[data-testid="agenda-block"]', {
    hasText: customerName,
  });
  await expect(createdBlock).toBeVisible();
  await shot('agenda-with-booking');

  // Open side panel, save a note, preview refund notice, and cancel so the slot is cleaned up
  await createdBlock.click();
  const drawer = page.getByTestId('booking-detail-drawer');
  await expect(drawer).toBeVisible();
  await drawer.getByTestId('detail-notes-input').fill('Trae pelotas');
  await drawer.getByTestId('action-save-notes').click();
  await shot('detail-drawer');

  await drawer.getByTestId('action-open-cancel').click();
  await expect(drawer.getByTestId('cancel-refund-notice')).toBeVisible();
  await shot('cancel-confirm');

  await drawer.getByTestId('action-confirm-cancel').click();
  await expect(drawer).toHaveCount(0);

  // Navigate to the Bookings table and filter by the booking we just created/cancelled
  if (width < 1024) {
    await page.getByRole('button', { name: texts.openMenu }).click();
  }
  await page.getByRole('link', { name: texts.bookingsNav, exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/[0-9a-f-]+\/reservas/);
  await expect(page.getByRole('heading', { level: 1, name: texts.bookingsHeading })).toBeVisible();

  await page.getByTestId('bookings-search-input').fill(customerName);
  await page.getByTestId('bookings-search-submit').click();
  await expect(page).toHaveURL(/q=/);
  await expect(page.locator('main')).toContainText(customerName);
  await shot('bookings-table');
}
