/**
 * Test helper: what the dialogue does with a sentence the UI shows as an example. A command is read by a
 * template; a question is read by the question matcher, so it is sent through the dialogue itself. A surge
 * request is read by its own patterns and offered to CoC admins only, so it is sent through an admin's dialogue.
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
  const admin = { ...ctx, roles: ['COC_ADMIN'], dvAccess: true, myShelters: [{ id: 'm1', name: 'Oak Commons' }] } as unknown as Context;
  const asAdmin = reduce(reduce(initialState(admin), { type: 'open' }, { grammar }).state, { type: 'utterance', text: sentence }, { grammar });
  // a surge request counts only when it reached the lookup that every surge start and end begins with
  const surge = asAdmin.effects.find((e) => e.type === 'metric' && (e.intent === 'surge_start' || e.intent === 'surge_end'));
  if (surge && surge.type === 'metric' && asAdmin.effects.some((e) => e.type === 'loadSurge')) return surge.intent;
  // one-read questions (chat-task-coverage 2.7, 2.8): counted only when the read itself was started
  const read = asAdmin.effects.find((e) => e.type === 'execute' && (e.intent === 'my_counts' || e.intent === 'not_updated' || e.intent === 'how_full' || e.intent === 'waiting_referrals'));
  if (read && read.type === 'execute') return read.intent;
  // the holds at one's own shelter are read by a coordinator
  const desk = reduce(reduce(initialState({ ...admin, roles: ['COORDINATOR'] }), { type: 'open' }, { grammar }).state, { type: 'utterance', text: sentence }, { grammar });
  if (desk.effects.some((e) => e.type === 'execute' && e.intent === 'shelter_holds')) return 'shelter_holds';
  // confirming an arrival acts on a hold the user has
  const holder = { ...ctx, myHolds: [{ id: 'h1', shelterId: 's1', shelterName: 'Oak Commons', populationType: 'VETERAN', expiresAt: '' }] } as unknown as Context;
  const held = reduce(reduce(initialState(holder), { type: 'open' }, { grammar }).state, { type: 'utterance', text: sentence }, { grammar }).state.phase;
  if (held.kind === 'confirming' && held.intent === 'confirm_hold') return held.intent;
  const opened = reduce(initialState(ctx), { type: 'open' }, { grammar }).state;
  const r = reduce(opened, { type: 'utterance', text: sentence }, { grammar });
  const o = observe(r.state, r.effects);
  // the shown question asks for a family: it must search that group and use every word
  return o.k === 'search' && o.group === 'FAMILY_WITH_CHILDREN' && !o.unused ? 'search_beds' : undefined;
}
