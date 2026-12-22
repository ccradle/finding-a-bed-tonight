import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * chat-capacity-and-surge (#316), tasks 6.3 and 6.4. The user's shelter list is real; the counts read, the
 * surge read and every write are answered here, so nothing depends on seed counts and nothing is changed.
 * `coordinatorPage` signs in the seed CoC admin; `dvCoordinatorPage` signs in a coordinator.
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
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('[data-testid="chat-sheet"]').analyze();
  expect(r.violations.map((v) => `${label}: ${v.id} ×${v.nodes.length}`)).toEqual([]);
}

interface Row { populationType: string; bedsTotal: number; bedsOccupied: number; bedsOnHold: number; overflowBeds: number }
interface Stubs { patches: Array<Record<string, unknown>>; surgePosts: Array<Record<string, unknown>>; surgeEnds: string[]; surgeReads: number }
const ACTIVE = { id: '11111111-1111-1111-1111-111111111111', status: 'ACTIVE', reason: 'Extreme cold', activatedAt: '2026-12-22T01:00:00Z' };

/** Answers the counts read, the surge read and the writes. Registered before the chat opens. */
async function stub(page: Page, opts: { rows?: Row[]; surge?: boolean; startAnswer?: { status: number; json: unknown } } = {}): Promise<Stubs> {
  const seen: Stubs = { patches: [], surgePosts: [], surgeEnds: [], surgeReads: 0 };
  const rows = opts.rows ?? [{ populationType: 'SINGLE_ADULT', bedsTotal: 50, bedsOccupied: 40, bedsOnHold: 3, overflowBeds: 0 }];
  await page.route(/\/api\/v1\/shelters\/[0-9a-f-]{36}$/, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const id = route.request().url().split('/').pop()!;
    return route.fulfill({ json: { shelter: { id, name: 'Stubbed' }, availability: rows.map((r) => ({ ...r, bedsAvailable: r.bedsTotal - r.bedsOccupied - r.bedsOnHold, acceptingNewGuests: true })) } });
  });
  await page.route('**/api/v1/shelters/*/availability', (route) => { seen.patches.push(route.request().postDataJSON() as Record<string, unknown>); return route.fulfill({ json: {} }); });
  await page.route(/\/api\/v1\/surge-events(\?.*)?$/, (route) => {
    if (route.request().method() === 'POST') {
      seen.surgePosts.push(route.request().postDataJSON() as Record<string, unknown>);
      return route.fulfill(opts.startAnswer ?? { status: 201, json: ACTIVE });
    }
    seen.surgeReads += 1;
    return route.fulfill({ json: opts.surge ? [ACTIVE] : [] });
  });
  await page.route('**/api/v1/surge-events/*/deactivate', (route) => { seen.surgeEnds.push(route.request().url()); return route.fulfill({ json: { ...ACTIVE, status: 'DEACTIVATED' } }); });
  return seen;
}
/** A user with several shelters is asked which one; pick the first. The shelter list loads just after the chat opens, so wait for either outcome. */
async function pickShelterIfAsked(page: Page) {
  const chips = page.locator('[data-testid^="chat-chip-slot-shelter-"]');
  await expect.poll(async () => (await chips.count()) > 0 || !/Which shelter\?/.test(await lastReply(page).innerText()), { timeout: 10_000 }).toBe(true);
  if (await chips.count()) await settled(page, () => chips.first().click());
}

test.describe('chat: total and temporary beds', () => {
  test('a CoC admin changes a total: the card shows before and after, and Confirm sends only the total', async ({ coordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    await say(page, 'add 10 beds');
    await pickShelterIfAsked(page);
    const recap = page.getByTestId('chat-recap');
    await expect(recap).toContainText('Total beds');
    await expect(recap).toContainText('50 becomes 60');
    await expect(recap).toContainText('60 total, 40 occupied, 3 held, 17 open, 0 temporary');
    expect(seen.patches).toEqual([]);
    await axe(page, 'total card');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(seen.patches).toEqual([{ populationType: 'SINGLE_ADULT', bedsTotal: 60, bedsOccupied: 40, bedsOnHold: 3, acceptingNewGuests: true, overflowBeds: 0 }]);
    await expect(lastReply(page)).toContainText('Counts updated');
    await expect(page.getByTestId('chat-results-updated')).toContainText('60 total beds');
  });

  test('a coordinator gets the same card; a total below the beds in use is refused with no Confirm', async ({ dvCoordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    await say(page, 'we now have 60 beds');
    await pickShelterIfAsked(page);
    await expect(page.getByTestId('chat-recap')).toContainText('50 becomes 60');
    await settled(page, () => page.getByTestId('chat-recap-cancel').click());
    await say(page, 'set the total to 30');
    await pickShelterIfAsked(page);
    await expect(lastReply(page)).toContainText(/must be at least 43\. Nothing was changed/);
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(seen.patches).toEqual([]);
  });

  test('a bare "we have 60 beds" is asked back', async ({ dvCoordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    await say(page, 'we have 60 beds');
    await pickShelterIfAsked(page);
    await expect(lastReply(page)).toContainText('is that the total, the open beds, or the occupied beds?');
    await expect(page.getByTestId('chat-chips').getByRole('button', { name: '60 total beds' })).toBeVisible();
    await axe(page, 'ask back');
    expect(seen.patches).toEqual([]);
  });

  test('temporary beds: refused with no surge, a card during one', async ({ dvCoordinatorPage: page }) => {
    const none = await stub(page, { surge: false });
    await openChat(page, '/coordinator');
    await say(page, 'set overflow to 15');
    await pickShelterIfAsked(page);
    await expect(lastReply(page)).toContainText('only during a surge, and none is active. Nothing was changed.');
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(none.patches).toEqual([]);

    await page.unrouteAll({ behavior: 'wait' });
    const during = await stub(page, { surge: true });
    await openChat(page, '/coordinator');
    await say(page, 'set overflow to 15');
    await pickShelterIfAsked(page);
    await expect(page.getByTestId('chat-recap')).toContainText('Temporary beds');
    await expect(page.getByTestId('chat-recap')).toContainText('0 becomes 15');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(during.patches).toEqual([{ populationType: 'SINGLE_ADULT', bedsTotal: 50, bedsOccupied: 40, bedsOnHold: 3, acceptingNewGuests: true, overflowBeds: 15 }]);
  });
});

test.describe('chat: surge', () => {
  test('a CoC admin starts a surge: reason, end time, a card that states the effect, one request at Confirm', async ({ coordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    await say(page, 'start a surge');
    await expect(lastReply(page)).toContainText('What is the reason?');
    await axe(page, 'reason question');
    await settled(page, () => page.getByTestId('chat-chip-slot-reason-cold').click());
    await expect(lastReply(page)).toContainText('Until when?');
    const before = Date.now();
    await page.getByTestId('chat-chip-slot-until-12h').click();
    const recap = page.getByTestId('chat-recap');
    await expect(recap).toContainText('Start a surge for the whole CoC');
    await expect(recap).toContainText('Reason: \u201cExtreme cold\u201d');
    await expect(recap).toContainText('Coordinators will be notified');
    expect(seen.surgePosts).toEqual([]);
    await axe(page, 'surge card');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(seen.surgePosts).toHaveLength(1);
    expect(seen.surgePosts[0].reason).toBe('Extreme cold');
    const end = new Date(String(seen.surgePosts[0].scheduledEnd)).getTime();
    expect(Math.abs(end - (before + 12 * 3600_000))).toBeLessThan(120_000);
    expect(Object.keys(seen.surgePosts[0]).sort()).toEqual(['reason', 'scheduledEnd']);
    await expect(lastReply(page)).toContainText('The surge is active');
  });

  test('a typed reason is sent word for word, and no end time means none is sent', async ({ coordinatorPage: page }) => {
    const seen = await stub(page);
    const turns: unknown[] = [];
    await page.route('**/api/v1/metrics/chat-turn', (route) => { turns.push(route.request().postDataJSON()); return route.fulfill({ status: 204 }); });
    await openChat(page, '/coordinator');
    await say(page, 'start a surge');
    await settled(page, () => page.getByTestId('chat-chip-slot-reason-other').click());
    await say(page, 'Water main break at the day center');
    await settled(page, () => page.getByTestId('chat-chip-slot-until-none').click());
    await expect(page.getByTestId('chat-recap')).toContainText('\u201cWater main break at the day center\u201d');
    await expect(page.getByTestId('chat-recap')).toContainText('Runs until it is ended');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(seen.surgePosts).toEqual([{ reason: 'Water main break at the day center' }]);
    expect(JSON.stringify(turns)).not.toContain('Water');
  });

  test('one surge at a time: an active one is named, and ending it takes a card and one request', async ({ coordinatorPage: page }) => {
    const seen = await stub(page, { surge: true });
    await openChat(page, '/coordinator');
    await say(page, 'start a surge');
    await expect(lastReply(page)).toContainText('A surge is already active');
    expect(seen.surgePosts).toEqual([]);
    await page.getByTestId('chat-chip-intent-surge_end').first().click();
    const recap = page.getByTestId('chat-recap');
    await expect(recap).toContainText('End the active surge');
    await expect(recap).toContainText('\u201cExtreme cold\u201d');
    expect(seen.surgeEnds).toEqual([]);
    await settled(page, () => page.getByTestId('chat-confirm').click());
    expect(seen.surgeEnds).toHaveLength(1);
    expect(seen.surgeEnds[0]).toContain(`/api/v1/surge-events/${ACTIVE.id}/deactivate`);
    await expect(lastReply(page)).toContainText('The surge has ended');
  });

  test('a coordinator is told a CoC admin does this, and no surge request is made by the chat', async ({ dvCoordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    const reads = seen.surgeReads;
    for (const text of ['start a surge', 'end the surge']) {
      await say(page, text);
      await expect(lastReply(page)).toContainText('A surge is started and ended by a CoC admin.');
      await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    }
    await expect(page.getByTestId('chat-chip-intent-surge_start')).toHaveCount(0);
    expect(seen.surgePosts).toEqual([]);
    expect(seen.surgeEnds).toEqual([]);
    expect(seen.surgeReads).toBe(reads);
  });

  test('the demo site\'s refusal is shown as the server words it, and nothing is retried', async ({ coordinatorPage: page }) => {
    // the body DemoGuardFilter writes for a surge change under the demo profile
    const seen = await stub(page, { startAnswer: { status: 403, json: { error: 'demo_restricted', message: 'Surge management is disabled in the demo environment.', status: 403, timestamp: new Date().toISOString() } } });
    await openChat(page, '/coordinator');
    await say(page, 'start a surge for extreme cold for 12 hours');
    await expect(page.getByTestId('chat-recap')).toContainText('Start a surge for the whole CoC');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    await expect(lastReply(page)).toContainText('Surge management is disabled in the demo environment.');
    await expect(lastReply(page)).toContainText('Nothing was changed.');
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(seen.surgePosts).toHaveLength(1);
    await axe(page, 'demo refusal');
  });

  test('a surge for one area goes to the form', async ({ coordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    await say(page, 'start a surge for the north side');
    await expect(lastReply(page)).toContainText('A surge for one area is set up in the form');
    expect(seen.surgePosts).toEqual([]);
    await page.getByTestId('chat-chip-openForm').first().click();
    await expect(page).toHaveURL(/\/admin#surge$/);
  });

  test('review fixes: a minus sign, "no beds", "11 tonight", a typed length, and a time chat cannot read', async ({ coordinatorPage: page }) => {
    const seen = await stub(page);
    await openChat(page, '/coordinator');
    for (const text of ['set total to -5', 'we now have no beds']) {
      await say(page, text);
      await expect(page.getByTestId('chat-recap'), text).toHaveCount(0);
      await expect(page.getByTestId('chat-confirm'), text).toHaveCount(0);
    }
    // "tonight" is the evening: the end time sent at Confirm is 23:00 local today (or the question is asked when that has passed)
    await say(page, 'start a surge for extreme cold until 11 tonight');
    const late = new Date().getHours() >= 23;
    if (!late) {
      await expect(page.getByTestId('chat-recap')).toContainText('11:00 PM');
      await settled(page, () => page.getByTestId('chat-confirm').click());
      const end = new Date(String(seen.surgePosts[0].scheduledEnd));
      expect([end.getHours(), end.getMinutes(), end.getDate()]).toEqual([23, 0, new Date().getDate()]);
    } else {
      await settled(page, () => page.getByTestId('chat-recap-cancel').or(page.getByTestId('chat-chip-cancel')).first().click());
    }
    // a length typed at the question is a length
    await say(page, 'start a surge');
    await settled(page, () => page.getByTestId('chat-chip-slot-reason-heat').click());
    const before = Date.now();
    await page.getByTestId('chat-input').fill('6 hours');
    await page.getByTestId('chat-send').click();
    // the earlier card stays in the history; the newest one is the live one
    await expect(page.getByTestId('chat-recap').last()).toContainText('Extreme heat');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    const sent = new Date(String(seen.surgePosts.at(-1)!.scheduledEnd)).getTime();
    expect(Math.abs(sent - (before + 6 * 3600_000))).toBeLessThan(120_000);
    // a weekday after the time: asked, never guessed
    await say(page, 'start a surge for a storm until 8am friday');
    await expect(lastReply(page)).toContainText('Until when?');
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(seen.patches).toEqual([]);
  });

  test('a count the server refuses at Confirm: the current counts are shown and nothing is sent again', async ({ dvCoordinatorPage: page }) => {
    await stub(page);
    let patches = 0;
    await page.route('**/api/v1/shelters/*/availability', (route) => { patches += 1; return route.fulfill({ status: 422, json: { error: 'unprocessable', message: 'refused', status: 422 } }); });
    await openChat(page, '/coordinator');
    await say(page, 'set the total to 45');
    await pickShelterIfAsked(page);
    await expect(page.getByTestId('chat-recap')).toContainText('50 becomes 45');
    await settled(page, () => page.getByTestId('chat-confirm').click());
    await expect(lastReply(page)).toContainText('Nothing was changed.');
    await expect(lastReply(page)).toContainText('50 total, 40 occupied, 3 held, 0 temporary');
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(patches).toBe(1);
    await axe(page, 'refused at confirm');
  });

  test('a 320 px phone in Spanish: the surge questions and card fit without sideways scrolling', async ({ coordinatorPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await stub(page);
    await page.goto('/coordinator');
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await openChat(page, '/coordinator');
    const fits = async (label: string) => {
      const over = await page.getByTestId('chat-sheet').evaluate((el) => [el, ...el.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').length);
      expect(over, label).toBe(0);
      for (const b of await page.getByTestId('chat-chips').getByRole('button').all()) {
        const box = (await b.boundingBox())!;
        expect(box.x >= 0 && box.x + box.width <= 320, `${label}: ${await b.innerText()}`).toBe(true);
      }
    };
    // The opening list is the longest one (ten chips for this user). The text box and Send stay on
    // screen and the conversation keeps room, whatever the font does to the chip rows. On the CI
    // runner's fonts each chip took a row of its own and Send was pushed below the screen.
    const reachable = async (label: string) => {
      const h = page.viewportSize()!.height;
      // Polled: the sheet slides in, and a box read mid-slide is lower than where it comes to rest.
      await expect.poll(async () => {
        const send = (await page.getByTestId('chat-send').boundingBox())!;
        const input = (await page.getByTestId('chat-input').boundingBox())!;
        return Math.max(send.y + send.height, input.y + input.height);
      }, { message: `${label}: text box and Send on screen`, timeout: 5_000 }).toBeLessThanOrEqual(h);
      const chips = (await page.getByTestId('chat-composer-chips').boundingBox())!;
      expect(chips.height, `${label}: chip list is capped`).toBeLessThanOrEqual(h * 0.34 + 8);
      const log = (await page.getByTestId('chat-log').boundingBox())!;
      expect(log.height, `${label}: conversation keeps room`).toBeGreaterThanOrEqual(80);
    };
    await reachable('640 alto');
    await page.setViewportSize({ width: 320, height: 480 });
    await reachable('480 alto');
    await page.setViewportSize({ width: 320, height: 640 });
    await say(page, 'activar emergencia');
    await expect(lastReply(page)).toContainText('¿Cuál es la razón?');
    await fits('razón');
    await settled(page, () => page.getByTestId('chat-chip-slot-reason-storm').click());
    await fits('hasta cuándo');
    await page.getByTestId('chat-chip-slot-until-tomorrow8').click();
    await expect(page.getByTestId('chat-recap')).toContainText('Tormenta severa');
    await fits('tarjeta');
    await axe(page, 'tarjeta en español');
    await page.evaluate(() => localStorage.removeItem('fabt_locale'));
  });
});
