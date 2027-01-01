import { test, expect } from '../fixtures/auth.fixture';
// After #370's helper is on main this becomes axeScan(page); its typecheck guard will insist.
import AxeBuilder from '@axe-core/playwright';

/**
 * "Find coordinates from the address" in the shelter form (location-and-map L8).
 * The lookup's answer is supplied by the test, so nothing is sent to the outside address service
 * and nothing is saved.
 */
const LOOKUP = '**/api/v1/shelters/geocode';

async function openNewShelterForm(page: import('@playwright/test').Page) {
  await page.goto('/coordinator/shelters/new');
  await expect(page.getByTestId('shelter-name')).toBeVisible();
}

test('a match is shown and fills the fields only when accepted', async ({ coordinatorPage: page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route(LOOKUP, async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { status: 'FOUND', latitude: 35.779599, longitude: -78.638612, matchedAddress: '100 MAIN ST, RALEIGH, NC, 27601', candidates: 2 } });
  });
  await openNewShelterForm(page);

  const find = page.getByTestId('find-coordinates');
  await expect(find).toBeDisabled();
  await page.getByTestId('shelter-address-street').fill('100 Main St');
  await page.getByTestId('shelter-address-city').fill('Raleigh');
  await page.getByTestId('shelter-address-state').fill('NC');
  await page.getByTestId('shelter-address-zip').fill('27601');
  await find.click();

  const result = page.getByTestId('find-coordinates-result');
  await expect(result).toContainText('100 MAIN ST, RALEIGH, NC, 27601');
  await expect(result).toContainText('2 addresses matched');
  expect(sent).toMatchObject({ street: '100 Main St', city: 'Raleigh', state: 'NC', zip: '27601', dvShelter: false, shelterId: null });
  await expect(page.locator('#latitude')).toHaveValue('');

  const scan = await new AxeBuilder({ page }).setLegacyMode(true).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(scan.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);

  await page.getByTestId('find-coordinates-reject').click();
  await expect(result).toBeEmpty();
  await expect(page.locator('#latitude')).toHaveValue('');

  await find.click();
  await page.getByTestId('find-coordinates-accept').click();
  await expect(page.locator('#latitude')).toHaveValue('35.779599');
  await expect(page.locator('#longitude')).toHaveValue('-78.638612');
  await expect(result).toBeEmpty();
});

for (const [status, words] of [['NOT_FOUND', 'No match for that address'], ['UNAVAILABLE', 'did not answer']] as const) {
  test(`${status} says so and leaves the fields alone`, async ({ coordinatorPage: page }) => {
    await page.route(LOOKUP, (route) => route.fulfill({ json: { status, candidates: 0 } }));
    await openNewShelterForm(page);
    await page.getByTestId('shelter-address-street').fill('99999 Nowhere Rd');
    await page.getByTestId('find-coordinates').click();
    await expect(page.getByTestId('find-coordinates-result')).toContainText(words);
    await expect(page.locator('#latitude')).toHaveValue('');
  });
}

test('a refused or failed lookup says it could not be done', async ({ coordinatorPage: page }) => {
  await page.route(LOOKUP, (route) => route.fulfill({ status: 400, json: { error: 'bad_request', message: 'refused', status: 400 } }));
  await openNewShelterForm(page);
  await page.getByTestId('shelter-address-street').fill('100 Main St');
  await page.getByTestId('find-coordinates').click();
  await expect(page.getByTestId('find-coordinates-result')).toContainText('could not be done');
});

test('in Spanish at 320px the button and the match fit', async ({ coordinatorPage: page }) => {
  await page.route(LOOKUP, (route) => route.fulfill({ json: { status: 'FOUND', latitude: 35.779599, longitude: -78.638612, matchedAddress: '100 MAIN ST, RALEIGH, NC, 27601', candidates: 1 } }));
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() => localStorage.setItem('fabt_locale', 'es'));
  await openNewShelterForm(page);
  await expect(page.getByTestId('find-coordinates')).toHaveText('Buscar coordenadas a partir de la dirección');
  await page.getByTestId('shelter-address-street').fill('100 Main St');
  await page.getByTestId('find-coordinates').click();
  await expect(page.getByTestId('find-coordinates-accept')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('the Shelters tab says how many active shelters have no coordinates', async ({ adminPage: page }) => {
  await page.route('**/api/v1/shelters/missing-coordinates', (route) => route.fulfill({ json: { count: 3 } }));
  await page.goto('/admin');
  await page.getByRole('tab', { name: /shelters/i }).click();
  await expect(page.getByTestId('shelters-missing-coordinates')).toContainText('3 active shelters have no coordinates');
});
