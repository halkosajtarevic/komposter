const { test, expect } = require('@playwright/test');

const PRIVATE_PROFILE = {
  name: 'Max Mustermann',
  street: 'Musterstraße',
  houseNumber: '3',
  postalCode: '4331',
  city: 'Naarn'
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('kompost.mockDelay', '0');
    } catch (error) {
      /* localStorage ist auf about:blank nicht verfügbar */
    }
  });
});

async function fillProfileFields(page, data) {
  for (const [field, value] of Object.entries(data)) {
    const input = page.locator(`[data-profile-field="${field}"]`);
    await input.fill(value);
  }
}

async function loginDemo(page, { expectOnboarding = true } = {}) {
  await page.goto('/');
  await expect(page.locator('.login-card')).toBeVisible();
  await page.locator('[data-action="demo-login"]').click();
  if (expectOnboarding) await expect(page.locator('#onboardingProfileForm')).toBeVisible();
}

async function onboardPrivate(page, data = PRIVATE_PROFILE) {
  await fillProfileFields(page, data);
  await page.locator('#onboardingProfileForm button[type="submit"]').click();
  await expect(page.locator('.home-screen')).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText(data.name);
}

async function startWithPrivateProfile(page) {
  await loginDemo(page);
  await onboardPrivate(page);
}

async function openTab(page, tab) {
  await page.locator(`#tabbar [data-action="nav"][data-tab="${tab}"]`).click();
}

async function openForm(page, formId) {
  await page.locator(`[data-action="open-form"][data-form-id="${formId}"]`).click();
  await expect(page.locator('#deliveryForm')).toBeVisible();
}

async function selectProfileInSheet(page, profileName) {
  const row = page.locator('.sheet .pick-main', { hasText: profileName });
  await row.click();
  await expect(page.locator('.sheet')).toHaveCount(0);
}

async function currentSubmission(page) {
  return page.evaluate(() => {
    const state = window.__kompost.state;
    return state.submissions[state.submissions.length - 1];
  });
}

test('QR-Login, Perg-Formular mit 5-m³-Grenze, Absenden und lokaler Verlauf', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/#t=DEMO2026');
  await expect(page.locator('#onboardingProfileForm')).toBeVisible();
  expect(page.url()).not.toContain('DEMO2026');
  expect(page.url()).not.toContain('#t=');
  await expect(page.locator('#onboardingProfileForm')).toBeVisible();

  await onboardPrivate(page);
  await expect(page.locator('.form-card')).toHaveCount(3);
  await expect(page.locator('.form-card').first()).toContainText('Stadtgemeinde Perg');
  await expect(page.locator('.form-card').nth(1)).toContainText('Marktgemeinde Naarn');
  await expect(page.locator('.form-card').nth(2)).toContainText('Kostenpflichtige Anlieferung');

  await openForm(page, 'perg-frei');
  await expect(page.locator('.form-hero-title')).toHaveText('Stadtgemeinde Perg');
  await expect(page.locator('#deliverySubmit')).toBeDisabled();
  await expect(page.locator('#deliveryHint')).toContainText('Wähle mindestens eine Position aus.');

  const plus = (itemId) => page.locator(`[data-action="qty-inc"][data-item-id="${itemId}"]`);
  const minus = (itemId) => page.locator(`[data-action="qty-dec"][data-item-id="${itemId}"]`);

  await plus('anhaenger-gross-2m3').click();
  await plus('anhaenger-gross-2m3').click();
  await plus('anhaenger-klein-1m3').click();
  await plus('anhaenger-klein-1m3').click();
  await expect(page.locator('#freeTotalValue')).toContainText('6');
  await expect(page.locator('#overLimitNotice')).toBeVisible();
  await expect(page.locator('#deliverySubmit')).toBeDisabled();
  await expect(page.locator('#deliveryHint')).toContainText('Mehr als 5 m³');

  await minus('anhaenger-gross-2m3').click();
  await minus('anhaenger-klein-1m3').click();
  await expect(page.locator('#freeTotalValue')).toContainText('3');
  await expect(page.locator('#overLimitNotice')).toBeHidden();

  await page.locator('.confirm-row .checkbox').click();
  await expect(page.locator('#deliverySubmit')).toBeEnabled();
  await page.locator('#deliverySubmit').click();

  await expect(page.locator('.status-title')).toHaveText('Anlieferung übermittelt');
  await expect(page.locator('.reference-box strong')).toHaveText(/^AN-\d{4}-\d+$/);
  await expect(page.locator('.receipt-title')).toHaveText('Stadtgemeinde Perg');
  await expect(page.locator('.receipt-card')).toContainText('Max Mustermann');
  await expect(page.locator('.receipt-card')).toContainText('Musterstraße 3');
  await expect(page.locator('.receipt-card')).toContainText('1×');
  await expect(page.locator('.receipt-total')).toContainText('3 m³');

  const submission = await currentSubmission(page);
  expect(submission.status).toBe('sent');
  expect(submission.customer).toEqual({
    type: 'private',
    name: 'Max Mustermann',
    address: { street: 'Musterstraße', houseNumber: '3', postalCode: '4331', city: 'Naarn' },
    constructionSite: null
  });
  expect(submission.items.map((item) => [item.itemId, item.quantity, item.unit])).toEqual([
    ['anhaenger-klein-1m3', 1, 'stk'],
    ['anhaenger-gross-2m3', 1, 'stk']
  ]);

  await page.locator('[data-action="detail-back"]').click();
  await expect(page.locator('.history-card')).toHaveCount(1);
  await expect(page.locator('.history-card')).toContainText('Perg · Kostenlos');
  await expect(page.locator('.history-card')).toContainText('Gesendet');
  await expect(page.locator('.history-card')).toContainText('1× Anhänger klein');
  await expect(page.locator('.history-card')).toContainText('1× Anhänger groß');

  // Nach Neustart bleiben Zugang, Profil und Verlauf erhalten.
  await page.reload();
  await expect(page.locator('.home-screen')).toBeVisible();
  await openTab(page, 'history');
  await expect(page.locator('.history-card')).toHaveCount(1);
  await expect(page.locator('.history-card')).toContainText('Perg · Kostenlos');

  expect(pageErrors).toEqual([]);
});

test('Mehrere Profile, Firmenprofil und Umschalten im kostenpflichtigen Formular', async ({ page }) => {
  await startWithPrivateProfile(page);

  // Firmenprofil über den Profil-Umschalter anlegen.
  await page.locator('.profile-chip').click();
  await expect(page.locator('.sheet')).toBeVisible();
  await page.locator('.sheet [data-action="add-profile"]').click();
  await page.locator('.sheet [data-action="set-profile-type"][data-type="company"]').click();
  await expect(page.locator('.sheet #profileEditorForm')).toBeVisible();
  await fillProfileFields(page, {
    companyName: 'Mustermann GmbH',
    contactName: 'Max Mustermann',
    vatId: 'atu12345678',
    street: 'Musterstraße',
    houseNumber: '3',
    postalCode: '4331',
    city: 'Naarn'
  });
  await page.locator('#profileEditorForm button[type="submit"]').click();
  await expect(page.locator('.sheet')).toHaveCount(0);
  await expect(page.locator('.profile-chip')).toContainText('Mustermann GmbH');
  await expect(page.locator('.profile-chip')).toContainText('Firma');

  // Kostenpflichtiges Formular als Firma beginnen.
  await openForm(page, 'kostenpflichtig');
  await expect(page.locator('.context-card')).toContainText('Anlieferung für Firma');
  await expect(page.locator('.context-card')).toContainText('Mustermann GmbH');
  await page.locator('[data-paid-field="fineM3"]').fill('2,55');
  await expect(page.locator('[data-paid-field="fineM3"]')).toHaveValue('2,55');
  await page.locator('[data-paid-field="coarseM3"]').fill('1,2');
  await page.locator('[data-paid-field="rootsStk"]').fill('3');
  await page.locator('#constructionSite').fill('Musterstraße 12, 4320 Perg');
  await page.locator('.confirm-row .checkbox').click();
  await expect(page.locator('#deliverySubmit')).toBeEnabled();

  // Im Formular auf Privat wechseln: Mengen bleiben, Bestätigung wird zurückgesetzt.
  await page.locator('.context-switch').click();
  await expect(page.locator('.sheet')).toBeVisible();
  await selectProfileInSheet(page, 'Max Mustermann');
  await expect(page.locator('.context-card')).toContainText('Anlieferung für Privat');
  await expect(page.locator('[data-paid-field="fineM3"]')).toHaveValue('2,55');
  await expect(page.locator('#constructionSite')).toHaveValue('Musterstraße 12, 4320 Perg');
  await expect(page.locator('[data-change="confirm"]')).not.toBeChecked();
  await expect(page.locator('#deliverySubmit')).toBeDisabled();
  await expect(page.locator('#deliveryHint')).toContainText('Bestätige die Mengenangabe.');

  // Wieder auf Firma wechseln und absenden.
  await page.locator('.context-switch').click();
  await selectProfileInSheet(page, 'Mustermann GmbH');
  await expect(page.locator('.context-card')).toContainText('Anlieferung für Firma');
  await expect(page.locator('[data-change="confirm"]')).not.toBeChecked();
  await page.locator('.confirm-row .checkbox').click();
  await expect(page.locator('#deliverySubmit')).toBeEnabled();
  await page.locator('#deliverySubmit').click();

  await expect(page.locator('.status-title')).toHaveText('Anlieferung übermittelt');
  await expect(page.locator('.receipt-card')).toContainText('Mustermann GmbH');
  await expect(page.locator('.receipt-card')).toContainText('Max Mustermann');
  await expect(page.locator('.receipt-card')).toContainText('UID ATU12345678');
  await expect(page.locator('.receipt-card')).toContainText('Musterstraße 12, 4320 Perg');
  await expect(page.locator('.receipt-card')).toContainText('2,55 m³');
  await expect(page.locator('.receipt-card')).toContainText('1,2 m³');
  await expect(page.locator('.receipt-card')).toContainText('3 Stk.');

  const submission = await currentSubmission(page);
  expect(submission.profileType).toBe('company');
  expect(submission.customer).toEqual({
    type: 'company',
    companyName: 'Mustermann GmbH',
    contactName: 'Max Mustermann',
    vatId: 'ATU12345678',
    address: { street: 'Musterstraße', houseNumber: '3', postalCode: '4331', city: 'Naarn' },
    constructionSite: 'Musterstraße 12, 4320 Perg'
  });
  expect(submission.items).toEqual([
    expect.objectContaining({ itemId: 'feines-material', quantity: 2.55, unit: 'm3' }),
    expect.objectContaining({ itemId: 'grobes-material', quantity: 1.2, unit: 'm3' }),
    expect.objectContaining({ itemId: 'wurzelstoeke', quantity: 3, unit: 'stk' })
  ]);

  // Beide Profile werden im Verlauf und unter „Meine Daten“ angeboten.
  await page.locator('[data-action="detail-back"]').click();
  await expect(page.locator('.history-card')).toContainText('Kostenpflichtig');
  await expect(page.locator('.history-card')).toContainText('Mustermann GmbH');
  await openTab(page, 'profile');
  await expect(page.locator('.data-profile')).toHaveCount(2);
  await expect(page.locator('.data-profile.is-active')).toContainText('Mustermann GmbH');

  // Auf der Startseite zurück auf Privat wechseln.
  await openTab(page, 'home');
  await page.locator('.profile-chip').click();
  await selectProfileInSheet(page, 'Max Mustermann');
  await expect(page.locator('.profile-chip')).toContainText('Max Mustermann');
  await expect(page.locator('.profile-chip')).toContainText('Privat');
});

test('Offline-Warteschlange bleibt nach Neustart erhalten und sendet automatisch', async ({ page }) => {
  await startWithPrivateProfile(page);

  await openTab(page, 'profile');
  const offlineSwitch = page.locator('[data-change="mock-offline"]');
  await offlineSwitch.click({ force: true });
  await expect(offlineSwitch).toBeChecked();
  await openTab(page, 'home');
  await expect(page.locator('.notice--info')).toContainText('Du bist offline.');

  await openForm(page, 'naarn-frei');
  await expect(page.locator('.item-card')).toHaveCount(5);
  await page.locator('[data-action="qty-inc"][data-item-id="kuebel-20l"]').click();
  await page.locator('[data-action="qty-inc"][data-item-id="maurettrog-01m3"]').click();
  await page.locator('[data-action="qty-inc"][data-item-id="gartensack-025m3"]').click();
  await page.locator('.confirm-row .checkbox').click();
  await page.locator('#deliverySubmit').click();

  await expect(page.locator('.status-title')).toHaveText('Wartet auf Übertragung');
  await expect(page.locator('.status-hero')).toContainText('Offline gespeichert');
  await expect(page.locator('.status-hero')).toContainText('Keine Verbindung.');
  await expect(page.locator('.reference-box')).toHaveCount(0);
  let submission = await currentSubmission(page);
  expect(submission.status).toBe('pending');
  expect(submission.reference).toBeNull();

  // Offline neu laden: Zugang, Profil, Warteschlange und Verlauf bleiben nutzbar.
  await page.reload();
  await expect(page.locator('.home-screen')).toBeVisible();
  await expect(page.locator('.notice--info')).toContainText('Du bist offline.');
  await expect(page.locator('.notice--info')).toContainText('1 Anlieferung wartet');
  await openTab(page, 'history');
  await expect(page.locator('.history-card')).toContainText('Wartend');
  await expect(page.locator('.tab-badge')).toHaveText('1');

  await openTab(page, 'profile');
  const offlineSwitchAgain = page.locator('[data-change="mock-offline"]');
  await expect(offlineSwitchAgain).toBeChecked();
  await offlineSwitchAgain.click({ force: true });
  await expect(offlineSwitchAgain).not.toBeChecked();

  await page.waitForFunction(() => {
    const state = window.__kompost.state;
    return state.submissions.length === 1 && state.submissions[0].status === 'sent';
  });

  submission = await currentSubmission(page);
  expect(submission.reference).toMatch(/^AN-\d{4}-\d+$/);
  expect(submission.receivedAt).toBeTruthy();
  await expect(page.locator('.tab-badge')).toHaveCount(0);

  await openTab(page, 'history');
  await expect(page.locator('.history-card')).toContainText('Naarn · Kostenlos');
  await expect(page.locator('.history-card')).toContainText('Gesendet');
  await expect(page.locator('.history-card')).toContainText('1× Kübel');
  await page.locator('.history-card').click();
  await expect(page.locator('.status-title')).toHaveText('Anlieferung übermittelt');
  await expect(page.locator('.reference-box strong')).toHaveText(submission.reference);
  await expect(page.locator('.receipt-total')).toContainText('0,37 m³');
});

test('Token-Rotation: abgelaufener Zugang, Warteschlange bleibt, neuer Code sendet weiter', async ({ page }) => {
  await startWithPrivateProfile(page);

  // Offline eine Anlieferung in die Warteschlange legen.
  await openTab(page, 'profile');
  await page.locator('[data-change="mock-offline"]').click({ force: true });
  await openTab(page, 'home');
  await openForm(page, 'perg-frei');
  await page.locator('[data-action="qty-inc"][data-item-id="gartensack-025m3"]').click();
  await page.locator('.confirm-row .checkbox').click();
  await page.locator('#deliverySubmit').click();
  await expect(page.locator('.status-title')).toHaveText('Wartet auf Übertragung');
  const pendingId = (await currentSubmission(page)).id;

  // Zurück zu „Meine Daten“ und dort den Token rotieren, solange offline.
  await page.locator('[data-action="detail-back"]').click();
  await openTab(page, 'profile');
  await page.locator('[data-action="mock-rotate"]').click();
  const rotatedToken = await page.locator('.mock-token-row code').innerText();
  expect(rotatedToken).not.toBe('DEMO2026');
  await expect(page.locator('.mock-token-row code')).toHaveText(rotatedToken);

  // Wieder online: Der alte Token fällt beim Session-Check auf 401, die App zeigt den Ablauf-Hinweis.
  const offlineSwitch = page.locator('[data-change="mock-offline"]');
  await offlineSwitch.click({ force: true });
  await expect(page.locator('.login-card')).toBeVisible();
  await expect(page.locator('.login-title')).toHaveText('Bitte QR-Code erneut scannen.');
  await expect(page.locator('.login-copy')).toContainText('Deine Profile, Entwürfe und wartenden Anlieferungen bleiben gespeichert.');
  const stateAfterExpiry = await page.evaluate(() => {
    const state = window.__kompost.state;
    return {
      access: state.access,
      profiles: state.profiles.length,
      submissions: state.submissions.map((sub) => ({ id: sub.id, status: sub.status }))
    };
  });
  expect(stateAfterExpiry.access).toBeNull();
  expect(stateAfterExpiry.profiles).toBe(1);
  expect(stateAfterExpiry.submissions).toEqual([{ id: pendingId, status: 'pending' }]);

  // Ein falscher Code wird abgelehnt.
  await page.locator('#tokenInput').fill('FALSCHERCODE');
  await page.locator('#loginForm button[type="submit"]').click();
  await expect(page.locator('.form-message--error')).toContainText('ungültig oder abgelaufen');

  // Der neue Demo-Code funktioniert; die wartende Anlieferung wird automatisch nachgesendet.
  await page.locator('[data-action="demo-login"]').click();
  await expect(page.locator('.home-screen')).toBeVisible();
  expect((await page.locator('.demo-note code').count()) || 0).toBe(0);
  await page.waitForFunction((id) => {
    const state = window.__kompost.state;
    return state.submissions.some((sub) => sub.id === id && sub.status === 'sent');
  }, pendingId);

  const sent = await page.evaluate((id) => window.__kompost.state.submissions.find((sub) => sub.id === id), pendingId);
  expect(sent.status).toBe('sent');
  expect(sent.reference).toMatch(/^AN-\d{4}-\d+$/);
  await openTab(page, 'history');
  await expect(page.locator('.history-card')).toHaveCount(1);
  await expect(page.locator('.history-card')).toContainText('Gesendet');
 });

test('Abgelehnte Sendung: Fehlerzustand bearbeiten und erfolgreich erneut senden', async ({ page }) => {
  await startWithPrivateProfile(page);

  await openTab(page, 'profile');
  await page.locator('[data-change="mock-reject"]').click({ force: true });
  await expect(page.locator('[data-change="mock-reject"]')).toBeChecked();
  await openTab(page, 'home');

  await openForm(page, 'kostenpflichtig');
  await page.locator('[data-paid-field="fineM3"]').fill('1,5');
  await page.locator('#constructionSite').fill('Baustelle Nord');
  await page.locator('.confirm-row .checkbox').click();
  await page.locator('#deliverySubmit').click();

  await expect(page.locator('.status-title')).toHaveText('Übertragung fehlgeschlagen');
  await expect(page.locator('.status-hero')).toContainText('Mock: Die Anlieferung wurde vom Server abgelehnt.');
  await expect(page.locator('[data-action="edit-failed"]')).toBeVisible();
  let submission = await currentSubmission(page);
  expect(submission.status).toBe('failed');
  expect(submission.reference).toBeNull();

  await page.locator('[data-action="detail-back"]').click();
  await expect(page.locator('.history-card')).toContainText('Fehler');
  await expect(page.locator('.tab-badge')).toHaveText('1');

  // Fehlgeschlagenen Eintrag öffnen, korrigieren und neu senden.
  await page.locator('.history-card').click();
  await page.locator('[data-action="edit-failed"]').click();
  await expect(page.locator('#deliveryForm')).toBeVisible();
  await expect(page.locator('[data-paid-field="fineM3"]')).toHaveValue('1,5');
  await expect(page.locator('#constructionSite')).toHaveValue('Baustelle Nord');
  await expect(page.locator('[data-change="confirm"]')).not.toBeChecked();
  await page.locator('[data-paid-field="fineM3"]').fill('2,25');
  await page.locator('.confirm-row .checkbox').click();
  await expect(page.locator('#deliverySubmit')).toBeEnabled();
  await page.locator('#deliverySubmit').click();

  await expect(page.locator('.status-title')).toHaveText('Anlieferung übermittelt');
  await expect(page.locator('.receipt-card')).toContainText('2,25 m³');
  await expect(page.locator('.receipt-card')).toContainText('Baustelle Nord');
  submission = await currentSubmission(page);
  expect(submission.status).toBe('sent');
  expect(submission.reference).toMatch(/^AN-\d{4}-\d+$/);
  expect(submission.items[0].quantity).toBe(2.25);

  await page.locator('[data-action="detail-back"]').click();
  await expect(page.locator('.history-card')).toHaveCount(1);
  await expect(page.locator('.history-card')).toContainText('Gesendet');
  await expect(page.locator('.tab-badge')).toHaveCount(0);
});

test('Ungültiger QR-Token, Zugang entfernen und erneutes Anmelden mit erhaltenen Daten', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/?t=UNGÜLTIG');
  await expect(page.locator('.login-card')).toBeVisible();
  await expect(page.locator('.login-title')).toHaveText('Bitte QR-Code erneut scannen.');
  await expect(page.locator('.form-message--error')).toContainText('ungültig oder abgelaufen');
  expect(page.url()).not.toContain('UNG');
  expect(page.url()).not.toContain('t=');
  expect(await page.evaluate(() => window.__kompost.state.access)).toBeNull();

  // Mit gültigem Demo-Code anmelden und Profil anlegen.
  await page.locator('[data-action="demo-login"]').click();
  await expect(page.locator('#onboardingProfileForm')).toBeVisible();
  await onboardPrivate(page);

  // Zugang entfernen: Login erscheint, lokale Daten bleiben.
  await openTab(page, 'profile');
  await page.locator('[data-action="logout"]').click();
  await expect(page.locator('.sheet')).toBeVisible();
  await page.locator('[data-action="confirm-accept"]').click();
  await expect(page.locator('.login-card')).toBeVisible();
  await expect(page.locator('.login-title')).toHaveText('Anlieferung in einer Minute erfasst.');
  expect(await page.evaluate(() => window.__kompost.state.profiles.length)).toBe(1);

  // Erneut anmelden: Profil ist noch da, kein Onboarding nötig.
  await page.locator('[data-action="demo-login"]').click();
  await expect(page.locator('.home-screen')).toBeVisible();
  await expect(page.locator('.profile-chip')).toContainText('Max Mustermann');
  expect(pageErrors).toEqual([]);
});
