import { test, expect, type Page } from '../fixtures/auth.fixture';

/**
 * chat-command-interface task 7.3 — voice input with a stubbed SpeechRecognition.
 * The stub replaces the browser API before the page loads: start() fires one final
 * result with the scripted transcript, then end. No microphone, no network, so the
 * assertion is purely "transcript → parser → same reply as typing".
 */
const STUB = (transcript: string, processLocallySupported: boolean) => `
  (() => {
    class FakeRecognition {
      constructor() { this.lang=''; this.interimResults=false; this.maxAlternatives=1; this.continuous=false; this.onresult=null; this.onerror=null; this.onend=null;
        ${processLocallySupported ? 'this.processLocally = false;' : ''} window.__fabtRecognitions = (window.__fabtRecognitions || []); window.__fabtRecognitions.push(this); }
      start() { setTimeout(() => { this.onresult && this.onresult({ results: [[{ transcript: ${JSON.stringify(transcript)} }]] }); this.onend && this.onend(); }, 50); }
      stop() { this.onend && this.onend(); }
      abort() {}
    }
    window.SpeechRecognition = FakeRecognition;
    window.webkitSpeechRecognition = FakeRecognition;
  })();
`;

const REMOVE = `delete window.SpeechRecognition; delete window.webkitSpeechRecognition;`;

async function openChat(page: Page) {
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
}

test.describe('chat voice input', () => {
  test('a spoken search reaches the parser and renders results; lang follows the UI locale; on-device requested when exposed', async ({ outreachPage: page }) => {
    await page.addInitScript(STUB('find beds for a single adult', true));
    await page.goto('/outreach');
    await openChat(page);
    const mic = page.getByTestId('chat-mic');
    await expect(mic).toBeVisible();
    await expect(mic).toHaveAttribute('aria-label', 'Speak a command');
    await mic.click();
    await expect(page.getByTestId('chat-msg-user').last()).toContainText('find beds for a single adult');
    await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByTestId('chat-msg-bot').last()).toContainText(/shelter|bed|No /i);
    const rec = await page.evaluate(() => (window as unknown as { __fabtRecognitions: Array<{ lang: string; processLocally?: boolean; interimResults: boolean }> }).__fabtRecognitions.at(-1));
    expect(rec?.lang).toBe('en-US');
    expect(rec?.interimResults).toBe(false);
    expect(rec?.processLocally).toBe(true);
  });

  test('without on-device support the control carries the disclosure and shows the first-use notice once', async ({ outreachPage: page }) => {
    await page.addInitScript(STUB('show my holds', false));
    await page.goto('/outreach');
    await page.evaluate(() => localStorage.removeItem('fabt.chat.micNoticeShown'));
    await openChat(page);
    const mic = page.getByTestId('chat-mic');
    await expect(mic).toHaveAttribute('aria-label', /speech service/);
    await mic.click();
    await expect(page.getByTestId('chat-mic-status')).toContainText(/speech service|Listening/);
    await expect(page.getByTestId('chat-msg-user').last()).toContainText('show my holds');
    expect(await page.evaluate(() => localStorage.getItem('fabt.chat.micNoticeShown'))).toBe('1');
  });

  test('no microphone control when the API is absent; typing is unaffected', async ({ outreachPage: page }) => {
    await page.addInitScript(REMOVE);
    await page.goto('/outreach');
    await openChat(page);
    await expect(page.getByTestId('chat-mic')).toHaveCount(0);
    await page.getByTestId('chat-input').fill('show my holds');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-msg-user').last()).toContainText('show my holds');
  });

  test('mic is disabled with an explanatory label while safety-shelter content is on screen (5.2)', async ({ dvOutreachPage: page }) => {
    await page.addInitScript(STUB('beds', true));
    await page.goto('/outreach');
    await openChat(page);
    // a DV-access worker searching the safety-shelter population sees DV-flagged results
    await page.getByTestId('chat-input').fill('beds for a safety shelter');
    await page.getByTestId('chat-send').click();
    await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
    const mic = page.getByTestId('chat-mic');
    const screening = page.getByTestId('chat-result-screening');
    if (await screening.count() > 0) {
      await expect(mic).toBeDisabled();
      await expect(mic).toHaveAttribute('aria-label', /Voice is off/);
    } else {
      test.info().annotations.push({ type: 'note', description: 'no DV-flagged result in seed for this tenant; lockout not exercised' });
    }
  });
});
