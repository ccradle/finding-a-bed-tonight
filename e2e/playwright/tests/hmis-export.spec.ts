import { test, expect } from '../fixtures/auth.fixture';

/**
 * HMIS Export Admin Tab — Playwright E2E tests.
 * Uses data-testid attributes for stable locators.
 */

test.describe('HMIS Export', () => {

  test('HMIS Export tab visible to admin', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    await adminPage.waitForTimeout(1000);
    const hmisTab = adminPage.locator('button', { hasText: /HMIS Export/i });
    await expect(hmisTab).toBeVisible();
  });

  test('data preview shows shelter inventory', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    await adminPage.waitForTimeout(1000);
    await adminPage.locator('button', { hasText: /HMIS Export/i }).click();
    await adminPage.waitForTimeout(2000);

    const preview = adminPage.getByTestId('hmis-preview');
    await expect(preview).toBeVisible();
    // Should have at least one row in the preview table
    const rows = preview.locator('tbody tr');
    expect(await rows.count()).toBeGreaterThan(0);
  });

  test('export history section loads', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    await adminPage.waitForTimeout(1000);
    await adminPage.locator('button', { hasText: /HMIS Export/i }).click();
    await adminPage.waitForTimeout(2000);

    const history = adminPage.getByTestId('hmis-history');
    await expect(history).toBeVisible();
  });

  test('Push Now is off while no vendor is set up', async ({ adminPage }) => {
    await adminPage.goto('/admin#hmisExport');
    await expect(adminPage.getByTestId('hmis-status')).toContainText('No HMIS vendors configured');
    await expect(adminPage.getByTestId('hmis-push-now')).toBeDisabled();
  });

  test.describe('with a vendor', () => {
    // Only the vendor list is made up: no vendor can be set up in the app yet.
    test.beforeEach(async ({ adminPage }) => {
      await adminPage.route('**/api/v1/hmis/status', (route) => route.fulfill({
        json: { vendors: [{ type: 'CLARITY', enabled: true, pushIntervalHours: 6 }], recentPushes: [], deadLetterCount: 0 },
      }));
      await adminPage.goto('/admin#hmisExport');
    });

    test('Push Now asks first, and the server accepts the push', async ({ adminPage: page }) => {
      let pushes = 0;
      page.on('request', (r) => { if (r.url().endsWith('/api/v1/hmis/push')) pushes++; });

      await page.getByTestId('hmis-push-now').click();
      await expect(page.getByTestId('hmis-push-confirm')).toContainText('CLARITY');
      await expect(page.getByTestId('hmis-push-cancel')).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('hmis-push-confirm')).toHaveCount(0);
      await expect(page.getByTestId('hmis-push-now')).toBeFocused();
      expect(pushes).toBe(0);

      await page.getByTestId('hmis-push-now').click();
      const answer = page.waitForResponse('**/api/v1/hmis/push');
      await page.getByTestId('hmis-push-send').click();
      expect((await answer).status()).toBe(200);
      await expect(page.getByTestId('hmis-push-message')).toContainText('Nothing was sent');
      await expect(page.getByTestId('hmis-push-now')).toBeFocused();
    });

    test('a push that fails says so, and the history gives the reason', async ({ adminPage: page }) => {
      await page.route('**/api/v1/hmis/push', (route) => route.fulfill({ status: 500, json: { error: 'internal_error', message: 'x', status: 500 } }));
      await page.route('**/api/v1/hmis/history*', (route) => route.fulfill({
        json: [{ vendorType: 'WELLSKY', pushTimestamp: '2026-12-26T12:00:00Z', status: 'FAILED', recordCount: 0, errorMessage: 'Nothing was sent: delivery to WellSky is not implemented' }],
      }));
      await page.getByTestId('hmis-push-now').click();
      await page.getByTestId('hmis-push-send').click();
      await expect(page.getByTestId('hmis-push-message')).toContainText('did not go through');
      await expect(page.getByTestId('hmis-history')).toContainText('delivery to WellSky is not implemented');
    });
  });

  test('export status section loads', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    await adminPage.waitForTimeout(1000);
    await adminPage.locator('button', { hasText: /HMIS Export/i }).click();
    await adminPage.waitForTimeout(2000);

    const status = adminPage.getByTestId('hmis-status');
    await expect(status).toBeVisible();
  });
});
