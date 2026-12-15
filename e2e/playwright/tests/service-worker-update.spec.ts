import { test, expect } from '@playwright/test';

/**
 * A deployed fix must reach a browser that is left open. The suite blocks service
 * workers by default; these tests need a real one, so they need a production build (nginx).
 */
test.describe('service worker update', () => {
  test.use({ serviceWorkers: 'allow' });
  test.skip(!process.env.NGINX, 'needs the production build');

  test('a new version takes over while a tab is open', async ({ page }) => {
    await page.goto('/login');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload(); // now in use by this tab, which is what makes an update wait
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    // a different script address for the same scope goes through the real update lifecycle
    const took = await page.evaluate(async () => {
      const before = (await navigator.serviceWorker.getRegistration())!.active;
      const reg = await navigator.serviceWorker.register('/sw.js?next', { scope: '/' });
      for (let i = 0; i < 100; i++) {
        if (reg.active !== before && !reg.waiting && !reg.installing) return 'new version active';
        await new Promise((r) => setTimeout(r, 100));
      }
      return reg.waiting ? 'new version still waiting' : 'no update found';
    });
    expect(took).toBe('new version active');
  });

  test('a page from an older version reloads when its script is gone', async ({ page }) => {
    await page.goto('/login');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await page.evaluate(() => { (window as unknown as { old: boolean }).old = true; });
    await page.evaluate(() => { const s = document.createElement('script'); s.type = 'module'; s.src = '/assets/OldPage-00000000.js'; document.head.append(s); });
    await expect.poll(() => page.evaluate(() => (window as unknown as { old?: boolean }).old ?? false).catch(() => true), { timeout: 10_000 }).toBe(false);
    await expect(page.getByTestId('login-email')).toBeVisible();
  });
});
