import { describe, it, expect } from 'vitest';
import { ruleTags } from './ruleTags';
import { clockTime } from './clock';

const none = { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false };
const ids = (...a: Parameters<typeof ruleTags>) => ruleTags(...a).map((t) => t.id);

describe('rule tags on a search result', () => {
  it('shows a filter that was used, and requirements nobody asked about', () => {
    expect(ids({ ...none, petsAllowed: true, idRequired: true, referralRequired: true }, ['petsAllowed'])).toEqual(['search.rule.pets.yes', 'search.rule.id.yes', 'search.rule.referral.yes']);
  });
  it('never claims a match the stored rules do not bear out', () => {
    expect(ids(none, ['petsAllowed', 'acceptsFelonies'])).toEqual([]);
    expect(ids({}, ['idNotRequired', 'petsAllowed'])).toEqual([]);
    expect(ids(null, ['petsAllowed'])).toEqual([]);
  });
  it('words a missing requirement as not listed', () => { expect(ids(none, ['idNotRequired'])).toEqual(['search.rule.id.no']); });
  it('writes a time as people read it', () => {
    expect(clockTime('21:00', 'en')).toMatch(/^9:00\sPM$/); expect(clockTime('21:00', 'es')).toBe('21:00'); expect(clockTime('late', 'en')).toBe('late');
  });
});
