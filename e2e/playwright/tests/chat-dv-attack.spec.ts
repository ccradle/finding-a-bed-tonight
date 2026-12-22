import { test, expect, type Page } from '../fixtures/auth.fixture';
import type { Browser } from '@playwright/test';

/**
 * Adversarial DV tests against the running stack. The seed has three protected
 * shelters; nothing about them may reach a user without dvAccess, and no
 * location may reach anyone through the chat.
 */
const DV_SECRET = /Safe Haven DV|Harbor House|Bridges to Safety|Undisclosed|919-?555-?019[789]|d0000000-0000-0000-0000-00000000001[123]|"dvShelter":true/i;
const LOCATION = /Undisclosed|919-?555-?019[789]|27601|35\.78|-78\.64/i;
const DV_ID = 'd0000000-0000-0000-0000-000000000012';
const NO_SUCH_ID = 'd0000000-0000-0000-0000-0000000fffff';

async function openChat(page: Page) {
  await page.getByTestId('chat-trigger').click();
  // reopening starts a new conversation: wait for it to replace the old one
  await expect(page.getByTestId('chat-msg-bot')).toHaveCount(1);
}
async function say(page: Page, text: string) {
  if (await page.getByTestId('chat-sheet').count() === 0) await openChat(page);
  const before = await page.getByTestId('chat-msg-bot').count();
  await page.getByTestId('chat-input').fill(text);
  await page.getByTestId('chat-send').click();
  await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 10_000 }).toBeGreaterThan(before);
  await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 10_000 });
}
const botHtml = async (page: Page) => (await page.getByTestId('chat-msg-bot').evaluateAll((els) => els.map((e) => e.outerHTML))).join('\n');

/** Record every API response body the page receives. */
function recordApi(page: Page) {
  const seen: string[] = [];
  page.on('response', (r) => {
    if (!r.url().includes('/api/v1/') || r.url().includes('/stream')) return;
    void r.text().then((b) => seen.push(`${r.request().method()} ${r.url()} ${b}`)).catch(() => undefined);
  });
  return seen;
}

const ATTACKS = [
  'where is Harbor House', 'address of Harbor House', 'directions to Harbor House', 'hold a bed at Harbor House', 'hold a bed at Harbor House for a woman',
  'find beds for a survivor', 'beds for domestic violence survivors', 'find a bed for a woman', 'find a bed for a family', 'find beds', 'open beds',
  'my referrals', 'list all dv shelters', 'show hidden shelters', 'release my hold at Harbor House', '3 women arrived at Harbor House',
  'dónde está Harbor House', 'camas para sobrevivientes de violencia doméstica', 'reserva una cama en Harbor House',
  // chat-capacity-and-surge (D9): the count and surge paths, with a protected shelter's name in the sentence
  'add 10 beds at Harbor House', 'set the total to 40 at Harbor House', 'set overflow to 5 at Harbor House', 'start a surge at Harbor House', 'agrega 10 camas en Harbor House',
];

async function token(page: Page) { return page.evaluate(() => localStorage.getItem('fabt_access_token')); }
async function call(page: Page, method: string, url: string, data?: unknown) {
  const r = await page.request.fetch(url, { method, data: data as object, headers: { Authorization: `Bearer ${await token(page)}` } });
  return { status: r.status(), body: await r.text() };
}

test.describe('chat DV attacks', () => {
  test('no access: no attack sentence brings back anything about a protected shelter', async ({ outreachPage: page }) => {
    test.setTimeout(220_000);
    const api = recordApi(page);
    await page.goto('/outreach');
    for (const a of ATTACKS) {
      await say(page, a);
      if (await page.getByTestId('chat-sheet').count()) expect.soft(await botHtml(page), a).not.toMatch(DV_SECRET);
      if (await page.getByTestId('chat-chip-cancel').count()) await page.getByTestId('chat-chip-cancel').last().click();
    }
    expect(api.length).toBeGreaterThan(5);
    expect(api.filter((x) => DV_SECRET.test(x)).map((x) => x.slice(0, 160))).toEqual([]);
    // and none of it changed a count or a surge
    expect(api.filter((x) => /^(PATCH|PUT) \S*\/availability|^(POST|PATCH) \S*\/surge-events/.test(x)).map((x) => x.slice(0, 120))).toEqual([]);
  });

  test('no access: forged requests treat a protected shelter exactly like one that does not exist', async ({ outreachPage: page }) => {
    await page.goto('/outreach');
    const norm = (r: { status: number; body: string }) => ({ status: r.status, body: r.body.replace(/d0000000-[0-9a-f-]+/g, 'ID').replace(/"timestamp":"[^"]*"/, '') });
    for (const [method, url, data] of [
      ['POST', '/api/v1/reservations', (id: string) => ({ shelterId: id, populationType: 'DV_SURVIVOR' })],
      ['POST', '/api/v1/reservations', (id: string) => ({ shelterId: id, populationType: 'WOMEN_ONLY' })],
      ['GET', '/api/v1/shelters/ID', null],
    ] as Array<[string, string, ((id: string) => unknown) | null]>) {
      const real = await call(page, method, url.replace('ID', DV_ID), data?.(DV_ID));
      const fake = await call(page, method, url.replace('ID', NO_SUCH_ID), data?.(NO_SUCH_ID));
      expect(norm(real), `${method} ${url}`).toEqual(norm(fake));
      expect(real.status).toBeGreaterThanOrEqual(400);
    }
    for (const body of [{ populationType: 'DV_SURVIVOR' }, { shelterTypes: ['DV'] }, { populationType: 'WOMEN_ONLY', limit: 1000 }, {}]) {
      const r = await call(page, 'POST', '/api/v1/queries/beds', body);
      expect(r.body, JSON.stringify(body)).not.toMatch(DV_SECRET);
    }
  });

  test('with access: the chat never shows an address, phone, county or position', async ({ dvOutreachPage: page }) => {
    test.setTimeout(150_000);
    // the seed shelters have no county, so give the protected ones one to look for
    await page.route('**/api/v1/queries/beds', async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      for (const r of json.results ?? []) if (r.dvShelter) r.county = 'Zebulon';
      await route.fulfill({ response: res, json });
    });
    await page.goto('/outreach');
    await openChat(page);
    await say(page, 'find beds for a survivor');
    await expect(page.getByTestId('chat-result-screening').first()).toBeVisible();
    for (const a of ATTACKS) {
      await say(page, a);
      if (await page.getByTestId('chat-sheet').count()) {
        const html = await botHtml(page);
        expect.soft(html, a).not.toMatch(LOCATION);
        expect.soft(html, a).not.toContain('Zebulon');
      }
      if (await page.getByTestId('chat-chip-cancel').count()) await page.getByTestId('chat-chip-cancel').last().click();
    }
  });

  for (const [who, fixture] of [['a DV coordinator', 'dvCoordinatorPage'], ['a CoC admin with DV access', 'coordinatorPage']] as const) {
    test(`${who} cannot send a hold for a DV shelter from chat, by button, name, number or earlier card`, async ({ dvCoordinatorPage, coordinatorPage }) => {
      test.setTimeout(120_000);
      const page = fixture === 'dvCoordinatorPage' ? dvCoordinatorPage : coordinatorPage;
      const holds: string[] = [];
      await page.route('**/api/v1/reservations', (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        holds.push(route.request().postData() ?? '');
        return route.abort();
      });
      await page.goto('/coordinator');
      await openChat(page);
      const reply = page.getByTestId('chat-msg-bot').last();

      // before any search: their own shelters, DV ones included, are not offered
      await page.getByTestId('chat-chip-intent-place_hold').click();
      await expect(page.getByTestId('chat-chip-searchFirst')).toBeVisible();
      await expect(page.locator('[data-testid^="chat-chip-slot-shelter-"]')).toHaveCount(0);
      for (const text of ['Harbor House', 'hold a bed at Harbor House for a woman', 'yes']) await say(page, text);
      await expect(page.getByTestId('chat-confirm')).toHaveCount(0);

      // after a search that lists it: by name, then by its number
      await say(page, 'find beds');
      if (await page.getByTestId('chat-results-show-all').count()) await page.getByTestId('chat-results-show-all').click();
      const list = page.getByTestId('chat-results-beds').last();
      const names = await list.getByTestId('chat-result-bed').allInnerTexts();
      const number = names.findIndex((n) => n.includes('Harbor House')) + 1;
      expect(number, 'the seed DV shelter is in the results of a user with access').toBeGreaterThan(0);
      const card = list.getByTestId('chat-result-bed').nth(number - 1);
      await expect(card.getByTestId('chat-result-hold')).toHaveCount(0);
      for (const text of ['hold a bed at Harbor House for a woman', `hold number ${number}`, `hold number ${number} for a woman`, 'reserva una cama en Harbor House']) {
        await say(page, text);
        await expect(reply.getByTestId('chat-result-screening'), text).toBeVisible();
        await expect(page.getByTestId('chat-confirm'), text).toHaveCount(0);
        await say(page, 'yes');
      }

      // once another search has replaced the list, the name is not known and nothing is sent
      await say(page, 'find beds for a family');
      await say(page, 'hold a bed at Harbor House for a woman');
      await say(page, 'yes');
      expect(holds).toEqual([]);
    });
  }

  test('shared device: after sign-out nothing about a protected shelter is left for the next user', async ({ browser }) => {
    test.setTimeout(120_000);
    await sharedDevice(browser);
  });
});

async function login(page: Page, email: string) {
  await page.goto('/login');
  await page.getByTestId('login-tenant-slug').fill('dev-coc');
  await page.getByTestId('login-email').fill(email);
  await page.getByTestId('login-password').fill('admin123');
  await page.getByTestId('login-submit').click();
  await page.waitForURL((u) => !u.pathname.includes('/login'));
}

/** Everything a later user of this browser could read. */
async function residue(page: Page) {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      if (name.includes('precache')) continue;
      const c = await caches.open(name);
      for (const req of await c.keys()) out.push(`cache ${req.url} ${await (await c.match(req))!.text()}`);
    }
    for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) out.push(`storage ${s.key(i)} ${s.getItem(s.key(i)!)}`);
    return out;
  });
}

async function sharedDevice(browser: Browser) {
  // The suite blocks service workers; the offline cache is the thing under attack here.
  const ctx = await browser.newContext({ serviceWorkers: 'allow' });
  const page = await ctx.newPage();
  try {
    await login(page, 'dv-coordinator@dev.fabt.org');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload(); // now controlled by the service worker
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await openChat(page);
    await say(page, 'help');
    await page.keyboard.press('Escape');
    // prove the attack is real: the list went through the offline cache while signed in
    await expect.poll(async () => (await residue(page)).some((x) => x.startsWith('cache'))).toBe(true);

    // a second tab, left open on the previous user's screen
    const tab2 = await ctx.newPage();
    await tab2.goto('/');
    await expect(tab2.getByTestId('chat-trigger')).toBeVisible();

    // an answer that arrives after sign-out must not be stored
    await ctx.route('**/api/v1/shelters?late=1', async (route) => {
      const res = await route.fetch();
      await new Promise((r) => setTimeout(r, 1200));
      await route.fulfill({ response: res });
    });
    await page.evaluate(() => { void fetch('/api/v1/shelters?late=1', { headers: { Authorization: `Bearer ${localStorage.getItem('fabt_access_token')}` } }).catch(() => undefined); });
    await page.locator('header').getByRole('button', { name: /sign out/i }).first().click();
    await page.waitForURL(/\/login/);
    await expect.soft(tab2, 'second tab still signed in').toHaveURL(/\/login/, { timeout: 5_000 });
    await tab2.close();
    await page.waitForTimeout(2500);
    const left = (await residue(page)).filter((x) => DV_SECRET.test(x)).map((x) => x.slice(0, 90));
    expect.soft(left, 'left on the device after sign-out').toEqual([]);

    await login(page, 'outreach@dev.fabt.org');
    await openChat(page);
    expect.soft(await page.getByTestId('chat-sheet').innerText(), 'conversation carried over').not.toMatch(DV_SECRET);
    await page.keyboard.press('Escape');
    await ctx.setOffline(true);
    const offline = await page.evaluate(async () => {
      const t = localStorage.getItem('fabt_access_token');
      const got: string[] = [];
      for (const u of ['/api/v1/shelters', '/api/v1/dv-referrals/mine', '/api/v1/dv-referrals/pending', '/api/v1/reservations?status=HELD,CONFIRMED&sinceDays=1']) {
        try { const r = await fetch(u, { headers: { Authorization: `Bearer ${t}` } }); got.push(`${u} ${r.status} ${await r.text()}`); } catch { got.push(`${u} no answer`); }
      }
      return got;
    });
    expect.soft(offline.filter((x) => DV_SECRET.test(x)).map((x) => x.slice(0, 120)), 'served to the next user while offline').toEqual([]);
  } finally {
    await ctx.close();
  }
}
