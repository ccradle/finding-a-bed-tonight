import { describe, expect, it } from 'vitest';
import { ageLabel, isOldCount, oldCountAdvice } from './countAge';

const H = 3600;

describe('isOldCount', () => {
  it('is old at 8 hours, and when the time is unknown', () => {
    expect(isOldCount(8 * H - 1)).toBe(false);
    expect(isOldCount(8 * H)).toBe(true);
    expect(isOldCount(null)).toBe(true);
    expect(isOldCount(undefined)).toBe(true);
    expect(isOldCount(0)).toBe(false);
  });
});

describe('oldCountAdvice', () => {
  it('gives hours up to 48 hours and days after', () => {
    expect(oldCountAdvice(20 * H)).toEqual({ id: 'data.age.advice.hours', values: { hours: 20 } });
    expect(oldCountAdvice(48 * H)).toEqual({ id: 'data.age.advice.hours', values: { hours: 48 } });
    expect(oldCountAdvice(48 * H + 1)).toEqual({ id: 'data.age.advice.days', values: { days: 2 } });
    expect(oldCountAdvice(5 * 24 * H + 100)).toEqual({ id: 'data.age.advice.days', values: { days: 5 } });
  });
  it('has its own wording when the time is unknown', () => {
    expect(oldCountAdvice(null)).toEqual({ id: 'data.age.advice.unknown' });
  });
});

describe('ageLabel', () => {
  it('moves from minutes to hours to days', () => {
    expect(ageLabel(30)).toEqual({ id: 'data.age.justNow' });
    expect(ageLabel(90)).toEqual({ id: 'data.age.minutesAgo', values: { minutes: 1 } });
    expect(ageLabel(3 * H)).toEqual({ id: 'data.age.hoursAgo', values: { hours: 3 } });
    expect(ageLabel(48 * H)).toEqual({ id: 'data.age.hoursAgo', values: { hours: 48 } });
    expect(ageLabel(3 * 24 * H)).toEqual({ id: 'data.age.daysAgo', values: { days: 3 } });
    expect(ageLabel(null)).toEqual({ id: 'data.age.unknown' });
  });
});
