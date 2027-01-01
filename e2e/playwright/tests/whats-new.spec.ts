import { axeScan } from '../helpers/axe';
import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth.fixture';

/**
 * "What's new" strip and the product mark (OpenSpec brand-refresh: whats-new-notice,
 * brand-identity). Each test starts with nothing dismissed: the auth fixture carries only
 * the tokens from one test to the next.
 *
 * Run: NGINX=1 BASE_URL=http://localhost:8081 npx playwright test whats-new --project=nginx --trace on
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const strip = (page: Page) => page.getByTestId('whats-new-strip');
const violations = (v: { id: string; nodes: { html: string }[] }[]) =>
  v.map((x) => `[${x.id}] ${x.nodes.slice(0, 2).map((n) => n.html.slice(0, 120)).join(' | ')}`).join('\n');

test.describe("what's new strip", () => {
  test('outreach worker: the map entry, never takes focus, dismissed stays dismissed, the link brings it back', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await expect(strip(page)).toBeVisible();
    await expect(page.getByTestId('whats-new-entry-results-on-a-map')).toBeVisible();
    await expect(page.getByTestId('whats-new-entry-find-coordinates')).toHaveCount(0);
    // by itself the strip shows the newest three
    await expect(strip(page).locator('[data-testid^="whats-new-entry-"]')).toHaveCount(3);
    // not a dialog: focus stays where the page put it, and the page did not scroll
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main-content');
    await expect(page.locator('header')).toBeInViewport();

    await page.getByTestId('whats-new-dismiss').click();
    await expect(strip(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('search-results-region')).toBeVisible();
    await expect(strip(page)).toHaveCount(0);

    await page.getByTestId('whats-new-open').click();
    await expect(page.getByTestId('whats-new-entry-results-on-a-map')).toBeVisible();
    // asked for, it lists every entry for the role
    await expect(page.getByTestId('whats-new-entry-result-rules-on-cards')).toBeVisible();
  });

  test('outreach worker: the My Requests entry, and its link opens the page', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await expect(page.getByTestId('whats-new-entry-my-requests')).toBeVisible();
    await page.getByTestId('whats-new-link-my-requests').click();
    await expect(page).toHaveURL(/\/outreach\/my-holds$/);
  });

  test('CoC admin: the address lookup entry, and nothing meant for outreach', async ({ coordinatorPage: page }) => {
    await page.goto('/coordinator');
    await expect(page.getByTestId('whats-new-entry-find-coordinates')).toBeVisible();
    await expect(page.getByTestId('whats-new-entry-results-on-a-map')).toHaveCount(0);
  });

  test('a user with DV access sees the same strip as one without', async ({ outreachPage, dvOutreachPage }) => {
    const texts: string[] = [];
    for (const page of [outreachPage, dvOutreachPage]) {
      await page.goto('/outreach');
      await expect(strip(page)).toBeVisible();
      texts.push((await strip(page).innerText()).replace(/\s+/g, ' ').trim());
    }
    expect(texts[1]).toBe(texts[0]);
  });

  test('keyboard: Tab reaches the dismiss button and Enter dismisses', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await expect(strip(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main-content');
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press('Shift+Tab');
      reached = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'whats-new-dismiss');
    }
    expect(reached, 'dismiss button is in the tab order before main').toBe(true);
    await page.keyboard.press('Enter');
    await expect(strip(page)).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe: strip, header and sign-in page — ${scheme}`, async ({ outreachPage: page, browser }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/outreach');
      await expect(strip(page)).toBeVisible();
      const inApp = await axeScan(page)
        .include('[data-testid="whats-new-strip"]').include('header').withTags(AXE_TAGS).analyze();
      expect(inApp.violations, violations(inApp.violations)).toEqual([]);

      const ctx = await browser.newContext({ colorScheme: scheme });
      const anon = await ctx.newPage();
      await anon.goto('/login');
      await expect(anon.getByTestId('brand-mark')).toBeVisible();
      const signIn = await axeScan(anon).withTags(AXE_TAGS).analyze();
      expect(signIn.violations, violations(signIn.violations)).toEqual([]);
      await ctx.close();
    });
  }

  test('320 pixels wide in Spanish: the strip fits, with no sideways scroll', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/outreach');
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await page.reload();
    await expect(strip(page)).toBeVisible();
    await expect(strip(page)).not.toContainText("What's new");
    const box = await strip(page).boundingBox();
    expect(box!.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const dismiss = await page.getByTestId('whats-new-dismiss').boundingBox();
    expect(dismiss!.width).toBeGreaterThanOrEqual(44);
    expect(dismiss!.height).toBeGreaterThanOrEqual(44);
    expect(dismiss!.x + dismiss!.width).toBeLessThanOrEqual(320);
  });

  test('phone: the menu item shows the strip again after a dismissal', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/outreach');
    await page.getByTestId('whats-new-dismiss').click();
    await expect(strip(page)).toHaveCount(0);
    await page.getByTestId('header-kebab-menu').click();
    await page.getByTestId('header-overflow-whats-new').click();
    await expect(page.getByTestId('whats-new-entry-results-on-a-map')).toBeVisible();
    await expect(page.getByTestId('header-overflow-dropdown')).toHaveCount(0);
  });
});

test.describe('product mark in the header', () => {
  test('desktop: mark and full name; the link keeps its accessible name', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/outreach');
    const home = page.locator('header').getByRole('link', { name: 'Finding A Bed Tonight — go to home page' });
    await expect(home).toBeVisible();
    await expect(home.getByTestId('brand-mark')).toBeVisible();
    await expect(home).toContainText('Finding A Bed Tonight');
  });

  test('phone: mark and the short name, in a 44 pixel target', async ({ outreachPage: page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/outreach');
    const home = page.locator('header').getByRole('link', { name: 'Finding A Bed Tonight — go to home page' });
    await expect(home.getByTestId('brand-mark')).toBeVisible();
    await expect(home).toHaveText('FABT');
    expect((await home.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});
