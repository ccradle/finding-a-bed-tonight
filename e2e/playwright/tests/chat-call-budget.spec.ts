import { test, expect, type Page } from '../fixtures/auth.fixture';
import { loginAsSeedUser, retireTestShelter } from '../helpers/dv-escalation-helpers';
import { quietNotificationStream, sendBedUpdates } from '../helpers/visual';
import { createReentryShelter } from './_helpers/reentry-fixtures';

/**
 * Per-route API call budget (chat-command-interface task 6.14, from the #224
 * leftovers). Counts /api/ requests fired on the first paint of each route and on
 * opening the chat sheet, and asserts each stays at or under a recorded budget so
 * a new panel cannot add a silent request burst that trips the edge rate limit.
 *
 * Live updates are left out: they come from whatever else is running, not from the page. The stream
 * request itself is therefore not in the counts.
 *
 * Budgets are the measured count plus a margin of two. Lowering a
 * budget is always fine; raising one needs a sentence in the PR saying why.
 * Override for a local measurement run with CALL_BUDGET_REPORT=1 (prints counts,
 * never fails).
 */
const BUDGETS: Record<string, number> = {
  '/outreach': Number(process.env.BUDGET_OUTREACH ?? 11),     // measured 9 on 2026-12-26
  '/coordinator': Number(process.env.BUDGET_COORDINATOR ?? 9),  // measured 7
  '/admin': Number(process.env.BUDGET_ADMIN ?? 8),            // measured 6
  'chat-open': Number(process.env.BUDGET_CHAT_OPEN ?? 5),     // my holds (+ shelters/snapshot for coordinators)
};
const REPORT_ONLY = process.env.CALL_BUDGET_REPORT === '1';

function countApiRequests(page: Page): { urls: string[]; stop: () => void } {
  const urls: string[] = [];
  const onRequest = (req: { url(): string; method(): string }) => {
    const u = new URL(req.url());
    if (u.pathname.startsWith('/api/')) urls.push(`${req.method()} ${u.pathname}`);
  };
  page.on('request', onRequest);
  return { urls, stop: () => page.off('request', onRequest) };
}

// The SSE stream keeps a connection open, so 'networkidle' never fires; a short
// bounded wait after the page has settled its first fetches is the practical signal.
async function settle(page: Page) {
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => undefined);
  await page.waitForTimeout(1_500);
}

function check(label: string, urls: string[]) {
  const budget = BUDGETS[label];
  const summary = `${label}: ${urls.length} API requests (budget ${budget})\n  ${urls.join('\n  ')}`;
  console.log(summary);
  if (!REPORT_ONLY) expect(urls.length, summary).toBeLessThanOrEqual(budget);
}

test.describe('API call budget per route', () => {
  test('a burst of live bed updates causes one search', async ({ outreachPage: page }) => {
    await quietNotificationStream(page);
    await page.goto('/outreach');
    await expect(page.locator('main [data-testid^="hold-bed-"]').first()).toBeVisible();
    const c = countApiRequests(page);
    await sendBedUpdates(page, 10);
    const searches = () => c.urls.filter((u) => u === 'POST /api/v1/queries/beds').length;
    await expect.poll(searches, { timeout: 6_000 }).toBe(1);
    await page.waitForTimeout(3_500); // longer than the longest wait, so a second search would show
    expect(searches()).toBe(1);
    c.stop();
  });

  test('a bed update on the real stream reaches an open search page', async ({ outreachPage: page }) => {
    const admin = await loginAsSeedUser('admin');
    // Large, so that it stays among the 20 results the page shows.
    const shelter = await createReentryShelter(admin, { name: `E2E Test Live ${Date.now()}`, bedsTotal: 400, bedsOccupied: 0 });
    try {
      const connected = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream') && r.ok());
      await page.goto('/outreach');
      await connected;
      const card = page.getByTestId(`shelter-card-${shelter.name.toLowerCase().replace(/\s+/g, '-')}`);
      await expect(card).toContainText('400');

      // Hold the refresh back for a moment: the list stays on screen while it runs.
      let refreshing = false;
      await page.route('**/api/v1/queries/beds', async (route) => {
        refreshing = true;
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        await route.continue();
      });
      const report = await fetch(`${process.env.API_URL || 'http://localhost:8080'}/api/v1/shelters/${shelter.id}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin}` },
        body: JSON.stringify({ populationType: 'SINGLE_ADULT', bedsTotal: 400, bedsOccupied: 13, bedsOnHold: 0, acceptingNewGuests: true }),
      });
      expect(report.ok).toBe(true);
      await expect.poll(() => refreshing, { timeout: 6_000 }).toBe(true);
      await expect(card).toBeVisible({ timeout: 200 });
      await expect(card).toContainText('387', { timeout: 10_000 });
    } finally {
      await retireTestShelter(admin, shelter.id);
    }
  });

  test('/outreach first paint', async ({ outreachPage: page }) => {
    await quietNotificationStream(page);
    const c = countApiRequests(page);
    await page.goto('/outreach');
    await settle(page);
    c.stop();
    check('/outreach', c.urls);
  });

  test('/coordinator first paint', async ({ coordinatorPage: page }) => {
    await quietNotificationStream(page);
    const c = countApiRequests(page);
    await page.goto('/coordinator');
    await settle(page);
    c.stop();
    check('/coordinator', c.urls);
  });

  test('/admin first paint', async ({ adminPage: page }) => {
    await quietNotificationStream(page);
    const c = countApiRequests(page);
    await page.goto('/admin');
    await settle(page);
    c.stop();
    check('/admin', c.urls);
  });

  test('opening the chat sheet', async ({ outreachPage: page }) => {
    await quietNotificationStream(page);
    await page.goto('/outreach');
    await settle(page);
    const c = countApiRequests(page);
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-sheet')).toBeVisible();
    await settle(page);
    c.stop();
    check('chat-open', c.urls);
  });
});
