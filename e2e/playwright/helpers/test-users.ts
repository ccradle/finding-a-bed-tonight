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

const API_URL = process.env.API_URL || 'http://localhost:8080';
const TENANT_SLUG = 'dev-coc';
const COC_ADMIN = { email: 'cocadmin@dev.fabt.org', password: 'admin123' };

export type IsolatedUser = {
  id: string;
  email: string;
  password: string;
  accessToken: string;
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
  const suffix = Math.random().toString(36).slice(2, 10);
  // `e2e-` prefix: TestResetController sweeps app_user rows matching
  // 'e2e-%' (also 'pwdtest-%', 'test-%'), so these users do not accumulate.
  const email = `e2e-${opts.label ?? 'iso'}-${suffix}@test.fabt.org`;
  const password = `Iso-${suffix}-Pass1!`;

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
  const { accessToken } = await login(email, password);
  return { id: created.id, email, password, accessToken };
}
