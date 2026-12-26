import { test, expect, type Page } from '@playwright/test';
import { loginAsSeedUser, retireTestShelter } from '../helpers/dv-escalation-helpers';
import { newIsolatedUserPage } from '../helpers/test-users';
import { createReentryShelter, type CreatedShelter } from './_helpers/reentry-fixtures';

/**
 * My Reservations: the shelter's name opens its details (#64).
 *
 * Persona: Darius Webb — holds a bed, then needs the address to arrange the ride.
 *
 * Each test has its own worker, shelters and holds. The shelters are large, so they stay among the
 * 20 results the page shows.
 */

const API_URL = process.env.API_URL || 'http://localhost:8080';

async function withHolds(
  browser: Parameters<typeof newIsolatedUserPage>[0],
  baseURL: string | undefined,
  count: number,
  check: (page: Page, shelters: CreatedShelter[]) => Promise<void>,
): Promise<void> {
  const admin = await loginAsSeedUser('admin');
  const { page, user, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['OUTREACH_WORKER'], label: 'reslink' });
  const shelters: CreatedShelter[] = [];
  try {
    for (let i = 0; i < count; i++) {
      const shelter = await createReentryShelter(admin, { name: `E2E Test Held ${i + 1} ${user.id.slice(0, 8)}`, bedsTotal: 400, bedsOccupied: 0 });
      shelters.push(shelter);
      const held = await fetch(`${API_URL}/api/v1/reservations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.accessToken}` },
        body: JSON.stringify({ shelterId: shelter.id, populationType: shelter.populationType }),
      });
      expect(held.status, 'the server creates the hold').toBe(201);
    }
    await page.goto('/outreach');
    await page.getByRole('button', { name: /My Reservations/ }).click();
    await expect(links(page)).toHaveCount(count);
    await check(page, shelters);
  } finally {
    await close();
    for (const shelter of shelters) {
      await retireTestShelter(admin, shelter.id);
    }
  }
}

const links = (page: Page) => page.locator('[data-testid^="reservation-shelter-link-"]');
const linkTo = (page: Page, shelter: CreatedShelter) => page.getByTestId(`reservation-shelter-link-${shelter.id}`);

/** Opens the shelter from its hold and closes it with Escape, which works once the window has the focus. */
async function openAndClose(page: Page, shelter: CreatedShelter): Promise<void> {
  const details = page.getByRole('dialog', { name: shelter.name });
  await linkTo(page, shelter).click();
  await expect(details).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(details).toHaveCount(0);
}

test.describe('Reservation shelter link (#64)', () => {
  test('the name is a link that opens the shelter on the same page, and the hold keeps counting down', async ({ browser, baseURL }) => {
    await withHolds(browser, baseURL, 1, async (page, [shelter]) => {
      const link = linkTo(page, shelter);
      await expect(link).toHaveText(shelter.name);
      await expect(link).toHaveRole('button');
      await expect(link).toHaveCSS('text-decoration-line', 'underline');
      const countdown = page.getByText(/^Expires in \d+m \d+s$/);
      const before = await countdown.textContent();
      const url = page.url();

      await openAndClose(page, shelter);
      expect(page.url()).toBe(url);
      await expect(countdown).not.toHaveText(before!);
    });
  });

  test('with two holds, each link opens its own shelter', async ({ browser, baseURL }) => {
    await withHolds(browser, baseURL, 2, async (page, shelters) => {
      for (const shelter of shelters) {
        await openAndClose(page, shelter);
      }
    });
  });

  test('a cancelled hold leaves the list and the other one stays', async ({ browser, baseURL }) => {
    await withHolds(browser, baseURL, 2, async (page, [first, second]) => {
      const row = page.locator('div', { has: linkTo(page, first) }).filter({ has: page.getByRole('button', { name: 'Cancel Hold' }) }).last();
      await row.getByRole('button', { name: 'Cancel Hold' }).click();
      await expect(linkTo(page, first)).toHaveCount(0);
      await expect(linkTo(page, second)).toBeVisible();
    });
  });
});
