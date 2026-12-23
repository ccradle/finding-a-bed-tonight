import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * "Counts are still right" on the coordinator dashboard (shelter-facts-in-answers, design D3).
 *
 * The shelter's counts and every availability write are answered by the test, so no
 * shared data changes. `coordinatorPage` signs in the seed CoC admin.
 */

type Row = {
  populationType: string; bedsTotal: number; bedsOccupied: number; bedsOnHold: number;
  bedsAvailable: number; acceptingNewGuests: boolean; overflowBeds: number;
  snapshotTs: string; dataAgeSeconds: number | null; dataFreshness: string;
};
const row = (populationType: string, bedsOccupied: number, extra: Partial<Row> = {}): Row => ({
  populationType, bedsTotal: 20, bedsOccupied, bedsOnHold: 1, bedsAvailable: 19 - bedsOccupied,
  acceptingNewGuests: true, overflowBeds: 0, snapshotTs: new Date().toISOString(),
  dataAgeSeconds: 90000, dataFreshness: 'STALE', ...extra,
});

type Seen = { patches: Record<string, unknown>[]; reads: number };

/** Answers the shelter read with `rows()` and records availability writes; `refuse` names a group to answer 409. */
async function stub(page: Page, rows: () => Row[], refuse?: string): Promise<Seen> {
  const seen: Seen = { patches: [], reads: 0 };
  await page.route(/\/api\/v1\/shelters\/[0-9a-f-]{36}$/, async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    seen.reads += 1;
    return route.fulfill({ response, json: { ...body, availability: rows() } });
  });
  await page.route('**/api/v1/shelters/*/availability', (route) => {
    const sent = route.request().postDataJSON() as Record<string, unknown>;
    seen.patches.push(sent);
    if (refuse && sent.populationType === refuse) {
      return route.fulfill({ status: 409, json: { error: 'conflict', message: 'refused by the test', status: 409 } });
    }
    return route.fulfill({ json: { ...sent, bedsAvailable: 0, dataAgeSeconds: 0, dataFreshness: 'FRESH' } });
  });
  return seen;
}

async function openFirstShelter(page: Page): Promise<string> {
  await page.goto('/coordinator');
  const card = page.locator('[data-testid^="shelter-card-"]').first();
  await expect(card).toBeVisible();
  const id = ((await card.getAttribute('data-testid')) ?? '').replace('shelter-card-', '');
  await card.click();
  await expect(page.getByTestId(`confirm-counts-${id}`)).toBeVisible();
  return id;
}

test.describe('coordinator: counts are still right', () => {
  test('nothing changed: the same numbers are sent for each group, with the intake setting as stored', async ({ coordinatorPage: page }) => {
    const rows = [row('SINGLE_ADULT', 12), row('WOMEN_ONLY', 5, { acceptingNewGuests: false })];
    const seen = await stub(page, () => rows);
    const id = await openFirstShelter(page);

    await page.getByTestId(`confirm-counts-${id}`).click();

    await expect(page.getByTestId(`confirm-counts-message-${id}`)).toHaveText('Counts confirmed just now.');
    expect(seen.patches).toEqual([
      { populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 12, bedsOnHold: 1, overflowBeds: 0, acceptingNewGuests: true },
      { populationType: 'WOMEN_ONLY', bedsTotal: 20, bedsOccupied: 5, bedsOnHold: 1, overflowBeds: 0, acceptingNewGuests: false },
    ]);

    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined)))); // colours fade on a theme change: check the settled state
      // the open shelter card only: one pass over the whole page takes about 20 s with every shelter listed
      const r = await new AxeBuilder({ page }).include(`div:has(> [data-testid="shelter-card-${id}"])`).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      expect(r.passes.length).toBeGreaterThan(0);
      expect(r.violations.map((v) => `${scheme}: ${v.id} ×${v.nodes.length} ${JSON.stringify(v.nodes.slice(0, 4).map((n) => ({ at: n.target.join(' '), is: n.any[0]?.data })))}`)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: 'light' });
  });

  test('a guest arrived meanwhile: the new numbers are shown and nothing is sent', async ({ coordinatorPage: page }) => {
    let occupied = 12;
    const seen = await stub(page, () => [row('SINGLE_ADULT', occupied)]);
    const id = await openFirstShelter(page);
    await expect(page.getByTestId('occupied-value-SINGLE_ADULT')).toHaveText('12');

    occupied = 13;
    await page.getByTestId(`confirm-counts-${id}`).click();

    await expect(page.getByTestId(`confirm-counts-message-${id}`)).toContainText('The counts changed since you opened this card.');
    await expect(page.getByTestId('occupied-value-SINGLE_ADULT')).toHaveText('13');
    expect(seen.patches).toEqual([]);

    // Looking again and pressing once more confirms the numbers now on screen.
    await page.getByTestId(`confirm-counts-${id}`).click();
    await expect(page.getByTestId(`confirm-counts-message-${id}`)).toHaveText('Counts confirmed just now.');
    expect(seen.patches.map((p) => p.bedsOccupied)).toEqual([13]);
  });

  test('unsaved edits: the button is disabled and the reason is in text', async ({ coordinatorPage: page }) => {
    const seen = await stub(page, () => [row('SINGLE_ADULT', 12)]);
    const id = await openFirstShelter(page);

    await page.getByTestId('occupied-plus-SINGLE_ADULT').click();

    const button = page.getByTestId(`confirm-counts-${id}`);
    await expect(button).toBeDisabled();
    await expect(page.getByTestId(`confirm-counts-reason-${id}`)).toHaveText('You have unsaved changes. Save them or undo them first.');
    await expect(button).toHaveAttribute('aria-describedby', `confirm-counts-reason-${id}`);

    await page.getByTestId('occupied-minus-SINGLE_ADULT').click();
    await expect(button).toBeEnabled();
    await expect(page.getByTestId(`confirm-counts-reason-${id}`)).toHaveCount(0);
    expect(seen.patches).toEqual([]);
  });

  test('offline: nothing is sent or queued, and the message says the counts were not confirmed', async ({ coordinatorPage: page }) => {
    const seen = await stub(page, () => [row('SINGLE_ADULT', 12)]);
    const id = await openFirstShelter(page);
    const readsBefore = seen.reads;

    await page.context().setOffline(true);
    await page.getByTestId(`confirm-counts-${id}`).click();
    await expect(page.getByTestId(`confirm-counts-message-${id}`)).toHaveText('You are offline. The counts were not confirmed.');

    // Back online: a queued write would be replayed now. None is.
    await page.context().setOffline(false);
    await page.waitForTimeout(3000);
    expect(seen.patches).toEqual([]);
    expect(seen.reads).toBe(readsBefore);
  });

  test('saving a count sends the intake setting back as stored, not switched on', async ({ coordinatorPage: page }) => {
    const seen = await stub(page, () => [row('SINGLE_ADULT', 12, { acceptingNewGuests: false }), row('WOMEN_ONLY', 5)]);
    await openFirstShelter(page);

    await page.getByTestId('occupied-plus-SINGLE_ADULT').click();
    await page.getByTestId('save-avail-SINGLE_ADULT').click();
    await page.getByTestId('occupied-plus-WOMEN_ONLY').click();
    await page.getByTestId('save-avail-WOMEN_ONLY').click();

    await expect.poll(() => seen.patches.length).toBe(2);
    expect(seen.patches.map((p) => [p.populationType, p.bedsOccupied, p.acceptingNewGuests])).toEqual([
      ['SINGLE_ADULT', 13, false],
      ['WOMEN_ONLY', 6, true],
    ]);
  });

  test('one group refused: the message names the group confirmed and the one that was not', async ({ coordinatorPage: page }) => {
    const seen = await stub(page, () => [row('SINGLE_ADULT', 12), row('WOMEN_ONLY', 5)], 'WOMEN_ONLY');
    const id = await openFirstShelter(page);
    const confirmedName = (await page.getByTestId('avail-row-SINGLE_ADULT').locator('span').first().innerText()).trim();
    const refusedName = (await page.getByTestId('avail-row-WOMEN_ONLY').locator('span').first().innerText()).trim();

    await page.getByTestId(`confirm-counts-${id}`).click();

    await expect(page.getByTestId(`confirm-counts-message-${id}`))
      .toHaveText(`Confirmed: ${confirmedName}. Not confirmed: ${refusedName}. Please try again.`);
    expect(seen.patches.map((p) => p.populationType)).toEqual(['SINGLE_ADULT', 'WOMEN_ONLY']);
  });
});
