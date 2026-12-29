import { test, expect, type Page } from '../fixtures/auth.fixture';
import { createTestDvShelter, loginAsSeedUser, retireTestShelter, setupTestReferral } from '../helpers/dv-escalation-helpers';

/**
 * DV Opaque Referral — Playwright E2E tests.
 * Uses data-testid attributes for stable locators.
 *
 * NOTE: These tests require a DV shelter with dvAccess user.
 * The admin user (PLATFORM_ADMIN with dvAccess=true) is used for both roles.
 */

test.describe('DV Opaque Referral', () => {

  test('DV shelter search result shows Request Referral instead of Hold', async ({ adminPage }) => {
    // Admin has dvAccess=true, so DV shelters appear in search
    await adminPage.goto('/outreach');
    const referralBtn = adminPage.locator('[data-testid^="request-referral-"]').first();
    await expect(referralBtn).toBeVisible({ timeout: 10_000 });
    await expect(adminPage.locator('[data-testid^="hold-bed-"]').first()).toBeVisible();
    // the same shelter offers no hold
    const shelterId = (await referralBtn.getAttribute('data-testid'))!.slice('request-referral-'.length, 'request-referral-'.length + 36);
    await expect(adminPage.locator(`[data-testid^="hold-bed-${shelterId}"]`)).toHaveCount(0);
  });

  test('Referral request modal opens and can be filled', async ({ adminPage }) => {
    await adminPage.goto('/outreach');
    await adminPage.locator('[data-testid^="request-referral-"]').first().click({ timeout: 10_000 });

    // Modal should be visible
    const modal = adminPage.getByTestId('referral-modal');
    await expect(modal).toBeVisible();

    // Fill form
    await adminPage.getByTestId('referral-household-size').fill('3');
    await adminPage.getByTestId('referral-special-needs').fill('Wheelchair accessible');
    await adminPage.getByTestId('referral-callback').fill('919-555-0042');

    // Urgency buttons should be visible
    const urgencyContainer = adminPage.getByTestId('referral-urgency');
    await expect(urgencyContainer).toBeVisible();

    // Submit button should be enabled once callback is filled
    const submitBtn = adminPage.getByTestId('referral-submit');
    await expect(submitBtn).toBeEnabled();
  });

  test('My Referrals section shows pending token', async ({ adminPage }) => {
    // its own shelter: one user can have only one pending referral at each
    const adminToken = await loginAsSeedUser('admin');
    const shelterId = await createTestDvShelter(adminToken, 'my-referrals', 400);
    try {
      await adminPage.goto('/outreach');
      await adminPage.locator(`[data-testid^="request-referral-${shelterId}"]`).click({ timeout: 10_000 });
      await expect(adminPage.getByTestId('referral-modal')).toBeVisible();
      await adminPage.getByTestId('referral-household-size').fill('2');
      await adminPage.getByTestId('referral-callback').fill('919-555-9999');
      const [createResponse] = await Promise.all([
        adminPage.waitForResponse((r) => r.url().endsWith('/api/v1/dv-referrals') && r.request().method() === 'POST'),
        adminPage.getByTestId('referral-submit').click(),
      ]);
      expect(createResponse.status(), 'POST /api/v1/dv-referrals').toBe(201);

      const referralsToggle = adminPage.locator('button', { hasText: /My DV Referrals/i });
      // #419: the list opens by itself after a request is sent.
      await expect(referralsToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(adminPage.getByTestId('my-referrals')).toBeVisible();
    } finally {
      await retireTestShelter(adminToken, shelterId);
    }
  });

  /**
   * Create a shelter and a pending referral for this test alone, and open it on the coordinator page.
   * These tests used to look for any pending referral and pass without checking anything when there was none.
   */
  async function openPendingReferral(page: Page, label: string) {
    const made = await setupTestReferral(label);
    await page.goto(`/coordinator?referralId=${made.referralId}`);
    await expect(page.getByTestId(`screening-${made.referralId}`)).toBeVisible({ timeout: 10_000 });
    return { ...made, accept: page.getByTestId(`accept-referral-${made.referralId}`), reject: page.getByTestId(`reject-referral-${made.referralId}`),
      countdown: page.getByTestId(`referral-countdown-${made.referralId}`), expired: page.getByTestId(`referral-expired-badge-${made.referralId}`) };
  }
  /** Give every pending referral the page loads this many seconds left. */
  async function withSecondsLeft(page: Page, remainingSeconds: number) {
    await page.route('**/api/v1/dv-referrals/pending?*', async (route) => {
      const response = await route.fetch();
      const rows = (await response.json()) as Record<string, unknown>[];
      await route.fulfill({ response, json: rows.map((r) => ({ ...r, remainingSeconds })) });
    });
  }
  /** What the page is told over the live connection when a referral expires. */
  const expireOnPage = (page: Page, id: string) =>
    page.evaluate((tokenId) => window.dispatchEvent(new CustomEvent('fabt:referral-expired', { detail: { tokenIds: [tokenId] } })), id);
  const answerExpired = (page: Page, action: 'accept' | 'reject') =>
    page.route(`**/api/v1/dv-referrals/*/${action}`, (route) => route.fulfill({ status: 409, json: { message: 'Token has expired', status: 409 } }));
  const EXPIRED_ERROR = 'This referral has expired and can no longer be accepted or rejected.';

  test('Coordinator sees pending referral badge on DV shelter', async ({ adminPage }) => {
    const { shelterId } = await openPendingReferral(adminPage, 'badge');
    await expect(adminPage.getByTestId(`referral-badge-${shelterId}`)).toBeVisible();
  });

  test('Coordinator screening view shows operational data', async ({ adminPage }) => {
    const { referralId, accept, reject } = await openPendingReferral(adminPage, 'screening');
    const row = adminPage.getByTestId(`screening-${referralId}`);
    await expect(row).toContainText('2 persons');
    await expect(row).toContainText('URGENT');
    await expect(row).toContainText('919-555-0099');
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
  });

  test('Accept referral: it leaves the list, and the worker sees the phone and no address', async ({ adminPage, dvOutreachPage }) => {
    const { referralId, accept } = await openPendingReferral(adminPage, 'accept');
    const [answer] = await Promise.all([
      adminPage.waitForResponse((r) => r.url().endsWith(`/api/v1/dv-referrals/${referralId}/accept`)),
      accept.click(),
    ]);
    expect(answer.status()).toBe(200);
    await expect(adminPage.getByTestId(`screening-${referralId}`)).toHaveCount(0);

    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.locator('button', { hasText: /My DV Referrals/i }).click();
    await expect(dvOutreachPage.getByTestId(`referral-phone-${referralId}`)).toContainText('919-555-0099');
    await expect(dvOutreachPage.getByTestId('my-referrals')).not.toContainText('123 Test St');
  });

  test('Active referral countdown shows minutes only, and buttons are enabled', async ({ adminPage }) => {
    const { countdown, accept, reject } = await openPendingReferral(adminPage, 'countdown');
    await expect(countdown).toHaveText(/^\d+m remaining$/);
    await expect(accept).toBeEnabled();
    await expect(reject).toBeEnabled();
  });

  test('Expired referral shows disabled buttons and badge without a page refresh', async ({ adminPage }) => {
    const { referralId, accept, reject, expired } = await openPendingReferral(adminPage, 'expired-live');
    await expect(accept).toBeEnabled();
    await expireOnPage(adminPage, referralId);
    await expect(expired).toBeVisible();
    await expect(accept).toBeDisabled();
    await expect(reject).toBeDisabled();
  });

  test('Clicking expired accept shows expiration error message', async ({ adminPage }) => {
    const { accept } = await openPendingReferral(adminPage, 'expired-accept');
    await answerExpired(adminPage, 'accept');
    await accept.click();
    await expect(adminPage.getByText(EXPIRED_ERROR)).toBeVisible();
  });

  test('Clicking reject on expired referral shows expiration error', async ({ adminPage }) => {
    const { referralId, reject } = await openPendingReferral(adminPage, 'expired-reject');
    await answerExpired(adminPage, 'reject');
    await reject.click();
    await adminPage.getByTestId(`reject-reason-${referralId}`).fill('Test reason');
    await adminPage.getByTestId(`reject-confirm-${referralId}`).click();
    await expect(adminPage.getByText(EXPIRED_ERROR)).toBeVisible();
  });

  test('Countdown reaches zero and buttons disable', async ({ adminPage }) => {
    await withSecondsLeft(adminPage, 4);
    const { accept, reject, expired } = await openPendingReferral(adminPage, 'countdown-zero');
    await expect(expired).toBeVisible({ timeout: 10_000 });
    await expect(accept).toBeDisabled();
    await expect(reject).toBeDisabled();
  });

  test('Countdown format shows minutes and seconds below 5 minutes', async ({ adminPage }) => {
    await withSecondsLeft(adminPage, 299);
    const { countdown } = await openPendingReferral(adminPage, 'countdown-seconds');
    await expect(countdown).toHaveText(/^4m \d+s remaining$/);
    const first = await countdown.textContent();
    await expect(countdown).not.toHaveText(first!); // it is counting
  });

  test('Spanish locale shows translated expiration text', async ({ adminPage }) => {
    await adminPage.addInitScript(() => localStorage.setItem('fabt_locale', 'es'));
    const { referralId, countdown, expired } = await openPendingReferral(adminPage, 'spanish');
    await expect(countdown).toHaveText(/^\d+m restantes$/);
    await expireOnPage(adminPage, referralId);
    await expect(expired).toHaveText('Expirada');
  });

  test('Reject referral shows decline reason to worker', async ({ adminPage, dvOutreachPage }) => {
    const { referralId, reject } = await openPendingReferral(adminPage, 'reject');
    const reason = `No capacity for pets ${referralId.slice(0, 8)}`;
    await reject.click();
    await adminPage.getByTestId(`reject-reason-${referralId}`).fill(reason);
    await adminPage.getByTestId(`reject-confirm-${referralId}`).click();
    await expect(adminPage.getByTestId(`screening-${referralId}`)).toHaveCount(0);

    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.locator('button', { hasText: /My DV Referrals/i }).click();
    await expect(dvOutreachPage.getByTestId('my-referrals')).toContainText(reason);
  });
});
