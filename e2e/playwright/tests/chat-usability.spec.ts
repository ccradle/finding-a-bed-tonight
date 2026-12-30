import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';
import { newIsolatedUserPage } from '../helpers/test-users';

/**
 * chat-usability-fixes (#257): each test names the finding (U1 to U13) it covers.
 * U14, holds at DV shelters, is in chat-dv-attack.spec.ts. Searches and holds are
 * stubbed where the test needs known results, so nothing depends on seed counts.
 */
async function openChat(page: Page, path: string) {
  await page.goto(path);
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot')).toHaveCount(1);
}
async function settled(page: Page, act: () => Promise<void>) {
  const before = await page.getByTestId('chat-msg-bot').count();
  await act();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).toBeGreaterThan(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}
const say = (page: Page, text: string) => settled(page, async () => {
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
});
const lastReply = (page: Page) => page.getByTestId('chat-msg-bot').last();

async function axe(page: Page, label: string) {
  // the sheet fades in: until it is opaque, colours are blended and contrast reads too low
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('[data-testid="chat-sheet"]').analyze();
  expect(r.violations.map((v) => `${label}: ${v.id} ×${v.nodes.length}`)).toEqual([]);
}

const DAY = 24 * 3600;
const bed = (n: number, name: string, population: string, age = 60) => ({
  shelterId: `00000000-0000-0000-0000-0000000000${String(n).padStart(2, '0')}`, shelterName: name, address: '', phone: '', dataAgeSeconds: age, dataFreshness: 'x',
  distanceMiles: null, dvShelter: false, requiresVerificationCall: false, shelterType: null, county: null,
  availability: [{ populationType: population, bedsAvailable: 3, overflowBeds: 0, bedsTotal: 10, bedsOnHold: 0 }],
});
async function stubSearch(page: Page, all: ReturnType<typeof bed>[]) {
  await page.route('**/api/v1/queries/beds', (route) => {
    const { populationType: p } = (route.request().postDataJSON() ?? {}) as { populationType?: string };
    const results = all.filter((b) => !p || b.availability[0].populationType === p);
    return route.fulfill({ json: { results, totalCount: results.length } });
  });
}

test.describe('chat usability', () => {
  test('U1: Hold on an earlier list holds the shelter on that card', async ({ outreachPage: page }) => {
    const bodies: unknown[] = [];
    await stubSearch(page, [bed(1, 'Downtown Station', 'SINGLE_ADULT'), bed(2, 'New Start', 'FAMILY_WITH_CHILDREN')]);
    await page.route('**/api/v1/reservations', (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      bodies.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { id: 'x' } });
    });
    await openChat(page, '/outreach');
    await say(page, 'find beds');
    await say(page, 'find beds for a family');
    await settled(page, () => page.getByTestId('chat-results-beds').first().getByTestId('chat-result-hold').first().click());
    await expect(page.getByTestId('chat-recap')).toContainText(/Downtown Station[\s\S]*Single adult/);
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(bodies).toEqual([{ shelterId: bed(1, '', '').shelterId, populationType: 'SINGLE_ADULT' }]);
  });

  test('U2, U10: the Unmet demand button answers in plain words', async ({ coordinatorPage: page }) => {
    await openChat(page, '/coordinator');
    await settled(page, () => page.getByTestId('chat-chip-intent-unmet_demand').click());
    await expect(page.getByTestId('chat-results-demand')).toBeVisible();
    await expect(lastReply(page)).toContainText(/searches found no open bed \(the last 7 nights\)\. This counts searches, not people/);
  });

  test('U3: a coordinator with several shelters sees the real number before Confirm', async ({ dvCoordinatorPage: page }) => {
    const patches: Array<{ bedsOccupied: number }> = [];
    await page.route('**/api/v1/shelters/*/availability', (route) => { patches.push(route.request().postDataJSON() as { bedsOccupied: number }); return route.fulfill({ json: {} }); });
    await openChat(page, '/coordinator');
    await expect.poll(async () => {
      await say(page, 'two more arrived, families');
      return page.locator('[data-testid^="chat-chip-slot-shelter-"]').count();
    }, { timeout: 15_000 }).toBeGreaterThan(1);
    // one of the shelters this coordinator is assigned to. The test used to pick one they are not assigned to,
    // which the chat offered by mistake and the stubbed save hid (#357).
    await expect(page.getByTestId('chat-chips').getByRole('button', { name: 'Crabtree Valley Family Haven' })).toHaveCount(0);
    await page.getByTestId('chat-chips').getByRole('button', { name: 'Safe Haven DV Shelter' }).click();
    await expect(page.getByTestId('chat-recap')).toContainText(/occupied becomes \d+/);
    const shown = Number((await page.getByTestId('chat-recap').innerText()).match(/becomes (\d+)/)![1]);
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(patches.map((p) => p.bedsOccupied)).toEqual([shown]);
  });

  test('U3: when the counts cannot be loaded there is no Confirm', async ({ dvCoordinatorPage: page }) => {
    await openChat(page, '/coordinator');
    await expect.poll(async () => {
      await say(page, 'two more arrived, families');
      return page.locator('[data-testid^="chat-chip-slot-shelter-"]').count();
    }, { timeout: 15_000 }).toBeGreaterThan(1);
    await page.route(/\/api\/v1\/shelters\/[0-9a-f-]{36}$/, (route) => route.fulfill({ status: 500, json: { status: 500, error: 'x', message: 'x' } }));
    await page.locator('[data-testid^="chat-chip-slot-shelter-"]').first().click();
    await expect(lastReply(page)).toContainText(/could not be loaded, so nothing was changed/);
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    await axe(page, 'counts not loaded');
  });

  test('U4: a CoC admin can hold from a card and release from My holds', async ({ coordinatorPage: page }) => {
    let held = false; let released = 0;
    const mine = { id: 'r1', shelterId: bed(1, '', '').shelterId, shelterName: 'Downtown Station', populationType: 'SINGLE_ADULT', status: 'HELD', expiresAt: new Date(Date.now() + 3600_000).toISOString() };
    await stubSearch(page, [bed(1, 'Downtown Station', 'SINGLE_ADULT')]);
    await page.route(/\/api\/v1\/reservations(\?.*)?$/, (route) => {
      if (route.request().method() === 'POST') { held = true; return route.fulfill({ status: 201, json: mine }); }
      return route.fulfill({ json: held ? [mine] : [] });
    });
    await page.route('**/api/v1/reservations/r1/cancel', (route) => { held = false; released += 1; return route.fulfill({ json: mine }); });
    await openChat(page, '/coordinator');
    await say(page, 'find beds');
    await settled(page, () => page.getByTestId('chat-result-hold').click());
    await settled(page, () => page.getByTestId('chat-confirm').click());
    await expect(lastReply(page)).toContainText('Bed held at Downtown Station');
    await settled(page, () => page.getByTestId('chat-chip-intent-my_holds').click());
    await settled(page, () => page.getByTestId('chat-result-release').click());
    await settled(page, () => page.getByTestId('chat-confirm').click());
    await expect(lastReply(page)).toContainText('Hold at Downtown Station released');
    expect(released).toBe(1);
  });

  test('U8: a CoC admin reaches Bed Maintenance by button and by "show all holds"', async ({ coordinatorPage: page }) => {
    for (const how of ['button', 'phrase']) {
      await openChat(page, '/coordinator');
      if (how === 'button') await page.getByTestId('chat-chip-intent-bed_maintenance').click();
      else { await page.getByTestId('chat-input').fill('show all holds'); await page.getByTestId('chat-send').click(); }
      await expect(page, how).toHaveURL(/\/bed-maintenance$/);
      await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    }
  });

  test('U5, U7: cards show the age of the count, and every match can be reached', async ({ outreachPage: page }) => {
    await stubSearch(page, Array.from({ length: 13 }, (_, i) => bed(i + 1, `Shelter ${i + 1}`, 'SINGLE_ADULT', i === 0 ? 17 * DAY : 60)));
    await openChat(page, '/outreach');
    await say(page, 'find beds');
    const cards = page.getByTestId('chat-result-bed');
    // ages over 48 hours are given in days, and an old count carries the advice in words (shelter-facts-in-answers D2, D5)
    await expect(cards.first()).toContainText(/Stale.*Updated 17 days ago/);
    await expect(cards.first().getByTestId('chat-old-count-advice')).toHaveText('This count is 17 days old. Check with the shelter before sending anyone.');
    await expect(cards).toHaveCount(8);
    await expect(page.getByTestId('chat-results-shown')).toHaveText('Showing 8 of 13');
    await page.getByTestId('chat-results-show-all').click();
    await expect(cards).toHaveCount(13);
    await expect(cards.nth(8)).toBeFocused();
    await expect(page.getByTestId('chat-results-shown')).toHaveCount(0);
    await axe(page, 'all results');
    await say(page, 'hold number 12 for a single adult');
    await expect(page.getByTestId('chat-recap')).toContainText('Shelter 12');
  });

  test('U6, U11, U12, U13: suggestions work, and no reply is a dead end', async ({ outreachPage: page }) => {
    await page.route(/\/api\/v1\/reservations(\?.*)?$/, (route) => route.fulfill({ json: [] }));
    await stubSearch(page, [bed(1, 'Downtown Station', 'SINGLE_ADULT')]);
    await openChat(page, '/outreach');
    const hint = (await page.getByTestId('chat-input').getAttribute('placeholder'))!.replace(/^[^:]*:\s*/, '');
    await say(page, hint);
    await expect(lastReply(page)).toContainText('No beds match right now');
    await axe(page, 'no matches');
    await settled(page, () => page.getByTestId('chat-chip-search-without-population').click());
    await expect(page.getByTestId('chat-result-bed')).toHaveCount(1);
    await settled(page, () => page.getByTestId('chat-chip-intent-release_hold').click());
    await expect(lastReply(page)).toContainText('You have no active holds');
    await say(page, 'thanks');
    await expect(lastReply(page)).toContainText('You are welcome');
  });

  test('a 320 px phone in Spanish: cards, no-match choices and the card row fit without sideways scrolling', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await stubSearch(page, Array.from({ length: 9 }, (_, i) => bed(i + 1, `Refugio con un nombre bastante largo ${i + 1}`, 'SINGLE_ADULT', 17 * DAY)));
    await page.goto('/outreach');
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await openChat(page, '/outreach');
    for (const text of ['buscar camas', 'camas para una familia']) {
      await say(page, text);
      const over = await page.getByTestId('chat-sheet').evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length);
      expect(over, text).toBe(0);
      for (const b of await page.getByTestId('chat-chips').getByRole('button').all()) {
        const box = (await b.boundingBox())!;
        expect(box.x >= 0 && box.x + box.width <= 320, `${text}: ${await b.innerText()}`).toBe(true);
      }
    }
  });
});

test('a hold whose guest has arrived is not listed as active', async ({ browser, baseURL }) => {
  const { page, user, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COC_ADMIN'], label: 'chatholds' });
  const call = (method: string, path: string, data?: unknown) =>
    page.request.fetch(`${baseURL}/api/v1${path}`, { method, data, headers: { Authorization: `Bearer ${user.accessToken}` } });
  const created = await call('POST', '/shelters', {
    name: `E2E Chat Holds ${Date.now()}`, addressStreet: '1 Hold Way', addressCity: 'Raleigh', addressState: 'NC', addressZip: '27601',
    phone: '919-555-0101', latitude: 35.7796, longitude: -78.6382, dvShelter: false,
    constraints: { sobrietyRequired: false, idRequired: false, referralRequired: false, petsAllowed: true, wheelchairAccessible: true, populationTypesServed: ['SINGLE_ADULT'] },
    capacities: [{ populationType: 'SINGLE_ADULT', bedsTotal: 5 }],
  });
  expect(created.status()).toBe(201);
  const shelterId = (await created.json()).id;
  try {
    const hold = await call('POST', '/reservations', { shelterId, populationType: 'SINGLE_ADULT' });
    expect(hold.status()).toBe(201);
    await openChat(page, '/outreach');
    await say(page, 'show my holds');
    await expect(page.getByTestId('chat-result-hold-row')).toHaveCount(1);

    expect((await call('PATCH', `/reservations/${(await hold.json()).id}/confirm`)).status()).toBe(200);
    await say(page, 'show my holds');
    await expect(lastReply(page)).toContainText(/no active holds/i);
  } finally {
    await call('PATCH', `/shelters/${shelterId}/deactivate`, { reason: 'TEMPORARY_CLOSURE', confirmDv: false });
    await close();
  }
});
