import { test, expect } from '../fixtures/auth.fixture';

/**
 * "Near" on the bed search page (OpenSpec location-and-map: search-starting-point,
 * bed-search-distance). A named place orders the list and hides nothing; a DV shelter never
 * shows a distance; where the person is searching from is kept nowhere in the browser.
 *
 * The place table is bundled with the server (not seed data). The checks on cards hold for
 * whatever shelters the list has, so the spec does not depend on particular seed shelters.
 */
test.describe('Search near a place', () => {
  test('a ZIP code sets the starting point, the search sends it, and every card says its distance or that none is shown', async ({ dvOutreachPage: page }) => {
    await page.goto('/outreach');
    await expect(page.getByTestId('search-results-region')).toBeVisible();

    const search = page.waitForRequest((r) => r.url().endsWith('/api/v1/queries/beds') && (r.postData() ?? '').includes('"location"'));
    const answer = page.waitForResponse((r) => r.url().endsWith('/api/v1/queries/beds') && (r.request().postData() ?? '').includes('"location"'));
    await page.getByTestId('near-input').fill('28801');
    await page.getByTestId('near-input').press('Enter');
    await expect(page.getByTestId('near-chosen')).toContainText('28801');
    // choosing removes the field; focus goes to the line that names the place, not to the page
    await expect(page.getByTestId('near-chosen')).toBeFocused();

    const body = JSON.parse((await search).postData() ?? '{}') as { location: { latitude: number; longitude: number; radiusMiles?: number } };
    expect(body.location.latitude).toBeCloseTo(35.59, 1);
    expect(body.location.longitude).toBeCloseTo(-82.56, 1);
    expect(body.location.radiusMiles).toBeUndefined();

    // each card says what the server said: the distance it gave, or that none is shown
    const sent = (await (await answer).json()) as { results: { shelterId: string; distanceMiles?: number | null; dvShelter?: boolean }[] };
    for (const r of sent.results) {
      const shown = page.getByTestId(`distance-${r.shelterId}`);
      // the server leaves the field out when there is no distance
      if (r.dvShelter) expect(r.distanceMiles ?? null, 'a DV shelter has no distance').toBeNull();
      await expect(shown).toHaveText(r.distanceMiles == null ? 'Distance not shown' : `${r.distanceMiles} mi`);
    }

    const cards = page.locator('[data-testid^="shelter-card-"]');
    await expect(cards.first()).toBeVisible();
    const count = await cards.count();
    for (let i = 0; i < count; i++) {
      const card = cards.nth(i);
      const distance = card.locator('[data-testid^="distance-"]');
      await expect(distance).toHaveText(/^(\d+(\.\d)? mi|Distance not shown)$/);
      // a DV shelter is asked for by referral; it never has a distance
      if (await card.locator('[data-testid^="request-referral-"]').count()) {
        await expect(distance).toHaveText('Distance not shown');
      }
    }

    // where the person is searching from is in memory only
    const kept = await page.evaluate(async () => {
      let stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }) + location.href;
      for (const name of await caches.keys()) {
        for (const req of await (await caches.open(name)).keys()) stored += req.url;
      }
      for (const db of await indexedDB.databases()) {
        if (!db.name) continue;
        const open = indexedDB.open(db.name);
        const conn: IDBDatabase = await new Promise((ok, no) => { open.onsuccess = () => ok(open.result); open.onerror = () => no(open.error); });
        for (const store of Array.from(conn.objectStoreNames)) {
          const all = conn.transaction(store).objectStore(store).getAll();
          stored += JSON.stringify(await new Promise((ok) => { all.onsuccess = () => ok(all.result); all.onerror = () => ok([]); }));
        }
        conn.close();
      }
      return stored;
    });
    expect(kept).not.toContain('28801');
    expect(kept).not.toMatch(/35\.59|-82\.5/);
  });

  test('a radius is sent only when chosen, and clearing the place searches without one', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    // "ashe" matches several places, so the user is asked to choose
    await page.getByTestId('near-input').fill('ashe');
    await page.getByTestId('near-find').click();
    await expect(page.getByTestId('near-status')).toHaveText('More than one place matches. Choose one.');
    await page.getByTestId('near-matches').getByRole('button', { name: 'Asheville, NC' }).click();
    await expect(page.getByTestId('near-chosen')).toContainText('Asheville, NC');

    const withRadius = page.waitForRequest((r) => r.url().endsWith('/api/v1/queries/beds') && (r.postData() ?? '').includes('"radiusMiles":10'));
    await page.getByTestId('near-radius').selectOption('10');
    await withRadius;

    const plain = page.waitForRequest((r) => r.url().endsWith('/api/v1/queries/beds') && !(r.postData() ?? '').includes('"location"'));
    await page.getByTestId('near-clear').click();
    await plain;
    await expect(page.getByTestId('near-input')).toBeFocused();
    await expect(page.locator('[data-testid^="distance-"]')).toHaveCount(0);
  });

  test('text that matches no place says so and leaves the list as it was', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
    const before = await page.locator('[data-testid^="shelter-card-"]').count();

    await page.getByTestId('near-input').fill('zzzzqq');
    await page.getByTestId('near-find').click();

    await expect(page.getByTestId('near-status')).toHaveText('No place matches that. Showing all shelters.');
    await expect(page.getByTestId('near-chosen')).toHaveCount(0);
    await expect(page.locator('[data-testid^="shelter-card-"]')).toHaveCount(before);
  });
});
