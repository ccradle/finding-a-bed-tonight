import { test, expect } from '../fixtures/auth.fixture';
import { cleanupTestData } from '../helpers/test-cleanup';
import { newIsolatedUserPage } from '../helpers/test-users';

/**
 * DV Outreach Worker — Playwright E2E tests.
 *
 * Verifies the DV-authorized outreach worker persona (dv-outreach@dev.fabt.org):
 * - DV shelters visible in bed search results
 * - Addresses redacted per tenant dv_address_visibility policy
 * - "Request Referral" button shown (not "Hold This Bed") for DV shelters
 * - Referral request modal opens and submits
 * - Non-DV shelters show full address and "Hold This Bed" as normal
 *
 * Uses dvOutreachPage fixture (OUTREACH_WORKER with dvAccess=true).
 */

const DV_SHELTER_NAMES = ['Safe Haven DV Shelter', 'Harbor House', 'Bridges to Safety'];

test.describe('DV Outreach Worker', () => {
  test.beforeAll(async () => {
    await cleanupTestData();
  });

  test.afterAll(async () => {
    await cleanupTestData();
  });

  test('DV shelters visible in search results', async ({ dvOutreachPage }) => {
    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.waitForTimeout(2000);

    // At least one DV shelter should be visible in results
    let dvShelterFound = false;
    for (const name of DV_SHELTER_NAMES) {
      const slug = name.toLowerCase().replace(/\s+/g, '-');
      const card = dvOutreachPage.locator(`[data-testid="shelter-card-${slug}"]`);
      if (await card.count() > 0) {
        dvShelterFound = true;
        await expect(card).toBeVisible();
      }
    }
    expect(dvShelterFound).toBe(true);
  });

  test('DV shelter address is redacted', async ({ dvOutreachPage }) => {
    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.waitForTimeout(2000);

    // Find a DV shelter card and verify address is withheld
    for (const name of DV_SHELTER_NAMES) {
      const slug = name.toLowerCase().replace(/\s+/g, '-');
      const card = dvOutreachPage.locator(`[data-testid="shelter-card-${slug}"]`);
      if (await card.count() > 0) {
        await expect(card).toContainText('Address withheld for safety');
        // Should NOT contain actual street addresses
        await expect(card).not.toContainText('Undisclosed Ave');
        return;
      }
    }
    throw new Error('No DV shelter found in search results');
  });

  test('DV shelter shows Request Referral instead of Hold This Bed', async ({ dvOutreachPage }) => {
    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.waitForTimeout(3000);

    // DV shelters only show "Request Referral" when bedsAvailable > 0.
    // In full suite, prior test activity may have consumed DV shelter availability.
    const referralBtn = dvOutreachPage.locator('[data-testid^="request-referral-"]');
    if (await referralBtn.count() === 0) {
      test.skip(true, 'No DV shelters with available beds — prior test activity consumed availability');
      return;
    }

    await expect(referralBtn.first()).toBeVisible();

    // Verify NO "Hold This Bed" buttons exist on DV shelter cards
    for (const name of DV_SHELTER_NAMES) {
      const slug = name.toLowerCase().replace(/\s+/g, '-');
      const card = dvOutreachPage.locator(`[data-testid="shelter-card-${slug}"]`);
      if (await card.count() > 0) {
        const holdBtn = card.locator('[data-testid^="hold-bed-"]');
        expect(await holdBtn.count()).toBe(0);
      }
    }
  });

  test('Referral request modal opens and submits', async ({ browser, baseURL }) => {
    // #225 bucket C/E: an isolated DV outreach user (the shared dv-outreach@
    // seed user collides on "one pending referral per user and shelter" with
    // other specs); no fixed sleeps; the referral POST status is asserted so a
    // 409 is reported as such rather than as "modal still open".
    const { page: dvOutreachPage, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['OUTREACH_WORKER'], dvAccess: true, label: 'dvout' });
    try {
    const resultsLoaded = dvOutreachPage.waitForResponse((r) => r.url().includes('/api/v1/queries/beds'));
    await dvOutreachPage.goto('/outreach');
    await resultsLoaded;

    // DV shelters only show "Request Referral" when bedsAvailable > 0.
    const referralBtn = dvOutreachPage.locator('[data-testid^="request-referral-"]').first();
    if (await referralBtn.count() === 0) {
      test.skip(true, 'No DV shelters with available beds — prior test activity consumed availability');
      return;
    }

    await referralBtn.click();
    const modal = dvOutreachPage.getByTestId('referral-modal');
    await expect(modal).toBeVisible();

    await dvOutreachPage.getByTestId('referral-household-size').fill('2');
    await dvOutreachPage.getByTestId('referral-special-needs').fill('Wheelchair accessible');
    await dvOutreachPage.getByTestId('referral-callback').fill('919-555-0042');

    const submitBtn = dvOutreachPage.getByTestId('referral-submit');
    await expect(submitBtn).toBeEnabled();
    const [createResponse] = await Promise.all([
      dvOutreachPage.waitForResponse((r) => r.url().endsWith('/api/v1/dv-referrals') && r.request().method() === 'POST'),
      submitBtn.click(),
    ]);
    expect(createResponse.status(), `POST /api/v1/dv-referrals returned ${createResponse.status()}`).toBe(201);
    // The first referral button may belong to a DV shelter another spec
    // created (e.g. "E2E Test DV claim-inline ..."), so the headline is
    // asserted against the shelter the API says we referred to, not a list
    // of seed names.
    const { shelterName } = (await createResponse.json()) as { shelterName: string };
    expect(shelterName, 'create response carries shelterName').toBeTruthy();

    // Modal closes after a successful submission
    await expect(modal).not.toBeVisible({ timeout: 5000 });

    // My DV Referrals: shelter snapshot + time on primary line (dv-referral-token spec / Tomás a11y headline)
    // S5 fix: assert visibility instead of conditionally skipping (feedback_never_skip_silently)
    const referralsToggle = dvOutreachPage.locator('button', { hasText: /My DV Referrals/i });
    await expect(referralsToggle).toBeVisible({ timeout: 5000 });
    await referralsToggle.click();
    const panel = dvOutreachPage.getByTestId('my-referrals');
    await expect(panel).toBeVisible();

    // S7 fix: verify ARIA list semantics (Tomás Herrera — screen readers
    // announce "list, N items" on focus). role="list" is on the panel itself.
    await expect(panel).toHaveAttribute('role', 'list');
    const items = panel.locator('[role="listitem"]');
    expect(await items.count()).toBeGreaterThan(0);

    // Issue #92 core assertion: shelter name appears in the primary headline
    const primary = panel.locator('[data-testid^="referral-primary-line-"]').first();
    await expect(primary).toBeVisible();
    await expect(primary).toContainText(shelterName);
    await expect(primary).toContainText(/\d{1,2}:\d{2}/);
    } finally {
      await close();
    }
  });

  test('Non-DV shelters show full address and Hold This Bed', async ({ dvOutreachPage }) => {
    await dvOutreachPage.goto('/outreach');
    await dvOutreachPage.waitForTimeout(2000);

    // "Hold This Bed" buttons should exist for non-DV shelters
    const holdBtn = dvOutreachPage.locator('[data-testid^="hold-bed-"]');
    await expect(holdBtn.first()).toBeVisible();

    // A non-DV shelter card should show a real street address
    const nonDvCard = dvOutreachPage.locator('[data-testid="shelter-card-oak-city-community-shelter"]');
    if (await nonDvCard.count() > 0) {
      await expect(nonDvCard).toContainText('314 E Hargett St');
      await expect(nonDvCard).not.toContainText('Address withheld');
    }
  });
});
