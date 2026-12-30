import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';
import { animationsSettled } from '../helpers/settle';

/**
 * chat-task-coverage, round 1: phone numbers, current counts, shelters without a recent count, how full the
 * CoC is, kinds of shelter and unused words. Every answer is supplied by the test: nothing shared is read or changed.
 * `coordinatorPage` signs in the seed CoC admin; `dvCoordinatorPage` signs in a coordinator.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const H = 3600;
const ID = (n: number) => `00000000-0000-4000-8000-00000000003${n}`;

type Row = Record<string, unknown>;
const row = (n: number, name: string, age: number | null, extra: Row = {}): Row => ({
  shelterId: ID(n), shelterName: name, address: '1 Test St, TestCity, NC', phone: '919-555-0100', county: 'Wake',
  availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0 }],
  ...(age == null ? {} : { dataAgeSeconds: age }), dataFreshness: age == null ? 'UNKNOWN' : age >= 8 * H ? 'STALE' : 'FRESH',
  constraints: { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false },
  surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false, ...extra,
});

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
const lastBot = (page: Page) => page.getByTestId('chat-msg-bot').last();
async function expectNoAxeViolations(page: Page, label: string) {
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await animationsSettled(page); // colours fade on a theme change: check the settled state
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[data-testid="chat-sheet"]').analyze();
    expect(results.violations, `${label}, ${scheme}: ${results.violations.map((v) => `[${v.id}] ${v.description} ×${v.nodes.length}`).join('\n')}`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

const shelter = (n: number, name: string, open: number | null, age: number | null) => ({
  shelter: { id: ID(n), name, dvShelter: false, active: true },
  availabilitySummary: open === null ? null : { totalBedsAvailable: open, populationTypesServed: 1, lastUpdated: null, dataAgeSeconds: age, dataFreshness: 'FRESH' },
});
async function searchable(page: Page, rows: Row[]): Promise<Row[]> {
  const sent: Row[] = [];
  await page.route('**/api/v1/queries/beds', (route) => { sent.push(route.request().postDataJSON() as Row); return route.fulfill({ json: { results: rows, totalCount: rows.length } }); });
  await page.route('**/api/v1/surge-events', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [] }) : route.fallback()));
  await page.goto('/outreach');
  await openChat(page);
  return sent;
}
async function withShelters(page: Page, list: unknown[]) {
  // the whole list (admin reports) and the list a person may update (`?mine=true`, #357)
  await page.route(/\/api\/v1\/shelters(\?mine=true)?$/, (route) => (route.request().method() === 'GET' ? route.fulfill({ json: list }) : route.fallback()));
}

test.describe('chat: everyday questions', () => {
  test('a kind of shelter limits the search, and an unused word is explained', async ({ outreachPage: page }) => {
    const sent = await searchable(page, [row(1, 'Oak Commons', 600)]);
    await say(page, 'What transitional housing is available?');
    expect(sent.at(-1)).toMatchObject({ shelterTypes: ['TRANSITIONAL'] });
    await expect(lastBot(page)).not.toContainText('I could not');
    await say(page, 'beds for a man with a trampoline');
    await expect(lastBot(page)).toContainText('I could not filter by "trampoline", so this list is not limited to that.');
    expect(JSON.stringify(sent)).not.toContain('trampoline');
  });

  test('a phone number is a link; a DV shelter gives none', async ({ outreachPage: page }) => {
    await searchable(page, [row(1, 'Oak Commons', 600), row(2, 'Harbor House', 600, { dvShelter: true, phone: '919-555-0147' })]);
    await say(page, 'open beds');
    await say(page, 'what is the phone number for Oak Commons');
    await expect(lastBot(page).getByTestId('chat-result-phone')).toHaveAttribute('href', 'tel:919-555-0100');
    await expectNoAxeViolations(page, 'phone answer');
    await say(page, 'call Harbor House');
    await expect(lastBot(page).getByTestId('chat-result-phone')).toHaveCount(0);
    await expect(page.getByTestId('chat-sheet')).not.toContainText('0147');
  });

  test('a coordinator reads their current counts', async ({ dvCoordinatorPage: page }) => {
    await withShelters(page, [shelter(1, 'Oak Commons', 4, 600)]);
    await page.route(`**/api/v1/shelters/${ID(1)}`, (route) => route.fulfill({ json: {
      shelter: { id: ID(1), name: 'Oak Commons' },
      availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0, dataAgeSeconds: 9 * H }],
    } }));
    await page.goto('/coordinator');
    await openChat(page);
    await say(page, 'what are my current counts');
    await expect(lastBot(page)).toContainText('Oak Commons: counts as last reported.');
    await expect(lastBot(page).getByTestId('chat-results-counts').getByRole('listitem')).toContainText('4 open, 15 occupied of 20, 1 on hold');
    await expectNoAxeViolations(page, 'current counts');
  });

  test('a hold note is shown on the card and sent with the hold', async ({ outreachPage: page }) => {
    await searchable(page, [row(1, 'Oak Commons', 600)]);
    const posted: Row[] = [];
    await page.route('**/api/v1/reservations', (route) => (route.request().method() === 'POST' ? (posted.push(route.request().postDataJSON() as Row), route.fulfill({ status: 201, json: { id: ID(9) } })) : route.fallback()));
    await say(page, 'open beds');
    await lastBot(page).getByRole('button', { name: /^Hold/ }).first().click();
    await page.getByRole('button', { name: 'Add a note' }).click();
    await say(page, 'Arriving by bus <b>at 8</b>');
    await expect(lastBot(page)).toContainText('Note: “Arriving by bus <b>at 8</b>”');
    await expectNoAxeViolations(page, 'hold card with a note');
    expect(posted).toEqual([]);
    await page.getByTestId('chat-confirm').click();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toEqual({ shelterId: ID(1), populationType: 'SINGLE_ADULT', notes: 'Arriving by bus <b>at 8</b>' });
  });

  test('an arrival is confirmed once, after the card', async ({ outreachPage: page }) => {
    await searchable(page, [row(1, 'Oak Commons', 600)]);
    const sent: string[] = [];
    await page.route('**/api/v1/reservations?**', (route) => route.fulfill({ json: [{ id: ID(8), shelterId: ID(1), shelterName: 'Oak Commons', populationType: 'SINGLE_ADULT', status: 'HELD', expiresAt: new Date(Date.now() + H * 1000).toISOString() }] }));
    await page.route('**/api/v1/reservations', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: [{ id: ID(8), shelterId: ID(1), shelterName: 'Oak Commons', populationType: 'SINGLE_ADULT', status: 'HELD', expiresAt: new Date(Date.now() + H * 1000).toISOString() }] }) : route.fallback()));
    await page.route(`**/api/v1/reservations/${ID(8)}/confirm`, (route) => { sent.push(route.request().method()); return route.fulfill({ json: {} }); });
    await say(page, 'my holds');
    await say(page, 'the client arrived');
    await expect(lastBot(page)).toContainText('Confirm the arrival at Oak Commons');
    expect(sent).toEqual([]);
    await page.getByTestId('chat-confirm').click();
    await expect(lastBot(page)).toContainText('Arrival confirmed at Oak Commons.');
    expect(sent).toEqual(['PATCH']);
  });

  test('a coordinator confirms an arrival for a hold at their shelter, with no client detail in chat', async ({ dvCoordinatorPage: page }) => {
    await withShelters(page, [shelter(1, 'Oak Commons', 4, 600)]);
    const reads: string[] = [];
    const sent: string[] = [];
    // the full list, with client details, must never be asked for by chat
    await page.route(`**/api/v1/shelters/${ID(1)}/reservations`, (route) => { reads.push('full'); return route.fulfill({ json: [] }); });
    await page.route(`**/api/v1/shelters/${ID(1)}/reservations/summary`, (route) => {
      reads.push('summary');
      return route.fulfill({ json: [
        { id: ID(7), populationType: 'SINGLE_ADULT', createdAt: new Date(Date.now() - 20 * 60e3).toISOString(), expiresAt: new Date(Date.now() + 40 * 60e3).toISOString() },
        { id: ID(8), populationType: 'VETERAN', createdAt: new Date(Date.now() - 5 * 60e3).toISOString(), expiresAt: new Date(Date.now() + 70 * 60e3).toISOString() },
      ] });
    });
    await page.route(`**/api/v1/reservations/${ID(8)}/confirm`, (route) => { sent.push(route.request().method()); return route.fulfill({ json: { id: ID(8), status: 'CONFIRMED' } }); });
    await page.goto('/coordinator');
    const before = reads.length;
    await openChat(page);
    await say(page, 'the person with the hold arrived');
    await expect(lastBot(page)).toContainText('2 active holds at Oak Commons. Choose Client arrived on the hold of the person who came. Client names are not shown in chat.');
    const rows = lastBot(page).getByTestId('chat-result-hold-row');
    await expect(rows).toHaveCount(2);
    await expect(lastBot(page).getByTestId('chat-result-release')).toHaveCount(0);
    await expectNoAxeViolations(page, 'holds at my shelter');
    await rows.nth(1).getByTestId('chat-result-arrived').click();
    const card = page.getByTestId('chat-recap').last();
    await expect(card).toContainText('Confirm the arrival at Oak Commons');
    await expect(card).toContainText('The held bed becomes occupied.');
    expect(sent).toHaveLength(0);
    await page.getByTestId('chat-confirm').last().click();
    await expect(lastBot(page)).toContainText('Arrival confirmed at Oak Commons.');
    expect(sent).toEqual(['PATCH']);
    expect(reads.slice(before).filter((r) => r === 'summary')).toHaveLength(1);
    expect(reads.slice(before)).not.toContain('full');
  });

  test('waiting screening requests: the number and the way to the dashboard', async ({ dvCoordinatorPage: page }) => {
    await page.route('**/api/v1/dv-referrals/pending/count', (route) => route.fulfill({ json: { count: 2, firstPending: null } }));
    await page.goto('/coordinator');
    await openChat(page);
    await say(page, 'any referrals waiting');
    await expect(lastBot(page)).toContainText('2 screening requests are waiting at the shelters assigned to you. Answer them on the dashboard.');
    await expectNoAxeViolations(page, 'waiting requests');
    await lastBot(page).getByTestId('chat-open-dashboard').click();
    await expect(page).toHaveURL(/\/coordinator/);
  });

  test('an admin task gets a link to its page', async ({ coordinatorPage: page }) => {
    await page.goto('/coordinator');
    await openChat(page);
    await say(page, 'add a user');
    await expect(lastBot(page)).toContainText('I cannot do that in chat. Use this page:');
    await page.getByTestId('chat-composer-chips').getByRole('button', { name: 'Open Users' }).click();
    await expect(page).toHaveURL(/\/admin#users$/);
  });

  test('an admin sees who has not reported and how full it is, at phone width', async ({ coordinatorPage: page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await withShelters(page, [shelter(1, 'Oak Commons', 4, 600), shelter(2, 'Pine Ridge Mission', 0, 20 * H), shelter(3, 'Maple House', null, null)]);
    await page.goto('/coordinator');
    await openChat(page);
    await say(page, 'which shelters have not updated');
    await expect(lastBot(page)).toContainText('2 shelters have no count from the last 8 hours.');
    await expect(lastBot(page).getByTestId('chat-results-old-counts').getByRole('listitem')).toContainText(['Maple House', 'Pine Ridge Mission']);
    await expectNoAxeViolations(page, 'shelters without a recent count');
    await say(page, 'how full are we tonight');
    await expect(lastBot(page)).toContainText('4 beds are open across 2 shelters with counts. One of them has none open. One shelter has never reported. 2 counts are old or of unknown age.');
    const over = await page.getByTestId('chat-sheet').evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(over).toBeLessThanOrEqual(0);
    await lastBot(page).getByTestId('chat-open-shelters').click();
    await expect(page).toHaveURL(/\/admin#shelters$/);
  });
});
