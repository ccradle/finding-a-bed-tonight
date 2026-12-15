import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { createIsolatedUser, newIsolatedUserPage } from '../helpers/test-users';

/**
 * Bed Maintenance (OpenSpec `bed-maintenance`, #101) — COC_ADMIN view of live
 * holds with admin release.
 *
 * Creates its own data (feedback_isolated_test_data): a fresh shelter, an
 * isolated OUTREACH_WORKER who places a hold, and an isolated COC_ADMIN who
 * releases it through the UI. Asserts through the real nginx wire:
 *  - nav + page gated to COC_ADMIN (outreach worker sees neither)
 *  - hold row renders with state badge; release dialog requires a reason
 *  - release removes the row, status region announces, worker's My Past Holds
 *    shows "Released by your CoC admin" with the reason
 *  - axe: page and open dialog have no serious/critical violations
 */
const API_URL = process.env.API_URL || 'http://localhost:8080';

async function api<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? (undefined as T) : (res.json() as Promise<T>);
}

async function createShelter(token: string, label: string): Promise<string> {
  const body = {
    name: `E2E Bed Maintenance ${label}`,
    addressStreet: '1 Maintenance Way', addressCity: 'Raleigh', addressState: 'NC', addressZip: '27601',
    phone: '919-555-0101', latitude: 35.7796, longitude: -78.6382, dvShelter: false,
    constraints: { sobrietyRequired: false, idRequired: false, referralRequired: false, petsAllowed: true,
      wheelchairAccessible: true, populationTypesServed: ['SINGLE_ADULT'] },
    capacities: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20 }],
  };
  const created = await api<{ id: string }>('/api/v1/shelters', token, { method: 'POST', body: JSON.stringify(body) });
  await api(`/api/v1/shelters/${created.id}/availability`, token, { method: 'PATCH',
    body: JSON.stringify({ populationType: 'SINGLE_ADULT', bedsTotal: 4, bedsOccupied: 1, bedsOnHold: 0, acceptingNewGuests: true }) });
  return created.id;
}

async function placeHold(token: string, shelterId: string): Promise<string> {
  const r = await api<{ id: string }>('/api/v1/reservations', token, { method: 'POST',
    body: JSON.stringify({ shelterId, populationType: 'SINGLE_ADULT', notes: 'bed-maintenance e2e' }) });
  return r.id;
}

/** Scan the current state in light AND dark. Flipping prefers-color-scheme in place starts CSS
 *  colour transitions; axe samples computed colours, so wait for every running animation to
 *  finish before each scan (a mid-transition blend was reported as a contrast failure). */
async function expectAxeCleanBothSchemes(page: import('@playwright/test').Page, label: string) {
  const settle = () => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  await settle();
  await expectNoSeriousAxeViolations(page, `${label} (light)`);
  await page.emulateMedia({ colorScheme: 'dark' });
  await settle();
  await expectNoSeriousAxeViolations(page, `${label} (dark)`);
  await page.emulateMedia({ colorScheme: 'light' });
  await settle();
}

async function expectNoSeriousAxeViolations(page: import('@playwright/test').Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  if (serious.length) console.log(`axe (${label}):`, JSON.stringify(serious.map((v) => ({ id: v.id, nodes: v.nodes.length })), null, 0));
  expect(serious, `serious/critical axe violations on ${label}`).toEqual([]);
}

test.describe('Bed Maintenance (COC_ADMIN)', () => {
  let shelterId: string;
  let holdA: string;
  let holdB: string;
  let worker: Awaited<ReturnType<typeof createIsolatedUser>>;
  let admin: Awaited<ReturnType<typeof createIsolatedUser>>;

  test.beforeAll(async () => {
    admin = await createIsolatedUser({ roles: ['COC_ADMIN'], label: 'bedmaint-admin' });
    worker = await createIsolatedUser({ roles: ['OUTREACH_WORKER'], label: 'bedmaint-worker' });
    shelterId = await createShelter(admin.accessToken, Date.now().toString(36));
    holdA = await placeHold(worker.accessToken, shelterId);
    holdB = await placeHold(worker.accessToken, shelterId);
  });

  // The outreach search is capped at 20 results ordered by free beds; a leftover shelter
  // with many free beds would crowd other specs' shelters out of the list on a reused dev DB.
  test.afterAll(async () => {
    if (!shelterId || !admin) return;
    await fetch(`${process.env.BASE_URL ?? 'http://localhost:8081'}/api/v1/shelters/${shelterId}/deactivate`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.accessToken}` },
      body: JSON.stringify({ reason: 'TEMPORARY_CLOSURE', confirmDv: false }),
    }).catch(() => undefined);
  });

  test('outreach worker sees no Bed Maintenance nav and the route renders nothing for them', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['OUTREACH_WORKER'], label: 'bedmaint-nonav' });
    try {
      await page.goto('/outreach');
      await expect(page.getByTestId('nav-outreach')).toBeVisible();
      await expect(page.getByTestId('nav-bed-maintenance')).toHaveCount(0);
      await page.goto('/bed-maintenance');
      await expect(page.getByTestId('bed-maintenance-page')).toHaveCount(0);
    } finally { await close(); }
  });

  // Both states are rare and clear by themselves, so the axe scan below meets them only by luck.
  test('overdue and unbacked badges are readable in light and dark', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COC_ADMIN'], label: 'bedmaint-badges' });
    try {
      await page.route('**/api/v1/admin/bed-holds', async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        for (const h of body.holds) h.state = 'OVERDUE';
        for (const p of body.pairs) p.state = 'UNBACKED';
        await route.fulfill({ response, json: body });
      });
      await page.goto('/bed-maintenance');
      await expect(page.getByTestId(`bed-maintenance-state-${holdA}`)).toHaveAttribute('data-state', 'OVERDUE');
      await expect(page.getByTestId(`bed-maintenance-state-${shelterId}-SINGLE_ADULT`)).toHaveAttribute('data-state', 'UNBACKED');
      await expectAxeCleanBothSchemes(page, 'warning badges');
    } finally { await close(); }
  });

  test('admin sees both holds, releases one with a reason, then releases all; worker sees attribution', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COC_ADMIN'], label: 'bedmaint-admin-ui' });
    try {
      await page.goto('/outreach');
      await page.getByTestId('nav-bed-maintenance').click();
      await expect(page).toHaveURL(/\/bed-maintenance$/);
      await expect(page.getByTestId('bed-maintenance-heading')).toHaveText(/bed maintenance/i);

      const rowA = page.getByTestId(`bed-maintenance-hold-${holdA}`);
      const rowB = page.getByTestId(`bed-maintenance-hold-${holdB}`);
      await expect(rowA).toBeVisible();
      await expect(rowB).toBeVisible();
      await expect(page.getByTestId(`bed-maintenance-state-${holdA}`)).toHaveAttribute('data-state', 'ACTIVE');
      const pairBadge = page.getByTestId(`bed-maintenance-state-${shelterId}-SINGLE_ADULT`);
      await expect(pairBadge).toHaveAttribute('data-state', 'CONSISTENT');
      await expectAxeCleanBothSchemes(page, 'list');

      // Dialog: reason required, Escape closes without releasing.
      await page.getByTestId(`bed-maintenance-release-${holdA}`).click();
      const dialog = page.getByTestId('bed-maintenance-release-dialog');
      await expect(dialog).toBeVisible();
      await expect(page.getByTestId('bed-maintenance-release-reason')).toBeFocused();
      await expect(page.getByTestId('bed-maintenance-release-confirm')).toBeDisabled();
      await expectAxeCleanBothSchemes(page, 'dialog');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(rowA).toBeVisible();

      // Release A with a reason.
      await page.getByTestId(`bed-maintenance-release-${holdA}`).click();
      await page.getByTestId('bed-maintenance-release-reason').fill('E2E: worker off shift, bed needed tonight');
      await expect(page.getByTestId('bed-maintenance-release-confirm')).toBeEnabled();
      await page.getByTestId('bed-maintenance-release-confirm').click();
      await expect(page.getByTestId('bed-maintenance-status')).toContainText(/released/i);
      await expect(rowA).toHaveCount(0);
      await expect(rowB).toBeVisible();

      // Release all for the pair (only B remains).
      await page.getByTestId(`bed-maintenance-release-all-${shelterId}-SINGLE_ADULT`).click();
      await expect(dialog).toContainText(/release all 1 hold/i);
      await page.getByTestId('bed-maintenance-release-reason').fill('E2E: shelter closed early');
      await page.getByTestId('bed-maintenance-release-confirm').click();
      await expect(page.getByTestId('bed-maintenance-status')).toContainText(/1 hold released/i);
      await expect(rowB).toHaveCount(0);
      await expect(page.getByTestId(`bed-maintenance-release-all-${shelterId}-SINGLE_ADULT`)).toHaveCount(0);
    } finally { await close(); }

    // Backend state: cancelled with attribution.
    const mine = await api<Array<{ id: string; status: string; cancelledByUserId: string | null; cancellationReason: string | null }>>(
      `/api/v1/reservations?status=CANCELLED`, worker.accessToken);
    const r = mine.find((x) => x.id === holdA);
    if (!r) throw new Error(`hold ${holdA} not in the worker's CANCELLED list`);
    expect(r.status).toBe('CANCELLED');
    expect(r.cancelledByUserId).toBeTruthy();
    expect(r.cancellationReason).toBe('E2E: worker off shift, bed needed tonight');

    // Worker's My Past Holds shows the attribution line with the reason (light + dark axe).
    const origin = new URL(baseURL!).origin;
    const ctx = await browser.newContext({
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'fabt_access_token', value: worker.accessToken }] }] },
    });
    try {
      const wp = await ctx.newPage();
      await wp.goto(`/outreach/my-holds?reservationId=${holdA}`);
      await expect(wp.getByTestId(`my-holds-released-by-admin-${holdA}`))
        .toContainText(/released by your coc admin.*worker off shift/i);
      // The deep link smooth-scrolls the row into view; scan once it is in the viewport.
      await expect(wp.getByTestId(`my-holds-row-${holdA}`)).toBeInViewport();
      await expectAxeCleanBothSchemes(wp, 'my past holds with attribution');
    } finally { await ctx.close(); }
  });
});
