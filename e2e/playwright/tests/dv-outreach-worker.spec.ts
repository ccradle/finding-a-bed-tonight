import { test, expect } from '../fixtures/auth.fixture';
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

const API_URL = process.env.API_URL || 'http://localhost:8080';
// Seed DV shelters; still used by the "Request Referral instead of Hold" test.
const DV_SHELTER_NAMES = ['Safe Haven DV Shelter', 'Harbor House', 'Bridges to Safety'];

/** Admin (COC_ADMIN) token for creating test shelters and setting availability. */
async function adminLogin(): Promise<string> {
  const res = await fetch(`${API_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug: 'dev-coc', email: 'admin@dev.fabt.org', password: 'admin123' }),
  });
  expect(res.ok, 'admin login').toBeTruthy();
  return ((await res.json()) as { accessToken: string }).accessToken;
}

test.describe('DV Outreach Worker', () => {
  // #225: these two tests hunted for the SEED DV shelters by name. Once other
  // specs started creating referrals as isolated users, the seed DV shelters'
  // availability was consumed by parallel workers and they dropped out of the
  // results, so "visible" became a property of the whole run, not of this
  // test. Each test now creates its own DV shelter with open beds and asserts
  // on that card (isolated test data; name prefix is swept by the reset endpoint).
  async function createVisibleDvShelter(): Promise<{ id: string; slug: string }> {
    const adminToken = await adminLogin();
    const name = `E2E Test DV Visible ${Date.now()}`;
    const created = await fetch(`${API_URL}/api/v1/shelters`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        addressStreet: '1 Undisclosed Ave', addressCity: 'Raleigh', addressState: 'NC', addressZip: '27601',
        phone: '919-555-0997', dvShelter: true,
        constraints: {
          sobrietyRequired: false, idRequired: false, referralRequired: false,
          petsAllowed: false, wheelchairAccessible: true, populationTypesServed: ['DV_SURVIVOR'],
        },
        capacities: [{ populationType: 'DV_SURVIVOR', bedsTotal: 10 }],
      }),
    });
    expect(created.status, 'DV shelter created').toBe(201);
    const { id } = (await created.json()) as { id: string };
    const avail = await fetch(`${API_URL}/api/v1/shelters/${id}/availability`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ populationType: 'DV_SURVIVOR', bedsTotal: 10, bedsOccupied: 0, bedsOnHold: 0, acceptingNewGuests: true }),
    });
    expect(avail.status, 'DV availability set').toBe(200);
    return { id, slug: name.toLowerCase().replace(/\s+/g, '-') };
  }

  test('DV shelters visible in search results', async ({ dvOutreachPage }) => {
    const { slug } = await createVisibleDvShelter();
    const resultsLoaded = dvOutreachPage.waitForResponse((r) => r.url().includes('/api/v1/queries/beds'));
    await dvOutreachPage.goto('/outreach');
    await resultsLoaded;
    await expect(dvOutreachPage.locator(`[data-testid="shelter-card-${slug}"]`)).toBeVisible({ timeout: 10000 });
  });

  test('DV shelter address is redacted', async ({ dvOutreachPage }) => {
    const { slug } = await createVisibleDvShelter();
    const resultsLoaded = dvOutreachPage.waitForResponse((r) => r.url().includes('/api/v1/queries/beds'));
    await dvOutreachPage.goto('/outreach');
    await resultsLoaded;
    const card = dvOutreachPage.locator(`[data-testid="shelter-card-${slug}"]`);
    await expect(card).toBeVisible({ timeout: 10000 });
    await expect(card).toContainText('Address withheld for safety');
    // The real street must never reach a DV-redacted card
    await expect(card).not.toContainText('Undisclosed Ave');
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
    // #419: the worker is told it was sent, and warned not to send anyone yet.
    const sent = dvOutreachPage.getByTestId('referral-sent');
    await expect(sent).toHaveAttribute('role', 'status');
    await expect(sent).toContainText(`Screening request sent to ${shelterName}`);
    await expect(sent).toContainText('Do not send anyone until it is accepted');
    // #419: the list opens by itself, and sits above the results, not below them.
    await expect(referralsToggle).toHaveAttribute('aria-expanded', 'true');
    const panel = dvOutreachPage.getByTestId('my-referrals');
    await expect(panel).toBeVisible();
    const toggleTop = (await referralsToggle.boundingBox())!.y;
    const resultsTop = (await dvOutreachPage.getByTestId('search-results-region').boundingBox())!.y;
    expect(toggleTop, 'My DV Referrals is above the results').toBeLessThan(resultsTop);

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
