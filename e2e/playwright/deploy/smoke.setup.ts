import { test as setup, expect } from '@playwright/test';
import * as fs from 'fs';
import { BASE, AUTH_DIR, SMOKE_ROLES, SmokeRole, stateFile } from './smoke.auth';

/**
 * Post-deploy smoke: one API login per role, saved as Playwright storage state.
 *
 * Issue #203. The suite used to perform twelve fresh UI logins, each followed
 * by a full SPA page load (9 to 12 API calls). Against the container nginx
 * limiter that traffic exhausted the shared bucket mid-run and whichever
 * request lost was reported as a locator timeout. Playwright's documented
 * pattern is a setup project that authenticates once per role and reuses the
 * state (https://playwright.dev/docs/auth). The SPA keeps its session in
 * localStorage (`fabt_access_token`, `fabt_refresh_token`), so the state file
 * is written directly from the login response: no browser, no form submit.
 *
 * Tests that exist to prove the UI login flow itself (2, 5, 13, 14, 15) still
 * log in through the form. Everything else reuses these states.
 *
 * State files live in deploy/.auth/ (gitignored). They are rewritten on every
 * run, so a 15-minute access token lifetime is never a concern for a one-shot
 * smoke run.
 */

for (const [role, creds] of Object.entries(SMOKE_ROLES) as [SmokeRole, (typeof SMOKE_ROLES)[SmokeRole]][]) {
  setup(`authenticate ${role} via API`, async ({ request }) => {
    const response = await request.post(`${BASE}/api/v1/auth/login`, {
      data: { tenantSlug: creds.tenantSlug, email: creds.email, password: creds.password },
    });
    // A 429 here is the limiter, not a product defect. Name it so the run log
    // says what happened instead of failing on a missing token later.
    expect(response.status(), `login for ${role} returned ${response.status()} (429 = edge rate limiter)`).toBe(200);
    const body = (await response.json()) as { accessToken: string; refreshToken: string };
    expect(body.accessToken).toBeTruthy();
    expect(body.refreshToken).toBeTruthy();

    const origin = new URL(BASE).origin;
    const state = {
      cookies: [],
      origins: [
        {
          origin,
          localStorage: [
            { name: 'fabt_access_token', value: body.accessToken },
            { name: 'fabt_refresh_token', value: body.refreshToken },
          ],
        },
      ],
    };
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    fs.writeFileSync(stateFile(role), JSON.stringify(state, null, 2));
  });
}
