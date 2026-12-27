import { expect, test } from '@playwright/test';

test.describe('Public clubs directory', () => {
  test('@smoke AC-11-01: shows seeded clubs from the backend in Spanish and English', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(`${msg.text()} (${msg.location().url})`);
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/clubes');

    await expect(page.getByRole('heading', { level: 1, name: '¿Dónde jugás?' })).toBeVisible();

    const clubDemo = page.locator('main li', {
      has: page.getByRole('heading', { name: 'Club Demo' }),
    });
    const clubNorte = page.locator('main li', {
      has: page.getByRole('heading', { name: 'Club Norte' }),
    });

    await expect(clubDemo).toBeVisible();
    await expect(clubDemo).toContainText('Córdoba');
    await expect(clubDemo).toContainText(/Pádel/i);
    await expect(clubDemo).toContainText(/fútbol 5/i);
    await expect(clubDemo).toContainText('24.000');

    await expect(clubNorte).toBeVisible();
    await expect(clubNorte).toContainText('Córdoba');
    await expect(clubNorte).toContainText(/Pádel/i);
    await expect(clubNorte).toContainText(/tenis/i);
    await expect(clubNorte).toContainText('28.000');

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    // Filter by sport using SportTabs
    await page.getByRole('button', { name: 'Fútbol 5' }).click();
    await expect(clubDemo).toBeVisible();
    await expect(clubNorte).toHaveCount(0);

    await page.getByRole('button', { name: 'Todos' }).click();
    await expect(clubNorte).toBeVisible();

    await page.getByRole('button', { name: /EN/ }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Where are you playing?' }),
    ).toBeVisible();
    await expect(clubDemo).toContainText(/Padel/i);
    await expect(clubDemo).toContainText(/5-a-side football/i);
    await expect(clubDemo).toContainText('Slots from');
    await expect(clubNorte).toContainText(/tennis/i);

    await page.getByRole('button', { name: /ES/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: '¿Dónde jugás?' })).toBeVisible();

    await clubDemo.getByRole('link').click();
    await expect(page).toHaveURL(/\/c\/club-demo$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Club Demo' })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('@smoke renders /clubes even while /auth/session stays pending', async ({ page }) => {
    let releaseSession!: () => void;
    const sessionPending = new Promise<void>((resolve) => {
      releaseSession = resolve;
    });
    let sessionRequested = false;

    await page.route('**/api/v1/auth/session', async (route) => {
      sessionRequested = true;
      await sessionPending;
      await route.abort().catch(() => undefined);
    });

    try {
      await page.goto('/clubes');

      await expect(page.getByRole('heading', { level: 1, name: '¿Dónde jugás?' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Club Demo' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Club Norte' })).toBeVisible();
      expect(sessionRequested).toBe(true);
    } finally {
      releaseSession();
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });
});
