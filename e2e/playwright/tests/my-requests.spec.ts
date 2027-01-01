import { axeScan } from '../helpers/axe';
import { test, expect, type Page } from '../fixtures/auth.fixture';
import { loginAsSeedUser, retireTestShelter, setupTestReferral } from '../helpers/dv-escalation-helpers';

/**
 * My Requests (OpenSpec my-requests-page): the page at /outreach/my-holds lists
 * a worker's bed holds and, for people with DV access, their own screening requests.
 * Every test makes its own DV shelter and request.
 */
const API_URL = process.env.API_URL || 'http://localhost:8080';

async function answer(referralId: string, action: 'accept' | 'reject', body: object = {}) {
  const token = await loginAsSeedUser('admin');
  const resp = await fetch(`${API_URL}/api/v1/dv-referrals/${referralId}/${action}`, {
    method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  expect(resp.status, `${action} the request`).toBe(200);
}
async function retire(shelterId: string) {
  await retireTestShelter(await loginAsSeedUser('admin'), shelterId);
}
async function noSeriousAxe(page: Page, label: string) {
  const results = await axeScan(page).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })), `serious axe violations: ${label}`).toEqual([]);
}

test.describe('My Requests', () => {
  // several accessibility scans in one test take longer than the default
  test.setTimeout(90_000);

  test('the navigation and the page carry the neutral name, and the old link still opens it', async ({ dvOutreachPage: page }) => {
    await page.goto('/outreach');
    const item = page.getByTestId('nav-outreach-my-holds');
    await expect(item).toHaveText('My Requests');
    await item.click();
    await expect(page).toHaveURL(/\/outreach\/my-holds$/);
    await expect(page.getByTestId('my-holds-heading')).toContainText('My Requests');
    // an onlooker reading the navigation or the page title must not learn what kind of request it is
    for (const words of [await item.innerText(), await page.getByTestId('my-holds-heading').innerText(), await page.title()]) {
      expect(words).not.toMatch(/\bDV\b|domestic|violencia|screening|referral/i);
    }
  });

  test('a pending request is listed, with no address; the search-page panel links here', async ({ dvOutreachPage: page }) => {
    const { shelterId, referralId } = await setupTestReferral('my-requests-pending');
    try {
      await page.goto('/outreach/my-holds');
      const section = page.getByTestId('my-requests-screening-section');
      const row = section.getByTestId(`referral-${referralId}`);
      await expect(row).toContainText('Pending');
      await expect(row).toContainText('my-requests-pending');
      await expect(section).not.toContainText('Test St');
      await expect(section.getByRole('list')).toBeVisible();
      await noSeriousAxe(page, 'pending, light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await noSeriousAxe(page, 'pending, dark');
      await page.emulateMedia({ colorScheme: 'light' });

      await page.goto('/outreach');
      // The panel opens by itself when a live update about a request arrives, so it may be open
      // already: a plain click would then close it (#370). Open it only if it is closed.
      const toggle = page.getByTestId('my-referrals-toggle');
      const seeAll = page.getByTestId('my-referrals-see-all');
      await expect(async () => {
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
        await expect(seeAll).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 15000 });
      await seeAll.click();
      await expect(page).toHaveURL(/\/outreach\/my-holds$/);
      await expect(page.getByTestId(`referral-${referralId}`)).toBeVisible();
    } finally {
      await retire(shelterId);
    }
  });

  test('an answer arrives while the page is open: the row changes, it is announced, and it moves to the top', async ({ dvOutreachPage: page }) => {
    const { shelterId, referralId } = await setupTestReferral('my-requests-live');
    try {
      await page.goto('/outreach/my-holds');
      const row = page.getByTestId(`referral-${referralId}`);
      await expect(row).toContainText('Pending');
      await answer(referralId, 'accept');
      await expect(row).toContainText('Accepted', { timeout: 15_000 });
      await expect(page.getByTestId('my-requests-screening-announce')).toContainText('Accepted');
      const call = page.getByTestId(`referral-call-${referralId}`);
      await expect(call).toHaveAttribute('href', /^tel:/);
      expect((await call.boundingBox())!.height, 'tap area of the call link').toBeGreaterThanOrEqual(44);
      await expect(page.getByTestId('my-requests-action-count')).toContainText(/need(s)? your action/);
      await expect(page.getByTestId('my-requests-screening-section')).not.toContainText('Test St');
      // accepted goes above everything else on the page
      const sectionTop = (await page.getByTestId('my-requests-screening-section').boundingBox())!.y;
      for (const below of ['my-holds-empty', 'my-holds-active-section', 'my-holds-recent-section']) {
        // count first: boundingBox() on something that is not there waits out its whole timeout
        if (await page.getByTestId(below).count() === 0) continue;
        const box = (await page.getByTestId(below).boundingBox())!;
        expect(sectionTop, `screening requests above ${below}`).toBeLessThan(box.y);
      }
      await noSeriousAxe(page, 'accepted, light');
      await page.emulateMedia({ colorScheme: 'dark' });
      await noSeriousAxe(page, 'accepted, dark');
    } finally {
      await retire(shelterId);
    }
  });

  test('the link from an answer highlights that request and puts focus on its action', async ({ dvOutreachPage: page }) => {
    const { shelterId, referralId } = await setupTestReferral('my-requests-link');
    try {
      await answer(referralId, 'accept');
      await page.goto(`/outreach/my-holds?referralId=${referralId}`);
      await expect(page.getByTestId(`referral-call-${referralId}`)).toBeFocused({ timeout: 10_000 });
      await expect(page.getByTestId(`referral-${referralId}`)).toHaveAttribute('tabindex', '-1');
      await page.emulateMedia({ colorScheme: 'dark' });
      await noSeriousAxe(page, 'highlighted, dark');
    } finally {
      await retire(shelterId);
    }
  });

  test('a declined request shows the reason and a way back to the search', async ({ dvOutreachPage: page }) => {
    const { shelterId, referralId } = await setupTestReferral('my-requests-declined');
    try {
      await answer(referralId, 'reject', { reason: 'No capacity for pets tonight' });
      await page.goto(`/outreach/my-holds?referralId=${referralId}`);
      const row = page.getByTestId(`referral-${referralId}`);
      await expect(row).toContainText('No capacity for pets tonight');
      await page.getByTestId(`referral-search-again-${referralId}`).click();
      await expect(page).toHaveURL(/\/outreach$/);
    } finally {
      await retire(shelterId);
    }
  });

  test('a link to a request that is gone says so, and the page still works', async ({ dvOutreachPage: page }) => {
    await page.goto('/outreach/my-holds?referralId=00000000-0000-4000-8000-000000000419');
    await expect(page.getByTestId('my-holds-deep-link-toast')).toContainText('That screening request is no longer available.', { timeout: 15_000 });
    await expect(page.getByTestId('my-requests-screening-section')).toBeVisible();
  });

  test('without DV access the page says nothing about screening requests', async ({ outreachPage: page }) => {
    // The list endpoint answers 200 with nothing for this person, so the page must not ask it:
    // an empty section would itself say that screening requests exist.
    let asked = 0;
    page.on('request', (r) => { if (r.url().endsWith('/api/v1/dv-referrals/mine')) asked += 1; });
    await page.goto('/outreach/my-holds');
    await expect(page.getByTestId('my-holds-heading')).toContainText('My Requests');
    await expect(page.getByTestId('my-holds-load-older')).toBeVisible();
    expect(asked, 'requests for the screening list').toBe(0);
    await expect(page.getByTestId('my-requests-screening-section')).toHaveCount(0);
    await expect(page.getByTestId('my-requests-screening-empty')).toHaveCount(0);
    const words = await page.locator('main').first().innerText();
    expect(words).not.toMatch(/screening|referral/i);
    // and a link to someone else's request tells them nothing either
    await page.goto('/outreach/my-holds?referralId=00000000-0000-4000-8000-000000000419');
    await expect(page.getByTestId('my-requests-screening-section')).toHaveCount(0);
  });

  test('a worker with DV access and no requests sees where they will appear', async ({ dvOutreachPage: page }) => {
    await page.route('**/api/v1/dv-referrals/mine', (route) => route.fulfill({ json: [] }));
    await page.goto('/outreach/my-holds');
    await expect(page.getByTestId('my-requests-screening-empty')).toContainText('Screening requests you send will appear here.');
  });
});
