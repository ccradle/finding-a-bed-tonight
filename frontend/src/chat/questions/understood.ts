/**
 * Test helper: what the dialogue does with a sentence the UI shows as an example. A command is read by a
 * template; a question is read by the question matcher, so it is sent through the dialogue itself.
 */
import { parseUtterance, type Grammar } from '../parser/parser';
import { initialState, reduce } from '../dialogue/reducer';
import type { Context } from '../dialogue/types';
import { observe } from './observe';

export function intentOf(grammar: Grammar, sentence: string, lang: 'en' | 'es'): string | undefined {
  const p = parseUtterance(grammar, sentence, lang);
  if (p) return p.intent;
  const ctx = {
    roles: ['OUTREACH_WORKER'], dvAccess: false, locale: lang, online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
    counties: [], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'],
  } as unknown as Context;
  const opened = reduce(initialState(ctx), { type: 'open' }, { grammar }).state;
  const r = reduce(opened, { type: 'utterance', text: sentence }, { grammar });
  const o = observe(r.state, r.effects);
  // the shown question asks for a family: it must search that group and use every word
  return o.k === 'search' && o.group === 'FAMILY_WITH_CHILDREN' && !o.unused ? 'search_beds' : undefined;
}
