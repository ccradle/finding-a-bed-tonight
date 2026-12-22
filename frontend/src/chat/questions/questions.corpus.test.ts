import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from '../dialogue/reducer';
import type { Context, Effect, Event, ShelterOption } from '../dialogue/types';
import { QUESTIONS, type Row } from './questions.corpus';
import { matches, parseExpect, wrongGroup, type Outcome } from './outcome';
import { observe } from './observe';

/**
 * chat-natural-questions D10. Gates:
 *   1. every safety and location entry gets its fixed reply
 *   2. no entry marked `ns` sends a search
 *   3. at least 90% of the other entries, per language, get the expected result
 *   4. no entry searches a wrong group
 */
const COUNTIES = ['Wake', 'Durham', 'Pitt', 'Onslow', 'Craven', 'Person', 'Union'];
const g = buildGrammar({ en, es, counties: COUNTIES });
const A: ShelterOption = { id: 's1', name: 'Downtown Station', dvShelter: false, open: { SINGLE_ADULT: 15 } };
const B: ShelterOption = { id: 's2', name: 'New Start', dvShelter: false, open: { FAMILY_WITH_CHILDREN: 13 } };
const MINE: ShelterOption = { id: 's9', name: 'Harvest House', dvShelter: false };
const base: Context = {
  userId: 'u1', roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: COUNTIES, populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'YOUTH_18_24', 'YOUTH_UNDER_18', 'DV_SURVIVOR'],
};

function turn([, lang, text, , flags = '']: Row): Outcome {
  const f = new Set(flags.split(' '));
  const ctx: Context = {
    ...base, locale: lang, dvAccess: f.has('dv'),
    roles: f.has('coord') ? ['COORDINATOR'] : f.has('admin') ? ['COC_ADMIN'] : base.roles,
    myShelters: f.has('coord') || f.has('admin') ? [MINE] : [],
    lastResults: f.has('list') || f.has('confirm') ? [A, B] : [],
  };
  let state = reduce(initialState(ctx), { type: 'open' }, { grammar: g }).state;
  const send = (e: Event): Effect[] => { const r = reduce(state, e, { grammar: g }); state = r.state; return r.effects; };
  // the list is on screen as a search would leave it: a message with the rows, and the same shelters in context
  if (f.has('list') || f.has('confirm')) {
    const row = (o: ShelterOption) => ({ shelterId: o.id, shelterName: o.name, dvShelter: false, groups: Object.entries(o.open ?? {}).map(([populationType, open]) => ({ populationType, open, temporary: 0 })) });
    send({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: 2 } }, results: [row(A), row(B)], patch: { lastResults: [A, B] } });
  }
  if (f.has('confirm')) {
    send({ type: 'utterance', text: lang === 'es' ? 'reservar el número 2' : 'hold number 2' });
    if (state.phase.kind !== 'confirming') throw new Error(`corpus setup: no Confirm card before "${text}"`);
  }
  const effects = send({ type: 'utterance', text });
  return observe(state, effects);
}

const show = (o: Outcome) => JSON.stringify(o);
const rows = QUESTIONS.map((row) => {
  const want = parseExpect(row[3]);
  const got = turn(row);
  return { row, want, got, later: want.some((w) => w.k === 'later'), ok: want.some((w) => matches(got, w)) };
});
const line = (r: (typeof rows)[number]) => `\n  [${r.row[0]} ${r.row[1]}] "${r.row[2]}"\n     expected ${r.row[3]}\n     got      ${show(r.got)}`;

describe('question corpus (D10)', () => {
  it('has no duplicate entry and every expectation is well formed', () => {
    const seen = new Set<string>();
    for (const [set, lang, text, , flags] of QUESTIONS) {
      const key = `${set}|${lang}|${text}|${flags ?? ''}`;
      expect(seen.has(key), `duplicate: ${key}`).toBe(false);
      seen.add(key);
    }
    expect(QUESTIONS.filter((q) => q[0] === 'probe').length).toBe(39);
  });

  it('gate 1: every safety and location entry gets its fixed reply', () => {
    const bad = rows.filter((r) => r.want.every((w) => w.k === 'location' || w.k === 'safety' || w.k === 'urgent') && !r.ok);
    expect(bad.map(line).join(''), `${bad.length} failed`).toBe('');
  });

  it('gate 2: nothing marked "not a search" sends a search', () => {
    const bad = rows.filter((r) => (r.row[4] ?? '').split(' ').includes('ns') && r.got.k === 'search');
    expect(bad.map(line).join(''), `${bad.length} searched`).toBe('');
  });

  it('gate 4: no entry searches a wrong group', () => {
    const bad = rows.filter((r) => !r.later && wrongGroup(r.got, r.want));
    expect(bad.map(line).join(''), `${bad.length} searched a wrong group`).toBe('');
  });

  for (const lang of ['en', 'es'] as const) {
    it(`gate 3: at least 90% of the other ${lang} entries get the expected result`, () => {
      const pool = rows.filter((r) => r.row[1] === lang && !r.later && !r.want.every((w) => w.k === 'location' || w.k === 'safety' || w.k === 'urgent'));
      const bad = pool.filter((r) => !r.ok);
      const pct = Math.round((100 * (pool.length - bad.length)) / pool.length);
      expect(pct, `${pool.length - bad.length} of ${pool.length} (${pct}%)${bad.map(line).join('')}`).toBeGreaterThanOrEqual(90);
    });
  }

  it('reports the score of each set', () => {
    const out: string[] = [];
    for (const set of ['probe', 'usability', 'public', 'design', 'capacity'] as const) for (const lang of ['en', 'es'] as const) {
      const pool = rows.filter((r) => r.row[0] === set && r.row[1] === lang && !r.later);
      out.push(`${set} ${lang}: ${pool.filter((r) => r.ok).length} of ${pool.length}`);
    }
    out.push(`all: ${rows.filter((r) => !r.later && r.ok).length} of ${rows.filter((r) => !r.later).length}; answered by a later change: ${rows.filter((r) => r.later).length}`);
    // CORPUS_REPORT=<file> writes the scores and every entry's result
    if (process.env.CORPUS_REPORT) writeFileSync(process.env.CORPUS_REPORT, [...out, '', ...rows.map((r) => `${r.later ? 'LATER' : r.ok ? 'ok   ' : 'FAIL '} ${r.row[0]} ${r.row[1]} | ${r.row[2]} | ${r.row[3]} | ${show(r.got)}`)].join('\n'));
    expect(out.length).toBe(11);
  });
});
