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

/**
 * The chat offers the same shelters as the dashboard (#357). It used to load the whole list, offer this
 * coordinator every shelter, and the server then refused the save.
 */
test('chat: a coordinator is offered only the assigned shelter', async ({ browser, baseURL }) => {
  const admin = await createIsolatedUser({ roles: ['COC_ADMIN'], label: 'chatassignadmin' });
  const { page, user, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COORDINATOR'], label: 'chatassigned' });
  const auth = { Authorization: `Bearer ${admin.accessToken}`, 'Content-Type': 'application/json' };
  const all = await (await fetch(`${API_URL}/api/v1/shelters`, { headers: auth })).json() as { shelter: { id: string; name: string; active: boolean; dvShelter: boolean } }[];
  const mine = all.find((s) => s.shelter.name === 'Women of Hope Shelter')!.shelter;
  const others = all.filter((s) => !s.shelter.dvShelter && s.shelter.id !== mine.id).map((s) => s.shelter.name);
  expect(others.length).toBeGreaterThan(0);
  const assigned = await fetch(`${API_URL}/api/v1/shelters/${mine.id}/coordinators`, { method: 'POST', headers: auth, body: JSON.stringify({ userId: user.id }) });
  expect(assigned.ok).toBe(true);

  try {
    const lists: { url: string; names: string[] }[] = [];
    page.on('response', (r) => {
      if (/\/api\/v1\/shelters(\?.*)?$/.test(r.url()) && r.request().method() === 'GET') {
        void r.json().then((rows: { shelter: { name: string } }[]) => lists.push({ url: r.url(), names: rows.map((x) => x.shelter.name) })).catch(() => undefined);
      }
    });
    await page.goto('/coordinator');
    await expect(page.locator('[data-testid^="shelter-card-"]')).toHaveCount(1);
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-sheet')).toBeVisible();
    await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
    const before = await page.getByTestId('chat-msg-bot').count();
    await page.getByTestId('chat-input').fill('show my counts');
    await page.getByTestId('chat-send').click();
    await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).toBeGreaterThan(before);
    await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });

    // every list the page asked for holds the one assigned shelter, and none was the whole list
    expect(lists.length).toBeGreaterThan(0);
    for (const l of lists) {
      expect(l.url, l.url).toContain('mine=true');
      expect(l.names, l.url).toEqual([mine.name]);
    }
    // with one shelter the chat answers for it at once and names no other shelter. Before the fix it listed
    // every shelter of the CoC here and asked which one.
    const sheet = page.getByTestId('chat-sheet');
    await expect(sheet).toContainText(mine.name);
    for (const name of others) await expect(sheet).not.toContainText(name);
  } finally {
    await close();
  }
});
