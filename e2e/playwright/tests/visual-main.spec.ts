import * as fs from 'fs';
import * as path from 'path';
import type { Page, Response, Route } from '@playwright/test';
import { test, expect } from '../fixtures/auth.fixture';

/**
 * Visual baselines for the main screens (OpenSpec brand-refresh, design D1 and D9):
 * sign-in, outreach search, hold dialog, coordinator dashboard, admin users,
 * Bed Maintenance and the notifications panel, in light and dark, at 1280 and 390 wide.
 * The chat sheet has its own baselines in chat-visual.spec.ts.
 *
 * A change that alters the look on purpose is reviewed as before-and-after pictures:
 * run this before the change, make the change, run again and read the diff.
 *
 * The rows on each screen are fixed. The app, its styles and its layout are real, but the
 * list requests a screen makes are answered from fixtures/visual/<screen>.json, and the
 * clock is frozen at the time the fixture was recorded. Without that, a picture changes
 * whenever another test adds a shelter or a hold to the shared local database.
 *
 * Opt-in, like the chat baselines: pictures depend on the OS font stack, so they are
 * captured and compared on the operator laptop through nginx, not in CI.
 *   compare:  VISUAL=1 NGINX=1 BASE_URL=http://localhost:8081 npx playwright test visual-main --project=nginx
 *   update:   add --update-snapshots after a look change the operator has approved
 *   re-record the fixed rows (rarely; only when a screen needs data it does not have):
 *             VISUAL=1 VISUAL_RECORD=1 ... npx playwright test visual-main --project=nginx --workers=1
 */
test.skip(process.env.VISUAL !== '1', 'set VISUAL=1 to run the visual baselines');

const RECORD = process.env.VISUAL_RECORD === '1';
/** Every announcement the app knows, read from its source so a new one cannot leave this list behind. */
const WHATS_NEW_IDS = [...fs.readFileSync(path.join(__dirname, '../../../frontend/src/whatsNew/entries.ts'), 'utf8')
  .matchAll(/^\s+id: '([^']+)'/gm)].map((m) => m[1]);
const FIXTURE_DIR = path.join(__dirname, '..', 'fixtures', 'visual');
const VIEWPORTS = [{ name: '1280', width: 1280, height: 800 }, { name: '390', width: 390, height: 844 }] as const;
const SCHEMES = ['light', 'dark'] as const;

interface Recorded { status: number; body: unknown }
interface Fixture { fixedTime: string; responses: Record<string, Recorded> }

/** Sign-in answers carry tokens and must never be written to a fixture. */
const NEVER_RECORD = /\/api\/v1\/auth\//;
/** Reads that are sent as POST. Everything else recorded is a GET. */
const READ_POSTS = /\/api\/v1\/queries\//;

interface DvShelters { ids: Set<string>; names: string[] }

/**
 * Record mode only: the DV shelters in the local database, so that no row about one is ever
 * written to a fixture, whichever user a screen is recorded as.
 */
async function loadDvShelters(baseURL: string): Promise<DvShelters> {
  const login = await fetch(`${baseURL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantSlug: 'dev-coc', email: 'cocadmin@dev.fabt.org', password: 'admin123' }),
  });
  if (!login.ok) throw new Error(`visual record: login failed ${login.status}`);
  const { accessToken } = (await login.json()) as { accessToken: string };
  const res = await fetch(`${baseURL}/api/v1/shelters`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`visual record: shelter list failed ${res.status}`);
  const rows = (await res.json()) as Array<{ shelter: { id: string; name: string; dvShelter: boolean; shelterType?: string } }>;
  const dv = rows.map((r) => r.shelter).filter((s) => s.dvShelter || s.shelterType === 'DV');
  return { ids: new Set(dv.map((s) => s.id)), names: dv.map((s) => s.name) };
}

/** Rows other tests left behind in the shared local database. */
const LEFTOVER = /e2e|pw-|playwright|isolated|\(edited\)|test user|@test\.fabt/i;
const MAX_ROWS = 12;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Drop DV rows and test leftovers from every list in a recorded answer, and keep lists short. */
function tidy(body: unknown, dv: DvShelters): unknown {
  if (Array.isArray(body)) {
    const kept = body.filter((item) => {
      if (!isObject(item)) return true;
      const shelter = isObject(item.shelter) ? item.shelter : {};
      const idsHere = [item.id, item.shelterId, shelter.id].filter((x): x is string => typeof x === 'string');
      if (idsHere.some((id) => dv.ids.has(id))) return false;
      if (item.dvShelter === true || shelter.dvShelter === true || item.shelterType === 'DV' || shelter.shelterType === 'DV') return false;
      // Anything else that mentions a DV shelter by id or name, such as a notification about one.
      const asText = JSON.stringify(item);
      if ([...dv.ids, ...dv.names].some((m) => asText.includes(m))) return false;
      const labels = [item.email, item.name, item.displayName, item.shelterName, shelter.name].filter((x): x is string => typeof x === 'string');
      return !labels.some((l) => LEFTOVER.test(l));
    });
    return kept.slice(0, MAX_ROWS).map((item) => tidy(item, dv));
  }
  if (isObject(body)) return Object.fromEntries(Object.entries(body).map(([k, v]) => [k, tidy(v, dv)]));
  return body;
}

function keyOf(method: string, url: string): string {
  const u = new URL(url);
  return `${method} ${u.pathname}${u.search}`;
}

/**
 * Record mode: let requests through and save the JSON answers. Otherwise: freeze the clock
 * at the recorded time and answer the same requests from the fixture. A request the fixture
 * does not hold goes to the real server, so a new call shows up as a changed picture, not a hang.
 */
async function fixedData(page: Page, screen: string, record: boolean, baseURL: string): Promise<() => void> {
  const file = path.join(FIXTURE_DIR, `${screen}.json`);
  if (record) {
    const dv = await loadDvShelters(baseURL);
    const fixture: Fixture = { fixedTime: new Date().toISOString(), responses: {} };
    page.on('response', async (res: Response) => {
      const req = res.request();
      const url = res.url();
      if (!url.includes('/api/v1/') || NEVER_RECORD.test(url)) return;
      if (req.method() !== 'GET' && !(req.method() === 'POST' && READ_POSTS.test(url))) return;
      if (!(res.headers()['content-type'] ?? '').includes('application/json')) return;
      try { fixture.responses[keyOf(req.method(), url)] = { status: res.status(), body: tidy(await res.json(), dv) }; } catch { /* body gone: page moved on */ }
    });
    return () => {
      const text = JSON.stringify(fixture, null, 1);
      const marks = [...dv.ids, ...dv.names];
      const leakyKeys = Object.entries(fixture.responses)
        .filter(([, r]) => { const t = JSON.stringify(r.body); return /"dvShelter"\s*:\s*true/.test(t) || marks.some((m) => t.includes(m)); })
        .map(([k]) => k);
      // Names the request, never the shelter: this message can end up in a CI log.
      if (leakyKeys.length > 0) throw new Error(`${screen}: recorded data still holds a DV shelter after tidying, in: ${leakyKeys.join(', ')}`);
      if (/eyJ[A-Za-z0-9_-]{10,}\./.test(text)) throw new Error(`${screen}: recorded data holds something that looks like a token`);
      fs.mkdirSync(FIXTURE_DIR, { recursive: true });
      fs.writeFileSync(file, `${text}\n`, 'utf8');
    };
  }
  if (!fs.existsSync(file)) throw new Error(`missing ${file}: record it first with VISUAL_RECORD=1`);
  const fixture = JSON.parse(fs.readFileSync(file, 'utf8')) as Fixture;
  await page.clock.setFixedTime(new Date(fixture.fixedTime));
  // The notification stream is live data too: on connect it replays up to 50 unread
  // notifications, which changed the banner in 20 pictures when the database moved on. Give the
  // page a stream that connects, delivers nothing and stays open. (A routed response cannot stay
  // open: it ends, the app reconnects, and the "reconnecting" strip flickers into the pictures.)
  await page.addInitScript(() => {
    const realFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (!url.includes('/api/v1/notifications/stream')) return realFetch(input, init);
      const body = new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new TextEncoder().encode('event: connected\ndata: {}\n\n')); },
      });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    };
  });
  await page.route('**/api/v1/**', async (route: Route) => {
    const hit = fixture.responses[keyOf(route.request().method(), route.request().url())];
    if (!hit) return route.fallback();
    return route.fulfill({ status: hit.status, contentType: 'application/json', body: JSON.stringify(hit.body) });
  });
  return () => undefined;
}

type Who = 'anonymous' | 'outreach' | 'cocadmin' | 'admin';
interface Screen {
  name: string;
  who: Who;
  /** Bring the screen to the state to capture. */
  open: (page: Page) => Promise<void>;
  /** Show the what's-new strip. Every other screen is captured with it already dismissed. */
  strip?: boolean;
  /** Fixture to replay when it is not the screen's own (the strip screens reuse existing rows). */
  data?: string;
}

const SCREENS: Screen[] = [
  { name: 'sign-in', who: 'anonymous', open: async (page) => {
    await page.goto('/login');
    await expect(page.getByTestId('login-submit')).toBeVisible();
  } },
  { name: 'outreach-search', who: 'outreach', open: async (page) => {
    await page.goto('/outreach');
    await expect(page.getByTestId('search-results-region')).toBeVisible();
    await expect(page.locator('[data-testid^="hold-bed-"]').first()).toBeVisible();
  } },
  { name: 'hold-dialog', who: 'outreach', open: async (page) => {
    await page.goto('/outreach');
    await page.locator('[data-testid^="hold-bed-"]').first().click();
    await expect(page.getByTestId('hold-dialog')).toBeVisible();
  } },
  { name: 'notifications', who: 'outreach', open: async (page) => {
    await page.goto('/outreach');
    await expect(page.getByTestId('search-results-region')).toBeVisible();
    await page.getByTestId('notification-bell-button').click();
    await expect(page.getByTestId('notification-panel')).toBeVisible();
  } },
  { name: 'coordinator-dashboard', who: 'cocadmin', open: async (page) => {
    await page.goto('/coordinator');
    await expect(page.getByTestId('coordinator-heading')).toBeVisible();
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible();
  } },
  { name: 'bed-maintenance', who: 'cocadmin', open: async (page) => {
    await page.goto('/bed-maintenance');
    await expect(page.getByTestId('bed-maintenance-heading')).toBeVisible();
    await expect(page.getByTestId('bed-maintenance-loading')).toHaveCount(0);
  } },
  { name: 'whats-new-outreach', who: 'outreach', strip: true, data: 'outreach-search', open: async (page) => {
    await page.goto('/outreach');
    await expect(page.getByTestId('search-results-region')).toBeVisible();
    await expect(page.getByTestId('whats-new-strip')).toBeVisible();
  } },
  { name: 'whats-new-coc-admin', who: 'cocadmin', strip: true, data: 'coordinator-dashboard', open: async (page) => {
    await page.goto('/coordinator');
    await expect(page.getByTestId('coordinator-heading')).toBeVisible();
    await expect(page.getByTestId('whats-new-strip')).toBeVisible();
  } },
  { name: 'admin-users', who: 'admin', open: async (page) => {
    await page.goto('/admin');
    await expect(page.getByRole('tab').first()).toBeVisible();
    await expect(page.getByRole('table').first()).toBeVisible();
  } },
];

async function capture(page: Page, screen: Screen, vp: typeof VIEWPORTS[number], scheme: typeof SCHEMES[number], record: boolean, baseURL: string) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
  const save = await fixedData(page, screen.data ?? screen.name, record, baseURL);
  await page.addInitScript(() => {
    const zero = () => document.documentElement?.style.setProperty('--motion-duration', '0ms');
    zero(); document.addEventListener('DOMContentLoaded', zero);
  });
  if (!screen.strip) {
    // Steady state: the what's-new strip already dismissed for whoever is signed in.
    await page.addInitScript((ids) => {
      try {
        const token = localStorage.getItem('fabt_access_token');
        if (!token) return;
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        const id = payload.sub || payload.userId;
        if (id) localStorage.setItem(`fabt.whatsNew.dismissed.${id}`, JSON.stringify(ids));
      } catch { /* not signed in */ }
    }, WHATS_NEW_IDS);
  }
  await screen.open(page);
  // The notification stream keeps a request open, so the network may never go idle: bound the wait.
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => undefined);
  save();
  if (record) return; // a recording run shows untidied rows; pictures come from the replay run
  await expect(page).toHaveScreenshot(`${screen.name}-${vp.name}-${scheme}.png`, {
    // A count, not a ratio: 0.2% of a desktop picture is 2,000 pixels, and adding the mark to the
    // header changed fewer than that, so the search screen still "matched".
    maxDiffPixels: 40,
    // Per-pixel tolerance well under the default 0.2, which let a 10% darker overlay and every
    // shadow change through unnoticed. Same machine, same fonts: the pictures are deterministic.
    threshold: 0.02,
    animations: 'disabled',
    mask: [page.getByTestId('app-version'), page.getByTestId('bed-maintenance-generated-at')],
  });
}

for (const screen of SCREENS) {
  for (const vp of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      // The fixed rows are recorded once, on the first combination; the rest replay them.
      const record = RECORD && vp.name === VIEWPORTS[0].name && scheme === SCHEMES[0];
      const title = `${screen.name} — ${vp.name}px ${scheme}`;
      if (RECORD && (!record || screen.data)) continue;
      if (screen.who === 'anonymous') {
        test(title, async ({ browser, baseURL }) => {
          const context = await browser.newContext();
          const page = await context.newPage();
          try { await capture(page, screen, vp, scheme, record, baseURL!); } finally { await context.close(); }
        });
      } else if (screen.who === 'outreach') {
        test(title, async ({ outreachPage, baseURL }) => { await capture(outreachPage, screen, vp, scheme, record, baseURL!); });
      } else if (screen.who === 'cocadmin') {
        test(title, async ({ coordinatorPage, baseURL }) => { await capture(coordinatorPage, screen, vp, scheme, record, baseURL!); });
      } else {
        test(title, async ({ adminPage, baseURL }) => { await capture(adminPage, screen, vp, scheme, record, baseURL!); });
      }
    }
  }
}
