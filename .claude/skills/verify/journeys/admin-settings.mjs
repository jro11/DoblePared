/** Admin settings Round 1: Club & policy and Prices with weekly preview (OWNER edit + player price check + STAFF read-only). */
export default async function adminSettings({ page, api, shot, expect, lang, width }) {
  const texts = {
    es: {
      signInHeading: 'Ingresar a tu cuenta',
      emailLabel: 'Email',
      passwordLabel: 'Clave',
      signInSubmit: 'Ingresar',
      openMenu: 'Abrir menú',
      clubNav: 'Club y política',
      pricesNav: 'Precios',
      clubHeading: 'Datos y política del club',
      pricesHeading: 'Reglas de precios',
      newRule: 'Nueva regla',
      edit: 'Editar',
      saveRule: 'Guardar regla',
      cancel: 'Cancelar',
      readOnly: 'Solo lectura',
      unsavedChange: 'Cambio sin guardar',
      ruleNameLabel: 'Nombre de la regla',
      priceLabel: 'Precio del turno (ARS)',
    },
    en: {
      signInHeading: 'Sign in to your account',
      emailLabel: 'Email',
      passwordLabel: 'Password',
      signInSubmit: 'Sign in',
      openMenu: 'Open menu',
      clubNav: 'Club & policy',
      pricesNav: 'Prices',
      clubHeading: 'Club details and policy',
      pricesHeading: 'Pricing rules',
      newRule: 'New rule',
      edit: 'Edit',
      saveRule: 'Save rule',
      cancel: 'Cancel',
      readOnly: 'Read-only',
      unsavedChange: 'Unsaved change',
      ruleNameLabel: 'Rule name',
      priceLabel: 'Slot price (ARS)',
    },
  }[lang];

  const openNavLink = async (label) => {
    if (width < 1024) {
      await page.getByRole('button', { name: texts.openMenu }).click();
    }
    await page.getByRole('link', { name: label, exact: true }).first().click();
  };

  const ensureLanguage = async () => {
    const langBtn = page.getByRole('button', { name: lang === 'en' ? /^EN/ : /^ES/ });
    if ((await langBtn.count()) > 0 && (await langBtn.first().isVisible())) {
      await langBtn.first().click();
    }
  };

  const signIn = async (email) => {
    await page.goto('/ingresar');
    await ensureLanguage();
    await expect(page.getByRole('heading', { level: 1, name: texts.signInHeading })).toBeVisible();
    await page.getByLabel(texts.emailLabel).fill(email);
    await page.getByLabel(texts.passwordLabel).fill('demo-password');
    await page.getByRole('button', { name: texts.signInSubmit }).click();
    await expect(page).not.toHaveURL(/\/ingresar/);
  };

  // 1. OWNER: Club & policy + Prices with live preview + player price verification
  await signIn('owner@example.com');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await ensureLanguage();

  await openNavLink(texts.clubNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.clubHeading })).toBeVisible();
  await expect(page.getByTestId('club-details-panel')).toBeVisible();
  await expect(page.getByTestId('club-policy-panel')).toBeVisible();
  await shot('club-owner');

  await openNavLink(texts.pricesNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.pricesHeading })).toBeVisible();
  await expect(page.getByTestId('weekly-preview-grid')).toBeVisible();
  await shot('prices-owner');

  // Edit first rule and verify live preview updates before saving, then save and verify on player page
  const firstRuleRow = page.getByTestId('price-rules-list').locator('li').first();
  const originalPriceText = (await firstRuleRow.locator('.text-price').innerText()).trim();
  await firstRuleRow.getByRole('button', { name: texts.edit }).click();
  await expect(page.getByTestId('price-rule-editor')).toBeVisible();

  const priceInput = page.getByTestId('price-rule-amount-input');
  const originalInputValue = await priceInput.inputValue();
  const nextAmount = originalInputValue === '25.000' ? '26.000' : '25.000';
  await priceInput.fill(nextAmount);
  await expect(page.getByTestId('weekly-preview-grid')).toContainText(nextAmount);
  await shot('prices-draft-preview');

  await page.getByTestId('save-price-rule-btn').getByRole('button').click();
  await expect(page.getByTestId('price-rule-editor')).toHaveCount(0);
  await expect(page.getByTestId('price-rules-list')).toContainText(nextAmount);

  // Verify the changed price appears on the player's club page
  await page.goto('/c/club-demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Club Demo' })).toBeVisible();
  await expect(page.locator('main')).toContainText(nextAmount);

  // Restore original price so subsequent runs start clean
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await openNavLink(texts.pricesNav);
  await expect(page.getByTestId('price-rules-list')).toBeVisible();
  await page.getByTestId('price-rules-list').locator('li').first().getByRole('button', { name: texts.edit }).click();
  await page.getByTestId('price-rule-amount-input').fill(originalInputValue);
  await page.getByTestId('save-price-rule-btn').getByRole('button').click();
  await expect(page.getByTestId('price-rule-editor')).toHaveCount(0);
  await expect(page.getByTestId('price-rules-list').locator('li').first()).toContainText(originalPriceText);

  // 2. STAFF: read-only Club & policy and Prices without mutating controls
  await api('POST', '/auth/logout');
  await signIn('staff@example.com');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await ensureLanguage();

  await openNavLink(texts.clubNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.clubHeading })).toBeVisible();
  await expect(page.getByTestId('club-readonly-view')).toBeVisible();
  await expect(page.getByTestId('club-save-btn')).toHaveCount(0);
  await shot('club-staff');

  await openNavLink(texts.pricesNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.pricesHeading })).toBeVisible();
  await expect(page.getByTestId('weekly-preview-grid')).toBeVisible();
  await expect(page.getByTestId('new-price-rule-btn')).toHaveCount(0);
  await shot('prices-staff');
}
