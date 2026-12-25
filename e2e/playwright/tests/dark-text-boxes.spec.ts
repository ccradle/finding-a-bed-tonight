import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth.fixture';

/** Text boxes with no colour of their own got the browser's grey in dark mode (global.css sets one). */
async function expectAppBackground(page: Page) {
  const wrong = await page.evaluate(() => {
    const grey = document.createElement('input');
    grey.style.background = 'field';
    document.body.append(grey);
    const browserDefault = getComputedStyle(grey).backgroundColor;
    grey.remove();
    const boxes = [...document.querySelectorAll<HTMLInputElement>('input:not([type=checkbox], [type=radio], [type=file]), select, textarea')]
      .filter((e) => !e.disabled && e.getClientRects().length > 0);
    return { found: boxes.length > 0, grey: boxes.filter((e) => getComputedStyle(e).backgroundColor === browserDefault).map((e) => e.dataset.testid || e.id || e.outerHTML.slice(0, 80)) };
  });
  expect(wrong).toEqual({ found: true, grey: [] });
}

test('dark mode: sign-in text boxes use the app background', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/login');
  await expect(page.locator('input[type="password"]')).toBeVisible();
  await expectAppBackground(page);
});

test('dark mode: administration and search text boxes use the app background', async ({ adminPage }) => {
  await adminPage.emulateMedia({ colorScheme: 'dark' });
  await adminPage.goto('/admin');
  await expect(adminPage.getByTestId('hold-duration-input')).toBeVisible();
  await expectAppBackground(adminPage);
  await adminPage.goto('/outreach');
  await expect(adminPage.locator('main input').first()).toBeVisible();
  await expectAppBackground(adminPage);
});
