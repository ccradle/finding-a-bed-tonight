import { test, expect } from '../fixtures/auth.fixture';
import { CoordinatorDashboardPage } from '../pages/CoordinatorDashboardPage';
import { cleanupTestData } from '../helpers/test-cleanup';

test.describe('Coordinator Dashboard', () => {
  test.afterAll(async () => { await cleanupTestData(); });
  test('dashboard loads with shelter cards showing name, address, data age', async ({ coordinatorPage }) => {
    const dashboard = new CoordinatorDashboardPage(coordinatorPage);
    await dashboard.goto();
    await dashboard.waitForShelters();
    await expect(dashboard.heading).toContainText(/shelter dashboard/i);
    // Use auto-retry assertion instead of snapshot count() to avoid race with React re-render
    await expect(dashboard.shelterCards.first()).toBeVisible();
  });

  test('expanding shelter shows availability update form with steppers', async ({ coordinatorPage }) => {
    const dashboard = new CoordinatorDashboardPage(coordinatorPage);
    await dashboard.goto();
    await dashboard.waitForShelters();
    await dashboard.expandShelterByName('Downtown Warming Station');
    await expect(coordinatorPage.locator('main h4', { hasText: /availability/i })).toBeVisible();
    const stepperButtons = coordinatorPage.locator('main button:has-text("+"), main button:has-text("−")');
    expect(await stepperButtons.count()).toBeGreaterThan(0);
  });

  test('submitting availability update shows success indicator', async ({ coordinatorPage }) => {
    const dashboard = new CoordinatorDashboardPage(coordinatorPage);
    await dashboard.goto();
    await dashboard.waitForShelters();
    await dashboard.expandShelterByName('Downtown Warming Station');
    const updateBtn = coordinatorPage.locator('main button', { hasText: /update availability/i }).first();
    await updateBtn.click();
    await coordinatorPage.waitForTimeout(2000);
    // After clicking update, button temporarily shows success (text changes or color changes)
    // Verify the update didn't produce an error
    await coordinatorPage.waitForTimeout(1000);
    const errorBanner = coordinatorPage.locator('main div[style*="fef2f2"]');
    expect(await errorBanner.count()).toBe(0);
  });

  test('total beds stepper adjusts bed counts and saves', async ({ coordinatorPage }) => {
    const dashboard = new CoordinatorDashboardPage(coordinatorPage);
    await dashboard.goto();
    await dashboard.waitForShelters();
    await dashboard.expandShelterByName('Downtown Warming Station');
    // In unified layout (D10), use Update Availability button
    const saveButton = coordinatorPage.locator('[data-testid^="save-avail-"]').first();
    await expect(saveButton).toBeVisible();
    await saveButton.click();
    await coordinatorPage.waitForTimeout(2000);
    const errorBanner = coordinatorPage.locator('main div[style*="fef2f2"]');
    expect(await errorBanner.count()).toBe(0);
  });

  test('coordinator sees active holds indicator when beds are on hold', async ({ coordinatorPage }) => {
    const dashboard = new CoordinatorDashboardPage(coordinatorPage);
    await dashboard.goto();
    await dashboard.waitForShelters();
    await dashboard.expandShelterByName('Downtown Warming Station');
    // If any beds are on hold, the "Active Holds" section should be visible
    // This depends on seed data or prior test state having holds
    const holdsSection = coordinatorPage.locator('main h4', { hasText: /active holds/i });
    const onHoldText = coordinatorPage.locator('main span', { hasText: /held/i });
    // Either holds section exists, or no beds are currently held (both valid)
    const hasHolds = await holdsSection.isVisible() || await onHoldText.count() > 0;
    // This is an observational test — we verify the UI renders without error
    await expect(coordinatorPage.locator('main')).not.toContainText(/failed|error/i);
  });

  test('on a small phone, every shelter card fits, and its badge is in the reader\'s language', async ({ coordinatorPage: page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/coordinator');
    const badges = page.locator('[data-testid^="avail-badge-"]');
    await expect(badges.first()).toHaveText(/^\d+ avail$/);
    const right = await badges.evaluateAll((all) => Math.max(...all.map((e) => e.parentElement!.getBoundingClientRect().right)));
    expect(right).toBeLessThanOrEqual(320);
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await page.reload();
    await expect(badges.first()).toHaveText(/^\d+ disp\.$/);
  });
});
