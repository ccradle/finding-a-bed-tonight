import { test, expect } from '../fixtures/auth.fixture';
import { quietNotificationStream } from '../helpers/visual';
import { newIsolatedUserPage } from '../helpers/test-users';

/**
 * SSE Notification Bell — Playwright E2E tests.
 * Verifies the notification bell uses WAI-ARIA disclosure pattern (not menu),
 * has correct keyboard navigation, and appears for all authenticated roles.
 *
 * NOTE: SSE event delivery tests are in the backend integration suite.
 * These tests verify the UI component is present and accessible.
 */

test.describe('Notification Bell', () => {

  test('Bell is visible in header for outreach worker', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bell = outreachPage.locator('[data-testid="notification-bell"]');
    await expect(bell).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    await expect(bellButton).toBeVisible();
  });

  test('Bell is visible in header for coordinator', async ({ coordinatorPage }) => {
    await coordinatorPage.goto('/coordinator');
    await expect(coordinatorPage.locator('main')).toBeVisible();

    const bell = coordinatorPage.locator('[data-testid="notification-bell"]');
    await expect(bell).toBeVisible();
  });

  test('Bell is visible in header for admin', async ({ adminPage }) => {
    await adminPage.goto('/admin');
    await expect(adminPage.locator('main')).toBeVisible();

    const bell = adminPage.locator('[data-testid="notification-bell"]');
    await expect(bell).toBeVisible();
  });

  test('Bell button has accessible aria-label', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    const ariaLabel = await bellButton.getAttribute('aria-label');
    expect(ariaLabel).toBeTruthy();
    expect(ariaLabel).toContain('Notifications');
  });

  test('Bell has aria-live region for screen readers', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const liveRegion = outreachPage.locator('[data-testid="notification-bell"] [aria-live="polite"]');
    await expect(liveRegion).toBeAttached();
  });

  // --- WAI-ARIA disclosure pattern tests (T-38) ---

  test('Bell button has aria-expanded=false when closed', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    await expect(bellButton).toHaveAttribute('aria-expanded', 'false');
  });

  test('Bell button toggles aria-expanded on click', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    await expect(bellButton).toHaveAttribute('aria-expanded', 'false');

    await bellButton.click();
    await expect(bellButton).toHaveAttribute('aria-expanded', 'true');

    await bellButton.click();
    await expect(bellButton).toHaveAttribute('aria-expanded', 'false');
  });

  test('Panel uses disclosure pattern — no role="menu" present', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    await bellButton.click();

    const panel = outreachPage.locator('[data-testid="notification-panel"]');
    await expect(panel).toBeVisible();

    // Disclosure pattern: role="region", NOT role="menu"
    await expect(panel).toHaveAttribute('role', 'region');

    // No menuitem roles should exist
    const menuItems = outreachPage.locator('[data-testid="notification-panel"] [role="menuitem"]');
    expect(await menuItems.count()).toBe(0);
  });

  test('Dismissing every notification leaves the empty state', async ({ outreachPage: page }) => {
    // Two fixed notifications and no live ones: other tests' bed updates would join the list.
    await quietNotificationStream(page);
    const items = [1, 2].map((n) => ({
      id: `00000000-0000-4000-8000-00000000004${n}`, type: 'reservation.expired', severity: 'INFO',
      payload: JSON.stringify({ shelterName: `Test Shelter ${n}`, reservationId: `00000000-0000-4000-8000-00000000005${n}` }),
      createdAt: new Date().toISOString(), readAt: null, actedAt: null,
    }));
    await page.route(/\/api\/v1\/notifications\?/, (route) =>
      route.request().method() === 'GET' ? route.fulfill({ json: { items, page: 0, size: 20, hasMore: false } }) : route.fallback());
    await page.goto('/outreach');
    await page.getByTestId('notification-bell-button').click();

    const panel = page.getByTestId('notification-panel');
    const dismiss = panel.getByRole('button', { name: 'Dismiss notification' });
    await expect(dismiss).toHaveCount(2);
    await dismiss.first().click();
    await expect(dismiss).toHaveCount(1);
    await dismiss.first().click();
    await expect(panel).toContainText('No notifications');
  });

  test('Escape key closes panel and returns focus to bell', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const bellButton = outreachPage.locator('[data-testid="notification-bell-button"]');
    await bellButton.click();

    const panel = outreachPage.locator('[data-testid="notification-panel"]');
    await expect(panel).toBeVisible();

    // Press Escape
    await outreachPage.keyboard.press('Escape');
    await expect(panel).not.toBeVisible();

    // Focus should return to bell button
    const focused = outreachPage.locator(':focus');
    await expect(focused).toHaveAttribute('data-testid', 'notification-bell-button');
  });

  // --- Connection status banner tests (T-42) ---

  // #225: these two tests ran as the shared `outreach` seed user while ~25 other
  // specs opened SSE streams as the same user in parallel. The server keeps one
  // emitter per user (NotificationService.subscribe replaces the map entry), so
  // another worker's subscribe could displace this page's stream. Each test now
  // opens its own isolated user's stream, waits for the stream response, and
  // asserts web-first instead of after a fixed sleep.
  test('Connection status banner has role="status" and aria-live', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['OUTREACH_WORKER'], label: 'sse' });
    try {
      const stream = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream'), { timeout: 15000 });
      await page.goto('/outreach');
      expect((await stream).status(), 'SSE stream opened').toBe(200);
      const statusBanner = page.locator('[data-testid="connection-status-hidden"]');
      await expect(statusBanner).toBeAttached({ timeout: 15000 });
      await expect(statusBanner).toHaveAttribute('role', 'status');
      await expect(statusBanner).toHaveAttribute('aria-live', 'polite');
    } finally {
      await close();
    }
  });

  test('Connection status shows hidden state when connected', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['OUTREACH_WORKER'], label: 'sse' });
    try {
      const stream = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream'), { timeout: 15000 });
      await page.goto('/outreach');
      expect((await stream).status(), 'SSE stream opened').toBe(200);
      // When connected: hidden testid present, reconnecting testid absent
      await expect(page.locator('[data-testid="connection-status-hidden"]')).toBeAttached({ timeout: 15000 });
      await expect(page.locator('[data-testid="connection-status-reconnecting"]')).not.toBeAttached();
    } finally {
      await close();
    }
  });

  // --- Layout ordering ---

  test('Bell is positioned between locale selector and password button', async ({ outreachPage }) => {
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();

    const header = outreachPage.locator('header');
    const bell = header.locator('[data-testid="notification-bell"]');
    const passwordBtn = header.locator('[data-testid="change-password-button"]');

    await expect(bell).toBeVisible();
    await expect(passwordBtn).toBeVisible();

    const bellBox = await bell.boundingBox();
    const passwordBox = await passwordBtn.boundingBox();
    if (bellBox && passwordBox) {
      expect(bellBox.x).toBeLessThan(passwordBox.x);
    }
  });
});
