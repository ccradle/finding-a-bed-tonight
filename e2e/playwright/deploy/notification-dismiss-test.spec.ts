import { test, expect } from '@playwright/test';

/**
 * Tests notification dismiss behavior on the live demo site.
 * Requires 2 unread CRITICAL notifications for dv-outreach@dev.fabt.org.
 */
test.describe('Notification dismiss — CRITICAL notifications', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-tenant-slug').fill('dev-coc');
    await page.getByTestId('login-email').fill('dv-outreach@dev.fabt.org');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();
    await page.waitForURL(/\/(outreach|search|coordinator)/, { timeout: 15000 });
  });

  test('dismiss button persists to DB — notification does not return on refresh', async ({ page }) => {
    // Open bell dropdown
    await page.getByTestId('notification-bell-button').click();
    await expect(page.getByTestId('notification-panel')).toBeVisible();

    // Wait for notifications to load
    await page.waitForTimeout(1000);
    await page.screenshot({ path: 'notification-dismiss-01-before.png' });

    // Count dismiss buttons
    const dismissButtons = page.locator('[aria-label="Dismiss notification"]');
    const countBefore = await dismissButtons.count();
    console.log(`Notifications before dismiss: ${countBefore}`);

    if (countBefore === 0) {
      test.skip(true, 'No notifications to dismiss');
      return;
    }

    // Click the first dismiss button
    await dismissButtons.first().click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'notification-dismiss-02-after-click.png' });

    // Refresh the page
    await page.reload();
    await page.waitForLoadState('domcontentloaded');

    // Re-open bell
    await page.getByTestId('notification-bell-button').click();
    await expect(page.getByTestId('notification-panel')).toBeVisible();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: 'notification-dismiss-03-after-refresh.png' });

    // The dismissed notification should NOT come back
    const dismissButtonsAfter = page.locator('[aria-label="Dismiss notification"]');
    const countAfter = await dismissButtonsAfter.count();
    console.log(`Notifications after refresh: ${countAfter}`);

    expect(countAfter).toBeLessThan(countBefore);
  });
});
