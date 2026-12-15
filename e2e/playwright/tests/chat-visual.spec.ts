import { test, expect, type Page } from '../fixtures/auth.fixture';

/**
 * Visual baselines for the chat sheet (chat-command-interface task 6.12, D13):
 * sheet open, slot question, recap card — light and dark — at 320 px and 768 px.
 *
 * Opt-in: CHAT_VISUAL=1. Pixel baselines depend on the OS font stack, so they are
 * generated and compared on the operator laptop against the nginx stack, not in
 * CI (CI runs the behavioural spec in chat-command.spec.ts and the axe scans).
 * Regenerate after an intentional visual change:
 *   CHAT_VISUAL=1 BASE_URL=http://localhost:8081 npx playwright test chat-visual --update-snapshots
 */
test.skip(process.env.CHAT_VISUAL !== '1', 'set CHAT_VISUAL=1 to run the visual baselines');

const VIEWPORTS = [{ name: '320', width: 320, height: 640 }, { name: '768', width: 768, height: 900 }] as const;
const SCHEMES = ['light', 'dark'] as const;

async function open(page: Page) {
  // zero the motion token BEFORE the sheet mounts; set afterwards, the first
  // screenshot could land mid slide-up and bake a half-translated sheet into the baseline
  await page.evaluate(() => document.documentElement.style.setProperty('--motion-duration', '0ms'));
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
  await expect(page.getByTestId('chat-send')).toBeInViewport();
}

async function say(page: Page, text: string) {
  const before = await page.getByTestId('chat-msg-bot').count();
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count()).toBeGreaterThan(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0);
}

for (const vp of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test(`chat sheet states — ${vp.name}px ${scheme}`, async ({ outreachPage: page }) => {
      test.setTimeout(90_000); // three screenshots plus four dialogue turns through nginx
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.goto('/outreach');
      await open(page);
      await expect(page).toHaveScreenshot(`sheet-open-${vp.name}-${scheme}.png`, { maxDiffPixelRatio: 0.02 });

      await say(page, 'hold a bed');
      await expect(page).toHaveScreenshot(`slot-question-${vp.name}-${scheme}.png`, { maxDiffPixelRatio: 0.02 });
      await page.getByTestId('chat-chip-cancel').click();

      await say(page, 'beds for a single adult');
      await say(page, 'hold number 1 for a single adult');
      await expect(page.getByTestId('chat-recap')).toBeVisible();
      await expect(page).toHaveScreenshot(`recap-card-${vp.name}-${scheme}.png`, { maxDiffPixelRatio: 0.02 });
      await page.getByTestId('chat-recap-cancel').click();
    });
  }
}
