import { test, expect } from '../fixtures/auth.fixture';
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

  test('Clicking bell opens panel with empty state', async ({ outreachPage }) => {
    // This test asserts the rendered "empty state" of the notification
    // panel — the "No notifications" message that appears when the
    // outreach user has zero notifications in their list. The render
    // condition is `notifications.length === 0`, so read notifications
    // still count and we must DISMISS each one (not just mark-as-read)
    // to reach the empty state.
    //
    // Test pollution context: by the time this spec runs in the full
    // suite (alphabetically after dv-outreach-worker, bed-search,
    // reservation-* and others that use the outreach worker), the
    // outreach user has accumulated several real notifications from
    // those flows — bed hold expiries, shelter rejections, etc. The
    // test must drain the panel before asserting empty state. Doing
    // it via UI dismiss clicks (rather than wiping notifications via
    // a backend test endpoint) keeps this fix self-contained inside
    // the spec file and avoids touching shared test infrastructure
    // that other tests depend on.
    //
    // See task #123 for the full triage. The empty-state assertion
    // is preserved as the load-bearing check.
    // Wait for the list to load before opening the panel. On a fast stack the panel opened first,
    // the drain loop below saw no rows and stopped, and the rows arrived afterwards.
    const listLoaded = outreachPage.waitForResponse((r) => r.request().method() === 'GET' && /\/api\/v1\/notifications\?/.test(r.url()));
    await outreachPage.goto('/outreach');
    await expect(outreachPage.locator('main')).toBeVisible();
    await listLoaded;

    await outreachPage.locator('[data-testid="notification-bell-button"]').click();

    const panel = outreachPage.locator('[data-testid="notification-panel"]');
    await expect(panel).toBeVisible();
    // either the rows or the empty-state text: the list has rendered
    await expect(panel.getByRole('button', { name: /Dismiss notification|Descartar/i }).first().or(panel.getByText(/No notifications|Sin notificaciones/))).toBeVisible();

    // Drain whatever notifications happen to be in the user's list.
    // The dismiss button is the × inside each <li>, identified by its
    // aria-label "Dismiss notification" (i18n key notifications.dismiss).
    // We loop until the dismiss locator yields zero matches — bounded
    // at 30 iterations to fail fast if dismissal is somehow broken.
    const dismissButtons = panel.getByRole('button', { name: /Dismiss notification|Descartar/i });
    for (let i = 0; i < 30; i++) {
      const remaining = await dismissButtons.count();
      if (remaining === 0) break;
      // Always click .first() — clicking dismisses the row so subsequent
      // .first() targets the new first row, not a stale element handle.
      await dismissButtons.first().click();
      // Wait a beat for React state to update before re-counting. The
      // dismiss handler is synchronous on the client (no API round-trip)
      // so a small wait is enough — no need for waitForResponse.
      await outreachPage.waitForTimeout(50);
    }

    // Now the load-bearing assertion: the empty-state copy is rendered.
    await expect(panel).toContainText(/No notifications|Sin notificaciones/);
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
