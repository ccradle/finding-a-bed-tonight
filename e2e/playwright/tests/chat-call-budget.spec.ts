import { test, expect, type Page } from '../fixtures/auth.fixture';

/**
 * Per-route API call budget (chat-command-interface task 6.14, from the #224
 * leftovers). Counts /api/ requests fired on the first paint of each route and on
 * opening the chat sheet, and asserts each stays at or under a recorded budget so
 * a new panel cannot add a silent request burst that trips the edge rate limit.
 *
 * Budgets are the measured count on 2026-12-15 plus a margin of two. Lowering a
 * budget is always fine; raising one needs a sentence in the PR saying why.
 * Override for a local measurement run with CALL_BUDGET_REPORT=1 (prints counts,
 * never fails).
 */
const BUDGETS: Record<string, number> = {
  '/outreach': Number(process.env.BUDGET_OUTREACH ?? 12),     // measured 10 on 2026-12-15
  '/coordinator': Number(process.env.BUDGET_COORDINATOR ?? 10), // measured 8
  '/admin': Number(process.env.BUDGET_ADMIN ?? 9),            // measured 7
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
  test('/outreach first paint', async ({ outreachPage: page }) => {
    const c = countApiRequests(page);
    await page.goto('/outreach');
    await settle(page);
    c.stop();
    check('/outreach', c.urls);
  });

  test('/coordinator first paint', async ({ coordinatorPage: page }) => {
    const c = countApiRequests(page);
    await page.goto('/coordinator');
    await settle(page);
    c.stop();
    check('/coordinator', c.urls);
  });

  test('/admin first paint', async ({ adminPage: page }) => {
    const c = countApiRequests(page);
    await page.goto('/admin');
    await settle(page);
    c.stop();
    check('/admin', c.urls);
  });

  test('opening the chat sheet', async ({ outreachPage: page }) => {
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
