import type { Page } from '@playwright/test';

/**
 * Wait for fades and slides to end, so an accessibility scan reads the final colours. A loading spinner never
 * ends and is left out; the time limit keeps a stalled animation from using up the whole test.
 */
export async function animationsSettled(page: Page): Promise<void> {
  await page.evaluate(() => Promise.race([
    Promise.all(document.getAnimations()
      .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? 0)))
      .map((a) => a.finished.catch(() => undefined))),
    new Promise((done) => setTimeout(done, 3_000)),
  ]).then(() => undefined));
}
