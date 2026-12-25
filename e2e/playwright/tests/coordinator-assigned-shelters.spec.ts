import { test, expect } from '@playwright/test';
import { createIsolatedUser, newIsolatedUserPage } from '../helpers/test-users';

const API_URL = process.env.API_URL || 'http://localhost:8080';

/**
 * A real coordinator, not an administrator, sees only the shelters assigned to them (#356).
 * The shared `coordinatorPage` signs in a CoC administrator, who may update every shelter.
 */
test('coordinator dashboard: only assigned shelters are listed, and their counts can be saved', async ({ browser, baseURL }) => {
  const admin = await createIsolatedUser({ roles: ['COC_ADMIN'], label: 'assignadmin' });
  const { page, user, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COORDINATOR'], label: 'assigned' });
  const auth = { Authorization: `Bearer ${admin.accessToken}`, 'Content-Type': 'application/json' };
  const all = await (await fetch(`${API_URL}/api/v1/shelters`, { headers: auth })).json() as { shelter: { id: string; name: string; active: boolean; dvShelter: boolean } }[];
  const mine = all.find((s) => s.shelter.name === 'Women of Hope Shelter')!.shelter;
  expect(all.filter((s) => !s.shelter.dvShelter).length).toBeGreaterThan(1);
  const assigned = await fetch(`${API_URL}/api/v1/shelters/${mine.id}/coordinators`, { method: 'POST', headers: auth, body: JSON.stringify({ userId: user.id }) });
  expect(assigned.ok).toBe(true);

  try {
    await page.goto('/coordinator');
    const cards = page.locator('[data-testid^="shelter-card-"]');
    await expect(cards).toHaveCount(1);
    await expect(page.getByText('1 assigned shelter', { exact: true })).toBeVisible();
    await cards.first().click();
    const saved = page.waitForResponse((r) => r.url().includes(`/shelters/${mine.id}/availability`) && r.request().method() === 'PATCH');
    await page.getByTestId(`confirm-counts-${mine.id}`).click();
    expect((await saved).ok()).toBe(true);
  } finally {
    await close();
  }
});
