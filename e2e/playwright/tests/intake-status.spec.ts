import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * "Accepting new guests" (chat-task-coverage D7a): what a worker sees on the search page, and the
 * switch and banner on the coordinator dashboard.
 *
 * Search answers, shelter reads and availability writes are supplied by the test, so no shared data changes.
 */

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const group = (populationType: string, accepting: boolean) => ({
  populationType, bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 0, bedsAvailable: accepting ? 5 : 0, acceptingNewGuests: accepting, overflowBeds: 0,
});
const result = (n: number, name: string, groups: unknown[]) => ({
  shelterId: ID(n), shelterName: name, address: '1 Test St, TestCity, NC, 27000', phone: '919-555-0100', availability: groups,
  dataAgeSeconds: 600, dataFreshness: 'FRESH', constraints: null, surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false,
});

async function axe(page: Page, include: string, label: string) {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
    const r = await new AxeBuilder({ page }).include(include).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(r.passes.length).toBeGreaterThan(0);
    expect(r.violations.map((v) => `${label} ${scheme}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

test.describe('accepting new guests', () => {
  test('search: a closed shelter is labelled and offers no hold; a half-closed one keeps its open group', async ({ outreachPage: page }) => {
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { totalCount: 3, results: [
      result(1, 'Open House', [group('SINGLE_ADULT', true)]),
      result(2, 'Half Open House', [group('SINGLE_ADULT', false), group('FAMILY_WITH_CHILDREN', true)]),
      result(3, 'Closed House', [group('SINGLE_ADULT', false)]),
    ] } }));
    await page.goto('/outreach');
    await expect(page.getByText('Closed House')).toBeVisible();

    await expect(page.getByTestId(`not-accepting-${ID(3)}`)).toHaveText('Not accepting new guests');
    await expect(page.getByTestId(`group-not-accepting-${ID(3)}-SINGLE_ADULT`)).toContainText('not accepting new guests');
    await expect(page.locator(`[data-testid^="hold-bed-${ID(3)}"]`)).toHaveCount(0);

    await expect(page.getByTestId(`not-accepting-${ID(2)}`)).toHaveCount(0);
    await expect(page.getByTestId(`group-not-accepting-${ID(2)}-SINGLE_ADULT`)).toBeVisible();
    await expect(page.locator(`[data-testid^="hold-bed-${ID(2)}"]`)).toHaveCount(1);
    await expect(page.getByTestId(`hold-bed-${ID(2)}-FAMILY_WITH_CHILDREN`)).toBeVisible();

    await expect(page.locator(`[data-testid^="hold-bed-${ID(1)}"]`)).toHaveCount(1);
    await axe(page, '[data-testid="search-results-region"]', 'search');

    // 320px: the longer label stays inside the card
    await page.setViewportSize({ width: 320, height: 800 });
    // the narrow layout arrives a moment after the resize, so poll
    await expect.poll(() => page.locator('[data-testid^="shelter-card-"]').last().evaluate((e) => {
      const right = e.parentElement!.getBoundingClientRect().right;
      return Math.max(...[e, ...e.querySelectorAll('*')].map((x) => x.getBoundingClientRect().right)) - right;
    })).toBeLessThanOrEqual(0.5);
  });

  test('search: a group the server still counted as open is not offered once it is marked not accepting', async ({ outreachPage: page }) => {
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { totalCount: 1, results: [
      result(4, 'Stale Answer House', [{ ...group('SINGLE_ADULT', false), bedsAvailable: 5 }]),
    ] } }));
    await page.goto('/outreach');
    await expect(page.getByText('Stale Answer House')).toBeVisible();
    await expect(page.locator(`[data-testid^="hold-bed-${ID(4)}"]`)).toHaveCount(0);
    await expect(page.getByTestId(`group-not-accepting-${ID(4)}-SINGLE_ADULT`)).toBeVisible();
  });

  test('search in Spanish at 320px: the label fits', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { totalCount: 1, results: [result(3, 'Casa Cerrada', [group('FAMILY_WITH_CHILDREN', false)])] } }));
    await page.goto('/outreach');
    // the language menu is folded away at this width; the stored choice is what it sets
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    try {
      await page.reload();
      await expect(page.getByTestId(`not-accepting-${ID(3)}`)).toHaveText('No acepta nuevos huéspedes');
      const spill = await page.locator('[data-testid^="shelter-card-"]').first().evaluate((e) => {
        const right = e.parentElement!.getBoundingClientRect().right;
        return Math.max(...[e, ...e.querySelectorAll('*')].map((x) => x.getBoundingClientRect().right)) - right;
      });
      expect(spill).toBeLessThanOrEqual(0.5);
    } finally {
      await page.evaluate(() => localStorage.setItem('fabt_locale', 'en'));
    }
  });

  test('dashboard: the switch reads the counts, sends them back with only the setting changed, and shows a banner', async ({ coordinatorPage: page }) => {
    const rows = [
      { ...group('SINGLE_ADULT', true), bedsOccupied: 12, bedsOnHold: 1, bedsAvailable: 7, snapshotTs: new Date().toISOString(), dataAgeSeconds: 600, dataFreshness: 'FRESH' },
      { ...group('WOMEN_ONLY', true), bedsOccupied: 5, bedsAvailable: 15, snapshotTs: new Date().toISOString(), dataAgeSeconds: 600, dataFreshness: 'FRESH' },
    ];
    const patches: Record<string, unknown>[] = [];
    let fail = false;
    await page.route(/\/api\/v1\/shelters\/[0-9a-f-]{36}$/, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      return route.fulfill({ response, json: { ...(await response.json()), availability: rows } });
    });
    await page.route('**/api/v1/shelters/*/availability', (route) => {
      const sent = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(sent);
      if (fail) return route.fulfill({ status: 500, json: { error: 'x', message: 'refused by the test', status: 500 } });
      const row = rows.find((r) => r.populationType === sent.populationType)!;
      row.acceptingNewGuests = sent.acceptingNewGuests as boolean;
      return route.fulfill({ json: { ...sent } });
    });
    await page.goto('/coordinator');
    const card = page.locator('[data-testid^="shelter-card-"]').first();
    await card.click();
    const sw = page.getByTestId('accepting-switch-SINGLE_ADULT');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(sw).toHaveText('Accepting new guests');
    await expect(page.getByTestId('not-accepting-banner')).toHaveCount(0);

    // a number typed and not saved is not sent by the switch
    await page.getByTestId('occupied-plus-SINGLE_ADULT').click();
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await expect(sw).toHaveText('Not accepting new guests');
    expect(patches).toEqual([{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 12, bedsOnHold: 1, acceptingNewGuests: false, overflowBeds: 0 }]);
    await expect(page.getByTestId('not-accepting-banner')).toContainText('Not accepting new guests: Single Adult');
    await expect(page.getByTestId('accepting-switch-WOMEN_ONLY')).toHaveAttribute('aria-checked', 'true');
    await axe(page, '[data-testid="avail-row-SINGLE_ADULT"]', 'dashboard');

    // by keyboard, and back on
    await sw.focus();
    await page.keyboard.press('Space');
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('not-accepting-banner')).toHaveCount(0);
    expect(patches[1]).toMatchObject({ populationType: 'SINGLE_ADULT', acceptingNewGuests: true, bedsOccupied: 12 });

    // a failed write changes nothing on screen and says so
    fail = true;
    await sw.click();
    await expect(page.getByText('The setting could not be changed. Please try again.')).toBeVisible();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
  });
});
