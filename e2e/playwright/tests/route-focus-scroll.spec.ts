import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/auth.fixture';

/**
 * Moving focus to <main> on a route change (WCAG 2.4.3, added March 2026) must not scroll
 * the page. Without preventScroll the browser aligned <main> with the top of the viewport,
 * so the header was off screen after every page load and every in-app navigation.
 */
async function headerState(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector('header');
    return {
      scrollY: Math.round(window.scrollY),
      headerTop: header ? Math.round(header.getBoundingClientRect().top) : null,
      focused: document.activeElement?.id ?? null,
    };
  });
}

for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`header stays on screen after load and navigation — ${vp.width}px`, async ({ outreachPage: page }) => {
    await page.setViewportSize(vp);
    await page.goto('/outreach');
    await expect(page.getByTestId('search-results-region')).toBeVisible();
    await expect.poll(() => headerState(page)).toMatchObject({ scrollY: 0, focused: 'main-content' });
    expect((await headerState(page)).headerTop).toBeGreaterThanOrEqual(0);
    await expect(page.locator('header')).toBeInViewport();

    // in-app navigation: focus still moves to main, page still does not scroll
    await page.goto('/outreach/my-holds');
    await expect(page.getByTestId('main-content')).toBeVisible();
    await expect.poll(() => headerState(page)).toMatchObject({ scrollY: 0, focused: 'main-content' });
    await expect(page.locator('header')).toBeInViewport();
  });
}
