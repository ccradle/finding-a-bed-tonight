import { test, expect } from '@playwright/test';
import { requireReachable } from './_helpers/probe-target';
import { newIsolatedUserPage } from '../helpers/test-users';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8081';
const STREAM = '/api/v1/notifications/stream';

/**
 * #404 / #381: one person with the app open in two windows keeps live updates in both, and a
 * stream the server ends normally is opened again.
 */
test.describe('live updates in several windows', () => {
  test.beforeAll(async () => {
    await requireReachable(`${BASE_URL}/`, 'nginx (dev-start.sh --nginx)');
  });

  test('a second window does not stop live updates in the first', async ({ browser }, testInfo) => {
    testInfo.setTimeout(60000);
    const { page: first, close } = await newIsolatedUserPage(browser, BASE_URL, { roles: ['OUTREACH_WORKER'], label: 'twowin' });
    try {
      let firstStreams = 0;
      first.on('request', (r) => { if (r.url().includes(STREAM)) firstStreams++; });
      const firstOpen = first.waitForResponse((r) => r.url().includes(STREAM), { timeout: 15000 });
      await first.goto(`${BASE_URL}/outreach`);
      expect((await firstOpen).status()).toBe(200);

      // The same person, a second window of the same browser.
      const second = await first.context().newPage();
      const secondOpen = second.waitForResponse((r) => r.url().includes(STREAM), { timeout: 15000 });
      await second.goto(`${BASE_URL}/outreach`);
      expect((await secondOpen).status()).toBe(200);

      // Long enough for the old behaviour (first stream ended, banner shown) to appear.
      await first.waitForTimeout(8000);
      for (const [name, page] of [['first', first], ['second', second]] as const) {
        await expect(page.locator('[data-testid="connection-status-reconnecting"]'),
          `${name} window still has live updates`).not.toBeVisible();
        await expect(page.locator('[data-testid="connection-status-hidden"]')).toBeAttached();
      }
      expect(firstStreams, 'the first window kept its stream; it did not have to reconnect').toBe(1);
    } finally {
      await close();
    }
  });

  test('a stream the server ends normally is opened again', async ({ browser }, testInfo) => {
    testInfo.setTimeout(60000);
    const { page, close } = await newIsolatedUserPage(browser, BASE_URL, { roles: ['OUTREACH_WORKER'], label: 'reopen' });
    try {
      // The first stream ends at once, the way the server ends one normally. Later ones are real.
      let served = 0;
      await page.route(`**${STREAM}`, async (route) => {
        served++;
        if (served === 1) {
          await route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: 'id: 1\nevent: connected\ndata: {"heartbeatInterval":20000}\n\n',
          });
        } else {
          await route.continue();
        }
      });
      await page.goto(`${BASE_URL}/outreach`);

      // Reconnects after the 5 to 6 second wait; before the fix it never did.
      await expect.poll(() => served, { timeout: 20000, message: 'the page asked for a new stream' }).toBeGreaterThanOrEqual(2);
      await expect(page.locator('[data-testid="connection-status-reconnecting"]')).not.toBeVisible({ timeout: 10000 });
    } finally {
      await close();
    }
  });
});
