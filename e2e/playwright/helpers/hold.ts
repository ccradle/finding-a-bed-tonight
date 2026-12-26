import { expect, type Page } from '@playwright/test';

/**
 * Hold a bed from the first result that offers one, through the confirmation box, and check that the server
 * created it. After `check`, the hold is released, so it does not take a bed from tests running at the same time.
 */
export async function holdFirstBed(page: Page, check: (id: string) => Promise<void> = async () => undefined): Promise<void> {
  await page.locator('main [data-testid^="hold-bed-"]').first().click();
  const [created] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/reservations', { timeout: 10_000 }),
    page.getByTestId('hold-dialog-confirm-button').click(),
  ]);
  expect(created.status(), 'the server creates the hold').toBe(201);
  await expect(page.getByTestId('hold-dialog')).toHaveCount(0);
  const { id } = await created.json();
  const { authorization } = await created.request().allHeaders();
  try {
    await check(id);
  } finally {
    const released = await page.request.patch(new URL(`/api/v1/reservations/${id}/cancel`, created.url()).href, { headers: { authorization } });
    expect(released.ok(), 'the hold is released').toBe(true);
  }
}
