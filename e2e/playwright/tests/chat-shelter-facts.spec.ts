import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * shelter-facts-in-answers, group 6: rules questions, facts and old-count advice on chat cards, the
 * Confirm card, and "is a surge on?". The search and surge answers are supplied by the test, so no
 * shared data is read or changed, and nothing here confirms a hold.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const SEARCH = '/api/v1/queries/beds';
const H = 3600;
const ID = (n: number) => `00000000-0000-4000-8000-00000000002${n}`;

type Row = Record<string, unknown>;
const row = (n: number, name: string, age: number | null, extra: Row = {}): Row => ({
  shelterId: ID(n), shelterName: name, address: '1 Test St, TestCity, NC', phone: '919-555-0100', county: 'Wake',
  availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0 }],
  ...(age == null ? {} : { dataAgeSeconds: age }), dataFreshness: age == null ? 'UNKNOWN' : age >= 8 * H ? 'STALE' : 'FRESH',
  constraints: { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false },
  surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false, ...extra,
});
const RULES = { petsAllowed: true, wheelchairAccessible: true, sobrietyRequired: false, idRequired: true, referralRequired: false, curfewTime: '21:00', maxStayDays: 90, intakeHours: '4 PM to 7 PM <img src=x onerror="window.__hit=1"> {shelter}', documentationRequired: ['Photo ID'] };

async function openChat(page: Page) {
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-sheet')).toBeVisible();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
}
async function say(page: Page, text: string) {
  const before = await page.getByTestId('chat-msg-bot').count();
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).toBeGreaterThan(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}
/** Open the search page with the test's rows, open chat and run one search in it. */
async function searchInChat(page: Page, rows: Row[], surge: unknown[] | 'fail' = []) {
  await page.route(`**${SEARCH}`, (route) => route.fulfill({ json: { results: rows, totalCount: rows.length } }));
  await page.route('**/api/v1/surge-events', (route) =>
    route.request().method() !== 'GET' ? route.fallback() : surge === 'fail' ? route.fulfill({ status: 500, json: { error: 'x' } }) : route.fulfill({ json: surge }));
  await page.goto('/outreach');
  await expect(page.getByTestId('chat-trigger')).toBeVisible();
  await openChat(page);
  await say(page, 'What beds are available for men?');
  await expect(page.getByTestId('chat-result-bed')).toHaveCount(rows.length);
}
const lastBot = (page: Page) => page.getByTestId('chat-msg-bot').last();
async function expectNoAxeViolations(page: Page, label: string) {
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colours fade on a theme change: check the settled state
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[data-testid="chat-sheet"]').analyze();
    expect(results.violations, `${label}, ${scheme}: ${results.violations.map((v) => `[${v.id}] ${v.description} ×${v.nodes.length}`).join('\n')}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test.describe('chat: shelter facts in answers', () => {
  test('cards show curfew and longest stay, and advice beside an old count', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60, { constraints: RULES }), row(2, 'Pine Ridge Mission', 20 * H), row(3, 'Maple House', 30 * 60, { constraints: undefined })]);

    const cards = page.getByTestId('chat-result-bed');
    await expect(cards.nth(0).getByTestId('chat-result-facts')).toHaveText(/^Curfew: 9:00\sPM · Max Stay: 90 days$/);
    await expect(cards.nth(1).getByTestId('chat-result-facts')).toHaveCount(0);
    await expect(cards.nth(1).getByTestId('chat-old-count-advice')).toHaveText('This count is 20 hours old. Check with the shelter before sending anyone.');
    await expect(cards.nth(0).getByTestId('chat-old-count-advice')).toHaveCount(0);
    await expect(page.getByTestId('chat-old-count-advice-all')).toHaveCount(0);
    await expectNoAxeViolations(page, 'cards with facts and advice');
  });

  test('a pets search says what was searched, why each shelter matched, and what could stop someone at the door', async ({ outreachPage: page }) => {
    await searchInChat(page, [
      row(1, 'Oak Commons', 10 * 60, { constraints: { ...RULES, referralRequired: true, documentationRequired: ['Photo ID'] } }),
      row(2, 'Pine Ridge Mission', 10 * 60, { constraints: { petsAllowed: true, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false } }),
      row(3, 'Maple House', 10 * 60, { constraints: undefined }),
    ]);
    const requests: string[] = [];
    await say(page, 'Are there shelters that accept pets?');
    await expect(lastBot(page)).toContainText('Searched: pets allowed.');
    const cards = lastBot(page).getByTestId('chat-result-bed');
    await expect(cards.nth(0).getByTestId('chat-result-tags').getByRole('listitem')).toHaveText(['✓ Pets allowed', 'ID required', 'Referral required']);
    await expect(cards.nth(1).getByTestId('chat-result-tags').getByRole('listitem')).toHaveText(['✓ Pets allowed']);
    await expect(cards.nth(2).getByTestId('chat-result-tags')).toHaveCount(0);

    page.on('request', (r) => { if (r.url().includes('/api/v1/shelters') || r.url().includes('/queries/')) requests.push(r.url()); });
    const toggle = cards.nth(0).getByRole('button', { name: 'Details for Oak Commons' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const details = cards.nth(0).getByTestId('chat-result-details');
    await expect(details).toContainText('No sobriety requirement listed');
    await expect(details).toContainText('Papers required: Photo ID');
    await expect(details).toContainText('<img src=x'); // a shelter's own text is shown as text
    expect(await page.evaluate(() => (window as unknown as { __hit?: number }).__hit)).toBeUndefined();
    await expect(details.getByTestId('chat-result-phone')).toHaveAttribute('href', 'tel:919-555-0100');
    await cards.nth(2).getByTestId('chat-result-details-toggle').click();
    await expect(cards.nth(2).getByTestId('chat-result-details')).toContainText('No rules are listed for this shelter.');
    expect(requests).toEqual([]);
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.getByTestId('chat-sheet').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await expectNoAxeViolations(page, 'tags and open details');
    await toggle.click();
    await expect(details).toHaveCount(0);
  });

  test('a DV result, or one of unknown kind, has no tags, details or phone even if the answer carried them', async ({ dvOutreachPage: page }) => {
    const leaky = { ...RULES, referralRequired: true };
    await searchInChat(page, [row(1, 'Protected', 10 * 60, { dvShelter: true, constraints: leaky }), row(2, 'No Flag', 10 * 60, { dvShelter: undefined, constraints: leaky })]);
    await say(page, 'Are there shelters that accept pets?');
    for (const id of ['chat-result-tags', 'chat-result-details-toggle', 'chat-result-facts', 'chat-result-phone']) await expect(page.getByTestId(id)).toHaveCount(0);
    await expect(page.getByTestId('chat-sheet')).not.toContainText('919-555-0100');
  });

  test('when every count is old the advice is said once above the list', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 3 * 24 * H), row(2, 'Pine Ridge Mission', null)]);
    await expect(page.getByTestId('chat-old-count-advice-all')).toHaveCount(1);
    await expect(page.getByTestId('chat-old-count-advice')).toHaveCount(0);
  });

  test('a rules question is answered from the list: no request but the turn counter', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60, { constraints: RULES }), row(2, 'Pine Ridge Mission', 10 * 60)]);
    const requests: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) requests.push(`${r.method()} ${new URL(r.url()).pathname}`); });

    await say(page, "what's the curfew at the first one");
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'rules');
    await expect(lastBot(page)).toContainText('Oak Commons: curfew is 9:00 PM. That is when guests must be back.');
    await expect(lastBot(page)).toContainText('Rules can change. Check with the shelter.');

    await say(page, 'do they need ID at pine ridge mission');
    await expect(lastBot(page)).toContainText('Pine Ridge Mission: no ID requirement is listed.');

    // several shelters and none named: chat asks which, and the button answers
    await say(page, 'how long can I stay');
    await expect(lastBot(page)).toContainText('Which shelter?');
    await page.getByTestId(`chat-chip-rule-${ID(1)}`).click();
    await expect(lastBot(page)).toContainText('Oak Commons: the longest stay is 90 days.');

    // a name that is not on the list
    await say(page, 'does Harbor House allow pets');
    await expect(lastBot(page)).toContainText('I can answer about shelters in your latest results.');
    await expectNoAxeViolations(page, 'rules replies');

    await page.waitForTimeout(500);
    expect(requests.filter((r) => r !== 'POST /api/v1/metrics/chat-turn')).toEqual([]);
    expect(requests.some((r) => /\/api\/v1\/shelters\//.test(r))).toBe(false);
    expect(requests.length).toBeGreaterThan(0);
  });

  test('text written by a shelter is shown as text', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60, { constraints: RULES })]);
    await say(page, 'what time can they arrive');
    await expect(lastBot(page)).toContainText('intake hours, as listed by the shelter: “4 PM to 7 PM <img src=x onerror="window.__hit=1"> {shelter}”');
    await expect(page.getByTestId('chat-sheet').locator('img[src="x"]')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __hit?: number }).__hit)).toBeUndefined();
  });

  test('Spanish', async ({ outreachPage: page }) => {
    await page.addInitScript(() => localStorage.setItem('fabt_locale', 'es'));
    await page.route(`**${SEARCH}`, (route) => route.fulfill({ json: { results: [row(1, 'Oak Commons', 20 * H, { constraints: RULES })], totalCount: 1 } }));
    await page.goto('/outreach');
    await openChat(page);
    await say(page, '¿Qué camas hay para hombres?');
    await expect(page.getByTestId('chat-old-count-advice')).toContainText('Este conteo tiene 20 horas.');
    await say(page, '¿Se espera que las personas estén sobrias?');
    await expect(lastBot(page)).toContainText('Oak Commons: no figura requisito de sobriedad.');
    await say(page, '¿hay toque de queda?');
    await expect(lastBot(page)).toContainText('Oak Commons: toque de queda:');
  });

  test('the Confirm card of a hold shows the advice for an old count, and Confirm stays available', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 20 * H)]);
    await page.getByTestId('chat-result-hold').click();
    await expect(page.getByTestId('chat-recap')).toContainText('This count is 20 hours old. Check with the shelter before sending anyone.');
    await expect(page.getByTestId('chat-confirm')).toBeEnabled();
    await expectNoAxeViolations(page, 'confirm card with advice');
    await page.getByTestId('chat-recap-cancel').click();
  });

  test('"is tonight a White Flag night?": on, with the reason as text', async ({ outreachPage: page }) => {
    const since = new Date(Date.now() - 3 * H * 1000).toISOString();
    const until = new Date(Date.now() + 9 * H * 1000).toISOString();
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60)], [{ id: ID(9), status: 'ACTIVE', reason: 'White Flag <b>cold</b>', activatedAt: since, scheduledEnd: until }]);
    await say(page, 'is tonight a White Flag night?');
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'whiteFlag');
    await expect(lastBot(page)).toContainText('A surge is on here since');
    await expect(lastBot(page)).toContainText('due to end');
    await expect(lastBot(page)).toContainText('Reason entered by your community: “White Flag <b>cold</b>”');
  });

  test('a surge whose planned end has passed is not on, and none is not "no shelter is open"', async ({ outreachPage: page }) => {
    const ended = new Date(Date.now() - 30 * 1000).toISOString();
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60)], [{ id: ID(9), status: 'ACTIVE', reason: 'Cold', activatedAt: new Date(Date.now() - 9 * H * 1000).toISOString(), scheduledEnd: ended }]);
    await say(page, 'is code blue in effect');
    await expect(lastBot(page)).toContainText('No surge is switched on in this system right now. That does not tell you which shelters are open.');
  });

  test('when the surge cannot be read, chat says it could not check', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60)], 'fail');
    await say(page, 'is a surge on');
    await expect(lastBot(page)).toContainText('I could not check whether a surge is on.');
  });

  test('a DV-flagged result: no rules on its card, and one reply for every rules question', async ({ dvOutreachPage: page }) => {
    // the microphone button is drawn only when the browser has speech recognition
    await page.addInitScript('window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} stop() {} abort() {} };');
    // as if a rule had slipped through: chat must still show and say nothing of it
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60, { constraints: RULES }), row(2, 'Protected Shelter', 20 * H, { dvShelter: true, address: undefined, constraints: { ...RULES, curfewTime: '21:47', maxStayDays: 173 } })]);
    const dvCard = page.getByTestId('chat-result-bed').nth(1);
    await expect(dvCard.getByTestId('chat-result-facts')).toHaveCount(0);
    await expect(dvCard).not.toContainText('21:47');
    // the old-count advice does appear, and does not suggest that a phone call is enough
    await expect(dvCard.getByTestId('chat-old-count-advice')).toHaveText('This count is 20 hours old. Do not send anyone until a screening request is accepted.');

    const replies: string[] = [];
    for (const q of ["what's the curfew at the second one", 'does the second one allow pets', 'how long can someone stay at Protected Shelter']) {
      await say(page, q);
      await expect(lastBot(page)).toHaveAttribute('data-reply', 'rules');
      await expect(lastBot(page).getByTestId('chat-result-screening')).toBeVisible();
      replies.push((await lastBot(page).innerText()).trim());
    }
    expect(new Set(replies).size).toBe(1);
    expect(replies[0]).toContain('Ask during the screening request.');
    expect(replies[0]).not.toMatch(/21:47|9:47|173|pets|curfew/i);
    // the microphone is off while that reply is on screen
    await expect(page.getByTestId('chat-mic')).toBeDisabled();
  });

  test('"Request screening" opens the request form for that shelter, once', async ({ dvOutreachPage: page }) => {
    const sent: Row[] = [];
    await page.route('**/api/v1/dv-referrals', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      sent.push(route.request().postDataJSON() as Row);
      return route.fulfill({ status: 201, json: { id: ID(8), status: 'PENDING' } });
    });
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60), row(2, 'Protected Shelter', 10 * 60, { dvShelter: true, address: undefined })]);
    await say(page, 'does the second one allow pets');
    await lastBot(page).getByTestId('chat-result-screening').click();
    const form = page.getByTestId('referral-modal');
    await expect(form).toBeVisible();
    await expect(form).toBeFocused();
    await expect(page.getByTestId('referral-shelter')).toContainText('Protected Shelter');
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    expect(page.url()).not.toContain(ID(2));
    await page.getByTestId('referral-callback').fill('919-555-0111');
    await page.getByTestId('referral-submit').click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]).toMatchObject({ shelterId: ID(2), populationType: 'SINGLE_ADULT' });
    await page.reload();
    await expect(page.getByTestId('chat-trigger')).toBeVisible();
    await expect(form).toHaveCount(0);
  });

  test('a DV-flagged result with no open bed: says so, and offers no button that leads nowhere', async ({ dvOutreachPage: page }) => {
    const full = [{ populationType: 'SINGLE_ADULT', bedsTotal: 5, bedsOccupied: 5, bedsOnHold: 0, bedsAvailable: 0, acceptingNewGuests: true, overflowBeds: 0 }];
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60), row(2, 'Protected Shelter', 10 * 60, { dvShelter: true, address: undefined, availability: full })]);
    const card = page.getByTestId('chat-result-bed').nth(1);
    await expect(card.getByTestId('chat-result-screening-none')).toHaveText('No beds are open there now.');
    await expect(card.getByTestId('chat-result-screening')).toHaveCount(0);
    await say(page, 'does the second one allow pets');
    await expect(lastBot(page).getByTestId('chat-result-screening-none')).toBeVisible();
    await expectNoAxeViolations(page, 'DV result with no open bed');
  });

  test('a DV-flagged result with no counts at all is not called full', async ({ dvOutreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60), row(2, 'Protected Shelter', null, { dvShelter: true, address: undefined, availability: [] })]);
    const card = page.getByTestId('chat-result-bed').nth(1);
    await expect(card).toContainText('No bed counts listed');
    await expect(card.getByTestId('chat-result-screening-none')).toContainText('No bed counts are listed there');
    await expect(card).not.toContainText('No beds');
  });

  test('"Request screening" while offline says a connection is needed, whatever the page shows', async ({ dvOutreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60), row(2, 'Protected Shelter', 10 * 60, { dvShelter: true, address: undefined })]);
    await page.getByTestId('chat-result-bed').nth(1).getByTestId('chat-result-screening').scrollIntoViewIfNeeded();
    await page.context().setOffline(true);
    await page.getByTestId('chat-result-bed').nth(1).getByTestId('chat-result-screening').click();
    await expect(page.getByTestId('referral-modal')).toHaveCount(0);
    await expect(page.locator('[data-testid^="offline-referral-msg-"]')).toBeVisible();
    await page.context().setOffline(false);
  });

  test('closed and opened again, chat no longer answers about the earlier list', async ({ dvOutreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60), row(2, 'Protected Shelter', 10 * 60, { dvShelter: true, address: undefined })]);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    await openChat(page);
    // The earlier messages are cleared just after the sheet opens; wait for the fresh start before counting.
    await expect(page.getByTestId('chat-msg-bot')).toHaveCount(1);
    const replies: string[] = [];
    for (const name of ['Protected Shelter', 'Nowhere Shelter']) {
      await say(page, `does ${name} allow pets`);
      replies.push((await lastBot(page).innerText()).trim());
      await expect(lastBot(page).getByTestId('chat-result-screening')).toHaveCount(0);
    }
    expect(replies[0]).toBe(replies[1]);
  });

  test('a guide dog is not answered with the pets rule', async ({ outreachPage: page }) => {
    await searchInChat(page, [row(1, 'Oak Commons', 10 * 60)]);
    await say(page, 'does Oak Commons allow guide dogs');
    await expect(lastBot(page)).toContainText('Oak Commons: no rule is listed for service or support animals');
    await expect(lastBot(page)).not.toContainText('pets are not listed');
  });
});
