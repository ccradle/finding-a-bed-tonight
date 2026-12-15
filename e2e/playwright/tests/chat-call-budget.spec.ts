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
  '/outreach': Number(process.env.BUDGET_OUTREACH ?? 10),
  '/coordinator': Number(process.env.BUDGET_COORDINATOR ?? 10),
  '/admin': Number(process.env.BUDGET_ADMIN ?? 10),
  'chat-open': Number(process.env.BUDGET_CHAT_OPEN ?? 4),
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

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(500);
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
