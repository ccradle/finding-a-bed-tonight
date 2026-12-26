import { defineConfig, devices } from '@playwright/test';

// Environment: BASE_URL for frontend, CI auto-detected by GitHub Actions
const isCI = !!process.env.CI;

// Nginx project is opt-in: NGINX=1 npx playwright test --project=nginx
// Default 'npx playwright test' runs chromium (Vite :5173) + platform.
// CI (e2e-tests.yml, #227) runs `nginx` + `platform` with BASE_URL=http://localhost:8081
// against the production nginx image; chromium remains the bare-Vite local default.
const includeNginx = process.env.NGINX === '1';

// Screenshot-capture specs produce documentation images against the nginx
// stack on :8081. They are not tests and are excluded from every default
// project; run them deliberately with CAPTURE=1 npx playwright test --project=capture
// (issue #225 bucket B).
const includeCapture = process.env.CAPTURE === '1';
const CAPTURE_SPECS = '**/capture-*.spec.ts';

// Platform-operator specs share a handful of seeded platform users whose TOTP
// codes are protected by a 90-second replay window (V88). Running them in
// parallel across workers made a second login inside the window fail with
// invalid_mfa_code and, after five, lock the account for every later spec
// (issue #225 bucket A). They live in their own project with in-file order
// preserved; CI runs that project with --workers=1. Per-spec users (F17)
// would allow parallelism again and remain a follow-up.
const PLATFORM_SPECS = ['**/platform-*.spec.ts', '**/observability.spec.ts'];

export default defineConfig({
  // Retires test-created shelters after the run; see global-teardown.ts for why.
  globalTeardown: './global-teardown.ts',
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  workers: isCI ? 3 : 1,
  reporter: [
    ['html', { open: isCI ? 'never' : 'on-failure' }],
    ['list'],
    ...(isCI ? [['./reporters/attention-reporter.ts'] as [string]] : []),
  ],
  use: {
    baseURL: process.env.BASE_URL || 'http://localhost:5173',
    // The first attempt, kept when it fails: a retry that passes does not show what went wrong.
    trace: isCI ? 'retain-on-first-failure' : 'off',
    screenshot: 'only-on-failure',
    // Block service workers — prevents stale cached JS from prior builds.
    // The PWA service worker (Workbox NetworkFirst) can serve old JavaScript
    // bundles that don't include the latest code changes, causing tests to
    // pass against stale code. See feedback_stale_sw_on_deploy.md.
    serviceWorkers: 'block',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: [CAPTURE_SPECS, ...PLATFORM_SPECS],
    },
    {
      name: 'platform',
      use: { ...devices['Desktop Chrome'] },
      testMatch: PLATFORM_SPECS,
      fullyParallel: false,
    },
    // Nginx proxy project — only included when NGINX=1 env var is set
    // Usage: NGINX=1 npx playwright test --project=nginx
    // Same spec set as chromium (platform specs excluded for the same TOTP
    // replay-window reason — run them with
    // BASE_URL=http://localhost:8081 npx playwright test --project=platform --workers=1,
    // which is what CI does), so the two projects never run a spec twice.
    ...(includeNginx ? [{
      name: 'nginx',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: 'http://localhost:8081',
      },
      testIgnore: [CAPTURE_SPECS, ...PLATFORM_SPECS],
    }] : []),
    // Documentation screenshot capture — opt-in only (CAPTURE=1), nginx stack required.
    ...(includeCapture ? [{
      name: 'capture',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: process.env.BASE_URL || 'http://localhost:8081',
      },
      testMatch: CAPTURE_SPECS,
      fullyParallel: false,
    }] : []),
  ],
});
