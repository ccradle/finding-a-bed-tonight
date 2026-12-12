import { test, expect } from '@playwright/test';

test.use({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 3.5,
  baseURL: process.env.BASE_URL || 'https://findabed.org',
});

test.setTimeout(90_000);

test('capture mobile header screenshots at Galaxy S25 Ultra dimensions', async ({ page }) => {
  const screenshotDir = '../';

  // 1. Login page
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${screenshotDir}mobile-header-01-login.png`, fullPage: false });

  // 2. Fill login form and submit
  await page.getByTestId('login-tenant-slug').fill('dev-coc');
  await page.getByTestId('login-email').fill('admin@dev.fabt.org');
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();

  // Wait for navigation away from /login
  await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 30000 });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${screenshotDir}mobile-header-02-landing.png`, fullPage: false });

  // 3. Outreach page
  await page.goto('/outreach', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${screenshotDir}mobile-header-03-outreach.png`, fullPage: false });

  // 4. Coordinator page
  await page.goto('/coordinator', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${screenshotDir}mobile-header-04-coordinator.png`, fullPage: false });

  // 5. Admin page
  await page.goto('/admin', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `${screenshotDir}mobile-header-05-admin.png`, fullPage: false });
});
