import * as path from 'path';

/**
 * Shared constants for the post-deploy smoke suite (#203). Kept out of the
 * test files because Playwright forbids a test file importing another test
 * file; both smoke.setup.ts and smoke.fixtures.ts import from here.
 */

export const BASE = process.env.FABT_BASE_URL ?? process.env.BASE_URL ?? 'https://findabed.org';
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
