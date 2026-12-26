import { test, expect } from '@playwright/test';

/**
 * A page left open keeps its live connection, and does not keep asking the server for the same data.
 * (In v0.22.1 it reconnected every 5 seconds and fetched everything again each time.)
 *
 * Runs in a CoC of its own: other tests change beds in dev-coc all the time, and each change is a
 * good reason for this page to search again.
 */
const API_URL = process.env.API_URL || 'http://localhost:8080';

test('an open search page stays connected and quiet for 30 seconds', async ({ page }) => {
  test.slow();
  const login = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug: 'dev-coc-west', email: 'outreach@blueridge.fabt.org', password: 'admin123' }),
  });
  expect(login.ok).toBe(true);
  const { accessToken } = await login.json();
  await page.addInitScript((token) => localStorage.setItem('fabt_access_token', token), accessToken);

  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) requests.push(`${request.method()} ${url.pathname}`);
  });
  const connected = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream') && r.ok());
  await page.goto('/outreach');
  await connected;
  await page.waitForTimeout(2_000); // the page's own first requests

  requests.length = 0;
  await page.waitForTimeout(30_000);
  const repeated = requests.filter((r) => /notifications\/stream|queries\/beds|dv-referrals\/mine/.test(r));
  expect(repeated).toEqual([]);
});
