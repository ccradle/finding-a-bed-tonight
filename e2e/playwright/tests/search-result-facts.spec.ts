import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * Search results: old-count advice, curfew and longest stay, held beds by role,
 * and "not listed" wording (shelter-facts-in-answers 5.3 to 5.5).
 *
 * The search answer is supplied by the test, so no shared data is read or changed.
 */

const H = 3600;
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

type Result = Record<string, unknown>;
const result = (n: number, name: string, dataAgeSeconds: number | null, extra: Result = {}): Result => ({
  shelterId: ID(n), shelterName: name, address: '1 Test St, TestCity, NC, 27000', phone: '919-555-0100',
  availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0 }],
  ...(dataAgeSeconds == null ? {} : { dataAgeSeconds }),
  dataFreshness: dataAgeSeconds == null ? 'UNKNOWN' : dataAgeSeconds >= 8 * H ? 'STALE' : 'FRESH',
  constraints: { petsAllowed: false, wheelchairAccessible: true, sobrietyRequired: false, idRequired: false, referralRequired: false },
  surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false, ...extra,
});

async function searchReturns(page: Page, results: Result[]) {
  await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results, totalCount: results.length } }));
  await page.goto('/outreach');
  await expect(page.getByTestId('search-results-region')).toBeVisible();
  await expect(page.getByText(String(results[0].shelterName))).toBeVisible();
}

const ADVICE = 'Check with the shelter before sending anyone.';

test.describe('search results: old counts and shelter facts', () => {
  test('a DV-flagged result, or one with no flag, shows no facts or address; its advice points to screening', async ({ dvOutreachPage: page }) => {
    const constraints = { petsAllowed: false, wheelchairAccessible: true, sobrietyRequired: false, idRequired: true, referralRequired: false, curfewTime: '21:47', maxStayDays: 173 };
    await searchReturns(page, [result(1, 'Old One', 20 * H), result(2, 'Protected', 20 * H, { dvShelter: true, constraints }), result(3, 'No Flag', 10 * 60, { dvShelter: undefined, address: '9 Unflagged Way', constraints })]);
    // said once above the list only when every count is old; here one is fresh
    await expect(page.getByTestId(`old-count-advice-${ID(1)}`)).toHaveText(`This count is 20 hours old. ${ADVICE}`);
    await expect(page.getByTestId(`old-count-advice-${ID(2)}`)).toHaveText('This count is 20 hours old. Do not send anyone until a screening request is accepted.');
    for (const n of [2, 3]) await expect(page.getByTestId(`result-facts-${ID(n)}`)).toHaveCount(0);
    for (const n of [2, 3]) await expect(page.getByTestId(`result-tags-${ID(n)}`)).toHaveCount(0);
    for (const n of [2, 3]) await expect(page.locator(`[data-testid^="hold-bed-${ID(n)}"]`)).toHaveCount(0);
    await expect(page.locator(`[data-testid^="hold-bed-${ID(1)}"]`)).toHaveCount(1);
    await expect(page.getByText('9 Unflagged Way')).toHaveCount(0);
    await expect(page.getByText('21:47')).toHaveCount(0);
  });

  test('on a phone, a result card stays inside the screen', async ({ outreachPage: page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await searchReturns(page, [result(1, 'A Shelter With Quite A Long Name', 20 * H, { county: 'Mecklenburg' })]);
      const spill = await page.locator('[data-testid^="shelter-card-"]').first().evaluate((e) => {
        const right = e.parentElement!.getBoundingClientRect().right;
        return Math.max(...[e, ...e.querySelectorAll('*')].map((x) => x.getBoundingClientRect().right)) - right;
      });
      expect(spill, `${width}px`).toBeLessThanOrEqual(0.5);
    }
  });

  test('with the pets filter on, a result says pets are allowed only when that is stored', async ({ outreachPage: page }) => {
    const c = { petsAllowed: true, wheelchairAccessible: true, sobrietyRequired: false, idRequired: true, referralRequired: false };
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results: [result(1, 'Takes Pets', 600, { constraints: c }), result(2, 'Says Nothing', 600)], totalCount: 2 } }));
    await page.goto('/outreach?petsAllowed=true');
    await expect(page.getByTestId(`result-tags-${ID(1)}`).getByRole('listitem')).toHaveText(['✓ Pets allowed', 'ID required']);
    await expect(page.getByTestId(`result-tags-${ID(2)}`)).toHaveCount(0);
  });

  test('one old count among newer ones: that card carries the advice in words, the others do not', async ({ outreachPage: page }) => {
    await searchReturns(page, [
      result(1, 'Fresh One', 10 * 60, { constraints: { petsAllowed: false, wheelchairAccessible: true, sobrietyRequired: true, idRequired: false, referralRequired: true, curfewTime: '21:00', maxStayDays: 90 } }),
      result(2, 'Old One', 20 * H),
      result(3, 'Fresh Two', 30 * 60, { constraints: undefined }),
    ]);

    await expect(page.getByTestId(`old-count-advice-${ID(2)}`)).toHaveText(`This count is 20 hours old. ${ADVICE}`);
    await expect(page.getByTestId(`old-count-advice-${ID(1)}`)).toHaveCount(0);
    await expect(page.getByTestId(`old-count-advice-${ID(3)}`)).toHaveCount(0);
    await expect(page.getByTestId('old-count-advice-all')).toHaveCount(0);

    // Curfew and longest stay on one line; nothing for a shelter that stored neither or has no rules.
    await expect(page.getByTestId(`result-facts-${ID(1)}`)).toHaveText(/^Curfew: 9:00\sPM · Max Stay: 90 days$/);
    await expect(page.getByTestId(`result-facts-${ID(2)}`)).toHaveCount(0);
    await expect(page.getByTestId(`result-facts-${ID(3)}`)).toHaveCount(0);
    // requirements that could stop someone at the door are on the card, asked for or not
    await expect(page.getByTestId(`result-tags-${ID(1)}`).getByRole('listitem')).toHaveText(['Referral required', 'Sobriety required']);
    for (const n of [2, 3]) await expect(page.getByTestId(`result-tags-${ID(n)}`)).toHaveCount(0);

    // An outreach worker sees open beds only.
    await expect(page.locator('[data-testid^="held-count-"]')).toHaveCount(0);

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colours fade on a theme change: check the settled state
      const r = await new AxeBuilder({ page }).include('[data-testid="search-results-region"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(r.violations.map((v) => `${scheme}: ${v.id} ×${v.nodes.length}`)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: 'light' });
  });

  test('every count old: the advice is said once above the list, in days past 48 hours and with its own words when unknown', async ({ outreachPage: page }) => {
    await searchReturns(page, [result(1, 'Three Days', 3 * 24 * H + 5), result(2, 'Never Reported', null)]);

    await expect(page.getByTestId('old-count-advice-all'))
      .toHaveText(`Every count below is more than 8 hours old or of unknown age. ${ADVICE}`);
    await expect(page.locator('[data-testid^="old-count-advice-0"]')).toHaveCount(0);
    await expect(page.getByText('Updated 3 days ago')).toBeVisible();
  });

  test('the hold dialog shows the age and the advice, and the hold can still be confirmed', async ({ outreachPage: page }) => {
    await searchReturns(page, [result(1, 'Fresh One', 10 * 60), result(2, 'Never Reported', null)]);

    await page.getByTestId(`hold-bed-${ID(2)}-SINGLE_ADULT`).click();
    await expect(page.getByTestId('hold-dialog-old-count-advice'))
      .toHaveText(`The time of the last count report is not known. ${ADVICE}`);
    await expect(page.getByTestId('hold-dialog-confirm-button')).toBeEnabled();
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colours fade on a theme change: check the settled state
      const r = await new AxeBuilder({ page }).include('[data-testid="hold-dialog"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(r.violations.map((v) => `${scheme}: ${v.id} ×${v.nodes.length}`)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByTestId('hold-dialog-cancel-button').click();

    // A fresh count: no age block in the dialog.
    await page.getByTestId(`hold-bed-${ID(1)}-SINGLE_ADULT`).click();
    await expect(page.getByTestId('hold-dialog')).toBeVisible();
    await expect(page.getByTestId('hold-dialog-old-count')).toHaveCount(0);
  });

  test('a CoC admin sees held beds beside open beds, but not for a DV shelter', async ({ coordinatorPage: page }) => {
    await searchReturns(page, [result(1, 'Open Shelter', 10 * 60), result(2, 'Protected Shelter', 10 * 60, { dvShelter: true, address: undefined })]);

    await expect(page.getByTestId(`held-count-${ID(1)}-SINGLE_ADULT`)).toHaveText(', 1 held');
    await expect(page.getByTestId(`held-count-${ID(2)}-SINGLE_ADULT`)).toHaveCount(0);
  });

  test('shelter details say a rule is not listed, not that it does not apply', async ({ outreachPage: page }) => {
    await page.route(/\/api\/v1\/shelters\/[0-9a-f-]{36}$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const body = await response.json();
      return route.fulfill({ response, json: { ...body, constraints: {
        ...(body.constraints ?? {}), petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: true,
      } } });
    });
    await page.goto('/outreach');
    await page.locator('[data-testid^="shelter-card-"]').first().click();

    for (const text of ['Pets not listed as allowed', 'Wheelchair access not listed', 'No sobriety requirement listed', 'No ID requirement listed', 'Referral required']) {
      await expect(page.getByRole('dialog').getByText(text, { exact: true })).toBeVisible();
    }
    await expect(page.getByText('No ID Needed')).toHaveCount(0);
  });
});
