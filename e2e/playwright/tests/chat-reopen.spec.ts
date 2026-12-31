import { test, expect, type Page } from '../fixtures/auth.fixture';

/**
 * #370: the conversation is cleared when the chat panel closes. Before, it was cleared when
 * the panel was next opened, so the old conversation was in the page for one render.
 *
 * The page is watched for every change while the panel opens again, so one render with the
 * old conversation in it fails the test. No retry or wait can hide it.
 */
async function openChat(page: Page) {
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
}

test.describe('chat: opening the panel again', () => {
  test('the old conversation is never in the page, not even for one render', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    const marker = `zz-old-conversation-${Date.now()}`;
    await page.getByTestId('chat-input').fill(marker);
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-msg-user').last()).toContainText(marker);
    await expect.poll(() => page.getByTestId('chat-msg-bot').count()).toBeGreaterThan(1);

    await page.getByTestId('chat-close').click();
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);

    // record the most messages, and any sight of the old text, in every state the page passes through
    await page.evaluate((text) => {
      const w = window as unknown as { __reopen: { most: number; sawOld: boolean } };
      w.__reopen = { most: 0, sawOld: false };
      const look = () => {
        w.__reopen.most = Math.max(w.__reopen.most, document.querySelectorAll('[data-testid="chat-msg-bot"], [data-testid="chat-msg-user"]').length);
        if (document.body.textContent?.includes(text)) w.__reopen.sawOld = true;
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
    }, marker);

    await openChat(page);
    await expect(page.getByTestId('chat-msg-bot')).toHaveCount(1);
    const seen = await page.evaluate(() => (window as unknown as { __reopen: { most: number; sawOld: boolean } }).__reopen);
    expect(seen.sawOld, 'the old conversation was in the page while the panel opened').toBe(false);
    expect(seen.most, 'most messages in the page at any moment while the panel opened').toBe(1);
    await expect(page.getByTestId('chat-msg-user')).toHaveCount(0);
  });
});
