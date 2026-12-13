import * as path from 'path';

/**
 * Shared constants for the post-deploy smoke suite (#203). Kept out of the
 * test files because Playwright forbids a test file importing another test
 * file; both smoke.setup.ts and smoke.fixtures.ts import from here.
 */

export const BASE = process.env.FABT_BASE_URL ?? process.env.BASE_URL ?? 'https://findabed.org';
// Guard (deploy-rehearsal.sh sets FABT_SMOKE_REQUIRE_HOST=localhost): refuse to run against any other
// host. v0.60.0–v0.62.0 rehearsals silently smoked production because the env prefix was lost.
if (process.env.FABT_SMOKE_REQUIRE_HOST && !new URL(BASE).hostname.includes(process.env.FABT_SMOKE_REQUIRE_HOST)) {
  throw new Error(`smoke target ${BASE} does not match FABT_SMOKE_REQUIRE_HOST=${process.env.FABT_SMOKE_REQUIRE_HOST}; refusing to run`);
}
export const AUTH_DIR = path.join(__dirname, '.auth');

export const SMOKE_ROLES = {
  admin: { tenantSlug: 'dev-coc', email: 'admin@dev.fabt.org', password: 'admin123' },
  outreach: { tenantSlug: 'dev-coc', email: 'outreach@dev.fabt.org', password: 'admin123' },
  dvCoordinator: { tenantSlug: 'dev-coc', email: 'dv-coordinator@dev.fabt.org', password: 'admin123' },
} as const;

export type SmokeRole = keyof typeof SMOKE_ROLES;

export function stateFile(role: SmokeRole): string {
  return path.join(AUTH_DIR, `${role}.json`);
}
