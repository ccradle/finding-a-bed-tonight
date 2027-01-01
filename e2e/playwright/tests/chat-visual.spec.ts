import { test, expect, type Page } from '../fixtures/auth.fixture';
import { expectPicture, onlyInTheVisualRun, quietNotificationStream } from '../helpers/visual';

/**
 * Visual baselines for the chat sheet (chat-command-interface task 6.12, D13):
 * sheet open, slot question, recap card — light and dark — at 320 px and 768 px.
 *
 * Run with scripts/ci/visual-compare.sh, here and in CI; see visual-main.spec.ts.
 */
onlyInTheVisualRun();

const VIEWPORTS = [{ name: '320', width: 320, height: 640 }, { name: '768', width: 768, height: 900 }] as const;
const SCHEMES = ['light', 'dark'] as const;

/**
 * Fixed search rows, so the pictures do not depend on what the local database holds: one fresh count
 * with stored rules, one count old enough to carry the advice.
 */
const HOUR = 3600;
const visualRow = (n: number, name: string, age: number, constraints: Record<string, unknown>) => ({
  shelterId: `00000000-0000-4000-8000-00000000003${n}`, shelterName: name, address: '1 Test St, TestCity, NC', phone: '919-555-0100', county: 'Wake',
  availability: [{ populationType: 'SINGLE_ADULT', bedsTotal: 20, bedsOccupied: 15, bedsOnHold: 1, bedsAvailable: 4, acceptingNewGuests: true, overflowBeds: 0 }],
  dataAgeSeconds: age, dataFreshness: age >= 8 * HOUR ? 'STALE' : 'FRESH', constraints,
  surgeActive: false, dvShelter: false, shelterType: 'EMERGENCY', requiresVerificationCall: false,
});
const NO_RULES = { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false };
const VISUAL_ROWS = [
  visualRow(1, 'Oak Commons', 20 * 60, { ...NO_RULES, curfewTime: '21:00', maxStayDays: 90 }),
  visualRow(2, 'Pine Ridge Mission', 20 * HOUR, NO_RULES),
];

/** Answer everything the page reads, so nothing behind the sheet comes from the shared database. */
async function fixedData(page: Page) {
  const answers: Record<string, unknown> = {
    'POST /api/v1/queries/beds': { results: VISUAL_ROWS, totalCount: VISUAL_ROWS.length },
    'GET /api/v1/notifications': { items: [], page: 0, size: 20, hasMore: false },
    'GET /api/v1/notifications/count': { unread: 0, critical: 0, criticalEscalations: 0 },
    'GET /api/v1/reservations': [],
    'GET /api/v1/surge-events': [],
    'GET /api/v1/dv-referrals/mine': [],
    'GET /api/v1/active-counties': { activeCounties: ['Durham', 'Wake'] },
    'GET /api/v1/public/contact-info': { platform: { email: 'contact@example.test' }, tenant: { slug: 'dev-coc', dvPolicyEnabled: true } },
  };
  await quietNotificationStream(page);
  await page.route('**/api/v1/**', (route) => {
    const answer = answers[`${route.request().method()} ${new URL(route.request().url()).pathname}`];
    return answer === undefined ? route.fallback() : route.fulfill({ json: answer });
  });
}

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
      await fixedData(page);
      await page.goto('/outreach');
      // the What's new strip changes with every release and is not what these pictures are about
      await expect(page.getByTestId('search-results-region')).toBeVisible();
      // the Map button arrives a moment after the results and moves them down
      await expect(page.getByTestId('map-toggle')).toBeVisible();
      await page.addStyleTag({ content: '[data-testid="whats-new-strip"] { display: none !important; }' });
      await open(page);
      await expectPicture(page, `sheet-open-${vp.name}-${scheme}.png`);

      await say(page, 'hold a bed');
      await expectPicture(page, `slot-question-${vp.name}-${scheme}.png`);
      await page.getByTestId('chat-chip-cancel').click();

      await say(page, 'beds for a single adult');
      await say(page, 'hold number 1 for a single adult');
      await expect(page.getByTestId('chat-recap')).toBeVisible();
      await expectPicture(page, `recap-card-${vp.name}-${scheme}.png`);
      await page.getByTestId('chat-recap-cancel').click();
    });
  }
}
