/** The rules a search result carries. A field that is absent, or a rule that is false, is "not listed". */
export interface StoredRules {
  petsAllowed?: boolean; wheelchairAccessible?: boolean; sobrietyRequired?: boolean; idRequired?: boolean; referralRequired?: boolean;
}
export interface RuleTag { id: string; matched: boolean }

/** Filters as the search names them, the message each one gives, and whether the stored rules bear it out. */
const MATCHED: Record<string, { id: string; holds: (r: StoredRules) => boolean }> = {
  petsAllowed: { id: 'search.rule.pets.yes', holds: (r) => r.petsAllowed === true },
  wheelchairAccessible: { id: 'search.rule.wheelchair.yes', holds: (r) => r.wheelchairAccessible === true },
  idNotRequired: { id: 'search.rule.id.no', holds: (r) => r.idRequired === false },
  sobrietyNotRequired: { id: 'search.rule.sobriety.no', holds: (r) => r.sobrietyRequired === false },
  referralNotRequired: { id: 'search.rule.referral.no', holds: (r) => r.referralRequired === false },
};

/** What was asked for and is stored, then the requirements that could turn someone away. */
export function ruleTags(rules: StoredRules | null | undefined, filters: readonly string[]): RuleTag[] {
  if (!rules) return [];
  const tags: RuleTag[] = filters.filter((f) => MATCHED[f]?.holds(rules)).map((f) => ({ id: MATCHED[f].id, matched: true }));
  if (rules.idRequired === true) tags.push({ id: 'search.rule.id.yes', matched: false });
  if (rules.referralRequired === true) tags.push({ id: 'search.rule.referral.yes', matched: false });
  if (rules.sobrietyRequired === true) tags.push({ id: 'search.rule.sobriety.yes', matched: false });
  return tags;
}
