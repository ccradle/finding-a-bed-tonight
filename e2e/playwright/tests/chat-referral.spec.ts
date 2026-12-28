import type { CDPSession, Request } from '@playwright/test';
import { test, expect, type Page } from '../fixtures/auth.fixture';
import AxeBuilder from '@axe-core/playwright';
import { animationsSettled } from '../helpers/settle';

/**
 * chat-task-coverage 4.4: a DV screening request answered in chat. The search answer and the request
 * endpoint are supplied by the test, so no shared data is read or changed and no request reaches a shelter.
 */
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const ID = (n: number) => `00000000-0000-4000-8000-00000000003${n}`;
const NUMBER = '919-555-0142';
type Row = Record<string, unknown>;
const row = (n: number, name: string, extra: Row = {}): Row => ({
  shelterId: ID(n), shelterName: name, address: '1 Test St, TestCity, NC', phone: '919-555-0100', county: 'Wake',
  availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0 }],
  dataAgeSeconds: 600, dataFreshness: 'FRESH',
  constraints: { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false },
  surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false, ...extra,
});
const ROWS = [row(1, 'Oak Commons'), row(2, 'Protected Shelter', { dvShelter: true, address: undefined, phone: undefined })];

async function say(page: Page, text: string) {
  const before = await page.getByTestId('chat-msg-bot').count();
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).not.toBe(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}
const lastBot = (page: Page) => page.getByTestId('chat-msg-bot').last();
// answer buttons sit in the bar under the conversation, not inside the message
const pick = (page: Page, name: string) => page.getByTestId('chat-composer-chips').getByRole('button', { name, exact: true }).click();

const within = <T>(work: Promise<T>, ms: number): Promise<T> =>
  Promise.race([work, new Promise<T>((_, no) => { setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms); })]);

type Watch = CDPSession | undefined;
/**
 * #370: twice a test here stalled with the page answering nothing after the request was answered, as a page
 * does when its script never returns. Call this before the step that stalled: script can be paused later only
 * if the debugger was switched on while the page still answered.
 */
async function watch(page: Page): Promise<Watch> {
  try {
    const cdp = await within(page.context().newCDPSession(page), 5_000);
    await within(cdp.send('Debugger.enable'), 5_000);
    return cdp;
  } catch { return undefined; }
}

/**
 * A check waits 5 seconds at most, so one with no answer after 10 means the page is stuck. Then its script
 * is paused, and where it stands is attached to the test and printed, so the next time names the code.
 */
async function answered(cdp: Watch, check: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stuck = new Promise<'stuck'>((yes) => { timer = setTimeout(() => yes('stuck'), 10_000); });
  const first = await Promise.race([check.then(() => 'done' as const, () => 'done' as const), stuck]);
  clearTimeout(timer);
  if (first === 'stuck') {
    const lines: string[] = [];
    try {
      if (!cdp) throw new Error('the debugger was not on');
      const paused = new Promise<{ callFrames: Array<{ functionName: string; url: string; location: { lineNumber: number; columnNumber?: number } }> }>((yes) => { cdp.once('Debugger.paused', yes); });
      await within(cdp.send('Debugger.pause'), 5_000);
      const { callFrames } = await within(paused, 5_000);
      for (const f of callFrames.slice(0, 40)) lines.push(`${f.functionName || '(anonymous)'} ${f.url.replace(/^.*\//, '')}:${f.location.lineNumber + 1}:${(f.location.columnNumber ?? 0) + 1}`);
      await within(cdp.send('Debugger.resume'), 5_000).catch(() => undefined);
    } catch (err) {
      lines.push(`the page's script could not be paused, so it may not be running script at all: ${String(err)}`);
    }
    const body = lines.join('\n');
    console.log(`[#370] the page gave no answer for 10 seconds. Its script stands at:\n${body}`);
    await test.info().attach('page-stack-when-stuck', { body, contentType: 'text/plain' });
  }
  return check;
}

/** Search in chat, ask for a screening request, and choose "Answer here". Returns what was sent anywhere. */
async function start(page: Page, sent: Row[], status = 201) {
  await page.addInitScript('window.SpeechRecognition = window.webkitSpeechRecognition = class { start() {} stop() {} abort() {} };');
  await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results: ROWS, totalCount: ROWS.length } }));
  await page.route('**/api/v1/dv-referrals', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    sent.push(route.request().postDataJSON() as Row);
    return status === 201 ? route.fulfill({ status, json: { id: ID(9), status: 'PENDING' } }) : route.fulfill({ status, json: { error: 'conflict', message: 'x', status } });
  });
  const others: string[] = [];
  page.on('request', (r: Request) => { if (!r.url().includes('/dv-referrals')) others.push(`${r.url()} ${r.postData() ?? ''}`); });
  await page.goto('/outreach');
  await page.getByTestId('chat-trigger').click();
  await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
  await say(page, 'find beds');
  await expect(page.getByTestId('chat-result-bed')).toHaveCount(2);
  await say(page, 'request a DV referral');
  await expect(lastBot(page)).toContainText('Beds at Protected Shelter go through a screening request, not a hold.');
  await expect(lastBot(page).getByTestId('chat-result-screening')).toBeVisible();
  await lastBot(page).getByTestId('chat-result-screening-here').click();
  await expect(lastBot(page)).toContainText('How many people are in the household?');
  return others;
}

test.describe('a screening request answered in chat', () => {
  test('four answers, a card, one request; then the answers are gone from the chat', async ({ dvOutreachPage: page }) => {
    const sent: Row[] = [];
    const others = await start(page, sent);
    // voice is off from the first question
    await expect(page.getByTestId('chat-mic')).toBeDisabled();
    await pick(page, '3');
    await expect(lastBot(page)).toContainText('How urgent is it?');
    await pick(page, 'Urgent');
    await expect(lastBot(page)).toContainText('Do not type the client\'s name or number.');
    await say(page, 'call Maria at the clinic');
    await expect(lastBot(page)).toContainText('That does not look like a phone number.');
    await say(page, NUMBER);
    const card = page.getByTestId('chat-recap').last();
    await expect(card).toContainText('Send a screening request to Protected Shelter');
    await expect(card).toContainText('Household size: 3');
    await expect(card).toContainText('Urgency: Urgent');
    await expect(card).toContainText(`Callback number: “${NUMBER}”`);
    await expect(card).toContainText('removed from this chat when the request is sent or cancelled');
    expect(sent).toHaveLength(0);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await animationsSettled(page); // colours fade on a theme change
      const scan = await new AxeBuilder({ page }).include('[data-testid="chat-sheet"]').withTags(AXE_TAGS).analyze();
      expect(scan.violations.map((v) => `${scheme}: ${v.id}`)).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: 'light' });

    const stuck = await watch(page);
    await page.getByTestId('chat-confirm').last().click();
    await answered(stuck, expect(lastBot(page)).toContainText('Screening request sent to Protected Shelter. Do not send anyone until it is accepted.'));
    expect(sent).toEqual([{ shelterId: ID(2), householdSize: 3, populationType: 'SINGLE_ADULT', urgency: 'URGENT', specialNeeds: '', callbackNumber: NUMBER }]);

    const log = page.getByTestId('chat-log');
    await expect(log).not.toContainText(NUMBER);
    await expect(log).not.toContainText('How urgent is it?');
    await expect(log).not.toContainText('Maria');
    await expect(page.getByTestId('chat-recap')).toHaveCount(0);
    // the earlier search and the question that started it are still there
    await expect(page.getByTestId('chat-result-bed')).toHaveCount(2);
    // nothing but the request itself carried an answer
    expect(others.filter((o) => o.includes('0142') || o.includes('Maria'))).toEqual([]);
    await expect(page.getByTestId('chat-mic')).toBeDisabled();
    // and nothing was kept in the browser's storage
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    expect(stored).not.toContain('0142');
  });

  test('Cancel sends nothing and removes the answers', async ({ dvOutreachPage: page }) => {
    const sent: Row[] = [];
    await start(page, sent);
    await pick(page, '1');
    await pick(page, 'Emergency');
    await say(page, NUMBER);
    await expect(page.getByTestId('chat-recap').last()).toContainText(NUMBER);
    await page.getByTestId('chat-recap-cancel').last().click();
    await expect(lastBot(page)).toContainText('Cancelled');
    await expect(page.getByTestId('chat-log')).not.toContainText(NUMBER);
    await expect(page.getByTestId('chat-log')).not.toContainText('How many people');
    expect(sent).toHaveLength(0);
  });

  test('closing the chat ends it: opened again, nothing of it is left', async ({ dvOutreachPage: page }) => {
    const sent: Row[] = [];
    await start(page, sent);
    await pick(page, '2');
    await pick(page, 'Standard');
    await say(page, NUMBER);
    await page.getByTestId('chat-close').click();
    await expect(page.getByTestId('chat-sheet')).toHaveCount(0);
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
    await expect(page.getByTestId('chat-log')).not.toContainText(NUMBER);
    await expect(page.getByTestId('chat-recap')).toHaveCount(0);
    expect(sent).toHaveLength(0);
  });

  test('a refusal says the request was not sent', async ({ dvOutreachPage: page }) => {
    const sent: Row[] = [];
    await start(page, sent, 409);
    await pick(page, '1');
    await pick(page, 'Standard');
    await say(page, NUMBER);
    const stuck = await watch(page);
    await page.getByTestId('chat-confirm').last().click();
    await answered(stuck, expect(lastBot(page)).toContainText('The screening request was not sent.'));
    await expect(page.getByTestId('chat-log')).not.toContainText(NUMBER);
    expect(sent).toHaveLength(1);
  });

  test('in Spanish at 320px the questions and the card fit', async ({ dvOutreachPage: page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.addInitScript(() => localStorage.setItem('fabt_locale', 'es'));
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results: ROWS, totalCount: ROWS.length } }));
    await page.route('**/api/v1/dv-referrals', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 201, json: {} }) : route.fallback()));
    await page.goto('/outreach');
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
    await say(page, 'buscar camas');
    await say(page, 'solicitar una referencia de violencia doméstica');
    await lastBot(page).getByTestId('chat-result-screening-here').click();
    await pick(page, '2');
    await pick(page, 'Urgente');
    await say(page, NUMBER);
    await expect(page.getByTestId('chat-recap').last()).toContainText('Enviar una solicitud de evaluación a Protected Shelter');
    const spill = await page.getByTestId('chat-sheet').evaluate((sheet) => {
      const right = sheet.getBoundingClientRect().right;
      return Math.max(...[...sheet.querySelectorAll('*')].map((x) => x.getBoundingClientRect().right)) - right;
    });
    expect(spill).toBeLessThanOrEqual(0.5);
    await page.getByTestId('chat-recap-cancel').last().click();
  });

  test('without DV access no screening request is offered', async ({ outreachPage: page }) => {
    await page.route('**/api/v1/queries/beds', (route) => route.fulfill({ json: { results: [ROWS[0]], totalCount: 1 } }));
    await page.goto('/outreach');
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-msg-bot').first()).toBeVisible();
    await say(page, 'find beds');
    await say(page, 'I need to send a referral');
    await expect(page.getByTestId('chat-result-screening-here')).toHaveCount(0);
    await expect(page.getByTestId('chat-log')).not.toContainText('How many people');
  });
});
