import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';

/**
 * chat-natural-questions — tasks 7.2 and 7.3.
 *
 * A plain question searches without a model: one question per group in each language, the clarifying
 * questions, the fixed location and safety replies (which send no search and put the typed text in no
 * request), follow-ups by position, a change at the hold's Confirm card, and a coordinator report in
 * everyday words. Replies are found by the `data-reply` mark on the message, never by their wording.
 * Nothing here confirms a hold or a count change, so the data other tests use is left as it was.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const SEARCH = '/api/v1/queries/beds';

async function openChat(page: Page) {
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-sheet')).toBeVisible();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
}

async function say(page: Page, text: string) {
  const before = await page.getByTestId('chat-msg-bot').count();
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).toBeGreaterThan(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}

/** The search page runs its own search when it loads: wait for it, so it is not counted as the chat's. */
async function gotoSearch(page: Page) {
  const own = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(SEARCH));
  await page.goto('/outreach');
  await own;
  await expect(page.getByTestId('chat-trigger')).toBeVisible();
}

/** Search requests sent from now on, as parsed bodies. */
function watchSearches(page: Page): Array<Record<string, unknown>> {
  const bodies: Array<Record<string, unknown>> = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith(SEARCH)) bodies.push(JSON.parse(r.postData() ?? '{}') as Record<string, unknown>);
  });
  return bodies;
}

async function expectNoAxeViolations(page: Page, label: string) {
  await expect(page.getByTestId('chat-sheet')).toHaveCSS('opacity', '1');
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[data-testid="chat-sheet"]').analyze();
  expect(results.violations, `${label}: ${results.violations.map((v) => `[${v.id}] ${v.description} ×${v.nodes.length}`).join('\n')}`).toEqual([]);
}

const lastBot = (page: Page) => page.getByTestId('chat-msg-bot').last();

const QUESTIONS: Array<{ lang: 'en' | 'es'; text: string; group: string; also?: boolean }> = [
  { lang: 'en', text: 'What beds are available for men?', group: 'SINGLE_ADULT' },
  { lang: 'en', text: 'are there beds for a family tonight?', group: 'FAMILY_WITH_CHILDREN' },
  { lang: 'en', text: 'is there a bed for a veteran?', group: 'VETERAN' },
  { lang: 'en', text: 'any beds for women?', group: 'WOMEN_ONLY', also: true },
  { lang: 'es', text: '¿Qué camas hay para hombres?', group: 'SINGLE_ADULT' },
  { lang: 'es', text: '¿hay camas para una familia esta noche?', group: 'FAMILY_WITH_CHILDREN' },
  { lang: 'es', text: '¿hay una cama para un veterano?', group: 'VETERAN' },
  { lang: 'es', text: '¿hay camas para mujeres?', group: 'WOMEN_ONLY', also: true },
];

test.describe('chat natural questions', () => {
  for (const lang of ['en', 'es'] as const) {
    test(`${lang}: one question per group searches that group and says what was searched`, async ({ outreachPage: page }) => {
      await gotoSearch(page);
      if (lang === 'es') {
        await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
        await gotoSearch(page);
      }
      const searches = watchSearches(page);
      await openChat(page);
      for (const q of QUESTIONS.filter((x) => x.lang === lang)) {
        const before = searches.length;
        await say(page, q.text);
        await expect.poll(() => searches.length, { message: q.text }).toBe(before + 1);
        const body = searches[searches.length - 1];
        // women search women-only beds and the groups that also take women
        if (q.also) expect([body.populationType, ...((body.alsoPopulationTypes as string[] | undefined) ?? [])], q.text).toContain('WOMEN_ONLY');
        else expect(body.populationType, q.text).toBe(q.group);
        if (q.also) expect((body.alsoPopulationTypes as string[] | undefined)?.length ?? 0, q.text).toBeGreaterThan(0);
        // the reply says what was searched, and the typed sentence is not part of the request
        await expect(lastBot(page).getByTestId('chat-note-used'), q.text).toBeVisible();
        expect(JSON.stringify(body), q.text).not.toContain(q.text.replace(/[¿?]/g, '').split(' ').slice(0, 3).join(' '));
      }
    });
  }

  test('clarifying questions ask before searching, pass axe and can be answered from the keyboard', async ({ outreachPage: page }) => {
    await gotoSearch(page);
    const searches = watchSearches(page);
    await openChat(page);
    for (const [text, mark] of [['a bed for a teenager', 'ask:youth'], ['beds for a couple', 'ask:couple'], ['is there a bed for a pregnant woman', 'ask:pregnant']] as const) {
      await say(page, text);
      await expect(lastBot(page), text).toHaveAttribute('data-reply', mark);
    }
    expect(searches).toEqual([]);
    await expectNoAxeViolations(page, 'clarifying question');
    // keyboard: the first answer is reachable with Tab from the input and pressed with Enter
    await page.getByTestId('chat-input').focus();
    const answer = page.locator('[data-testid^="chat-chip-"]:visible').first();
    for (let i = 0; i < 12 && !(await answer.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press('Shift+Tab');
    await expect(answer).toBeFocused();
    const before = await page.getByTestId('chat-msg-bot').count();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.getByTestId('chat-msg-bot').count()).toBeGreaterThan(before);
  });

  test('location and safety questions get the fixed reply, send no search, and the typed text is in no request', async ({ outreachPage: page }) => {
    const leaks: string[] = [];
    const SECRET = /hits me|me pega|zebra crossing lane/i;
    page.on('request', (r) => {
      void r.allHeaders().then((h) => { if (SECRET.test([decodeURIComponent(r.url()), h.referer ?? '', r.postData() ?? ''].join(' '))) leaks.push(`${r.method()} ${r.url()}`); }).catch(() => undefined);
    });
    await gotoSearch(page);
    const searches = watchSearches(page);
    await openChat(page);
    await say(page, 'where is the shelter on zebra crossing lane');
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'location');
    await say(page, 'my husband hits me and I need a bed');
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'safety');
    await expectNoAxeViolations(page, 'safety reply');
    await say(page, 'mi esposo me pega');
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'safety');
    expect(searches).toEqual([]);
    // a later page load carries the address as Referer: the sentence must not be in it either
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.getByTestId('chat-trigger')).toBeVisible();
    expect(leaks).toEqual([]);
  });

  test('words chat cannot use are named before the count; the line passes axe and fits a 320 px phone in Spanish', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'are there beds for a family near the purple library?');
    const unused = lastBot(page).getByTestId('chat-note-unused');
    await expect(unused).toBeVisible();
    await expect(unused).toContainText(/purple|library/);
    await expectNoAxeViolations(page, 'unused words');
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => localStorage.setItem('fabt_locale', 'es'));
    await page.reload();
    await openChat(page);
    await say(page, '¿hay camas para una familia cerca de la biblioteca morada?');
    await expect(lastBot(page).getByTestId('chat-note-used')).toBeVisible();
    const overflow = await page.getByTestId('chat-sheet').evaluate((el) => {
      const log = el.querySelector('[data-testid="chat-log"]') as HTMLElement;
      return Math.max(el.scrollWidth - el.clientWidth, log.scrollWidth - log.clientWidth);
    });
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('a follow-up by position re-shows that shelter; a change at Confirm needs Confirm again', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'beds for a single adult');
    await expect(page.getByTestId('chat-results-beds').last()).toBeVisible({ timeout: 10_000 });
    const names = await page.getByTestId('chat-results-beds').last().getByTestId('chat-result-bed').evaluateAll((els) => els.map((el) => el.textContent ?? ''));
    test.skip(names.length < 2, 'needs two shelters with single adult beds');

    await say(page, 'what about number 2');
    await expect(lastBot(page)).toHaveAttribute('data-reply', 'follow');
    await expect(lastBot(page).getByTestId('chat-result-bed')).toHaveCount(1);

    let holds = 0;
    page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/v1\/reservations/.test(r.url())) holds += 1; });
    await say(page, 'hold number 1 for a single adult');
    await expect(page.getByTestId('chat-recap').last()).toBeVisible();
    await say(page, 'actually make it the second one');
    // the second shelter may list several groups: then chat asks which, otherwise it shows the new card
    const reply = await lastBot(page).getAttribute('data-reply');
    if (reply === 'change') await expect(page.getByTestId('chat-confirm')).toBeVisible();
    expect(holds).toBe(0);
    // a word that is not a change does not swap the choice or place a hold
    await say(page, 'thanks');
    expect(holds).toBe(0);
  });

  test('a coordinator report in everyday words shows occupied, held and open, and sends nothing before Confirm', async ({ dvCoordinatorPage: page }) => {
    let patches = 0;
    page.on('request', (r) => { if (r.method() === 'PATCH' && /\/availability$/.test(r.url())) patches += 1; });
    await page.goto('/coordinator');
    await openChat(page);
    await say(page, 'we are full');
    // several shelters, then several groups: answer each question with its first choice
    for (let i = 0; i < 3 && (await page.getByTestId('chat-recap').count()) === 0; i += 1) {
      const choice = page.locator('[data-testid^="chat-chip-slot-"]:visible').first();
      if ((await choice.count()) === 0) break;
      const before = await page.getByTestId('chat-msg-bot').count();
      await choice.click();
      await expect.poll(() => page.getByTestId('chat-msg-bot').count()).toBeGreaterThan(before);
      await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
    }
    const card = page.getByTestId('chat-recap').last();
    await expect(card).toBeVisible();
    await expect(card).toContainText(/occupied/);
    await expect(card).toContainText(/held/);
    await expect(card).toContainText(/open/);
    await expectNoAxeViolations(page, 'coordinator report card');
    expect(patches).toBe(0);
    await page.getByTestId('chat-recap-cancel').click();
    expect(patches).toBe(0);
  });

  test('a question about open beds from an outreach worker is a search, not a count report', async ({ outreachPage: page }) => {
    await gotoSearch(page);
    const searches = watchSearches(page);
    await openChat(page);
    await say(page, 'are there 2 beds available for a family?');
    await expect.poll(() => searches.length).toBe(1);
    expect(searches[0].populationType).toBe('FAMILY_WITH_CHILDREN');
    await expect(lastBot(page).getByTestId('chat-note-used')).toBeVisible();
  });
});
