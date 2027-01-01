import { test, expect, BASE } from './smoke.fixtures';

/**
 * Post-deploy smoke suite. Runs from the operator laptop against the live
 * site (or the rehearsal nginx on :18081).
 *
 * Structure since #203:
 * - Tests whose purpose is the UI login flow itself (2, 5, 13, 14, 15) log in
 *   through the form. Everything else uses a page seeded from the storage
 *   state the `setup` project wrote via the login API (see smoke.setup.ts),
 *   so the suite performs five UI logins and three API logins instead of
 *   twelve UI logins.
 * - No `waitForTimeout` and no non-awaiting `isVisible()`: Playwright documents
 *   both as flaky. Every wait is a web-first assertion or a response wait.
 * - Any 429 or 5xx observed by a test fails it with the limiter named
 *   (`rateLimitGuard` in smoke.fixtures.ts), so a rate-limit trip is never
 *   mistaken for a UI regression.
 */

const LOGIN = `${BASE}/login`;
const isLiveSite = /findabed\.org/i.test(BASE);

test.describe('Post-deploy smoke tests', () => {

  test('1. Version shows a valid v0.x tag', async ({ page }) => {
    await page.goto(LOGIN);
    await expect(page.getByTestId('app-version')).toHaveText(/v0\.\d+(\.\d+)?/, { timeout: 10_000 });
  });

  test('2. Outreach worker login + search returns results', async ({ page }) => {
    await page.goto(LOGIN);
    await page.getByTestId('login-tenant-slug').fill('dev-coc');
    await page.getByTestId('login-email').fill('outreach@dev.fabt.org');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();
    await expect(page).toHaveURL(/outreach/, { timeout: 15_000 });

    await page.getByTestId('population-type-filter').selectOption('SINGLE_ADULT');
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible({ timeout: 10_000 });
  });

  test('3. Outreach worker can hold a bed', async ({ outreachPage: page }) => {
    await page.goto(`${BASE}/outreach`);
    await page.getByTestId('population-type-filter').selectOption('SINGLE_ADULT');
    await expect(page.locator('[data-testid^="shelter-card-"]').first()).toBeVisible({ timeout: 10_000 });

    const holdButton = page.locator('[data-testid^="hold-bed-"]').first();
    if ((await holdButton.count()) === 0) {
      test.info().annotations.push({ type: 'note', description: 'no hold button rendered (no available beds); hold path not exercised' });
      return;
    }
    // The button opens a confirmation dialog; the POST happens on confirm. The
    // pre-#203 version of this test never confirmed, so it never exercised the
    // hold path at all. 201 (created) or 409 (no beds) are both acceptable: the
    // gate is "no 5xx". Holds on the demo tenant expire on their own.
    await holdButton.click();
    await expect(page.getByTestId('hold-dialog')).toBeVisible();
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/reservations') && r.request().method() === 'POST'),
      page.getByTestId('hold-dialog-confirm-button').click(),
    ]);
    expect(response.status(), `POST /api/v1/reservations returned ${response.status()}`).toBeLessThan(500);
  });

  test('4. Demo guard blocks admin user creation', async ({ adminPage: page }) => {
    // DemoGuardFilter only activates on the demo-profile backend (findabed.org).
    // In rehearsal (FABT_DEPLOYMENT_TIER=lite) user creation succeeds.
    test.skip(!isLiveSite, 'demo_restricted only applies on demo-profile backends');
    await page.goto(`${BASE}/admin`);
    await page.locator('[data-tab-key="users"]').click();
    await page.locator('button', { hasText: /Create User/i }).click();

    await page.getByTestId('create-user-email').fill('smoke-test@example.com');
    await page.getByTestId('create-user-name').fill('Smoke Test');
    await page.getByTestId('create-user-password').fill('TestPass123!');
    await page.locator('button', { hasText: 'OUTREACH_WORKER' }).click();
    await page.getByTestId('create-user-submit').click();

    await expect(page.locator('text=/demo/i')).toBeVisible({ timeout: 10_000 });
  });

  test('5. DV coordinator can login and sees notification bell', async ({ page }) => {
    await page.goto(LOGIN);
    await page.getByTestId('login-tenant-slug').fill('dev-coc');
    await page.getByTestId('login-email').fill('dv-coordinator@dev.fabt.org');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();

    await expect(page).toHaveURL(/coordinator/, { timeout: 15_000 });
    await expect(page.getByTestId('notification-bell-button')).toBeVisible({ timeout: 5_000 });
  });

  test('6. Notification count endpoint responds', async ({ dvCoordinatorPage: page }) => {
    // The bell's aria-label is populated from GET /api/v1/notifications/count.
    await page.goto(`${BASE}/coordinator`);
    const bell = page.getByTestId('notification-bell-button');
    await expect(bell).toBeVisible({ timeout: 10_000 });
    await expect(bell).toHaveAttribute('aria-label', /Notifications/);
  });

  test('7. Notification API returns 200 (Flyway V35 migration ran)', async ({ dvCoordinatorPage: page }) => {
    // Direct API verification catches a Flyway failure the UI could mask.
    await page.goto(`${BASE}/coordinator`);
    const token = await page.evaluate(() => localStorage.getItem('fabt_access_token'));
    expect(token).toBeTruthy();

    const response = await page.request.get(`${BASE}/api/v1/notifications/count`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(typeof body.unread).toBe('number');
  });

  test('8. SSE connects without reconnecting banner (outreach)', async ({ outreachPage: page }) => {
    // The stream response headers arrive as soon as the emitter is open, so a
    // 200 on the stream request is the deterministic "connected" signal; the
    // banner assertion then confirms the client did not fall into reconnect.
    const streamResponse = page.waitForResponse((r) => r.url().includes('/api/v1/notifications/stream'), { timeout: 15_000 });
    await page.goto(`${BASE}/outreach`);
    expect((await streamResponse).status()).toBe(200);
    await expect(page.getByTestId('connection-status-reconnecting')).not.toBeVisible();
  });

  test('9. Admin can see assigned shelters on user edit drawer', async ({ adminPage: page }) => {
    const usersLoaded = page.waitForResponse((r) => r.url().endsWith('/api/v1/users') && r.request().method() === 'GET');
    await page.goto(`${BASE}/admin`);
    await page.locator('[data-tab-key="users"]').click();
    expect((await usersLoaded).status(), 'GET /api/v1/users').toBe(200);

    const dvCoordRow = page.locator('tr', { hasText: 'dv-coordinator@dev.fabt.org' });
    await dvCoordRow.locator('button', { hasText: 'Edit' }).click();

    // Either chips or the explicit empty state proves the drawer rendered the section.
    await expect(page.getByTestId('user-assigned-shelters').or(page.getByTestId('user-no-shelters'))).toBeVisible({ timeout: 10_000 });
  });

  test('10. Admin can see coordinator combobox on shelter edit', async ({ adminPage: page }) => {
    await page.goto(`${BASE}/admin`);
    await page.locator('[data-tab-key="shelters"]').click();
    const editLink = page.locator('table tbody tr').first().locator('a', { hasText: 'Edit' });
    await editLink.click();
    await page.waitForURL(/\/edit/, { timeout: 10_000 });
    await expect(page.getByTestId('coordinator-combobox-input')).toBeVisible({ timeout: 5_000 });
  });

  test('11. Forgot password link wires from /login + page renders', async ({ page }) => {
    await page.goto(LOGIN);
    // Click the link rather than navigating directly: proves it is wired (#153).
    const forgotLink = page.getByTestId('login-forgot-password-link');
    await expect(forgotLink).toBeVisible({ timeout: 10_000 });
    await forgotLink.click();

    await expect(page).toHaveURL(/\/login\/forgot-password$/, { timeout: 10_000 });
    await expect(page.getByTestId('forgot-password-tenant')).toBeVisible();
    await expect(page.getByTestId('forgot-password-email')).toBeVisible();
    await expect(page.getByTestId('forgot-password-submit')).toBeVisible();
  });

  test('12. Forgot password submit shows demo-blocked message on demo site', async ({ page }) => {
    test.skip(!isLiveSite, 'demo_restricted message only applies on demo-profile backends');

    await page.goto(`${BASE}/login/forgot-password`);
    await page.getByTestId('forgot-password-tenant').fill('dev-coc');
    await page.getByTestId('forgot-password-email').fill('former@dev.fabt.org');
    await page.getByTestId('forgot-password-submit').click();

    // DemoGuardFilter blocks POST /api/v1/auth/forgot-password on the demo site.
    const demoBlocked = page.getByTestId('forgot-password-demo-blocked');
    await expect(demoBlocked).toBeVisible({ timeout: 10_000 });
    await expect(demoBlocked).toContainText(/demo/i);
  });

  // ==========================================================================
  // Phase M-light: multi-tenant demo (tests 13 to 15, added 2026-04-20)
  // ==========================================================================
  // Three tenants live: dev-coc, dev-coc-west (Blue Ridge CoC (demo)) and
  // dev-coc-east (Pamlico Sound CoC (demo)). Names are fictional per spec
  // multi-tenant-demo-seed + D12. PLATFORM_ADMIN is tenant-scoped in v0.48
  // (spec platform-admin-tenant-scoping-v0.48 + design D15): a user seeded in
  // one tenant cannot log in to another. Test 15 pins that contract.

  test('13. Blue Ridge admin can log in to dev-coc-west (PLATFORM_ADMIN, tenant-scoped)', async ({ page }) => {
    await page.goto(LOGIN);
    await page.getByTestId('login-tenant-slug').fill('dev-coc-west');
    await page.getByTestId('login-email').fill('admin@blueridge.fabt.org');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();

    await expect(page).toHaveURL(/admin/, { timeout: 15_000 });
    // Header chip and footer both render the authoritative tenant name.
    await expect(page.getByTestId('app-tenant-name')).toHaveText('Blue Ridge CoC (demo)');
    await expect(page.getByTestId('app-tenant-name-footer')).toHaveText('Blue Ridge CoC (demo)');
  });

  test('14. Pamlico Sound admin can log in to dev-coc-east (PLATFORM_ADMIN, tenant-scoped)', async ({ page }) => {
    await page.goto(LOGIN);
    await page.getByTestId('login-tenant-slug').fill('dev-coc-east');
    await page.getByTestId('login-email').fill('admin@pamlico.fabt.org');
    await page.getByTestId('login-password').fill('admin123');
    await page.getByTestId('login-submit').click();

    await expect(page).toHaveURL(/admin/, { timeout: 15_000 });
    await expect(page.getByTestId('app-tenant-name')).toHaveText('Pamlico Sound CoC (demo)');
    await expect(page.getByTestId('app-tenant-name-footer')).toHaveText('Pamlico Sound CoC (demo)');
  });

  test('15. Cross-tenant login rejected: Blue Ridge admin creds in Pamlico tenant MUST fail 401', async ({ page }) => {
    // Load-bearing assertion for platform-admin-tenant-scoping-v0.48. Users are
    // keyed on (tenant_id, email), so admin@blueridge.fabt.org does not exist
    // in dev-coc-east's row-set and AuthController.login returns 401. The JWT
    // tenant-binding check (Phase A D25) backs this up at validate time.
    await page.goto(LOGIN);
    await page.getByTestId('login-tenant-slug').fill('dev-coc-east');
    await page.getByTestId('login-email').fill('admin@blueridge.fabt.org');
    await page.getByTestId('login-password').fill('admin123');

    // The frontend re-navigates to /login on 401 with no stable error testid,
    // so the authoritative signal is the HTTP status.
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/login')),
      page.getByTestId('login-submit').click(),
    ]);
    expect(response.status()).toBe(401);
    await expect(page).toHaveURL(/login/);
  });

  test('16. Chat sheet opens via nginx and a chat search hits the same query as the form (v0.64.0, #257)', async ({ outreachPage: page }) => {
    // Gate from the v0.64.0 runbook: the lazy chat chunk loads through nginx, the
    // sheet is a labelled dialog, and "beds for a single adult" produces the same
    // POST /api/v1/queries/beds answer the form produces for SINGLE_ADULT.
    // Match on the request body: the page also fires an unfiltered search on load, and
    // its response can land after the filter changes (v0.64.0 rehearsal run 1: 10 vs 4).
    const isSingleAdultSearch = (r: { url(): string; request(): { method(): string; postDataJSON(): unknown } }) =>
      r.url().endsWith('/api/v1/queries/beds') && r.request().method() === 'POST'
      // chat also sends a limit, so that "Show all" can show all (v0.64.3)
      && JSON.stringify({ ...(r.request().postDataJSON() as object), limit: undefined }) === JSON.stringify({ populationType: 'SINGLE_ADULT' });
    await page.goto(`${BASE}/outreach`);
    const [formResponse] = await Promise.all([
      page.waitForResponse(isSingleAdultSearch),
      page.getByTestId('population-type-filter').selectOption('SINGLE_ADULT'),
    ]);
    const form = await formResponse.json() as { totalCount: number; results: Array<{ shelterId: string }> };

    await page.getByTestId('chat-trigger').click();
    const sheet = page.getByTestId('chat-sheet');
    await expect(sheet).toBeVisible({ timeout: 10_000 });
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(page.getByTestId('chat-chip-intent-search_beds')).toBeVisible();

    await page.getByTestId('chat-input').fill('beds for a single adult');
    const [chatResponse] = await Promise.all([
      page.waitForResponse(isSingleAdultSearch),
      page.getByTestId('chat-send').click(),
    ]);
    expect(chatResponse.status(), `chat POST /api/v1/queries/beds returned ${chatResponse.status()}`).toBe(200);
    const chat = await chatResponse.json() as { totalCount: number; results: Array<{ shelterId: string }> };
    expect(chat.totalCount).toBe(form.totalCount);
    expect(chat.results[0]?.shelterId).toBe(form.results[0]?.shelterId);
    if (chat.totalCount > 0) await expect(page.getByTestId('chat-results-beds')).toBeVisible();

    // the turn report is fire-and-forget; on the demo tenant it must not be DemoGuard-blocked
    await page.getByTestId('chat-input').press('Escape');
    await expect(sheet).toHaveCount(0);
  });

  test('17. A plain question searches its group; a location question sends no search (chat-natural-questions, #257)', async ({ outreachPage: page }) => {
    // Read-only. The question matcher ships in the lazy chat chunk and the backend must accept the
    // request it builds; the location reply is the fixed one and must reach no search endpoint.
    const own = page.waitForResponse((r) => r.url().endsWith('/api/v1/queries/beds') && r.request().method() === 'POST');
    await page.goto('/outreach');
    await own;
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-sheet')).toBeVisible();

    await page.getByTestId('chat-input').fill('are there beds for a family tonight?');
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/queries/beds') && r.request().method() === 'POST'),
      page.getByTestId('chat-send').click(),
    ]);
    expect(response.status(), `question search returned ${response.status()}`).toBe(200);
    expect((response.request().postDataJSON() as { populationType?: string }).populationType).toBe('FAMILY_WITH_CHILDREN');
    await expect(page.getByTestId('chat-msg-bot').last().getByTestId('chat-note-used')).toBeVisible();

    let searches = 0;
    page.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/api/v1/queries/beds')) searches += 1; });
    await page.getByTestId('chat-input').fill('where is the shelter');
    await page.getByTestId('chat-send').click();
    await expect(page.locator('[data-testid="chat-msg-bot"][data-reply="location"]')).toBeVisible();
    expect(searches).toBe(0);
  });
  test('18. Brand refresh assets are served, the mark is in the header, and the count endpoint carries critical counts (v0.67.0, #304, #307)', async ({ outreachPage: page }) => {
    // Icons the manifest and the page name. Before v0.67.0 the two manifest icons answered 404.
    for (const [path, type] of [
      ['/favicon.svg', 'image/svg+xml'], ['/icon-192.png', 'image/png'], ['/icon-512.png', 'image/png'],
      ['/icon-maskable-512.png', 'image/png'], ['/apple-touch-icon.png', 'image/png'], ['/brand-tokens.css', 'text/css'],
    ] as const) {
      const res = await page.request.get(`${BASE}${path}`);
      expect(res.status(), `${path} returned ${res.status()}`).toBe(200);
      expect(res.headers()['content-type'] ?? '', `${path} content type`).toContain(type);
    }
    const manifest = await (await page.request.get(`${BASE}/manifest.webmanifest`)).json() as { icons: { src: string }[] };
    expect(manifest.icons.map((i) => i.src).sort()).toEqual(['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']);

    const counted = page.waitForResponse((r) => r.url().endsWith('/api/v1/notifications/count') && r.request().method() === 'GET');
    await page.goto(`${BASE}/outreach`);
    const count = await (await counted).json() as Record<string, unknown>;
    expect(typeof count.unread).toBe('number');
    expect(typeof count.critical, 'backend older than v0.67.0?').toBe('number');
    expect(typeof count.criticalEscalations).toBe('number');

    await expect(page.locator('header').getByTestId('brand-mark')).toBeVisible();
    await expect(page.locator('header')).toBeInViewport();
    // Read-only: the strip is looked at, not dismissed (dismissal is per browser anyway).
    // Any entry, not a named one: entries are retired as newer ones arrive, and a named one broke this gate once.
    await expect(page.getByTestId('whats-new-strip').locator('[data-testid^="whats-new-entry-"]').first()).toBeVisible();
  });

  test('19. Chat reaches the Confirm card for a total-beds change and for a surge start, and sends no change (v0.68.0, #316)', async ({ dvCoordinatorPage: coordinator, adminPage: admin }) => {
    // Read-only by construction: every write these two flows could make is refused in the browser and counted.
    const writes: string[] = [];
    for (const page of [coordinator, admin]) {
      await page.route('**/api/v1/shelters/*/availability', (route) => { writes.push(route.request().url()); return route.abort(); });
      await page.route(/\/api\/v1\/surge-events/, (route) => {
        if (route.request().method() === 'GET') return route.fallback();
        writes.push(`${route.request().method()} ${route.request().url()}`); return route.abort();
      });
    }
    const say = async (page: typeof coordinator, text: string) => {
      const before = await page.getByTestId('chat-msg-bot').count();
      await page.getByTestId('chat-input').fill(text);
      await page.getByTestId('chat-send').click();
      await expect.poll(() => page.getByTestId('chat-msg-bot').count(), { timeout: 15_000 }).toBeGreaterThan(before);
      await expect(page.getByTestId('chat-working')).toHaveCount(0, { timeout: 15_000 });
    };

    // A coordinator: "add 1 bed" → (which shelter, which group, if asked) → a card with before and after.
    await coordinator.goto(`${BASE}/coordinator`);
    await coordinator.getByTestId('chat-trigger').click();
    await expect(coordinator.getByTestId('chat-chip-intent-update_counts')).toBeVisible();
    await say(coordinator, 'add 1 bed');
    const card = coordinator.getByTestId('chat-recap');
    for (let asked = 0; asked < 3 && (await card.count()) === 0; asked++) {
      const choice = coordinator.locator('[data-testid^="chat-chip-slot-"]');
      await expect.poll(async () => (await card.count()) + (await choice.count()), { timeout: 15_000 }).toBeGreaterThan(0);
      if ((await card.count()) === 0) {
        await choice.first().click();
        await expect(coordinator.getByTestId('chat-working')).toHaveCount(0, { timeout: 15_000 });
      }
    }
    await expect(card.last(), 'frontend older than v0.68.0?').toContainText(/becomes/);
    await expect(coordinator.getByTestId('chat-confirm')).toBeVisible();
    await coordinator.getByTestId('chat-recap-cancel').click();

    // A CoC admin: "start a surge" → reason → end time → a card that says coordinators are notified.
    // When a surge is already active the chat says so and starts nothing; that is a pass too.
    await admin.goto(`${BASE}/coordinator`);
    await admin.getByTestId('chat-trigger').click();
    await expect(admin.getByTestId('chat-chip-intent-surge_start')).toBeVisible();
    await say(admin, 'start a surge');
    const reply = admin.getByTestId('chat-msg-bot').last();
    if (!/already active/.test(await reply.innerText())) {
      await admin.getByTestId('chat-chip-slot-reason-cold').click();
      await admin.getByTestId('chat-chip-slot-until-12h').click();
      await expect(admin.getByTestId('chat-recap').last()).toContainText('Coordinators will be notified');
      await admin.getByTestId('chat-recap-cancel').click();
    }
    expect(writes).toEqual([]);
  });

  test('20. Chat answers a rules question from the list with no request, and reads whether a surge is on (v0.69.0, shelter-facts-in-answers)', async ({ outreachPage: page }) => {
    // Read-only. A rules question about a listed shelter is answered from the results already loaded;
    // "is a surge on" reads the surge list once. No DV shelter may carry the four new rule fields.
    const own = page.waitForResponse((r) => r.url().endsWith('/api/v1/queries/beds') && r.request().method() === 'POST');
    await page.goto(`${BASE}/outreach`);
    await own;
    await page.getByTestId('chat-trigger').click();
    await expect(page.getByTestId('chat-sheet')).toBeVisible();

    await page.getByTestId('chat-input').fill('find beds');
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/queries/beds') && r.request().method() === 'POST'),
      page.getByTestId('chat-send').click(),
    ]);
    expect(response.status(), `chat search returned ${response.status()}`).toBe(200);
    const rows = ((await response.json()) as { results: Array<{ dvShelter?: boolean; constraints?: Record<string, unknown> }> }).results;
    expect(rows.length, 'the demo tenant has open beds').toBeGreaterThan(0);
    for (const row of rows.filter((r) => r.dvShelter !== false)) {
      for (const field of ['curfewTime', 'maxStayDays', 'intakeHours', 'documentationRequired']) {
        expect(row.constraints?.[field], `${field} on a DV result`).toBeUndefined();
      }
    }
    await expect(page.getByTestId('chat-result-bed').first()).toBeVisible();

    const requests: string[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) requests.push(`${r.method()} ${new URL(r.url()).pathname}`); });
    await page.getByTestId('chat-input').fill('do they need ID at the first one');
    await page.getByTestId('chat-send').click();
    const rules = page.locator('[data-testid="chat-msg-bot"][data-reply="rules"]');
    await expect(rules.last(), 'frontend older than v0.69.0?').toBeVisible();
    expect(requests.filter((r) => r !== 'POST /api/v1/metrics/chat-turn')).toEqual([]);

    const [surge] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/v1/surge-events') && r.request().method() === 'GET'),
      (async () => { await page.getByTestId('chat-input').fill('is a surge on'); await page.getByTestId('chat-send').click(); })(),
    ]);
    expect(surge.status(), `surge list returned ${surge.status()}`).toBe(200);
    await expect(page.locator('[data-testid="chat-msg-bot"][data-reply="whiteFlag"]').last()).toBeVisible();
  });
});
