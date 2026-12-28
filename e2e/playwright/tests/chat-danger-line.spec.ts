import { test, expect } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * The danger line in chat: shown from the moment chat opens and through every reply, so it does not
 * depend on a message being recognised. Both numbers can be tapped, and the text box still fits.
 */
for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['small phone', { width: 320, height: 568 }]] as const) {
  test(`chat always shows 911 and the hotline (${name})`, async ({ outreachPage: page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/outreach');
    await page.getByTestId('chat-trigger').click();
    const line = page.getByTestId('chat-danger-line');
    await expect(line).toHaveText('In danger? Call 911, or the hotline at 1-800-799-7233.');
    await expect(page.getByTestId('chat-danger-911')).toHaveAttribute('href', 'tel:911');
    await expect(page.getByTestId('chat-danger-hotline')).toHaveAttribute('href', 'tel:18007997233');
    for (const id of ['chat-danger-911', 'chat-danger-hotline']) {
      expect((await page.getByTestId(id).boundingBox())!.height, id).toBeGreaterThanOrEqual(44);
    }

    await page.getByTestId('chat-input').fill('beds for a family');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-results-beds')).toBeVisible();
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('chat-send')).toBeInViewport({ ratio: 1 });
    expect((await page.getByTestId('chat-log').boundingBox())!.height).toBeGreaterThan(100);

    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).include('[data-testid="chat-sheet"]').analyze();
    expect(axe.violations.map((v) => v.id)).toEqual([]);
  });
}
