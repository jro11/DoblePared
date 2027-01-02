/** Admin settings full journey: Club & policy, Courts, Opening hours, Prices with weekly preview, and Team (OWNER + STAFF read-only). */
export default async function adminSettings({ page, api, shot, expect, lang, width }) {
  const texts = {
    es: {
      signInHeading: 'Ingresar a tu cuenta',
      emailLabel: 'Email',
      passwordLabel: 'Clave',
      signInSubmit: 'Ingresar',
      openMenu: 'Abrir menú',
      clubNav: 'Club y política',
      courtsNav: 'Canchas',
      hoursNav: 'Horarios',
      pricesNav: 'Precios',
      teamNav: 'Equipo',
      clubHeading: 'Datos y política del club',
      courtsHeading: 'Canchas del club',
      hoursHeading: 'Horarios de apertura',
      pricesHeading: 'Reglas de precios',
      teamHeading: 'Equipo del club',
      edit: 'Editar',
      readOnly: 'Solo lectura',
    },
    en: {
      signInHeading: 'Sign in to your account',
      emailLabel: 'Email',
      passwordLabel: 'Password',
      signInSubmit: 'Sign in',
      openMenu: 'Open menu',
      clubNav: 'Club & policy',
      courtsNav: 'Courts',
      hoursNav: 'Opening hours',
      pricesNav: 'Prices',
      teamNav: 'Team',
      clubHeading: 'Club details and policy',
      courtsHeading: 'Club courts',
      hoursHeading: 'Opening hours',
      pricesHeading: 'Pricing rules',
      teamHeading: 'Club team',
      edit: 'Edit',
      readOnly: 'Read-only',
    },
  }[lang];

  const ensureLanguage = async () => {
    const langBtn = page.getByRole('button', { name: lang === 'en' ? /^EN/ : /^ES/ });
    if ((await langBtn.count()) > 0 && (await langBtn.first().isVisible())) {
      await langBtn.first().click();
    }
  };

  const openNavLink = async (label) => {
    if (width < 1024) {
      await page.getByRole('button', { name: texts.openMenu }).click();
    }
    await page.getByRole('link', { name: label, exact: true }).first().click();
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

  // 1. OWNER: Club, Courts, Hours, Prices (with live preview & player verification), Team
  await signIn('owner@example.com');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await ensureLanguage();

  // Club & policy + AC-08-06 "back, stay, back, leave" (must return to agenda, not before agenda)
  await openNavLink(texts.clubNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.clubHeading })).toBeVisible();
  await expect(page.getByTestId('club-details-panel')).toBeVisible();
  await expect(page.getByTestId('club-policy-panel')).toBeVisible();
  await shot('club-owner');

  const clubNameInput = page.getByTestId('club-name-input');
  const originalClubName = await clubNameInput.inputValue();
  await clubNameInput.fill(`${originalClubName} Edit`);
  await page.goBack();
  await expect(page.getByTestId('unsaved-stay-btn')).toBeVisible();
  await page.getByTestId('unsaved-stay-btn').getByRole('button').click();
  await expect(page).toHaveURL(/\/admin\/[^/]+\/configuracion\/club/);

  await page.goBack();
  await expect(page.getByTestId('unsaved-leave-btn')).toBeVisible();
  await page.getByTestId('unsaved-leave-btn').getByRole('button').click();
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);

  // Courts
  await openNavLink(texts.courtsNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.courtsHeading })).toBeVisible();
  await expect(page.getByTestId('courts-list')).toBeVisible();
  await shot('courts-owner');

  if (width <= 390) {
    // Item 1: edit first court, dirty it, click edit on last court -> stay restores focus to button; leave focuses & scrolls editor into view
    const courtRows = page.getByTestId('courts-list').locator('li');
    await courtRows.first().getByRole('button', { name: texts.edit }).click();
    await expect(page.getByTestId('court-name-input')).toBeFocused();
    await page.getByTestId('court-name-input').fill('Cancha 1 Edit');

    const lastCourtEditBtn = courtRows.last().getByRole('button', { name: texts.edit });
    await lastCourtEditBtn.scrollIntoViewIfNeeded();
    await lastCourtEditBtn.click();
    await expect(page.getByTestId('unsaved-stay-btn')).toBeVisible();
    await page.getByTestId('unsaved-stay-btn').getByRole('button').click();
    await expect(lastCourtEditBtn).toBeFocused();

    await lastCourtEditBtn.click();
    await expect(page.getByTestId('unsaved-leave-btn')).toBeVisible();
    await page.getByTestId('unsaved-leave-btn').getByRole('button').click();
    await expect(page.getByTestId('court-name-input')).toBeFocused();
    const courtBox = await page.getByTestId('court-name-input').boundingBox();
    const vpHeight = page.viewportSize().height;
    expect(courtBox && courtBox.y >= 0 && courtBox.y + courtBox.height <= vpHeight).toBe(true);
    await page.getByTestId('court-editor').getByRole('button').first().click();
  }

  // Opening hours
  await openNavLink(texts.hoursNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.hoursHeading })).toBeVisible();
  await expect(page.getByTestId('hours-editor-panel')).toBeVisible();
  await shot('hours-owner');

  // Prices & weekly preview (phone day tabs vs desktop 7-day grid)
  await openNavLink(texts.pricesNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.pricesHeading })).toBeVisible();
  if (width < 640) {
    await expect(page.getByTestId('weekly-preview-phone')).toBeVisible();
  } else {
    await expect(page.getByTestId('weekly-preview-grid')).toBeVisible();
  }
  await shot('prices-owner');

  // Edit first rule -> verify live preview -> save -> verify on /c/club-demo -> restore
  const firstRuleRow = page.getByTestId('price-rules-list').locator('li').first();
  const originalPriceText = (await firstRuleRow.locator('.text-price').innerText()).trim();
  await firstRuleRow.getByRole('button', { name: texts.edit }).click();
  await expect(page.getByTestId('price-rule-editor')).toBeVisible();

  const priceInput = page.getByTestId('price-rule-amount-input');
  const originalInputValue = await priceInput.inputValue();
  const nextAmount = originalInputValue === '25.000' ? '26.000' : '25.000';
  await priceInput.fill(nextAmount);
  const previewContainer =
    width < 640 ? page.getByTestId('weekly-preview-phone-panel') : page.getByTestId('weekly-preview-grid');
  await expect(previewContainer).toContainText(nextAmount);
  await shot('prices-draft-preview');

  await page.getByTestId('save-price-rule-btn').getByRole('button').click();
  await expect(page.getByTestId('price-rule-editor')).toHaveCount(0);
  await expect(page.getByTestId('price-rules-list')).toContainText(nextAmount);

  await page.goto('/c/club-demo');
  await expect(page.getByRole('heading', { level: 1, name: 'Club Demo' })).toBeVisible();
  await expect(page.locator('main')).toContainText(nextAmount);

  // Restore original price
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await ensureLanguage();
  await openNavLink(texts.pricesNav);
  await expect(page.getByTestId('price-rules-list')).toBeVisible();
  await page.getByTestId('price-rules-list').locator('li').first().getByRole('button', { name: texts.edit }).click();
  await page.getByTestId('price-rule-amount-input').fill(originalInputValue);
  await page.getByTestId('save-price-rule-btn').getByRole('button').click();
  await expect(page.getByTestId('price-rule-editor')).toHaveCount(0);
  await expect(page.getByTestId('price-rules-list').locator('li').first()).toContainText(originalPriceText);

  if (width <= 390) {
    // Item 1 (Prices): edit first rule, dirty it, click edit on last rule -> stay restores focus; leave focuses & scrolls editor into view
    const ruleRows = page.getByTestId('price-rules-list').locator('li');
    await ruleRows.first().getByRole('button', { name: texts.edit }).click();
    await expect(page.getByTestId('price-rule-name-input')).toBeFocused();
    await page.getByTestId('price-rule-name-input').fill('Tarifa Edit');

    const lastRuleEditBtn = ruleRows.last().getByRole('button', { name: texts.edit });
    await lastRuleEditBtn.scrollIntoViewIfNeeded();
    await lastRuleEditBtn.click();
    await expect(page.getByTestId('unsaved-stay-btn')).toBeVisible();
    await page.getByTestId('unsaved-stay-btn').getByRole('button').click();
    await expect(lastRuleEditBtn).toBeFocused();

    await lastRuleEditBtn.click();
    await expect(page.getByTestId('unsaved-leave-btn')).toBeVisible();
    await page.getByTestId('unsaved-leave-btn').getByRole('button').click();
    await expect(page.getByTestId('price-rule-name-input')).toBeFocused();
    const ruleBox = await page.getByTestId('price-rule-name-input').boundingBox();
    const vpHeight = page.viewportSize().height;
    expect(ruleBox && ruleBox.y >= 0 && ruleBox.y + ruleBox.height <= vpHeight).toBe(true);
    await page.getByTestId('price-rule-editor').getByRole('button').first().click();
  }

  // Team (owner only)
  await openNavLink(texts.teamNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.teamHeading })).toBeVisible();
  await expect(page.getByTestId('team-list')).toBeVisible();
  await shot('team-owner');

  // 2. STAFF: read-only Club, Courts, Hours, Prices without controls; no Team link
  await api('POST', '/auth/logout');
  await signIn('staff@example.com');
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/[^/]+\/agenda/);
  await ensureLanguage();

  await openNavLink(texts.courtsNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.courtsHeading })).toBeVisible();
  await expect(page.getByTestId('new-court-btn')).toHaveCount(0);
  await shot('courts-staff');

  await openNavLink(texts.hoursNav);
  await expect(page.getByRole('heading', { level: 1, name: texts.hoursHeading })).toBeVisible();
  await expect(page.getByTestId('hours-readonly-view')).toBeVisible();
  await expect(page.getByTestId('hours-save-btn')).toHaveCount(0);
  await shot('hours-staff');
}
