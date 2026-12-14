import { describe, expect, it } from 'vitest';
import { ApiError } from '../../services/api';
import {
  classifyReleaseError, groupHoldsByPair, isReasonValid, sortHolds, stateHintId, stateLabelId, REASON_MAX,
  type HoldView,
} from './bedMaintenanceHelpers';

const hold = (over: Partial<HoldView>): HoldView => ({
  reservationId: 'r', shelterId: 's1', shelterName: 'S', populationType: 'SINGLE_ADULT',
  createdByUserId: 'u', createdByDisplayName: 'U', createdAt: '2026-12-14T00:00:00Z',
  expiresAt: '2026-12-14T00:10:00Z', ageSeconds: 60, source: 'api', state: 'ACTIVE', ...over,
});

describe('bedMaintenanceHelpers', () => {
  it('maps each state to a label and only transient states to a hint', () => {
    expect(stateLabelId('ACTIVE')).toBe('bedMaintenance.state.active');
    expect(stateLabelId('UNBACKED')).toBe('bedMaintenance.state.unbacked');
    expect(stateHintId('ACTIVE')).toBeNull();
    expect(stateHintId('CONSISTENT')).toBeNull();
    expect(stateHintId('OVERDUE')).toBe('bedMaintenance.state.overdue.hint');
    expect(stateHintId('UNBACKED')).toBe('bedMaintenance.state.unbacked.hint');
  });

  it('validates the reason as required, trimmed and capped', () => {
    expect(isReasonValid('')).toBe(false);
    expect(isReasonValid('   ')).toBe(false);
    expect(isReasonValid(' ok ')).toBe(true);
    expect(isReasonValid('x'.repeat(REASON_MAX))).toBe(true);
    expect(isReasonValid('x'.repeat(REASON_MAX + 1))).toBe(false);
  });

  it('groups holds by shelter and population preserving order', () => {
    const g = groupHoldsByPair([
      hold({ reservationId: 'a' }), hold({ reservationId: 'b', populationType: 'FAMILY_WITH_CHILDREN' }),
      hold({ reservationId: 'c' }),
    ]);
    expect([...g.keys()]).toEqual(['s1|SINGLE_ADULT', 's1|FAMILY_WITH_CHILDREN']);
    expect(g.get('s1|SINGLE_ADULT')!.map((h) => h.reservationId)).toEqual(['a', 'c']);
  });

  it('classifies 409 as conflict, demo 403 as demo_blocked, else failed', () => {
    expect(classifyReleaseError(new ApiError({ status: 409, message: 'Reservation has cancelled' } as never)))
      .toBe('conflict');
    expect(classifyReleaseError(new ApiError({ status: 403, message: 'Releasing bed holds is disabled in the demo environment' } as never)))
      .toBe('demo_blocked');
    expect(classifyReleaseError(new ApiError({ status: 403, message: 'Forbidden' } as never))).toBe('failed');
    expect(classifyReleaseError(new Error('network'))).toBe('failed');
  });

  it('sorts holds by oldest, shelter, or population with created-time tiebreak', () => {
    const a = hold({ reservationId: 'a', shelterName: 'Zeta', populationType: 'SINGLE_ADULT', createdAt: '2026-12-14T00:02:00Z' });
    const b = hold({ reservationId: 'b', shelterName: 'Alpha', populationType: 'FAMILY_WITH_CHILDREN', createdAt: '2026-12-14T00:01:00Z' });
    const c = hold({ reservationId: 'c', shelterName: 'Alpha', populationType: 'SINGLE_ADULT', createdAt: '2026-12-14T00:03:00Z' });
    expect(sortHolds([a, b, c], 'oldest').map((h) => h.reservationId)).toEqual(['b', 'a', 'c']);
    expect(sortHolds([a, b, c], 'shelter').map((h) => h.reservationId)).toEqual(['b', 'c', 'a']);
    expect(sortHolds([a, b, c], 'population').map((h) => h.reservationId)).toEqual(['b', 'a', 'c']);
    expect([a, b, c].map((h) => h.reservationId)).toEqual(['a', 'b', 'c']); // input untouched
  });
});
