import { test as base, expect, Browser, Page, Response } from '@playwright/test';
import { BASE, stateFile, SmokeRole } from './smoke.auth';

/**
 * Fixtures for the post-deploy smoke suite (issue #203).
 *
 * - `adminPage`, `outreachPage`, `dvCoordinatorPage`: pages in a fresh context
 *   seeded from the storage state the setup project wrote. No UI login.
 * - `rateLimitGuard` (auto): collects every 429 and 5xx response the page saw.
 *   If the test otherwise passed, it is failed with a message naming the
 *   limiter; if it already failed, the list is attached so the trace is read
 *   with the right diagnosis. A limiter trip must never look like a locator
 *   timeout again.
 * - `pace` (auto): on the live site, waits so that consecutive tests start at
 *   least SMOKE_PACE_MS apart (default 8000). The container nginx limiter is
 *   today one bucket for the whole site at 1 request/second, burst 50 (see the
 *   OpenSpec change `edge-identity-and-rate-limits`, which replaces it). A
 *   page load is 9 to 12 API calls, so eight seconds of refill between tests
 *   keeps the suite under the bucket. Set SMOKE_PACE_MS=0 to disable; it is
 *   already 0 for any non-findabed.org target. Remove once the edge change is
 *   enforced on prod.
 */

type RolePages = {
  adminPage: Page;
  outreachPage: Page;
  dvCoordinatorPage: Page;
};

type Guards = {
  rateLimitGuard: void;
  pace: void;
};

type WorkerClock = {
  lastTestEnd: { at: number };
};

const isLiveSite = /findabed\.org/i.test(BASE);
const PACE_MS = process.env.SMOKE_PACE_MS !== undefined
  ? Number(process.env.SMOKE_PACE_MS)
  : (isLiveSite ? 8000 : 0);

async function rolePage(browser: Browser, role: SmokeRole, use: (p: Page) => Promise<void>) {
  const context = await browser.newContext({ storageState: stateFile(role) });
  const page = await context.newPage();
  await use(page);
  await context.close();
}

export const test = base.extend<RolePages & Guards, WorkerClock>({
  lastTestEnd: [async ({}, use) => { await use({ at: 0 }); }, { scope: 'worker' }],

  pace: [async ({ lastTestEnd }, use) => {
    if (PACE_MS > 0 && lastTestEnd.at > 0) {
      const wait = PACE_MS - (Date.now() - lastTestEnd.at);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    await use();
    lastTestEnd.at = Date.now();
  }, { auto: true }],

  rateLimitGuard: [async ({ page, context }, use, testInfo) => {
    const bad: string[] = [];
    const record = (r: Response) => {
      const s = r.status();
      if (s === 429 || s >= 500) {
        const server = r.headers()['server'] ?? '';
        const ray = r.headers()['cf-ray'] ?? '';
        bad.push(`${s} ${r.request().method()} ${r.url()} server=${server} cf-ray=${ray}`);
      }
    };
    page.on('response', record);
    context.on('page', (p) => p.on('response', record));
    await use();
    if (bad.length > 0) {
      await testInfo.attach('rate-limit-or-5xx.json', {
        body: JSON.stringify(bad, null, 2),
        contentType: 'application/json',
      });
      if (testInfo.status === 'passed') {
        throw new Error(`Edge limiter or server error during a passing test:\n${bad.join('\n')}`);
      }
    }
  }, { auto: true }],

  adminPage: async ({ browser }, use) => { await rolePage(browser, 'admin', use); },
  outreachPage: async ({ browser }, use) => { await rolePage(browser, 'outreach', use); },
  dvCoordinatorPage: async ({ browser }, use) => { await rolePage(browser, 'dvCoordinator', use); },
});

export { expect, BASE };
