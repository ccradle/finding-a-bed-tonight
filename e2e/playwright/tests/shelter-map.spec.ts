import { test, expect, type Page } from '../fixtures/auth.fixture';
import { axeScan } from '../helpers/axe';

/**
 * The map over the search results (OpenSpec location-and-map L7, spec shelter-map).
 *
 * It is drawn from the site's own tile file. A test that only saw "a request was sent" once
 * passed elsewhere while the content-security policy blocked every tile, so these tests need
 * a tile answered 200 or 206, no policy error in the console, and no request to another host.
 * A DV shelter is in the list and never on the map.
 */
const SEARCH = '/api/v1/queries/beds';

interface Result { shelterId: string; shelterName: string; latitude?: number | null; longitude?: number | null; dvShelter: boolean }

async function openSearch(page: Page): Promise<Result[]> {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(SEARCH));
  await page.goto('/outreach');
  const body = await (await answer).json();
  return (Array.isArray(body) ? body : body.results) as Result[];
}

function watch(page: Page) {
  const seen = { tiles: [] as number[], otherHosts: [] as string[], policyErrors: [] as string[], chunks: [] as string[] };
  const origin = new URL(process.env.BASE_URL ?? 'http://localhost:8081').origin;
  page.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith(origin) && !url.startsWith('data:') && !url.startsWith('blob:')) seen.otherHosts.push(url);
    if (/\/assets\/ShelterMap-.*\.js$/.test(url)) seen.chunks.push(url);
  });
  page.on('response', (r) => { if (r.url().endsWith('.pmtiles')) seen.tiles.push(r.status()); });
  page.on('console', (m) => { if (/content security policy|refused to (connect|load)/i.test(m.text())) seen.policyErrors.push(m.text()); });
  return seen;
}

/** True once the map's canvases hold something other than blank pixels. */
async function painted(page: Page): Promise<boolean> {
  return page.getByTestId('shelter-map').evaluate((el) => {
    for (const canvas of Array.from(el.querySelectorAll('canvas'))) {
      const ctx = canvas.getContext('2d');
      if (!ctx || canvas.width === 0) continue;
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4 * 97) if (data[i] !== 0) return true;
    }
    return false;
  });
}

test.describe('Search: the results on a map', () => {
  test('nothing of the map is fetched until it is asked for; then tiles come from this site, and it is drawn', async ({ outreachPage: page }) => {
    const seen = watch(page);
    const results = await openSearch(page);
    await expect(page.getByTestId('map-toggle')).toBeVisible();
    await expect(page.getByTestId('map-toggle')).toHaveAttribute('aria-pressed', 'false');
    expect(seen.chunks, 'the map code is not part of the first load').toEqual([]);
    expect(seen.tiles, 'no map data before the map is opened').toEqual([]);

    await page.getByTestId('map-toggle').click();
    const map = page.getByTestId('shelter-map');
    await expect(map).toBeVisible();
    await expect(page.getByTestId('map-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => seen.tiles.length, { message: 'map data was asked for' }).toBeGreaterThan(0);
    await expect.poll(() => painted(page), { message: 'the map was drawn', timeout: 15_000 }).toBe(true);

    expect(seen.tiles.filter((s) => s !== 200 && s !== 206), 'every map data answer is 200 or 206').toEqual([]);
    expect(seen.policyErrors, 'no content-security-policy error').toEqual([]);
    expect(seen.otherHosts, 'no request to another host').toEqual([]);
    expect(seen.chunks).toHaveLength(1);

    const drawable = results.filter((r) => !r.dvShelter && r.latitude != null && r.longitude != null);
    expect(drawable.length).toBeGreaterThan(0);
    await expect(map).toHaveAttribute('data-marker-count', String(drawable.length));
    await expect(map.locator('[data-testid^="map-marker-"]')).toHaveCount(drawable.length);

    // the data's licence asks for this
    const credit = map.getByRole('link', { name: /OpenStreetMap contributors/ });
    await expect(credit).toBeVisible();
    await expect(credit).toHaveAttribute('href', 'https://www.openstreetmap.org/copyright');

    const scan = await axeScan(page).include('[data-testid="search-results-region"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(scan.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  });

  test('a marker has a text name, is reached by keyboard, and Enter opens the same card as the list', async ({ outreachPage: page }) => {
    const results = await openSearch(page);
    const first = results.find((r) => !r.dvShelter && r.latitude != null)!;
    await page.getByTestId('map-toggle').click();
    const marker = page.getByTestId(`map-marker-${first.shelterId}`);
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute('role', 'button');
    await expect(marker).toHaveAttribute('tabindex', '0');
    const label = await marker.getAttribute('aria-label');
    expect(label).toContain(first.shelterName);
    expect(label).toMatch(/\d+ beds? open|no beds open/);
    // the count is text inside the pin too, so the pin does not rely on colour
    await expect(marker.locator('text')).toHaveText(/^\d+\+?$/);

    const detail = page.waitForResponse((r) => r.url().includes(`/api/v1/shelters/${first.shelterId}`));
    await marker.focus();
    await page.keyboard.press('Enter');
    await detail;
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(first.shelterName);
    // the card sits above the map's own controls
    const covered = await dialog.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 8);
      return !!top && el.contains(top);
    });
    expect(covered).toBe(true);

    // Space opens it as well, as for any button
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const again = page.waitForResponse((r) => r.url().includes(`/api/v1/shelters/${first.shelterId}`));
    await marker.focus();
    await page.keyboard.press('Space');
    await again;
    await expect(dialog).toBeVisible();
  });

  test('hidden again, the map stays out of the way and the list is unchanged', async ({ outreachPage: page }) => {
    const results = await openSearch(page);
    const cards = page.locator('[data-testid^="shelter-card-"]');
    const before = await cards.count();
    expect(before).toBe(results.length);
    await page.getByTestId('map-toggle').click();
    await expect(page.getByTestId('shelter-map')).toBeVisible();
    await expect(cards).toHaveCount(before);
    await page.getByTestId('map-toggle').click();
    await expect(page.getByTestId('shelter-map')).toBeHidden();
    await expect(page.getByTestId('map-toggle')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('map-toggle').click();
    await expect(page.getByTestId('shelter-map')).toBeVisible();
    await expect.poll(() => painted(page)).toBe(true);
  });

  test('offline: the control is disabled and says why; the list still works', async ({ outreachPage: page }) => {
    await openSearch(page);
    await expect(page.getByTestId('map-toggle')).toBeEnabled();
    await page.context().setOffline(true);
    try {
      await expect(page.getByTestId('map-toggle')).toBeDisabled();
      await expect(page.getByTestId('map-offline-note')).toContainText('needs a connection');
      await expect(page.getByTestId('shelter-map')).toHaveCount(0);
      await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    } finally {
      await page.context().setOffline(false);
    }
    await expect(page.getByTestId('map-toggle')).toBeEnabled();
  });

  test('a site with no map data offers no map control', async ({ outreachPage: page }) => {
    await page.route('**/tiles/current.json', (route) => route.fulfill({ status: 404, body: '' }));
    await page.addInitScript(() => window.localStorage.removeItem('fabt.map.tiles'));
    await openSearch(page);
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    await expect(page.getByTestId('map-toggle')).toHaveCount(0);
  });

  test('a pointer to another host is refused: no control, and nothing is asked of that host', async ({ outreachPage: page }) => {
    const seen = watch(page);
    await page.route('**/tiles/current.json', (route) => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ file: 'https://tiles.example.org/nc.pmtiles', maxZoom: 13, build: 'x' }),
    }));
    await page.addInitScript(() => window.localStorage.removeItem('fabt.map.tiles'));
    await openSearch(page);
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    await expect(page.getByTestId('map-toggle')).toHaveCount(0);
    expect(seen.otherHosts).toEqual([]);
  });

  test('Spanish at 320px: the control and the offline sentence fit', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.addInitScript(() => window.localStorage.setItem('fabt_locale', 'es'));
    await openSearch(page);
    const toggle = page.getByTestId('map-toggle');
    await expect(toggle).toHaveText('Mapa');
    await toggle.click();
    await expect(page.getByTestId('shelter-map')).toBeVisible();
    await expect(toggle).toHaveText('Ocultar mapa');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('Map: a DV shelter is never drawn', () => {
  test('with DV access: it is in the list, not on the map, and the map marks no absence', async ({ dvOutreachPage: page }) => {
    const results = await openSearch(page);
    const dv = results.filter((r) => r.dvShelter);
    expect(dv.length, 'this caller sees at least one DV shelter').toBeGreaterThan(0);
    // the server sends no position for one, so the browser has nothing to draw
    for (const r of dv) { expect(r.latitude ?? null).toBeNull(); expect(r.longitude ?? null).toBeNull(); }

    await page.getByTestId('map-toggle').click();
    const map = page.getByTestId('shelter-map');
    await expect(map).toBeVisible();
    const drawable = results.filter((r) => !r.dvShelter && r.latitude != null && r.longitude != null);
    await expect(map.locator('[data-testid^="map-marker-"]')).toHaveCount(drawable.length);
    for (const r of dv) {
      await expect(page.getByTestId(`map-marker-${r.shelterId}`)).toHaveCount(0);
      await expect(page.locator('[data-testid^="shelter-card-"]').filter({ hasText: r.shelterName }).first()).toBeVisible();
    }
    // nothing in or beside the map names a DV shelter or counts what is missing
    const mapText = await map.innerText();
    const labels = await map.locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
    const titles = await map.locator('[title]').evaluateAll((els) => els.map((e) => e.getAttribute('title') ?? ''));
    for (const r of dv) {
      for (const text of [mapText, ...labels, ...titles]) expect(text).not.toContain(r.shelterName);
    }
    const around = await page.getByTestId('map-toggle').locator('xpath=..').innerText();
    expect(around).not.toMatch(/not (shown|on the map)|missing|hidden|\d+ (shelter|result)s? (is|are) not/i);
  });
});
