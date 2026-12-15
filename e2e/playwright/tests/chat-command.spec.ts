import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * chat-command-interface (#257) — tasks 6.1, 6.2, 6.4, 6.6, 6.10.
 *
 * The chat is chips-first and LLM-free; everything here is deterministic. Axe
 * runs in the four states the spec names: sheet open, slot question, confirmation
 * card, and a result. Keyboard: Escape closes from any state and focus returns to
 * the trigger; Tab never leaves the sheet. Offline: state-changing chips are
 * disabled with one explanatory line. Two misses in a row open the search form
 * with the raw text carried over.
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

  test('two misses open the search form with the raw text carried over', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'xyzzy plugh');
    // first miss: suggestions plus Open in form; the sheet stays open
    await expect(page.getByTestId('chat-chip-openForm')).toBeVisible();
    await page.getByTestId('chat-input').fill('xyzzy plugh again');
    await page.getByTestId('chat-send').click();
    await expect(page).toHaveURL(/\/outreach\?.*q=xyzzy/, { timeout: 10_000 });
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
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

  test('CoC admin sees Unmet demand but no field intents', async ({ coordinatorPage: page }) => {
    // the legacy `coordinatorPage` fixture is the COC_ADMIN seed user (see auth.fixture.ts)
    await page.goto('/coordinator');
    await openChat(page);
    await expect(page.getByTestId('chat-chip-intent-unmet_demand')).toBeVisible();
    await expect(page.getByTestId('chat-chip-intent-place_hold')).toHaveCount(0);
    await expect(page.getByTestId('chat-chip-intent-update_counts')).toHaveCount(0);
  });

  test('coordinator sees Update counts and the chat is bilingual', async ({ dvCoordinatorPage: page }) => {
    await page.goto('/coordinator');
    await openChat(page);
    await expect(page.getByTestId('chat-chip-intent-update_counts')).toBeVisible();
    // Spanish understood regardless of UI language (templates are bilingual)
    await say(page, 'muestra mis reservas');
    await expect(page.getByTestId('chat-msg-bot').last()).toContainText(/hold/i);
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
    await expect(reply).toContainText(/not allowed for your account/i);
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
