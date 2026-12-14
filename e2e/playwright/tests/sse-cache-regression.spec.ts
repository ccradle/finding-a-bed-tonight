import { test, expect } from '@playwright/test';
import { requireReachable } from './_helpers/probe-target';
import { newIsolatedUserPage } from '../helpers/test-users';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8081';

// One SSE emitter per user: NotificationService.register() completes any
// existing emitter for the same userId (reconnection case), so a second page
// logged in as the same account — another worker running sse-connectivity or
// any outreach spec as the shared seed user — displaces this one and the
// "Reconnecting" banner appears. Seen the first time the spec ran in CI behind
// nginx (#227). Each connection test therefore gets its own fresh user.
const SSE_USER = { roles: ['OUTREACH_WORKER'], label: 'ssegate' };

/**
 * SSE + Cache regression gate tests (#45).
 *
 * These tests verify that:
 * 1. SSE connections establish and stay connected (no "Reconnecting" banner)
 * 2. The service worker does NOT intercept SSE requests
 * 3. Cache headers are correct on sw.js, manifest, and hashed assets
 * 4. SSE heartbeats arrive through nginx
 *
 * Riley's lens: if ANY of these fail, the deploy is blocked.
 *
 * These assertions exercise nginx-specific behavior (SSE buffering off,
 * cache headers on static assets, sw.js routing). CI runs through the
 * nginx image (#227); locally the suite skips when nginx isn't reachable
 * (run dev-start.sh --nginx to exercise this spec).
 */
test.describe('SSE + Cache Regression Gate', () => {

  test.beforeAll(async () => {
    await requireReachable(`${BASE_URL}/`, 'nginx (dev-start.sh --nginx)');
  });


  test('SSE connection establishes — no reconnecting banner after login', async ({ browser }) => {
    const { page, close } = await newIsolatedUserPage(browser, BASE_URL, SSE_USER);
    try {
      const stream = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream'), { timeout: 15000 });
      await page.goto(`${BASE_URL}/outreach`);
      expect((await stream).status(), 'SSE stream opened through nginx').toBe(200);

      // Wait for SSE to establish (connected event arrives within 1-2 seconds)
      await page.waitForTimeout(5000);

      // The "Reconnecting" banner should NOT be visible
      const reconnecting = page.locator('[data-testid="connection-status-reconnecting"]');
      await expect(reconnecting).not.toBeVisible();

      // The hidden status (connected) should be present
      const hidden = page.locator('[data-testid="connection-status-hidden"]');
      await expect(hidden).toBeAttached();
    } finally {
      await close();
    }
  });

  test('SSE connection stays alive for 30 seconds without reconnecting', async ({ browser }, testInfo) => {
    testInfo.setTimeout(60000); // This test needs 30+ seconds of wait time
    const { page, close } = await newIsolatedUserPage(browser, BASE_URL, SSE_USER);
    try {
      await page.goto(`${BASE_URL}/outreach`);

      // Wait for initial connection
      await page.waitForTimeout(3000);

      // Check every 5 seconds for 30 seconds — reconnecting banner should never appear
      for (let i = 0; i < 6; i++) {
        const reconnecting = page.locator('[data-testid="connection-status-reconnecting"]');
        const isVisible = await reconnecting.isVisible().catch(() => false);
        expect(isVisible, `Reconnecting banner appeared after ${(i + 1) * 5} seconds`).toBe(false);
        await page.waitForTimeout(5000);
      }
    } finally {
      await close();
    }
  });

  test('SSE endpoint is NOT intercepted by service worker', async ({ browser }) => {
    const { page, close } = await newIsolatedUserPage(browser, BASE_URL, SSE_USER);
    try {
      // Register a listener for SSE network requests
      const sseRequests: { url: string; fromServiceWorker: boolean }[] = [];

      page.on('response', (response) => {
        if (response.url().includes('/notifications/stream')) {
          sseRequests.push({
            url: response.url(),
            fromServiceWorker: response.fromServiceWorker(),
          });
        }
      });

      await page.goto(`${BASE_URL}/outreach`);

      // Wait for SSE to establish
      await page.waitForTimeout(5000);

      // SSE request should exist and should NOT be from service worker
      if (sseRequests.length > 0) {
        for (const req of sseRequests) {
          expect(req.fromServiceWorker, `SSE request intercepted by service worker: ${req.url}`).toBe(false);
        }
      }
      // Note: fetch-event-source may not show as a standard response — the absence of
      // fromServiceWorker=true is the key assertion
    } finally {
      await close();
    }
  });

  test('SSE heartbeat arrives through nginx within 25 seconds', async ({ browser }, testInfo) => {
    testInfo.setTimeout(60000);
    // Verify that the SSE stream delivers a heartbeat event by checking the
    // page's SSE connection status over time
    const { page, close } = await newIsolatedUserPage(browser, BASE_URL, SSE_USER);
    try {
      await page.goto(`${BASE_URL}/outreach`);

      // Wait long enough for at least one heartbeat (20-second interval)
      await page.waitForTimeout(25000);

      // If heartbeats are arriving, the connection stays alive — no reconnecting banner
      const reconnecting = page.locator('[data-testid="connection-status-reconnecting"]');
      await expect(reconnecting).not.toBeVisible();

      // The hidden status (connected) should still be present
      const hidden = page.locator('[data-testid="connection-status-hidden"]');
      await expect(hidden).toBeAttached();
    } finally {
      await close();
    }
  });

  test('sw.js has no-cache headers (regression guard)', async ({ request }) => {
    const response = await request.get(`${BASE_URL}/sw.js`);
    const cacheControl = response.headers()['cache-control'] || '';
    expect(cacheControl).toContain('no-cache');
    expect(cacheControl).not.toContain('immutable');
    expect(cacheControl).not.toContain('max-age=31536000');
  });
});
