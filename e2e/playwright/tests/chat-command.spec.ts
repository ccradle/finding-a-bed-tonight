import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * chat-command-interface (#257) — tasks 6.1, 6.2, 6.4, 6.6, 6.10.
 *
 * The chat is chips-first and LLM-free; everything here is deterministic. Axe
 * runs in the four states the spec names: sheet open, slot question, confirmation
 * card, and a result. Keyboard: Escape closes from any state and focus returns to
 * the trigger; Tab never leaves the sheet. Offline: state-changing chips are
 * disabled with one explanatory line. Two misses in a row offer the search form
 * and keep the chat open; the typed text goes nowhere.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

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
  // wait for any in-flight action to settle
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}

async function expectNoAxeViolations(page: Page, label: string) {
  // the sheet fades in: until it is opaque, colours are blended and contrast reads too low
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[data-testid="chat-sheet"]').analyze();
  expect(results.violations, `${label}: ${results.violations.map((v) => `[${v.id}] ${v.description} ×${v.nodes.length}`).join('\n')}`).toEqual([]);
}

test.describe('chat command interface', () => {
  test('opens as a labelled modal dialog with welcome chips and no axe violations', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    const sheet = page.getByTestId('chat-sheet');
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(sheet).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('chat-log')).toHaveAttribute('role', 'log');
    await expect(page.getByTestId('chat-chip-intent-search_beds')).toBeVisible();
    await expect(page.getByTestId('chat-chip-intent-place_hold')).toBeVisible();
    // outreach workers do not see coordinator or admin intents
    await expect(page.getByTestId('chat-chip-intent-update_counts')).toHaveCount(0);
    await expect(page.getByTestId('chat-chip-intent-unmet_demand')).toHaveCount(0);
    await expectNoAxeViolations(page, 'sheet open');
  });

  test('slot question, confirmation card and result states pass axe; Escape closes and restores focus', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);

    // a hold with nothing searched yet asks for the shelter and offers "Search first"
    await say(page, 'hold a bed');
    await expect(page.getByTestId('chat-chip-cancel')).toBeVisible();
    await expectNoAxeViolations(page, 'slot question');
    await page.getByTestId('chat-chip-cancel').click();

    // a search produces result cards
    await say(page, 'beds for a single adult');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible({ timeout: 10_000 });
    await expectNoAxeViolations(page, 'results');

    // holding the first result for a named person reaches the recap card with Confirm focused
    await say(page, 'hold number 1 for a single adult');
    await expect(page.getByTestId('chat-recap')).toBeVisible();
    await expect(page.getByTestId('chat-confirm')).toBeFocused();
    await expectNoAxeViolations(page, 'confirmation');
    await page.getByTestId('chat-recap-cancel').click();
    // the recap stays in the transcript as a settled record; its buttons are gone
    await expect(page.getByTestId('chat-recap-cancel')).toHaveCount(0);
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    await expect(page.getByTestId('chat-recap')).toHaveAttribute('data-settled', 'true');
    await expect(page.getByTestId('chat-msg-bot').last()).toContainText(/cancelled/i);

    // Escape closes from idle and focus returns to the trigger
    await page.getByTestId('chat-input').press('Escape');
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    await expect(page.getByTestId('chat-trigger')).toBeFocused();
  });

  test('Tab stays inside the sheet', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    for (let i = 0; i < 20; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="chat-sheet"]'));
      expect(inside, `focus left the sheet on Tab #${i + 1}`).toBe(true);
    }
  });

  test('help lists only this role\'s intents with an example each', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'what can I say');
    const help = page.getByTestId('chat-msg-bot').last();
    await expect(help.getByRole('listitem')).not.toHaveCount(0);
    await expect(help).toContainText(/Find beds/);
    await expect(help).not.toContainText(/Update counts|Unmet demand/);
  });

  test('two misses keep the chat open and offer the search form; the typed text is in no address or request', async ({ outreachPage: page }) => {
    const leaks: string[] = [];
    let requests = 0;
    page.on('request', (r) => {
      void r.allHeaders().then((h) => {
        requests += 1;
        if (/xyzzy|plugh/.test([r.url(), h.referer, r.postData()].join(' '))) leaks.push(`${r.method()} ${r.url()}`);
      }).catch(() => undefined);
    });
    await page.goto('/outreach');
    const listed = page.locator('[data-testid^="hold-bed-"]');
    await expect(listed.first()).toBeVisible();
    await openChat(page);
    await say(page, 'xyzzy plugh');
    // first miss: suggestions plus Open in form; the sheet stays open
    await expect(page.getByTestId('chat-chip-openForm')).toBeVisible();
    await say(page, 'xyzzy plugh again');
    await expect(page.getByTestId('chat-chip-intent-search_beds')).toBeVisible();
    await expect(page.getByTestId('chat-msg-user')).toHaveCount(2);
    await page.getByTestId('chat-chip-openForm').click();
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    await expect(page).toHaveURL(/\/outreach$/);
    // the form is usable: the sentence is not applied as a shelter-name filter
    await expect(listed.first()).toBeVisible();
    // later requests carry the page address as Referer, so look at a fresh load too
    requests = 0;
    await page.reload();
    await expect(listed.first()).toBeVisible();
    await expect.poll(() => requests).toBeGreaterThan(0);
    expect(leaks).toEqual([]);
  });

  test('offline: state-changing chips are disabled with one explanatory line; search still works', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    await page.context().setOffline(true);
    try {
      await expect(page.getByTestId('chat-offline-line')).toBeVisible();
      await expect(page.getByTestId('chat-chip-intent-place_hold')).toBeDisabled();
      await expect(page.getByTestId('chat-chip-intent-release_hold')).toBeDisabled();
      await expect(page.getByTestId('chat-chip-intent-search_beds')).toBeEnabled();
    } finally {
      await page.context().setOffline(false);
    }
    await expect(page.getByTestId('chat-offline-line')).toHaveCount(0);
    await expect(page.getByTestId('chat-chip-intent-place_hold')).toBeEnabled();
  });

  test('CoC admin sees Unmet demand, holds, Bed Maintenance, count updates and surge start and end', async ({ coordinatorPage: page }) => {
    // the legacy `coordinatorPage` fixture is the COC_ADMIN seed user (see auth.fixture.ts)
    await page.goto('/coordinator');
    await openChat(page);
    await expect(page.getByTestId('chat-chip-intent-unmet_demand')).toBeVisible();
    for (const i of ['place_hold', 'release_hold', 'my_holds', 'bed_maintenance']) await expect(page.getByTestId(`chat-chip-intent-${i}`)).toBeVisible();
    // chat-capacity-and-surge (#316): a CoC admin changes counts in chat as on the dashboard, and runs surges
    for (const i of ['update_counts', 'surge_start', 'surge_end']) await expect(page.getByTestId(`chat-chip-intent-${i}`)).toBeVisible();
  });

  test('coordinator sees Update counts and the chat is bilingual', async ({ dvCoordinatorPage: page }) => {
    await page.goto('/coordinator');
    await openChat(page);
    await expect(page.getByTestId('chat-chip-intent-update_counts')).toBeVisible();
    for (const i of ['surge_start', 'surge_end']) await expect(page.getByTestId(`chat-chip-intent-${i}`)).toHaveCount(0);
    // Spanish understood regardless of UI language (templates are bilingual)
    await say(page, 'muestra mis reservas');
    await expect(page.getByTestId('chat-msg-bot').last()).toContainText(/hold/i);
  });

  test('the Send button fits a 320 px phone in Spanish', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/outreach');
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await page.reload();
    await openChat(page);
    const send = page.getByTestId('chat-send');
    await expect(send).toHaveText('Enviar');
    // the label must fit inside the button's padding; a squeezed button still sits on screen
    const spare = await send.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const cs = getComputedStyle(el);
      return el.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - range.getBoundingClientRect().width;
    });
    expect(spare).toBeGreaterThanOrEqual(-0.5);
  });

  test('full shelters have no Hold; surge beds count; a refused hold offers another shelter', async ({ outreachPage: page }) => {
    const bed = (id: string, name: string, groups: Array<[string, number, number]>) => ({
      shelterId: id, shelterName: name, address: '', phone: '', dataAgeSeconds: 60, dataFreshness: 'FRESH', distanceMiles: null,
      dvShelter: false, requiresVerificationCall: false, shelterType: null, county: 'Wake',
      availability: groups.map(([populationType, bedsAvailable, overflowBeds]) => ({ populationType, bedsAvailable, overflowBeds, bedsTotal: 10, bedsOnHold: 0 })),
    });
    const results = [
      bed('00000000-0000-0000-0000-000000000001', 'Alpha House', [['SINGLE_ADULT', 1, 0]]),
      bed('00000000-0000-0000-0000-000000000002', 'Bravo House', [['SINGLE_ADULT', 0, 0]]),
      bed('00000000-0000-0000-0000-000000000003', 'Charlie House', [['SINGLE_ADULT', 0, 4], ['VETERAN', 0, 0]]),
    ];
    let surge = false;
    let holds = 0;
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results, totalCount: results.length } }));
    await page.route('**/api/v1/surge-events', (route) => route.fulfill({ json: surge ? [{ id: 's', status: 'ACTIVE', reason: 'Cold', activatedAt: new Date().toISOString() }] : [] }));
    await page.route('**/api/v1/reservations', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      holds += 1;
      return route.fulfill({ status: 409, json: { status: 409, error: 'conflict', message: 'No beds available for population type: SINGLE_ADULT' } });
    });
    await page.goto('/outreach');
    await openChat(page);

    await say(page, 'find beds');
    let cards = page.getByTestId('chat-results-beds').last().getByTestId('chat-result-bed');
    await expect(cards.nth(0).getByTestId('chat-result-hold')).toBeVisible();
    await expect(cards.nth(1)).toContainText('No beds open');
    await expect(cards.nth(1).getByTestId('chat-result-hold')).toHaveCount(0);
    await expect(cards.nth(2).getByTestId('chat-result-hold')).toHaveCount(0);
    await expect(cards.nth(2).getByTestId('chat-result-open')).toHaveText([/^Single adult: No beds open$/, /^Veteran: No beds open$/]);

    surge = true;
    await say(page, 'find beds');
    cards = page.getByTestId('chat-results-beds').last().getByTestId('chat-result-bed');
    await expect(cards.nth(2).getByTestId('chat-result-open').first()).toContainText(/Single adult: 4 beds open.*4/);
    await expect(cards.nth(2).getByTestId('chat-result-hold')).toBeVisible();
    await expect(cards.nth(1).getByTestId('chat-result-hold')).toHaveCount(0);

    // Alpha takes one group, so Hold skips the question and the recap names the group
    await cards.nth(0).getByTestId('chat-result-hold').click();
    await expect(page.getByTestId('chat-recap').last()).toContainText(/Alpha House[\s\S]*Single adult/);
    await page.getByTestId('chat-recap-cancel').click();

    await say(page, 'hold number 2 for a single adult');
    await page.getByTestId('chat-confirm').click();
    const reply = page.getByTestId('chat-msg-bot').last();
    await expect(reply).toContainText('No bed could be held at Bravo House for this group: Single adult');
    expect(holds).toBe(1);
    await expect(page.getByTestId('chat-chip-confirm')).toHaveCount(0);
    await expectNoAxeViolations(page, 'refused hold');
    await page.getByTestId('chat-sheet').getByRole('button', { name: 'Charlie House', exact: true }).click();
    await expect(page.getByTestId('chat-recap').last()).toContainText('Charlie House');
  });

  test('a 403 on a state-changing action (DemoGuard shape) is shown as a plain reply and never retried', async ({ outreachPage: page }) => {
    // DemoGuardFilter allows every chat intent on the demo site today, so the blocked
    // response is simulated here; the body mirrors the filter's demo_restricted shape.
    let holdPosts = 0;
    await page.route('**/api/v1/reservations', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      holdPosts++;
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ status: 403, error: 'demo_restricted', message: 'This action is disabled on the demo site.' }),
      });
    });
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'beds for a single adult');
    await expect(page.getByTestId('chat-results-beds')).toBeVisible({ timeout: 10_000 });
    await say(page, 'hold number 1 for a single adult');
    await expect(page.getByTestId('chat-confirm')).toBeFocused();
    await page.getByTestId('chat-confirm').click();

    const reply = page.getByTestId('chat-msg-bot').last();
    // the server's own sentence is shown (chat-capacity-and-surge D8), then that nothing changed
    await expect(reply).toContainText('This action is disabled on the demo site.');
    await expect(reply).toContainText('Nothing was changed.');
    await expect(reply).toHaveAttribute('role', 'alert');
    // no Retry chip is offered and the confirm card is settled
    await expect(page.getByTestId('chat-chip-retry')).toHaveCount(0);
    await expect(page.getByTestId('chat-confirm')).toHaveCount(0);
    expect(holdPosts).toBe(1);
    // the chat is usable again straight away
    await say(page, 'show my holds');
    await expect(page.getByTestId('chat-msg-bot').last()).toContainText(/hold/i);
  });
});
