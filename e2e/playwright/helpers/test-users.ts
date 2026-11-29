/**
 * Isolated test users (issue #225 bucket E).
 *
 * Several specs created DV referrals as the shared seed user
 * `dv-outreach@dev.fabt.org` against the first DV shelter. The backend
 * rejects a second PENDING referral for the same referring user and shelter
 * with 409, so tests running in parallel workers (and tests that left a
 * referral pending from an earlier spec) collided with each other. Each test
 * that creates referrals now gets its own user, per the project rule that
 * Playwright tests create their own data.
 *
 * Users are created through the admin API as `cocadmin` (COC_ADMIN manages
 * tenant users) and are swept by `cleanupTestData()` / the test reset
 * endpoint like every other test-created row.
 */

import type { Browser, Page } from '@playwright/test';
import { randomBytes } from 'crypto';

const API_URL = process.env.API_URL || 'http://localhost:8080';
const TENANT_SLUG = 'dev-coc';
const COC_ADMIN = { email: 'cocadmin@dev.fabt.org', password: 'admin123' };

export type IsolatedUser = {
  id: string;
  email: string;
  password: string;
  accessToken: string;
  refreshToken?: string;
};

export type IsolatedUserOptions = {
  /** Backend role names, e.g. ['OUTREACH_WORKER'] or ['COORDINATOR']. */
  roles: string[];
  dvAccess?: boolean;
  /** Short label for the generated email, e.g. 'dvout'. */
  label?: string;
};

async function login(email: string, password: string): Promise<{ accessToken: string }> {
  const resp = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug: TENANT_SLUG, email, password }),
  });
  if (!resp.ok) {
    throw new Error(`login as ${email} failed: ${resp.status} ${await resp.text()}`);
  }
  return resp.json() as Promise<{ accessToken: string }>;
}

/**
 * Create a fresh dev-coc user with the given roles and log it in.
 * The email carries a random suffix so parallel workers never share a user.
 */
export async function createIsolatedUser(opts: IsolatedUserOptions): Promise<IsolatedUser> {
  // crypto, not Math.random: the suffix feeds a password, and CodeQL
  // (js/insecure-randomness) flags Math.random in that position. Throwaway
  // test credential either way, but the rule is right and the fix is free.
  const suffix = randomBytes(6).toString('hex');
  // `e2e-` prefix: TestResetController sweeps app_user rows matching
  // 'e2e-%' (also 'pwdtest-%', 'test-%'), so these users do not accumulate.
  const email = `e2e-${opts.label ?? 'iso'}-${suffix}@test.fabt.org`;
  const password = `Iso-${randomBytes(12).toString('base64url')}-Pass1!`;

  const { accessToken: adminToken } = await login(COC_ADMIN.email, COC_ADMIN.password);
  const create = await fetch(`${API_URL}/api/v1/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      email,
      displayName: `Isolated ${opts.label ?? 'user'} ${suffix}`,
      password,
      roles: opts.roles,
      dvAccess: opts.dvAccess ?? false,
    }),
  });
  if (create.status !== 201) {
    throw new Error(`createIsolatedUser: POST /api/v1/users returned ${create.status} ${await create.text()}`);
  }
  const created = (await create.json()) as { id: string };
  const { accessToken, refreshToken } = (await login(email, password)) as { accessToken: string; refreshToken?: string };
  return { id: created.id, email, password, accessToken, refreshToken };
}

/**
 * A page in a fresh browser context whose session belongs to a newly created
 * isolated user, seeded the way the SPA stores it (localStorage tokens for the
 * app origin). No UI login. Close the returned context when done.
 */
export async function newIsolatedUserPage(
  browser: Browser,
  baseURL: string,
  opts: IsolatedUserOptions,
): Promise<{ page: Page; user: IsolatedUser; close: () => Promise<void> }> {
  const user = await createIsolatedUser(opts);
  const context = await browser.newContext({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: new URL(baseURL).origin,
          localStorage: [
            { name: 'fabt_access_token', value: user.accessToken },
            ...(user.refreshToken ? [{ name: 'fabt_refresh_token', value: user.refreshToken }] : []),
          ],
        },
      ],
    },
  });
  const page = await context.newPage();
  return { page, user, close: () => context.close() };
}
