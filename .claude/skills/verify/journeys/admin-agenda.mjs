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

  // Fix browser clock to 21:55 in the club's timezone (Cordoba) on today's date so the
  // "now" indicator is well below the fold and predictable regardless of host or browser TZ.
  const todayCordoba = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Cordoba',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  await page.clock.setFixedTime(new Date(`${todayCordoba}T21:55:00-03:00`));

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

  const scope = page.locator(
    width < 768 ? '[data-testid="agenda-phone-view"]' : '[data-testid="agenda-desktop-grid"]',
  );
  const pill = scope.locator(
    width < 768 ? '[data-testid="agenda-phone-now-pill"]' : '[data-testid="agenda-now-pill"]',
  );
  const bar = scope.locator(
    width < 768
      ? '[data-testid="agenda-phone-now-bar"], [data-testid="agenda-phone-now-line"] + div .bg-ball'
      : '[data-testid="agenda-now-bar"], [data-testid="agenda-now-line"] + div .bg-ball',
  );
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText('21:55');
  await expect(bar).toBeVisible();

  const measureNow = () =>
    page.evaluate(
      ({ isPhone }) => {
        const root = document.querySelector(
          isPhone ? '[data-testid="agenda-phone-view"]' : '[data-testid="agenda-desktop-grid"]',
        );
        const pillEl = root?.querySelector(
          isPhone ? '[data-testid="agenda-phone-now-pill"]' : '[data-testid="agenda-now-pill"]',
        );
        const barEl = root?.querySelector(
          isPhone
            ? '[data-testid="agenda-phone-now-bar"], [data-testid="agenda-phone-now-line"] + div .bg-ball'
            : '[data-testid="agenda-now-bar"], [data-testid="agenda-now-line"] + div .bg-ball',
        );
        if (!pillEl || !barEl) {
          return null;
        }
        const pr = pillEl.getBoundingClientRect();
        const br = barEl.getBoundingClientRect();
        const pillCenterY = pr.top + pr.height / 2;
        const barCenterY = br.top + br.height / 2;
        return {
          scrollY: window.scrollY,
          innerHeight: window.innerHeight,
          pillTop: pr.top,
          pillCenterY,
          barTop: br.top,
          barBottom: br.bottom,
          barCenterY,
          diffY: Math.abs(pillCenterY - barCenterY),
        };
      },
      { isPhone: width < 768 },
    );

  // Verify the agenda auto-scrolled so the "now" bar is in the viewport
  await expect
    .poll(async () => {
      const m = await measureNow();
      return Boolean(
        m && m.scrollY > 100 && m.barTop >= 0 && m.barBottom <= m.innerHeight,
      );
    })
    .toBe(true);

  const afterScroll = await measureNow();
  expect(
    afterScroll.diffY,
    `Now pill center (${afterScroll.pillCenterY}) must match bar center (${afterScroll.barCenterY}) after auto-scroll`,
  ).toBeLessThanOrEqual(2);
  await shot('agenda-today-now');

  // Verify alignment also holds when scrolled to the top of the page (catches sticky+top:% bug)
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  const atTop = await measureNow();
  expect(
    atTop.diffY,
    `Now pill center (${atTop.pillCenterY}) must match bar center (${atTop.barCenterY}) at scrollY=0`,
  ).toBeLessThanOrEqual(2);

  // Move to tomorrow so every daytime slot is free and predictable regardless of local hour
  await page.getByRole('button', { name: lang === 'en' ? 'Next day' : 'Día siguiente' }).click();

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
