import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * "near ..." in chat (OpenSpec location-and-map L4, L5, L6). Only the place is sent, never the sentence.
 * The device is asked only on a press of the button, its position is rounded, and nothing is kept.
 */
const SEARCH = '/api/v1/queries/beds';
const PLACES = '/api/v1/queries/places';

async function openChat(page: Page) {
  const own = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(SEARCH));
  await page.goto('/outreach');
  await own;
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
}
async function say(page: Page, text: string) {
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
}
function watch(page: Page) {
  const sent: Array<{ url: string; body: string }> = [];
  page.on('request', (r) => { if (r.url().includes('/api/v1/')) sent.push({ url: r.url(), body: r.postData() ?? '' }); });
  return sent;
}
const miles = async (page: Page) => (await page.getByTestId('chat-result-distance').allTextContents()).filter((x) => / mi$/.test(x)).map((x) => parseFloat(x));

test.describe('Chat: search from a place', () => {
  test.afterEach(async ({ outreachPage: page }) => { await page.context().clearPermissions(); });

  test('a ZIP code: only the place is sent, and the nearest shelters come first', async ({ outreachPage: page }) => {
    await openChat(page);
    const sent = watch(page);
    const answer = page.waitForResponse((r) => r.url().endsWith(SEARCH) && (r.request().postData() ?? '').includes('"location"'));
    await say(page, 'beds for a single adult near 27601, his name is Quillon');
    await expect(page.getByTestId('chat-note-near')).toContainText('Nearest to 27601');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible();

    expect(sent.filter((r) => r.url.endsWith(PLACES)).map((r) => JSON.parse(r.body))).toEqual([{ q: '27601' }]);
    const search = JSON.parse(sent.find((r) => r.url.endsWith(SEARCH))!.body);
    expect(Object.keys(search.location).sort()).toEqual(['latitude', 'longitude']);
    expect(JSON.stringify(sent)).not.toContain('Quillon');
    // shelters with an open bed come first, nearest first; those without follow, nearest first (shelter-match-rules D13)
    type Row = { distanceMiles: number | null; availability: Array<{ populationType: string; bedsAvailable: number; overflowBeds: number }> };
    const rows = ((await (await answer).json()) as { results: Row[] }).results;
    const open = rows.filter((r) => r.availability.some((a) => a.populationType === 'SINGLE_ADULT' && a.bedsAvailable > 0));
    const far = open.flatMap((r) => (r.distanceMiles == null ? [] : [r.distanceMiles]));
    expect(far.length).toBeGreaterThan(1);
    expect(far).toEqual([...far].sort((a, b) => a - b));
    // the cards keep the server's order
    const shown = await miles(page);
    expect(shown).toEqual(rows.flatMap((r) => (r.distanceMiles == null ? [] : [r.distanceMiles])).slice(0, shown.length));

    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href);
    expect(kept).not.toMatch(/27601|"latitude"/);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('[data-testid="chat-sheet"]').analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });

  test('a place nobody knows: the list still comes, and chat says it is not in order', async ({ outreachPage: page }) => {
    await openChat(page);
    await say(page, 'shelters near Zzyzxville');
    await expect(page.getByTestId('chat-note-text')).toContainText('No place matches that');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible();
    await expect(page.getByTestId('chat-result-distance')).toHaveCount(0);
  });

  test('near me: the device is asked only on the press, and the rounded position is sent', async ({ outreachPage: page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __geoCalls: number };
      w.__geoCalls = 0;
      const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => { w.__geoCalls++; return real(...args); };
    });
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ latitude: 35.780447, longitude: -78.639123 });
    await openChat(page);
    const sent = watch(page);
    const calls = () => page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls);
    await say(page, 'Find shelters near me');
    await expect(page.getByTestId('chat-chip-useLocation')).toBeVisible();
    expect(await calls()).toBe(0);
    expect(sent.filter((r) => r.url.endsWith(SEARCH))).toEqual([]);

    await page.getByTestId('chat-chip-useLocation').click();
    await expect(page.getByTestId('chat-note-near')).toContainText(/Nearest to where you were at \d/);
    expect(await calls()).toBe(1);
    expect(JSON.parse(sent.find((r) => r.url.endsWith(SEARCH))!.body).location).toEqual({ latitude: 35.78, longitude: -78.639 });
    expect((await miles(page)).length).toBeGreaterThan(0);
  });

  test('near me refused: the search runs and says why it is not in order', async ({ outreachPage: page }) => {
    await page.context().clearPermissions();
    await openChat(page);
    await say(page, 'refugios cerca de mí');
    await page.getByTestId('chat-chip-useLocation').click();
    await expect(page.getByTestId('chat-note-text')).toContainText('Location is not available');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible();
  });

  test('a shelter name after "near" is not looked up', async ({ outreachPage: page }) => {
    await openChat(page);
    const sent = watch(page);
    await say(page, 'beds near Harbor House');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible();
    expect(sent.filter((r) => r.url.endsWith(PLACES))).toEqual([]);
    expect(JSON.stringify(sent)).not.toMatch(/Harbor/i);
  });

  test('a DV shelter on the list never shows a distance', async ({ dvOutreachPage: page }) => {
    await openChat(page);
    const answer = page.waitForResponse((r) => r.url().endsWith(SEARCH) && (r.request().postData() ?? '').includes('"location"'));
    await say(page, 'shelters near 27601');
    const rows = ((await (await answer).json()) as { results: Array<{ shelterName: string; dvShelter: boolean; distanceMiles: number | null }> }).results;
    const dv = rows.filter((r) => r.dvShelter);
    expect(dv.length).toBeGreaterThan(0);
    expect(dv.every((r) => r.distanceMiles == null)).toBe(true);
    const all = page.getByTestId('chat-results-show-all');
    if (await all.count()) await all.click();
    for (const r of dv) {
      const card = page.getByTestId('chat-result-bed').filter({ hasText: r.shelterName }).first();
      await expect(card.getByTestId('chat-result-distance')).toHaveText('Distance not shown');
    }
  });
});
