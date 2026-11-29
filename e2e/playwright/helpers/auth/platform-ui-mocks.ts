import type { Page } from '@playwright/test';

/**
 * Route mocks for platform-operator UI specs that run with a fake JWT
 * (issue #225 bucket A residual).
 *
 * Since platform-observability-split (#174, 2026-05-03) PlatformDashboard
 * fetches GET /api/v1/platform/observability on mount through platformFetch.
 * With a fake JWT the real backend answers 401, platformFetch treats that as
 * a bad token, clears sessionStorage and redirects to /platform/login, so the
 * banner, dashboard and post-enrol assertions never got a chance. Any spec
 * that injects a fake platform JWT and lands on the dashboard must mock this
 * endpoint; platform-ui-dashboard.spec.ts already did, which is why it kept
 * passing.
 */
export async function mockPlatformObservability(page: Page): Promise<void> {
  await page.route('**/api/v1/platform/observability', async (route, request) => {
    if (request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          prometheusEnabled: true,
          tracingEnabled: false,
          tracingEndpoint: 'http://localhost:4318/v1/traces',
          monitorStaleIntervalMinutes: 5,
          monitorDvCanaryIntervalMinutes: 15,
          monitorTemperatureIntervalMinutes: 60,
        }),
      });
      return;
    }
    await route.fallback();
  });
}
