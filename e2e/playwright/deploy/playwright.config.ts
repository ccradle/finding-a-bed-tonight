import { defineConfig, devices } from '@playwright/test';

/**
 * Deployment verification config, isolated from the main test suite.
 *
 * These specs target the live demo site or the rehearsal nginx. They are NOT
 * part of the regression suite and never run via the default
 * `npx playwright test` command.
 *
 * Usage (from e2e/playwright, on the operator laptop; the VM has no Playwright):
 *   FABT_BASE_URL=https://findabed.org npx playwright test --config=deploy/playwright.config.ts \
 *       --project=chromium --reporter=list post-deploy-smoke
 *
 * Acceptance runs (issue #203: three consecutive first-attempt passes) add
 * `--fail-on-flaky-tests` so a retry-rescued run is not reported green.
 *
 * Projects:
 *   setup    - logs the dev-coc roles in through the API once and writes
 *              storage state to deploy/.auth/ (gitignored). Runs first.
 *   chromium - the smoke specs; depends on setup, so `--project=chromium`
 *              still runs setup.
 *
 * Cross-tenant smoke (Phase 5.3): tests/cross-tenant-isolation.spec.ts is
 * also a regression spec and is included here via testMatch (8 stateless API
 * calls + 1 login).
 */
// No default: a run with no address used to go to production without saying so (2026-12-20, a local
// check of a new smoke step ran against findabed.org). Name the target every time.
const BASE = process.env.FABT_BASE_URL ?? process.env.BASE_URL;
if (!BASE) {
  throw new Error('Set FABT_BASE_URL (for example https://findabed.org after a deploy, or http://localhost:8081 locally). The smoke suite has no default target.');
}

export default defineConfig({
  testDir: '..',
  testMatch: [
    'deploy/**/*.spec.ts',
    'tests/cross-tenant-isolation.spec.ts',
  ],
  fullyParallel: false,
  // One retry so a transient edge rejection is visible as "flaky" (with its
  // trace) rather than aborting the run; acceptance runs pass
  // --fail-on-flaky-tests so a rescued run still fails the gate.
  retries: Number(process.env.SMOKE_RETRIES ?? 1),
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: BASE,
    trace: 'on',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testDir: '.',
      testMatch: /smoke\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      dependencies: ['setup'],
    },
  ],
});
