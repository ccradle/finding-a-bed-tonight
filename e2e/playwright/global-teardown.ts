/**
 * Global teardown — retire the shelters this run created.
 *
 * Why: the outreach search is capped at 20 results ranked by free beds
 * (BedSearchService.limitOrDefault). Specs create shelters with generous
 * free-bed counts and never retire them, so on a reused local dev DB each
 * full run crowds the next run's freshly created shelters out of the list
 * (#101 full-run fallout, 2026-12-14: 100+ leftovers, 11 then 3 failures).
 * CI starts from an empty DB and never sees this. Deactivation (not delete)
 * mirrors what a CoC admin would do. The next ./dev-start.sh deletes the
 * retired ones (infra/scripts/clean-test-shelters.sql; keep the prefixes below
 * and there in step).
 *
 * Scope: active shelters whose names carry a test prefix. Seed shelters are
 * never touched. Failures here are logged, never thrown — teardown must not
 * mask the run's own result.
 */
import type { FullConfig } from '@playwright/test';

const TEST_NAME_PREFIXES = [/^E2E /, /^PW /, /^DV PW /, /^Karate /, /^Playwright /, /overflow test/i];

export default async function globalTeardown(_config: FullConfig): Promise<void> {
  const apiUrl = process.env.API_URL ?? process.env.BASE_URL ?? 'http://localhost:8081';
  try {
    const loginRes = await fetch(`${apiUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tenantSlug: 'dev-coc', email: 'admin@dev.fabt.org', password: 'admin123' }),
    });
    if (!loginRes.ok) { console.log(`[global-teardown] admin login ${loginRes.status}; skipping shelter cleanup`); return; }
    const { accessToken } = await loginRes.json() as { accessToken: string };
    const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

    const listRes = await fetch(`${apiUrl}/api/v1/shelters`, { headers });
    if (!listRes.ok) { console.log(`[global-teardown] shelter list ${listRes.status}; skipping`); return; }
    const items = await listRes.json() as Array<{ shelter: { id: string; name: string; active?: boolean } }>;
    const targets = items
      .map((i) => i.shelter)
      .filter((s) => s.active !== false && TEST_NAME_PREFIXES.some((re) => re.test(s.name)));

    let done = 0;
    for (const s of targets) {
      const deactivate = (confirmDv: boolean) => fetch(`${apiUrl}/api/v1/shelters/${s.id}/deactivate`, {
        method: 'PATCH', headers, body: JSON.stringify({ reason: 'TEMPORARY_CLOSURE', confirmDv }),
      });
      let res = await deactivate(false);
      // DV shelters answer with a confirmation-required response; confirm and retry once.
      if (!res.ok && res.status !== 404) res = await deactivate(true);
      if (res.ok) done += 1;
    }
    console.log(`[global-teardown] retired ${done}/${targets.length} test-created shelters`);
  } catch (err) {
    console.log(`[global-teardown] skipped: ${(err as Error).message}`);
  }
}
