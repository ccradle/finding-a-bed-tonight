import { test, expect } from '../fixtures/auth.fixture';

/**
 * "Use my location" on the bed search page (OpenSpec location-and-map L4, L5).
 * The device is asked only on a press, the position is rounded before it is sent, a refusal
 * leaves the search usable, and the position is kept nowhere in the browser.
 */
const HERE = { latitude: 35.595058, longitude: -82.551487 };

test.describe('Search from the device location', () => {
  test.afterEach(async ({ outreachPage: page }) => {
    await page.context().clearPermissions();
  });

  test('the site allows geolocation for its own pages only', async ({ outreachPage: page }) => {
    for (const path of ['/', '/outreach', '/api/v1/version']) {
      const policy = (await page.request.get(path)).headers()['permissions-policy'];
      expect(policy, path).toContain('geolocation=(self)');
      expect(policy, path).toContain('camera=()');
    }
  });

  test('nothing is asked until the press; then the rounded position is sent and not kept', async ({ outreachPage: page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __geoCalls: number };
      w.__geoCalls = 0;
      const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => { w.__geoCalls++; return real(...args); };
    });
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation(HERE);
    await page.goto('/outreach');
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(0);

    const search = page.waitForRequest((r) => r.url().endsWith('/api/v1/queries/beds') && (r.postData() ?? '').includes('"location"'));
    await page.getByTestId('near-use-device').click();
    await expect(page.getByTestId('near-chosen')).toHaveText(/^Nearest to where you were at \d{1,2}:\d{2}/);
    await expect(page.getByTestId('near-chosen')).toBeFocused();

    const body = JSON.parse((await search).postData() ?? '{}') as { location: { latitude: number; longitude: number } };
    expect(body.location).toEqual({ latitude: 35.595, longitude: -82.551 });
    expect(await page.evaluate(() => (window as unknown as { __geoCalls: number }).__geoCalls)).toBe(1);

    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href);
    expect(kept).not.toMatch(/35\.595|-82\.551/);
  });

  test('a refusal says so once, puts focus in the place field, and the list stays', async ({ outreachPage: page }) => {
    await page.context().clearPermissions();
    await page.goto('/outreach');
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    const before = await page.locator('[data-testid^="shelter-card-"]').count();

    await page.getByTestId('near-use-device').click();

    await expect(page.getByTestId('near-status')).toHaveText('Location is not available. Type a ZIP code, city or county.');
    await expect(page.getByTestId('near-input')).toBeFocused();
    await expect(page.getByTestId('near-chosen')).toHaveCount(0);
    await expect(page.locator('[data-testid^="shelter-card-"]')).toHaveCount(before);
  });
});
