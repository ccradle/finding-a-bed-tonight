import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { newIsolatedUserPage } from '../helpers/test-users';

/**
 * Curfew and longest stay on the shelter form (OpenSpec `shelter-facts-in-answers`, group 1).
 * The form used to leave both out of its save, and the server then cleared them.
 */
const API_URL = process.env.API_URL || 'http://localhost:8080';

async function api<T>(path: string, token: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${await res.text()}`);
  return res.status === 204 ? (undefined as T) : (res.json() as Promise<T>);
}

test.describe('Shelter form: curfew and longest stay', () => {
  let session: Awaited<ReturnType<typeof newIsolatedUserPage>>;
  let shelterId: string;

  const stored = async () => {
    const d = await api<{ constraints: { curfewTime: string | null; maxStayDays: number | null } }>(`/api/v1/shelters/${shelterId}`, session.user.accessToken);
    return { curfew: d.constraints.curfewTime ?? null, days: d.constraints.maxStayDays ?? null };
  };
  const openForm = async (page: Page) => {
    await page.goto(`/coordinator/shelters/${shelterId}/edit?from=/admin`);
    await expect(page.getByTestId('shelter-phone')).toBeVisible();
  };
  const save = async (page: Page) => {
    // Not waitForURL(/admin/): the form's own address carries from=/admin and matches at once.
    const [put] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'PUT' && r.url().endsWith(`/api/v1/shelters/${shelterId}`)),
      page.getByTestId('shelter-save').click(),
    ]);
    expect(put.status()).toBe(200);
  };

  test.beforeEach(async ({ browser, baseURL }) => {
    session = await newIsolatedUserPage(browser, baseURL!, { roles: ['COC_ADMIN'], label: 'stay' });
    const created = await api<{ id: string }>('/api/v1/shelters', session.user.accessToken, { method: 'POST', body: JSON.stringify({
      name: `E2E Stay Rules ${Date.now()}`, addressStreet: '1 Curfew Way', addressCity: 'Raleigh', addressState: 'NC', addressZip: '27601',
      phone: '919-555-0101', latitude: 35.7796, longitude: -78.6382, dvShelter: false,
      constraints: { sobrietyRequired: false, idRequired: false, referralRequired: false, petsAllowed: true, wheelchairAccessible: true,
        curfewTime: '21:00', maxStayDays: 90, populationTypesServed: ['SINGLE_ADULT'] },
      capacities: [{ populationType: 'SINGLE_ADULT', bedsTotal: 5 }],
    }) });
    shelterId = created.id;
    expect(await stored()).toEqual({ curfew: '21:00', days: 90 });
  });

  test.afterEach(async () => {
    await api(`/api/v1/shelters/${shelterId}/deactivate`, session.user.accessToken, { method: 'PATCH', body: JSON.stringify({ reason: 'OTHER' }) }).catch((e) => console.warn('cleanup:', e.message));
    await session.close();
  });

  test('editing only the phone number keeps both', async () => {
    const { page } = session;
    await openForm(page);
    await page.getByTestId('shelter-phone').fill('919-555-0202');
    await save(page);
    expect(await stored()).toEqual({ curfew: '21:00', days: 90 });
  });

  test('both can be changed and cleared', async () => {
    const { page } = session;
    await openForm(page);
    await expect(page.getByTestId('shelter-curfew')).toHaveValue('21:00');
    await expect(page.getByTestId('shelter-max-stay')).toHaveValue('90');
    await page.getByTestId('shelter-curfew').fill('22:30');
    await page.getByTestId('shelter-max-stay').fill('30');
    await save(page);
    expect(await stored()).toEqual({ curfew: '22:30', days: 30 });

    await openForm(page);
    await page.getByTestId('shelter-curfew').fill('');
    await page.getByTestId('shelter-max-stay').fill('');
    await save(page);
    expect(await stored()).toEqual({ curfew: null, days: null });
  });

  test('a longest stay of 0 is explained and not saved', async () => {
    const { page } = session;
    await openForm(page);
    const days = page.getByTestId('shelter-max-stay');
    await days.fill('0');
    await page.getByTestId('shelter-save').click();
    await expect(page.getByTestId('shelter-max-stay-error')).toBeVisible();
    await expect(days).toBeFocused();
    await expect(days).toHaveAttribute('aria-invalid', 'true');
    expect(await stored()).toEqual({ curfew: '21:00', days: 90 });

    const results = await new AxeBuilder({ page }).include('[data-testid="shelter-stay-rules"]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
  });
});
