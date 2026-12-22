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

/** The advice sentence for one old count. Ages over 48 hours are given in days. */
export function oldCountAdvice(ageSeconds: number | null | undefined): { id: string; values?: Record<string, number> } {
  if (ageSeconds == null) return { id: 'data.age.advice.unknown' };
  if (ageSeconds > DAYS_AFTER_SECONDS) return { id: 'data.age.advice.days', values: { days: Math.floor(ageSeconds / 86400) } };
  return { id: 'data.age.advice.hours', values: { hours: Math.floor(ageSeconds / 3600) } };
}

/** The "Updated ... ago" label. Ages over 48 hours are given in days. */
export function ageLabel(ageSeconds: number | null | undefined): { id: string; values?: Record<string, number> } {
  if (ageSeconds == null) return { id: 'data.age.unknown' };
  if (ageSeconds < 60) return { id: 'data.age.justNow' };
  if (ageSeconds < 3600) return { id: 'data.age.minutesAgo', values: { minutes: Math.floor(ageSeconds / 60) } };
  if (ageSeconds > DAYS_AFTER_SECONDS) return { id: 'data.age.daysAgo', values: { days: Math.floor(ageSeconds / 86400) } };
  return { id: 'data.age.hoursAgo', values: { hours: Math.floor(ageSeconds / 3600) } };
}
