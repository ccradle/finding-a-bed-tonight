import { test as base, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const API_URL = process.env.API_URL || 'http://localhost:8080';
const TENANT_SLUG = 'dev-coc';

const USERS = {
  admin: { email: 'admin@dev.fabt.org', password: 'admin123' },
  cocadmin: { email: 'cocadmin@dev.fabt.org', password: 'admin123' },
  outreach: { email: 'outreach@dev.fabt.org', password: 'admin123' },
  dvOutreach: { email: 'dv-outreach@dev.fabt.org', password: 'admin123' },
  // COORDINATOR role — the user who actually receives referral.requested and
  // surge.activated notifications per commit 9384fd1 (2026-04-08). Distinct
  // from `cocadmin` (COC_ADMIN role) which the legacy `coordinatorPage`
  // fixture confusingly points at.
  dvCoordinator: { email: 'dv-coordinator@dev.fabt.org', password: 'admin123' },
};

type Role = keyof typeof USERS;

/**
 * Check if the cached auth state has a valid (non-expired) access token.
 * Portfolio Lesson 42: Cached tokens expire (15-min lifespan for FABT).
 * If token is expired or will expire within 60 seconds, force re-login.
 */
/**
 * Refresh tokens ROTATE since v0.60 (auth-brute-force-and-refresh-rotation D7): every
 * refresh consumes the presented token and issues a successor, and replaying a consumed
 * token more than 10 s later revokes the whole family. A cached storage state that still
 * holds a rotated-out refresh token would therefore revoke the family mid-suite. Two
 * guards: (1) each fixture writes the context's CURRENT tokens back into the state file
 * after the test (see saveStateBack), and (2) a cached refresh token older than
 * PLAYWRIGHT_MAX_REFRESH_AGE_MIN (default 30) forces a fresh login.
 */
const MAX_REFRESH_AGE_MIN = Number(process.env.PLAYWRIGHT_MAX_REFRESH_AGE_MIN || 30);

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  while (payload.length % 4) payload += '=';
  try {
    return JSON.parse(Buffer.from(payload, 'base64').toString());
  } catch {
    return null;
  }
}

/**
 * Parallel workers share these files, so a reader must never see a half-written one:
 * write a temporary file, then rename it over the target. Windows can briefly refuse
 * the rename while another worker has the target open, hence the retries.
 */
function writeStateFile(stateFile: string, state: unknown): void {
  const tmp = `${stateFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(tmp, stateFile);
      return;
    } catch (e) {
      if (attempt === 20) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
}

const TOKEN_KEYS = new Set(['fabt_access_token', 'fabt_refresh_token']);

/**
 * Persist ONLY the rotated tokens back into the cached auth state. Writing the whole
 * storageState leaked every other localStorage key (fabt_locale, fabt_notif_hide_acted…)
 * from one test into all later tests of the same role — the first nginx-mode run of
 * v0.60.0 cascaded Spanish UI text into 12 unrelated specs.
 */
async function saveStateBack(context: BrowserContext, stateFile: string): Promise<void> {
  try {
    const live = await context.storageState();
    const cached = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
    for (const liveOrigin of live.origins || []) {
      const cachedOrigin = (cached.origins || []).find((o: { origin: string }) => o.origin === liveOrigin.origin);
      if (!cachedOrigin) continue;
      // The test signed out: POST /auth/logout revoked the whole refresh family server-side
      // (D7), so the cached tokens are dead even though the access token's exp still looks
      // fine to isAuthStateValid. Drop the cache so the next test logs in afresh — otherwise
      // every later test of this role bounces to /login (v0.60.0 nginx-mode runs: 5–8 cascaded
      // failures per run, all order-dependent).
      const liveHasTokens = (liveOrigin.localStorage || []).some((i) => TOKEN_KEYS.has(i.name));
      if (!liveHasTokens) {
        fs.unlinkSync(stateFile);
        return;
      }
      for (const item of liveOrigin.localStorage || []) {
        if (!TOKEN_KEYS.has(item.name)) continue;
        const slot = (cachedOrigin.localStorage || []).find((c: { name: string }) => c.name === item.name);
        if (slot) slot.value = item.value;
        else (cachedOrigin.localStorage ||= []).push({ name: item.name, value: item.value });
      }
    }
    writeStateFile(stateFile, cached);
  } catch {
    // Context already closed or page gone: the next fixture use re-validates and re-logs-in if needed.
  }
}

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/**
 * The saved sign-in, or null when there is none that still works. Returns what it read: another worker can
 * remove or replace the file at any moment, so checking the file and opening it again later is not safe.
 */
function readValidState(stateFile: string): StorageState | null {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
    const origins = state.origins || [];

    // Invalidate if the cached state is for a different origin (e.g., Vite :5173 vs nginx :8081).
    // localStorage is origin-scoped — tokens saved for one origin don't work on another.
    const currentBaseURL = process.env.BASE_URL || (process.env.NGINX === '1' ? 'http://localhost:8081' : 'http://localhost:5173');
    const cachedOrigin = origins[0]?.origin;
    if (cachedOrigin && !currentBaseURL.startsWith(cachedOrigin)) {
      return null;
    }

    let accessOk = false;
    let refreshOk = true;
    const nowSec = Math.floor(Date.now() / 1000);
    for (const origin of origins) {
      for (const item of origin.localStorage || []) {
        if (item.name === 'fabt_access_token' && item.value) {
          const decoded = decodeJwtPayload(item.value);
          if (!decoded) return null;
          // Valid if more than 60 seconds until expiry
          accessOk = Number(decoded.exp) > nowSec + 60;
        }
        if (item.name === 'fabt_refresh_token' && item.value) {
          const decoded = decodeJwtPayload(item.value);
          if (!decoded) return null;
          // A stale cached refresh token may already be rotated out: re-login rather than risk a family revocation.
          refreshOk = Number(decoded.iat) > nowSec - MAX_REFRESH_AGE_MIN * 60;
        }
      }
    }
    return accessOk && refreshOk ? state : null;
  } catch {
    return null;
  }
}

async function loginAndSaveState(page: Page, role: Role): Promise<StorageState> {
  const authDir = path.join(__dirname, '..', 'auth');
  const stateFile = path.join(authDir, `${role}.json`);

  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }

  // Navigate to login page and wait for form to be ready
  await page.goto('/login');
  await page.locator('[data-testid="login-tenant-slug"]').waitFor({ state: 'visible', timeout: 10000 });

  // Fill login form
  await page.locator('[data-testid="login-tenant-slug"]').fill(TENANT_SLUG);
  await page.locator('[data-testid="login-email"]').fill(USERS[role].email);
  await page.locator('[data-testid="login-password"]').fill(USERS[role].password);
  await page.locator('[data-testid="login-submit"]').click();

  // Wait for redirect away from login
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });

  // Save storage state
  const state = await page.context().storageState();
  writeStateFile(stateFile, state);
  return state;
}

/** Run a test with a page signed in as the role, reusing the saved sign-in when it still works. */
async function withSignedInPage(browser: Browser, role: Role, use: (page: Page) => Promise<void>): Promise<void> {
  const stateFile = path.join(__dirname, '..', 'auth', `${role}.json`);
  let storageState = readValidState(stateFile);
  if (!storageState) {
    const setupContext = await browser.newContext();
    storageState = await loginAndSaveState(await setupContext.newPage(), role);
    await setupContext.close();
  }
  const context = await browser.newContext({ storageState });
  await use(await context.newPage());
  await saveStateBack(context, stateFile);
  await context.close();
}

/**
 * Extended test fixture that provides pre-authenticated browser contexts per role.
 * Usage: import { test } from '../fixtures/auth.fixture';
 *        test('my test', async ({ outreachPage }) => { ... });
 *
 * Note: there is intentionally NO `platformOperatorPage` fixture here.
 * Platform-operator actions (Phase G-4.4 +) are backend API surface only —
 * v0.53 has no platform-operator UI. Tests that need a platform JWT call
 * `loginPlatformOperator()` from `../helpers/auth/platform-operator.ts` in
 * their `test.beforeEach` and use `platformAdminFetch()` for
 * `@PlatformAdminOnly` endpoint calls. See `platform-admin-access-log.spec.ts`
 * for the canonical pattern.
 */
export const test = base.extend<{
  outreachPage: Page;
  coordinatorPage: Page;
  adminPage: Page;
  dvOutreachPage: Page;
  dvCoordinatorPage: Page;
}>({
  outreachPage: ({ browser }, use) => withSignedInPage(browser, 'outreach', use),
  coordinatorPage: ({ browser }, use) => withSignedInPage(browser, 'cocadmin', use),
  adminPage: ({ browser }, use) => withSignedInPage(browser, 'admin', use),
  dvOutreachPage: ({ browser }, use) => withSignedInPage(browser, 'dvOutreach', use),
  // The REAL coordinator — dv-coordinator@dev.fabt.org, COORDINATOR role,
  // dvAccess=true, assigned to all three seed DV shelters. This is the user
  // who receives referral.requested and surge.activated seed notifications
  // per commit 9384fd1 (2026-04-08). Use this fixture anywhere you need an
  // actual coordinator, not the misnamed `coordinatorPage` which points at
  // cocadmin (COC_ADMIN role). That misnaming is tracked as Session 7+ debt.
  dvCoordinatorPage: ({ browser }, use) => withSignedInPage(browser, 'dvCoordinator', use),
});

export { expect };
export type { Page };
