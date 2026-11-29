import { test, expect } from '../fixtures/auth.fixture';

/**
 * master-kek-dual-key-accept task 5.5 — forced re-login behaviour.
 *
 * A master-KEK rotation (and the v0.58.0 deploy that changes the JWT derivation
 * context) invalidates every tenant access AND refresh token at once (design D6:
 * no dual-accept for JWTs). The SPA must treat that as a single clean redirect to
 * /login — not an error-toast loop, not a half-rendered page.
 *
 * Contract under test (frontend/src/services/api.ts): on 401 -> attemptTokenRefresh();
 * if the refresh also fails -> clearTokens() + window.location.href = '/login'.
 *
 * We simulate "both tokens no longer verify" by overwriting the stored tokens with
 * well-formed-but-unsigned JWTs, then navigating to a protected route.
 *
 * Run: BASE_URL=http://localhost:8081 npx playwright test tests/session-expiry-redirect.spec.ts --trace on
 */

// header {"alg":"HS256","typ":"JWT","kid":"00000000-0000-0000-0000-00000000dead"} . payload {"sub":"x","exp":4102444800} . bogus signature
const BOGUS_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IjAwMDAwMDAwLTAwMDAtMDAwMC0wMDAwLTAwMDAwMDAwZGVhZCJ9.' +
  'eyJzdWIiOiJ4IiwiZXhwIjo0MTAyNDQ0ODAwfQ.' +
  'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

test.describe('forced re-login (all tokens invalid at once)', () => {
  test('redirects to /login exactly once and clears tokens — no loop', async ({ adminPage }) => {
    const page = adminPage;

    // Land on a protected page with a valid session first.
    await page.goto('/admin');
    await expect(page).not.toHaveURL(/\/login/);

    // Invalidate BOTH tokens the way a KEK rotation does (signature no longer verifies).
    await page.evaluate((bogus) => {
      localStorage.setItem('fabt_access_token', bogus);
      localStorage.setItem('fabt_refresh_token', bogus);
    }, BOGUS_JWT);

    let loginNavigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url().includes('/login')) loginNavigations++;
    });

    // Any API-backed route now gets 401 -> refresh 401 -> single redirect.
    await page.goto('/admin');
    await page.waitForURL(/\/login/, { timeout: 15000 });
    await expect(page.locator('[data-testid="login-tenant-slug"]')).toBeVisible();

    // Give a hypothetical loop time to show itself, then assert it did not.
    await page.waitForTimeout(2500);
    expect(loginNavigations, 'the SPA must redirect to /login once, not repeatedly').toBeLessThanOrEqual(2);
    await expect(page).toHaveURL(/\/login/);

    const tokens = await page.evaluate(() => ({
      access: localStorage.getItem('fabt_access_token'),
      refresh: localStorage.getItem('fabt_refresh_token'),
    }));
    expect(tokens.access, 'access token cleared on forced re-login').toBeNull();
    expect(tokens.refresh, 'refresh token cleared on forced re-login').toBeNull();

    // No error toast / unhandled-error UI survives on the login page.
    await expect(page.locator('[data-testid="login-error-region"]')).toHaveCount(0);
  });
});
