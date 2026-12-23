import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { searchBody } from '../actions/actions';
import { initialState, reduce } from './reducer';
import type { Context, DialogueState, Effect, Message, Note, Slots } from './types';

/** chat-natural-questions D7 and tasks 6.2 to 6.5: what a question search says back, and what never leaves the device. */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake', 'Pitt', 'Person'] });
const POPS = ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'YOUTH_18_24', 'YOUTH_UNDER_18'];
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true,
  lastResults: [], myHolds: [], myShelters: [], snapshots: {}, counties: ['Wake', 'Pitt', 'Person'], populations: POPS, ...patch,
} as Context);
const row = (id: string, groups: Array<[string, number]>) => ({ shelterId: id, shelterName: `Shelter ${id}`, dvShelter: false, county: 'Wake', groups: groups.map(([populationType, open]) => ({ populationType, open, temporary: 0 })) });

function ask(text: string, rows: unknown[] = [row('a', [['SINGLE_ADULT', 3]])], total?: number, c: Context = ctx()) {
  let state: DialogueState = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
  const first = reduce(state, { type: 'utterance', text }, { grammar: g });
  state = first.state;
  const run = first.effects.find((e): e is Extract<Effect, { type: 'execute' }> => e.type === 'execute');
  if (!run) return { state, effects: first.effects, slots: undefined, reply: state.messages[state.messages.length - 1] };
  const done = reduce(state, { type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: total ?? rows.length } }, results: rows }, { grammar: g });
  return { state: done.state, effects: [...first.effects, ...done.effects], slots: run.slots as Slots, reply: done.state.messages[done.state.messages.length - 1] };
}
const kinds = (m: Message) => [...(m.before ?? []).map((n) => n.kind), '|', ...(m.after ?? []).map((n) => (n.kind === 'text' ? n.text.key : n.kind))];
const note = <K extends Note['kind']>(m: Message, kind: K) => (m.before ?? []).find((n): n is Extract<Note, { kind: K }> => n.kind === kind);

describe('reply shape (D7)', () => {
  it('the question from the field report: beds for men', () => {
    const { reply, slots } = ask('What beds are available for men?');
    expect(searchBody(slots!)).toEqual({ populationType: 'SINGLE_ADULT' });
    expect(note(reply, 'used')).toEqual({ kind: 'used', populations: ['SINGLE_ADULT'], features: [] });
    expect(kinds(reply)).toEqual(['used', '|', 'chat.reply.genderNote']);
    expect(reply.text).toEqual({ key: 'chat.result.search', values: { n: 1 } });
  });

  it('women search both groups from every phrasing; "women only" does not (6.3)', () => {
    for (const text of ['beds for a woman', 'any beds for women tonight', 'is anyone taking women', 'camas para mujeres', 'necesito un lugar para una mujer', 'somewhere for a lady to sleep']) {
      const { slots } = ask(text);
      expect(searchBody(slots!), text).toEqual({ populationType: 'WOMEN_ONLY', alsoPopulationTypes: ['SINGLE_ADULT'] });
    }
    for (const text of ['women only beds', 'camas solo para mujeres']) expect(searchBody(ask(text).slots!), text).toEqual({ populationType: 'WOMEN_ONLY' });
  });

  it('order: what was searched, unused words, then the count; the note comes last', () => {
    const { reply, effects } = ask('Beds for a man near the VA Hospital, ground level');
    expect(kinds(reply)).toEqual(['used', 'unused', '|', 'chat.reply.genderNote']);
    expect(note(reply, 'unused')!.words).toEqual(['near the VA Hospital', 'ground level']);
    expect(effects).toContainEqual({ type: 'metric', intent: 'search_beds', outcome: 'partial' });
  });

  it('"how many" leads with totals per group, from the returned rows only; "at least" when the server found more', () => {
    const rows = [row('a', [['WOMEN_ONLY', 2], ['SINGLE_ADULT', 4]]), row('b', [['WOMEN_ONLY', 1]]), row('c', [['SINGLE_ADULT', 0]])];
    const all = ask('how many beds are open for women', rows);
    expect((all.reply.before ?? []).filter((n) => n.kind === 'total')).toEqual([
      { kind: 'total', population: 'WOMEN_ONLY', n: 3, atLeast: false }, { kind: 'total', population: 'SINGLE_ADULT', n: 4, atLeast: false },
    ]);
    const more = ask('how many beds are open for women', rows, 40);
    expect((more.reply.before ?? []).filter((n) => n.kind === 'total').every((n) => n.kind === 'total' && n.atLeast)).toBe(true);
    expect(ask('any beds for women', rows).reply.before!.some((n) => n.kind === 'total')).toBe(false);
  });

  it('no result: no totals and no notes about shelters, and nothing says rows were hidden', () => {
    const { reply } = ask('how many beds for a man with a dog in Pitt', []);
    expect(kinds(reply)).toEqual(['used', '|']);
    expect(note(reply, 'used')).toEqual({ kind: 'used', populations: ['SINGLE_ADULT'], county: 'Pitt', features: ['petsAllowed'] });
    expect(JSON.stringify(reply)).not.toMatch(/hidden|filtered|not shown|dv/i);
  });

  it("the speaker's own child: family search with the note about ages", () => {
    const { reply, slots } = ask('Will they take my 16-year-old son?', [row('a', [['FAMILY_WITH_CHILDREN', 1]])]);
    expect(searchBody(slots!)).toEqual({ populationType: 'FAMILY_WITH_CHILDREN' });
    expect(kinds(reply)).toEqual(['used', '|', 'chat.reply.childAgeNote']);
  });

  it('a topic chat holds nothing on, beside a bed question: its sentence comes before the count', () => {
    const { reply } = ask("he can't climb to a top bunk, what's open for a man");
    expect(reply.before!.map((n) => (n.kind === 'text' ? n.text.key : n.kind))).toEqual(['used', 'chat.topic.bunk']);
  });

  it('a search from a button says what was searched, and nothing else', () => {
    let state = reduce(initialState(ctx()), { type: 'open' }, { grammar: g }).state;
    state = reduce(state, { type: 'chip', chip: { kind: 'search', drop: 'county', slots: { population: 'FAMILY_WITH_CHILDREN' }, text: { key: 'chat.chip.allCounties' } } }, { grammar: g }).state;
    const done = reduce(state, { type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: 1 } }, results: [row('a', [['FAMILY_WITH_CHILDREN', 1]])] }, { grammar: g });
    const reply = done.state.messages[done.state.messages.length - 1];
    expect(reply.before).toEqual([{ kind: 'used', populations: ['FAMILY_WITH_CHILDREN'], features: [] }]);
    expect(reply.after).toBeUndefined();
  });
});

describe('clarifying questions (6.2)', () => {
  it.each([
    ['shelter for a teenager in Wake', 'chat.question.youth', ['YOUTH_UNDER_18', 'YOUTH_18_24']],
    ['bed for a pregnant woman', 'chat.question.pregnant', ['WOMEN_ONLY', 'FAMILY_WITH_CHILDREN']],
    ['a couple needs a place to stay', 'chat.question.couple', ['SINGLE_ADULT']],
    ['beds for men and families', 'chat.question.group', ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN']],
  ])('%s', (text, key, options) => {
    const { state, reply, effects } = ask(text);
    expect(reply.text).toEqual({ key });
    expect(effects.some((e) => e.type === 'execute')).toBe(false);
    const offered = (reply.chips ?? []).filter((c) => c.kind === 'slot').map((c) => (c.kind === 'slot' ? c.value : ''));
    expect([...offered].sort()).toEqual([...options].sort());
    // the answer searches, and keeps the county that was typed
    const chip = reply.chips!.find((c) => c.kind === 'slot')!;
    const next = reduce(state, { type: 'chip', chip }, { grammar: g });
    const run = next.effects.find((e) => e.type === 'execute');
    expect(run, text).toBeDefined();
    if (text.includes('Wake')) expect((run as { slots: Slots }).slots.county).toBe('Wake');
  });

  it('negation asks who the bed is for, with every group offered', () => {
    const { reply, effects } = ask('beds but not for families');
    expect(reply.text).toEqual({ key: 'chat.question.negation' });
    expect(effects.some((e) => e.type === 'execute')).toBe(false);
    expect((reply.chips ?? []).filter((c) => c.kind === 'slot').length).toBeGreaterThan(2);
  });
});

describe('typed words never leave the device (6.5, D8)', () => {
  const TYPED = ['Beds for a man near the VA Hospital, ground level', 'any beds for a woman by Zebulon Baptist church', 'camas para un hombre cerca de la clínica Esperanza', 'how many beds for veterans around Glenwood Avenue',
    "he can't climb to a top bunk, what's open for a man near Capital Blvd", 'beds for a teenager near Southeast Raleigh High'];
  const SECRET = /hospital|ground level|zebulon|baptist|clinica|clínica|esperanza|glenwood|capital blvd|southeast|raleigh high/i;
  it('not in the search request, the counter, or any link', () => {
    for (const text of TYPED) {
      const { state, effects, slots } = ask(text);
      if (slots) expect(JSON.stringify(searchBody(slots)), text).not.toMatch(SECRET);
      for (const e of effects) if (e.type !== 'execute') expect(JSON.stringify(e), text).not.toMatch(SECRET);
      for (const m of state.messages.filter((x) => x.from === 'bot')) {
        expect(m.openInForm ?? '', text).not.toMatch(SECRET);
        for (const c of m.chips ?? []) if ('url' in c) expect(c.url, text).not.toMatch(SECRET);
      }
    }
  });
  it('the only place they appear is the "could not use" line, word for word', () => {
    const { reply } = ask('any beds for a woman by Zebulon Baptist church');
    expect(note(reply, 'unused')!.words.join(' ')).toContain('Zebulon Baptist church');
    const rest = JSON.stringify({ ...reply, before: (reply.before ?? []).filter((n) => n.kind !== 'unused') });
    expect(rest).not.toMatch(/zebulon/i);
  });
});
