import { readFile } from 'node:fs/promises';
import { test, expect } from '../fixtures/auth.fixture';
import { newIsolatedUserPage } from '../helpers/test-users';

/**
 * Issue #65 — Shelter import documentation + extended adapter Playwright tests.
 *
 * Tests the import page UX: quick-start card, template download links,
 * preview with upsert counts, error display, and successful import.
 *
 * Requires the dev stack running with nginx (BASE_URL=http://localhost:8081).
 */

const csvFile = (name: string, text: string) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });

test.describe('Shelter Import (Issue #65)', () => {

  test('7.1: import page shows quick-start card with download links', async ({ adminPage }) => {
    await adminPage.goto('/coordinator/import/211');

    const quickStart = adminPage.getByTestId('import-quick-start');
    await expect(quickStart).toBeVisible({ timeout: 5000 });

    // Three numbered steps
    const steps = quickStart.locator('ol li');
    expect(await steps.count()).toBe(3);

    // Download links for template and example
    const templateLink = quickStart.locator('a[download]').first();
    await expect(templateLink).toBeVisible();
    const exampleLink = quickStart.locator('a[download]').nth(1);
    await expect(exampleLink).toBeVisible();

    // Full format reference link
    const refLink = quickStart.locator('a[target="_blank"]');
    await expect(refLink).toBeVisible();
  });

  test('the template links download CSV files with the same columns', async ({ adminPage }) => {
    await adminPage.goto('/coordinator/import/211');
    const links = adminPage.getByTestId('import-quick-start').locator('a[download]');
    const headers: string[] = [];
    for (const i of [0, 1]) {
      const download = adminPage.waitForEvent('download');
      await links.nth(i).click();
      const text = await readFile(await (await download).path(), 'utf8');
      headers.push(text.split(/\r?\n/)[0]);
    }
    // The app's own page would come back instead if the files were missing.
    expect(headers[0]).toMatch(/^name,addressStreet,addressCity/);
    expect(headers[1]).toBe(headers[0]);
  });

  test('a 9 MB file gets through to the app', async ({ adminPage, request }) => {
    test.skip(!process.env.NGINX, 'the limit is in nginx');
    await adminPage.goto('/coordinator/import/211');
    const token = await adminPage.evaluate(() => localStorage.getItem('fabt_access_token'));
    const row = `Large File Test,100 Test St,Raleigh,NC,27601,${'x'.repeat(900)}\n`;
    const csv = 'name,addressStreet,addressCity,addressState,addressZip,notes\n' + row.repeat(Math.floor((9 * 1024 * 1024) / row.length));
    const response = await request.post('/api/v1/import/211/preview', {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: csvFile('large.csv', csv) },
    });
    expect(response.status()).toBe(200);
    expect((await response.json()).totalRows).toBeGreaterThan(9_000);
  });

  for (const path of ['/coordinator/import/211', '/coordinator/import/hsds']) {
    test(`a file over 10 MB is refused with the reason: ${path}`, async ({ adminPage }) => {
      await adminPage.goto(path);
      await adminPage.locator('input[type="file"]').setInputFiles({ name: 'huge.csv', mimeType: 'text/csv', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 'x') });
      await expect(adminPage.getByTestId('import-error')).toContainText('larger than 10 MB');
      await expect(adminPage.getByText('huge.csv')).toHaveCount(0);
    });
  }

  test('7.2: upload valid CSV → preview → commit → shelters created', async ({ adminPage }) => {
    await adminPage.goto('/coordinator/import/211');

    // Create a temp CSV with full columns
    const uniqueSuffix = Date.now().toString().slice(-6);
    const csv = [
      'name,addressStreet,addressCity,addressState,addressZip,phone,populationTypesServed,bedsTotal,bedsOccupied',
      `PW Import Test ${uniqueSuffix},100 Test St,Raleigh,NC,27601,919-555-0100,SINGLE_ADULT,30,10`,
    ].join('\n');

    const file = csvFile(`pw-test-${uniqueSuffix}.csv`, csv);

    // Upload via the file input
    const fileInput = adminPage.locator('input[type="file"]');
    await fileInput.setInputFiles(file);

    // Click preview
    const previewBtn = adminPage.locator('button', { hasText: /Preview/i });
    await expect(previewBtn).toBeEnabled({ timeout: 3000 });
    await previewBtn.click();

    // Wait for preview to load — should show column mapping table
    await expect(adminPage.locator('table')).toBeVisible({ timeout: 10000 });

    // Import preview summary should show upsert counts
    const summary = adminPage.getByTestId('import-preview-summary');
    await expect(summary).toBeVisible({ timeout: 5000 });

    // Click confirm
    const confirmBtn = adminPage.locator('button', { hasText: /Confirm|Import/i });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();

    // Result should show created count
    await expect(adminPage.locator('text=1').first()).toBeVisible({ timeout: 10000 });
  });

  test('7.3: upload CSV with errors → error summary visible + download button', async ({ adminPage }) => {
    await adminPage.goto('/coordinator/import/211');

    const uniqueSuffix = Date.now().toString().slice(-6);
    const csv = [
      'name,addressCity,populationTypesServed,bedsTotal,bedsOccupied',
      `Good Shelter ${uniqueSuffix},Raleigh,SINGLE_ADULT,30,10`,
      `Bad Shelter ${uniqueSuffix},Raleigh,INVALID_TYPE,30,10`,
    ].join('\n');

    const file = csvFile(`pw-error-${uniqueSuffix}.csv`, csv);

    const fileInput = adminPage.locator('input[type="file"]');
    await fileInput.setInputFiles(file);

    const previewBtn = adminPage.locator('button', { hasText: /Preview/i });
    await previewBtn.click();

    // Wait for preview
    await expect(adminPage.locator('table')).toBeVisible({ timeout: 10000 });

    // Import preview should show errors
    const summary = adminPage.getByTestId('import-preview-summary');
    await expect(summary).toBeVisible({ timeout: 5000 });

    // The preview should contain error information about the invalid type.
    // Check for either error list items OR the error count indicator.
    const summaryText = await summary.textContent();
    console.log('Import preview summary text:', summaryText);
    await expect(summary).toContainText(/INVALID_TYPE|error|Error/i, { timeout: 5000 });

    // Download errors button should be present
    const downloadBtn = adminPage.getByTestId('download-errors-btn');
    await expect(downloadBtn).toBeVisible();
  });

  test('7.4: re-upload same file → preview shows Will update', async ({ adminPage }) => {
    await adminPage.goto('/coordinator/import/211');

    const uniqueSuffix = Date.now().toString().slice(-6);
    const csv = [
      'name,addressCity,phone',
      `Upsert PW Test ${uniqueSuffix},Raleigh,919-555-0001`,
    ].join('\n');

    const file = csvFile(`pw-upsert-${uniqueSuffix}.csv`, csv);

    // First import — creates the shelter
    const fileInput = adminPage.locator('input[type="file"]');
    await fileInput.setInputFiles(file);

    const previewBtn = adminPage.locator('button', { hasText: /Preview/i });
    await previewBtn.click();
    await expect(adminPage.locator('table')).toBeVisible({ timeout: 10000 });

    const confirmBtn = adminPage.locator('button', { hasText: /Confirm|Import/i });
    await confirmBtn.click();
    await expect(adminPage.locator('text=1').first()).toBeVisible({ timeout: 10000 });

    // Reset and re-upload
    const resetBtn = adminPage.locator('button', { hasText: /Import Another|Start Over|New Import/i });
    await resetBtn.click();

    // Re-upload same CSV with updated phone
    const csv2 = [
      'name,addressCity,phone',
      `Upsert PW Test ${uniqueSuffix},Raleigh,919-555-9999`,
    ].join('\n');

    const fileInput2 = adminPage.locator('input[type="file"]');
    await fileInput2.setInputFiles(csvFile(file.name, csv2));

    const previewBtn2 = adminPage.locator('button', { hasText: /Preview/i });
    await previewBtn2.click();
    await expect(adminPage.locator('table')).toBeVisible({ timeout: 10000 });

    // The import preview should show "will be updated" (not "will be created")
    const summary = adminPage.getByTestId('import-preview-summary');
    await expect(summary).toBeVisible({ timeout: 5000 });
    // The updated count should be > 0
    await expect(summary).toContainText(/will be updated/i);
  });

  test('an admin without DV access is told why they cannot import (#344)', async ({ browser, baseURL }) => {
    const { page, close } = await newIsolatedUserPage(browser, baseURL!, { roles: ['COC_ADMIN'], dvAccess: false, label: 'import-nodv' });
    try {
      await page.goto('/coordinator/import/211');
      await expect(page.getByTestId('import-quick-start')).toBeVisible({ timeout: 10000 });
      const refused = page.waitForResponse((r) => r.url().includes('/api/v1/import/211/preview') && r.request().method() === 'POST');
      await page.locator('input[type="file"]').setInputFiles(
        csvFile('no-dv.csv', 'name,addressStreet,addressCity,addressState,addressZip\nPW No DV Import,1 Test St,Raleigh,NC,27601'));
      await page.getByRole('button', { name: /preview column mapping/i }).click();
      expect((await refused).status()).toBe(403);
      await expect(page.getByTestId('import-error')).toContainText('needs DV access');
      await expect(page.getByTestId('import-preview-summary')).toHaveCount(0);
    } finally {
      await close();
    }
  });
});
