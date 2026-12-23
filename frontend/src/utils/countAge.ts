/**
 * Old-count advice (shelter-facts-in-answers, design D5).
 *
 * A count is "old" when a person last reported it 8 hours ago or more, or when
 * the time of the last report is not known. The limit is the one that turns
 * the age label to "Stale", so the label and the advice always agree.
 */
export const OLD_COUNT_SECONDS = 8 * 60 * 60;
const DAYS_AFTER_SECONDS = 48 * 60 * 60;

export function isOldCount(ageSeconds: number | null | undefined): boolean {
  return ageSeconds == null || ageSeconds >= OLD_COUNT_SECONDS;
}

/** The advice sentence for one old count. Ages over 48 hours are given in days. `screening`: see OldCountAdvice. */
export function oldCountAdvice(ageSeconds: number | null | undefined, screening = false): { id: string; values?: Record<string, number> } {
  const base = screening ? 'data.age.advice.screening' : 'data.age.advice';
  if (ageSeconds == null) return { id: `${base}.unknown` };
  if (ageSeconds > DAYS_AFTER_SECONDS) return { id: `${base}.days`, values: { days: Math.floor(ageSeconds / 86400) } };
  return { id: `${base}.hours`, values: { hours: Math.floor(ageSeconds / 3600) } };
}

/** The "Updated ... ago" label. Ages over 48 hours are given in days. */
export function ageLabel(ageSeconds: number | null | undefined): { id: string; values?: Record<string, number> } {
  if (ageSeconds == null) return { id: 'data.age.unknown' };
  if (ageSeconds < 60) return { id: 'data.age.justNow' };
  if (ageSeconds < 3600) return { id: 'data.age.minutesAgo', values: { minutes: Math.floor(ageSeconds / 60) } };
  if (ageSeconds > DAYS_AFTER_SECONDS) return { id: 'data.age.daysAgo', values: { days: Math.floor(ageSeconds / 86400) } };
  return { id: 'data.age.hoursAgo', values: { hours: Math.floor(ageSeconds / 3600) } };
}

/**
 * Active shelters whose count is old or of unknown age, unknown first and then
 * oldest (shelter-facts-in-answers D10). It works on the list the caller was
 * given, so a shelter the administrator cannot see is never counted.
 */
export function withOldCounts<T extends { shelter: { active: boolean }; availabilitySummary: { dataAgeSeconds: number | null } | null }>(items: T[]): T[] {
  const age = (item: T) => item.availabilitySummary?.dataAgeSeconds ?? null;
  return items
    .filter((item) => item.shelter.active && isOldCount(age(item)))
    .sort((a, b) => {
      const x = age(a);
      const y = age(b);
      if (x == null && y == null) return 0;
      if (x == null) return -1;
      if (y == null) return 1;
      return y - x;
    });
}
