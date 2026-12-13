import { test, expect } from '@playwright/test';
import * as OTPAuth from 'otpauth';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8081';
const API_URL = process.env.API_URL || 'http://localhost:8080';
const TENANT_SLUG = 'dev-coc';
const SCREENSHOT_DIR = '../../demo/screenshots/';

/**
 * Capture TOTP 2FA screenshots for the demo walkthrough.
 * Uses a dedicated test user to avoid polluting seed data.
 * Requires: --nginx --demo dev stack running.
 */
test.describe('TOTP Screenshot Capture', () => {

  let testUserEmail: string;
  let testUserId: string;
  let adminToken: string;

  test.beforeAll(async () => {
    // Login as admin via direct backend (bypasses demo guard)
    const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@dev.fabt.org', password: 'admin123', tenantSlug: TENANT_SLUG }),
    });
    const loginData = await loginRes.json();
    adminToken = loginData.accessToken;

    // Create a dedicated test user via direct backend
    testUserEmail = `totp-screenshot-${Date.now()}@dev.fabt.org`;
    const createRes = await fetch(`${API_URL}/api/v1/users`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testUserEmail,
        displayName: 'TOTP Screenshot User',
        password: 'ScreenshotTest123!',
        roles: ['OUTREACH_WORKER'],
        dvAccess: false,
      }),
    });
    const userData = await createRes.json();
    testUserId = userData.id;
  });

  test('27 - TOTP enrollment QR code', async ({ page }) => {
    // Login as the test user
    await page.goto(`${BASE_URL}/login`);
    await page.locator('[data-testid="login-tenant-slug"]').fill(TENANT_SLUG);
    await page.locator('[data-testid="login-email"]').fill(testUserEmail);
    await page.locator('[data-testid="login-password"]').fill('ScreenshotTest123!');
    await page.locator('[data-testid="login-submit"]').click();
    await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });

    // Navigate to Security settings
    await page.locator('button:has-text("Security")').click();
    await page.waitForTimeout(1000);

    await page.screenshot({ path: `${SCREENSHOT_DIR}27-totp-enrollment.png`, fullPage: false });
  });

  test('28 - Two-phase login TOTP input', async ({ page }) => {
    // First, enroll TOTP for the test user via API
    const loginRes = await fetch(`${API_URL}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: testUserEmail, password: 'ScreenshotTest123!', tenantSlug: TENANT_SLUG }),
    });
    const { accessToken } = await loginRes.json();

    // Start enrollment
    const enrollRes = await fetch(`${API_URL}/api/v1/auth/enroll-totp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const { secret, qrCodeUri } = await enrollRes.json();

    // Generate TOTP code and confirm enrollment
    const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(secret), digits: 6, period: 30 });
    const code = totp.generate();

    await fetch(`${API_URL}/api/v1/auth/confirm-totp-enrollment`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });

    // Now login again — should get MFA challenge
    await page.goto(`${BASE_URL}/login`);
    await page.locator('[data-testid="login-tenant-slug"]').fill(TENANT_SLUG);
    await page.locator('[data-testid="login-email"]').fill(testUserEmail);
    await page.locator('[data-testid="login-password"]').fill('ScreenshotTest123!');
    await page.locator('[data-testid="login-submit"]').click();

    // Wait for TOTP input to appear
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `${SCREENSHOT_DIR}28-totp-two-phase-login.png`, fullPage: false });
  });

  test('29 - Admin generate access code', async ({ page }) => {
    // Login as admin through nginx
    await page.goto(`${BASE_URL}/login`);
    await page.locator('[data-testid="login-tenant-slug"]').fill(TENANT_SLUG);
    await page.locator('[data-testid="login-email"]').fill('admin@dev.fabt.org');
    await page.locator('[data-testid="login-password"]').fill('admin123');
    await page.locator('[data-testid="login-submit"]').click();
    await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: 10000 });

    // Wait for admin panel users tab to load
    await page.locator('table').waitFor({ state: 'visible', timeout: 10000 });

    // Click "Access Code" button for a user
    const accessCodeBtn = page.locator('[data-testid^="generate-access-code-"]').first();
    if (await accessCodeBtn.count() > 0) {
      await accessCodeBtn.click();
      await page.waitForTimeout(2000);
    }

    await page.screenshot({ path: `${SCREENSHOT_DIR}29-admin-access-code.png`, fullPage: false });
  });

  test.afterAll(async () => {
    // Cleanup: deactivate test user via direct backend
    if (testUserId && adminToken) {
      await fetch(`${API_URL}/api/v1/users/${testUserId}/status`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: false }),
      });
    }
  });
});
