import { test, expect } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * Shelters tab: "Old or unknown counts (N)" (shelter-facts-in-answers 5.6).
 * The shelter list is supplied by the test, so no shared data is read or changed.
 */
const H = 3600;
const item = (n: number, name: string, age: number | null, active = true) => ({
  shelter: {
    id: `00000000-0000-4000-8000-00000000001${n}`, name, addressCity: 'TestCity', updatedAt: new Date().toISOString(),
    dvShelter: false, active, deactivatedAt: null, deactivatedBy: null, deactivationReason: null,
  },
  availabilitySummary: { totalBedsAvailable: 3, dataFreshness: age == null ? 'UNKNOWN' : age >= 8 * H ? 'STALE' : 'FRESH', ...(age == null ? {} : { dataAgeSeconds: age }) },
});

test('the filter lists active shelters with old or unknown counts, unknown first and then oldest', async ({ adminPage: page }) => {
  const list = [
    item(1, 'Fresh House', 10 * 60), item(2, 'Old Twenty Hours', 20 * H), item(3, 'Never Reported', null),
    item(4, 'Closed And Old', 90 * H, false), item(5, 'Old Three Days', 72 * H),
  ];
  await page.route(/\/api\/v1\/shelters(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: list }) : route.fallback());
  await page.goto('/admin');
  await page.getByRole('tab', { name: /shelters/i }).click();

  const filter = page.getByTestId('shelters-old-counts-filter');
  await expect(filter).toHaveText('Old or unknown counts (3)');
  await expect(filter).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('tbody tr')).toHaveCount(5);

  await filter.click();
  await expect(filter).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('tbody tr td:first-child')).toHaveText(['Never Reported', 'Old Three Days', 'Old Twenty Hours']);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colours fade on a theme change: check the settled state
    const r = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(r.violations.map((v) => `${scheme}: ${v.id} ×${v.nodes.length}`)).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: 'light' });

  await filter.click();
  await expect(page.locator('tbody tr')).toHaveCount(5);
});

test('with no old counts the filter says so', async ({ adminPage: page }) => {
  await page.route(/\/api\/v1\/shelters(\?.*)?$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: [item(1, 'Fresh House', 10 * 60)] }) : route.fallback());
  await page.goto('/admin');
  await page.getByRole('tab', { name: /shelters/i }).click();

  await page.getByTestId('shelters-old-counts-filter').click();
  await expect(page.getByTestId('shelters-old-counts-none')).toHaveText('No active shelter has an old or unknown count.');
});
