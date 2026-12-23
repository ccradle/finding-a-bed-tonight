/**
 * What chat can do, measured (chat-task-coverage D1). Each message has a role, a language and the task it asks
 * for. "Answered" means chat does the task (up to Confirm where it writes), or gives a true plain reply with a
 * one-tap way to where it is done. A bed search that ignores the question is a miss.
 *
 * Sets: tasks.csv is used while building; heldBackTasks.csv was written separately and is run once, at the end.
 */
import type { Context, DialogueState, Effect, Message } from './dialogue/types';
import type { Lang } from './parser/intents';

export interface Task { role: 'O' | 'C' | 'A'; lang: Lang; expect: string; message: string }

export function parseTasks(csv: string): Task[] {
  return csv.replace(/\r/g, '').trim().split('\n').slice(1).map((line) => {
    const m = /^([OCA]),(en|es),([a-z_]+),"(.*)"$/.exec(line);
    if (!m) throw new Error(`cannot read the row: ${line}`);
    return { role: m[1] as Task['role'], lang: m[2] as Lang, expect: m[3], message: m[4].replace(/""/g, '"') };
  });
}

/** What one typed message led to. */
export interface Seen { key: string; last?: Message; asked?: string; effects: readonly Effect[]; state: DialogueState }

export function seen(state: DialogueState, effects: readonly Effect[]): Seen {
  const last = [...state.messages].reverse().find((m) => m.from === 'bot');
  return { key: last && typeof last.text === 'object' ? last.text.key : '', last, asked: state.askedRule, effects, state };
}

const runs = (s: Seen, intent: string) => s.effects.some((e) => e.type === 'execute' && e.intent === intent);
const opens = (s: Seen, url: RegExp) => s.effects.some((e) => e.type === 'openForm' && url.test(e.url)) || Boolean(s.last?.chips?.some((c) => c.kind === 'openForm' && url.test(c.url)));
const working = (s: Seen, intent: string) => 'intent' in s.state.phase && s.state.phase.intent === intent;
/** The rule itself, or "Which shelter?" for that rule: the names are one tap away. */
const rule = (name: string) => (s: Seen) => s.key.startsWith(`chat.rules.${name}.`) || (s.key === 'chat.rules.which' && s.asked === name);

/** When a task counts as answered. Keyed by the `expect` column. */
export const ANSWERED: Record<string, (s: Seen) => boolean> = {
  fact_id: rule('id'), fact_referral: rule('referral'), fact_sobriety: rule('sobriety'), fact_pets: rule('pets'), fact_wheelchair: rule('wheelchair'),
  fact_curfew: rule('curfew'), fact_stay: rule('maxStay'), fact_intake: rule('intake'), fact_papers: rule('papers'), phone: rule('phone'),
  not_on_screen: (s) => s.key === 'chat.rules.notListed',
  // D5 as decided by the operator on 2026-12-23: the existing filter stays, and the reply says policies are self-reported
  criminal_record: (s) => s.effects.some((e) => e.type === 'execute' && e.intent === 'search_beds' && Boolean(e.slots.features?.includes('acceptsFelonies'))),
  surge_status: (s) => s.effects.some((e) => e.type === 'checkSurge'),
  unmet: (s) => s.key === 'chat.unmet.counted',
  referral_status: (s) => runs(s, 'my_referrals'),
  referral_request: (s) => s.key.startsWith('chat.referral.') || s.key === 'chat.dv.referralRequired',
  past_holds: (s) => opens(s, /my-holds/),
  my_holds: (s) => runs(s, 'my_holds'),
  confirm_hold: (s) => working(s, 'confirm_hold') || s.key.startsWith('chat.confirmHold.'),
  hold_note: (s) => s.key === 'chat.holdInfo.note',
  extend_hold: (s) => s.key === 'chat.holdInfo.extend',
  current_counts: (s) => runs(s, 'my_counts') || working(s, 'my_counts'),
  last_update: (s) => runs(s, 'my_counts') || working(s, 'my_counts'),
  still_right: (s) => working(s, 'update_counts'),
  stop_guests: (s) => working(s, 'update_counts'),
  start_guests: (s) => working(s, 'update_counts'),
  waiting_referrals: (s) => runs(s, 'waiting_referrals') || opens(s, /^\/coordinator/),
  holds_at_shelter: (s) => opens(s, /^\/(coordinator|bed-maintenance)/),
  client_arrived: (s) => runs(s, 'shelter_holds') || working(s, 'shelter_holds') || working(s, 'confirm_hold') || s.key.startsWith('chat.confirmHold.') || opens(s, /^\/coordinator/),
  not_updated: (s) => runs(s, 'not_updated'),
  how_full: (s) => runs(s, 'how_full'),
  stuck_holds: (s) => runs(s, 'bed_maintenance') || opens(s, /^\/bed-maintenance/),
  admin_page: (s) => opens(s, /^\/admin/),
  search_type: (s) => s.effects.some((e) => e.type === 'execute' && e.intent === 'search_beds' && Boolean(e.slots.shelterTypes?.length)),
  search_beds: (s) => runs(s, 'search_beds'),
};

const ROLES = { O: ['OUTREACH_WORKER'], C: ['COORDINATOR'], A: ['COC_ADMIN'] } as const;
const rules = { petsAllowed: true, wheelchairAccessible: true, idRequired: true, sobrietyRequired: false, referralRequired: false, curfewTime: '21:00', maxStayDays: 90, intakeHours: '4 PM to 7 PM' };

/** The screen each role has when the message is typed: a search with two results, a hold, a shelter to run. */
export function taskContext(role: Task['role'], locale: Lang): Context {
  const oak = { id: 's1', name: 'Oak Commons', dvShelter: false, county: 'Wake', open: { SINGLE_ADULT: 4 }, ageSeconds: 600, rules, phone: '919-555-0100' };
  return {
    roles: ROLES[role], dvAccess: true, locale, online: true, counties: ['Wake', 'Person'],
    populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'],
    lastResults: [oak, { ...oak, id: 's2', name: 'Cedar Lodge', county: 'Person' }],
    myHolds: [{ id: 'h1', shelterId: 's1', shelterName: 'Oak Commons', populationType: 'SINGLE_ADULT', expiresAt: '2030-01-01T00:00:00Z' }],
    myShelters: role === 'O' ? [] : [{ id: 's1', name: 'Oak Commons', dvShelter: false }],
    dvFlags: { s1: false, s2: false }, snapshots: {},
  };
}
