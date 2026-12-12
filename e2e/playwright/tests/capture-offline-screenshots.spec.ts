/**
 * Capture offline flow screenshots for demo/documentation.
 * Run: npx playwright test --config=playwright.config.ts capture-offline-screenshots.ts
 */
import { test } from '../fixtures/auth.fixture';

const SCREENSHOT_DIR = '../../demo/screenshots';

test('capture offline flow screenshots', async ({ browser }) => {
  // Use a fresh context at nginx URL for clean screenshots
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    baseURL: 'http://localhost:8081',
  });
  const page = await context.newPage();

  // Login as outreach
  await page.goto('/login');
  await page.locator('[data-testid="login-tenant-slug"]').fill('dev-coc');
  await page.locator('[data-testid="login-email"]').fill('outreach@dev.fabt.org');
  await page.locator('[data-testid="login-password"]').fill('admin123');
  await page.locator('[data-testid="login-submit"]').click();
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });
  await page.goto('/outreach');
  await page.waitForSelector('[data-testid^="hold-bed-"]', { timeout: 15000 });

  // Screenshot 1: Normal search results (pre-offline baseline)
  await page.screenshot({ path: `${SCREENSHOT_DIR}/02-bed-search.png`, fullPage: false });

  // Go offline
  await page.context().setOffline(true);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: false, writable: true, configurable: true });
    window.dispatchEvent(new Event('offline'));
  });
  await page.waitForTimeout(1000);

  // Screenshot 2: Offline banner
  await page.screenshot({ path: `${SCREENSHOT_DIR}/offline-01-banner.png`, fullPage: false });

  // Hold a bed while offline
  const holdBtn = page.locator('[data-testid^="hold-bed-"]').first();
  await holdBtn.click();
  await page.waitForTimeout(1500);

  // Screenshot 3: Hold queued state (amber clock)
  await page.screenshot({ path: `${SCREENSHOT_DIR}/offline-02-hold-queued.png`, fullPage: false });

  // Screenshot 4: Queue badge in header
  const badge = page.locator('[data-testid="queue-status-badge"]');
  if (await badge.isVisible()) {
    await badge.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/offline-03-queue-badge.png`, fullPage: false });
  }

  // Go online — capture replay
  await page.context().setOffline(false);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { value: true, writable: true, configurable: true });
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForTimeout(4000);

  // Screenshot 5: Replay toast notification
  await page.screenshot({ path: `${SCREENSHOT_DIR}/offline-04-replay-result.png`, fullPage: false });

  // Now capture the reservation hold flow (online, normal)
  await page.waitForTimeout(2000);
  const holdBtn2 = page.locator('[data-testid^="hold-bed-"]').first();
  if (await holdBtn2.isVisible()) {
    await holdBtn2.click();
    await page.waitForTimeout(2000);
    // Screenshot 6: Active hold with countdown
    await page.screenshot({ path: `${SCREENSHOT_DIR}/05-reservation-hold.png`, fullPage: false });
  }

  // Now capture notification bell
  const bell = page.locator('[data-testid="notification-bell"]');
  if (await bell.isVisible()) {
    await bell.click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/notif-01-header-bell.png`, fullPage: false });
  }

  await context.close();
});
