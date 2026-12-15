import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/api', () => {
  // same constructor shape as the real ApiError so the test type-checks under tsc -b
  class ApiError extends Error {
    status: number; error: string; context?: Record<string, unknown>;
    constructor(r: { status: number; error: string; message: string; context?: Record<string, unknown> }) {
      super(r.message); this.name = 'ApiError'; this.status = r.status; this.error = r.error; this.context = r.context;
    }
  }
  return { api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError };
});

import { api, ApiError } from '../../services/api';
import { runAction, searchBody, applyCount } from './actions';
import type { Context } from '../dialogue/types';

const ctx: Context = {
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true,
  lastResults: [{ id: 's1', name: 'Hope House' }, { id: 'dv1', name: 'Safe Haven', dvShelter: true }],
  myHolds: [{ id: 'r1', shelterId: 's1', shelterName: 'Hope House', populationType: 'VETERAN', expiresAt: '' }],
  myShelters: [], snapshots: {}, counties: [], populations: [],
};
const mocked = api as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn> };

beforeEach(() => { mocked.get.mockReset(); mocked.post.mockReset(); mocked.patch.mockReset(); });

describe('search_beds (4.1) — same payload shape as OutreachSearch.fetchBeds', () => {
  it('sends only set fields; features map to constraints / acceptsFelonies', () => {
    expect(searchBody({})).toEqual({});
    expect(searchBody({ population: 'VETERAN', features: ['petsAllowed', 'acceptsFelonies'], county: 'Wake', shelterTypes: ['REENTRY_TRANSITIONAL'] }))
      .toEqual({ populationType: 'VETERAN', constraints: { petsAllowed: true }, acceptsFelonies: true, county: 'Wake', shelterTypes: ['REENTRY_TRANSITIONAL'] });
  });
  it('posts to /api/v1/queries/beds and patches lastResults', async () => {
    mocked.post.mockResolvedValue({ results: [{ shelterId: 'a', shelterName: 'A', dvShelter: false, county: 'Wake', availability: [] }], totalCount: 1 });
    const ev = await runAction('search_beds', { county: 'Wake' }, ctx);
    expect(mocked.post).toHaveBeenCalledWith('/api/v1/queries/beds', { county: 'Wake' });
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.result.search', values: { n: 1 } }, patch: { lastResults: [{ id: 'a', name: 'A', dvShelter: false }] } });
  });
});

describe('place_hold (4.2) and the DV guardrail', () => {
  it('posts shelterId + populationType and refreshes holds', async () => {
    mocked.post.mockResolvedValue({ id: 'r9' });
    mocked.get.mockResolvedValue([{ id: 'r9', shelterId: 's1', shelterName: 'Hope House', populationType: 'VETERAN', status: 'HELD', expiresAt: null }]);
    const ev = await runAction('place_hold', { shelterId: 's1', shelterName: 'Hope House', population: 'VETERAN' }, ctx);
    expect(mocked.post).toHaveBeenCalledWith('/api/v1/reservations', { shelterId: 's1', populationType: 'VETERAN' });
    expect(mocked.get).toHaveBeenCalledWith('/api/v1/reservations?status=HELD,CONFIRMED&sinceDays=1');
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.result.hold' }, patch: { myHolds: [{ id: 'r9' }] } });
  });
  it('a DV-flagged shelter sends NO request and points at the referral flow', async () => {
    const ev = await runAction('place_hold', { shelterId: 'dv1', population: 'DV_SURVIVOR' }, ctx);
    expect(mocked.post).not.toHaveBeenCalled();
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.dv.referralRequired' }, results: { referralShelterId: 'dv1' } });
  });
});

describe('release_hold / my_holds (4.3)', () => {
  it('cancels by id and refreshes', async () => {
    mocked.patch.mockResolvedValue(undefined);
    mocked.get.mockResolvedValue([]);
    const ev = await runAction('release_hold', { reservationId: 'r1' }, ctx);
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/reservations/r1/cancel', {});
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.result.released', values: { shelter: 'Hope House' } }, patch: { myHolds: [] } });
  });
  it('my_holds lists active holds with shelter names', async () => {
    mocked.get.mockResolvedValue([{ id: 'r1', shelterId: 's1', shelterName: null, populationType: 'VETERAN', status: 'HELD', expiresAt: null }]);
    const ev = await runAction('my_holds', {}, ctx);
    expect(ev).toMatchObject({ type: 'executed', summary: { values: { n: 1 } } });
  });
});

describe('update_counts (4.4) — absolute counts from a fresh snapshot', () => {
  it('applyCount clamps to [0, bedsTotal]', () => {
    const snap = { populationType: 'FAMILY_WITH_CHILDREN', bedsTotal: 20, bedsOccupied: 18, bedsOnHold: 1, overflowBeds: 0 };
    expect(applyCount(snap, { unit: 'x', delta: 3 })).toBe(20);
    expect(applyCount(snap, { unit: 'x', delta: -30 })).toBe(0);
    expect(applyCount(snap, { unit: 'x', occupied: 7 })).toBe(7);
  });
  it('reads the shelter, then PATCHes the coordinator payload with the computed occupied figure', async () => {
    mocked.get.mockResolvedValue({ shelter: { id: 'c1', name: 'Casa' }, availability: [{ populationType: 'FAMILY_WITH_CHILDREN', bedsTotal: 20, bedsOccupied: 10, bedsOnHold: 2, overflowBeds: 1, bedsAvailable: 8 }] });
    mocked.patch.mockResolvedValue(undefined);
    const ev = await runAction('update_counts', { shelterId: 'c1', shelterName: 'Casa', counts: [{ unit: 'FAMILY_WITH_CHILDREN', delta: 3 }] }, ctx);
    expect(mocked.get).toHaveBeenCalledWith('/api/v1/shelters/c1');
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/shelters/c1/availability', { populationType: 'FAMILY_WITH_CHILDREN', bedsTotal: 20, bedsOccupied: 13, bedsOnHold: 2, acceptingNewGuests: true, overflowBeds: 1 });
    expect(ev).toMatchObject({ type: 'executed', results: [{ unit: 'FAMILY_WITH_CHILDREN', occupied: 13 }] });
  });
  it('a population the shelter does not track fails without a PATCH', async () => {
    mocked.get.mockResolvedValue({ shelter: { id: 'c1', name: 'Casa' }, availability: [] });
    const ev = await runAction('update_counts', { shelterId: 'c1', counts: [{ unit: 'VETERAN', delta: 1 }] }, ctx);
    expect(mocked.patch).not.toHaveBeenCalled();
    expect(ev).toEqual({ type: 'failed', status: 422 });
  });
});

describe('unmet_demand (4.5), my_referrals (4.6), errors (4.7)', () => {
  it('demand uses the period dates', async () => {
    mocked.get.mockResolvedValue({ totalSearches: 40, zeroResultSearches: 6, zeroResultRate: 0.15 });
    const ev = await runAction('unmet_demand', { period: { key: 'last7', from: '2026-12-09', to: '2026-12-15' } }, ctx);
    expect(mocked.get).toHaveBeenCalledWith('/api/v1/analytics/demand?from=2026-12-09&to=2026-12-15');
    expect(ev).toMatchObject({ summary: { key: 'chat.result.demand', values: { zero: 6, total: 40, period: 'last7' } } });
  });
  it('referrals hit /mine', async () => {
    mocked.get.mockResolvedValue([]);
    await runAction('my_referrals', {}, ctx);
    expect(mocked.get).toHaveBeenCalledWith('/api/v1/dv-referrals/mine');
  });
  it('ApiError status is surfaced (429 with a hint, 403 as-is); unknown errors are a plain failure', async () => {
    mocked.post.mockRejectedValue(new ApiError({ status: 429, error: 'Too Many Requests', message: 'slow down', context: { retryAfterSeconds: 7 } }));
    expect(await runAction('search_beds', {}, ctx)).toEqual({ type: 'failed', status: 429, retryAfterSeconds: 7 });
    mocked.post.mockRejectedValue(new ApiError({ status: 403, error: 'Forbidden', message: 'no' }));
    expect(await runAction('search_beds', {}, ctx)).toEqual({ type: 'failed', status: 403, retryAfterSeconds: undefined });
    mocked.post.mockRejectedValue(new TypeError('network'));
    expect(await runAction('search_beds', {}, ctx)).toEqual({ type: 'failed' });
  });
});
