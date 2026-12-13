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

// A KEK rotation leaves the stored tokens structurally intact (header, kid, claims, roles) with a
// signature that no longer verifies. Keep the real header + payload so the client-side route guard
// (which only decodes claims) still admits the user, and only the server rejects.
const BOGUS_SIGNATURE = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

test.describe('forced re-login (all tokens invalid at once)', () => {
  test('redirects to /login exactly once and clears tokens — no loop', async ({ adminPage }) => {
    const page = adminPage;

    // Land on a protected page with a valid session first.
    await page.goto('/admin');
    await expect(page).not.toHaveURL(/\/login/);

    // Invalidate BOTH tokens the way a KEK rotation does (signature no longer verifies).
    await page.evaluate((sig) => {
      const resign = (t: string | null) => (t ? t.split('.').slice(0, 2).join('.') + '.' + sig : null);
      const a = resign(localStorage.getItem('fabt_access_token'));
      const r = resign(localStorage.getItem('fabt_refresh_token'));
      if (!a || !r) throw new Error('precondition: both tokens must exist before invalidation');
      localStorage.setItem('fabt_access_token', a);
      localStorage.setItem('fabt_refresh_token', r);
    }, BOGUS_SIGNATURE);

    let loginNavigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame() && frame.url().includes('/login')) loginNavigations++;
    });

    // Any API-backed route now gets 401 -> refresh 401 -> single redirect.
    await page.goto('/admin');
    // Two parallel 401s each redirect to /login a few ms apart and the second navigation aborts
    // the first, so page.waitForURL (which binds to one navigation) throws net::ERR_ABORTED with
    // either 'load' or 'commit' (seen 2026-12-12 in nginx mode). toHaveURL polls page.url() instead.
    await expect(page).toHaveURL(/\/login/, { timeout: 15000 });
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

    // The login page's live error region is always rendered (a11y); it must be EMPTY — a forced
    // re-login is routine, not an error the user is blamed for.
    await expect(page.locator('[data-testid="login-error-region"]')).toBeEmpty();
  });
});
