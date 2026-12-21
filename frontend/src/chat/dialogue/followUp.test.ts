import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { CATALOGUE } from '../parser/catalogue';
import { expandTemplate } from '../parser/corpus';
import { initialState, reduce } from './reducer';
import { readChange, readPosition } from '../understand/followup';
import { isLocationQuestion } from '../understand/safety';
import type { Context, DialogueState, Effect, Event, ShelterOption } from './types';

/** chat-natural-questions D13, tasks 5a.4 and 5a.5. */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake', 'Person'] });
const OAK: ShelterOption = { id: 's1', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 4, FAMILY_WITH_CHILDREN: 1 } };
const NEW: ShelterOption = { id: 's2', name: 'New Start', dvShelter: false, open: { FAMILY_WITH_CHILDREN: 3 } };
const PINE: ShelterOption = { id: 's3', name: 'Pine Lodge', dvShelter: false, open: { SINGLE_ADULT: 2 } };
const HARBOR: ShelterOption = { id: 'dv1', name: 'Harbor House', dvShelter: true, open: { DV_SURVIVOR: 3 } };
const row = (o: ShelterOption) => ({ shelterId: o.id, shelterName: o.name, dvShelter: !!o.dvShelter, groups: Object.entries(o.open ?? {}).map(([populationType, open]) => ({ populationType, open, temporary: 0 })) });
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake', 'Person'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'DV_SURVIVOR'], ...patch,
} as Context);

function chat(c: Context, list: ShelterOption[] | null, ...lines: string[]) {
  let state: DialogueState = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
  const all: Effect[] = [];
  let effects: Effect[] = [];
  const send = (e: Event) => { const r = reduce(state, e, { grammar: g }); state = r.state; effects = r.effects; all.push(...r.effects); };
  if (list) send({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: list.length } }, results: list.map(row), patch: { lastResults: list } });
  all.length = 0;
  for (const text of lines) send({ type: 'utterance', text });
  const bots = state.messages.filter((m) => m.from === 'bot');
  return { state, effects, all, last: bots[bots.length - 1], send, get: () => ({ state, effects }) };
}
const key = (m: { text: unknown }) => (typeof m.text === 'string' ? m.text : (m.text as { key: string }).key);

describe('reading a position', () => {
  it.each([
    ['number 2', 2, false], ['#3', 3, false], ['2', 2, false], ['the second one', 2, false], ['first', 1, false], ['the 3rd option', 3, false], ['number two please', 2, false],
    ['número 2', 2, false], ['el segundo', 2, false], ['la primera', 1, false], ['numero dos', 2, false],
    ['what about number 2', 2, true], ['tell me about the second one', 2, true], ['show me the first one', 1, true], ['and the third', 3, true],
    ['how many beds does the first one have', 1, true], ['how many beds at number 3', 3, true], ['how many beds does number 2 have left', 2, true],
    ['¿cuántas camas tiene el primero?', 1, true], ['y el segundo', 2, true], ['muéstrame el número 3', 3, true],
  ])('%s', (text, n, ask) => {
    expect(readPosition(text as string)).toEqual({ n, ask });
  });

  it('other sentences are not positions', () => {
    for (const text of ['hold number 2', 'release the first one', '2 people checked in', 'beds for 2 people', 'number of beds', 'the first night', 'second chance program', 'one', 'a',
      'first come first served', 'how many beds are open', 'where is the first one', '0', 'number 0', 'the first one is full', 'is number 2 a dv shelter']) {
      expect(readPosition(text), text).toBeNull();
    }
  });

  it('"where is the first one" is a location question, which is checked first', () => {
    for (const text of ['where is the first one', 'address of number 2', 'how do i get to the second one', 'dónde está el primero', 'what county is number 2 in']) {
      expect(isLocationQuestion(text), text).toBe(true);
      const { last, all } = chat(ctx(), [OAK, NEW], text);
      expect(last.reply, text).toBe('location');
      expect(last.results, text).toBeUndefined();
      expect(all.some((e) => e.type === 'execute'), text).toBe(false);
    }
  });

  it('no sample of any template is read as a bare position', () => {
    const wrong: string[] = [];
    for (const def of CATALOGUE) for (const s of expandTemplate(g, def, 120, 5)) if (readPosition(s.sentence)) wrong.push(`${def.intent}: ${s.sentence}`);
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 30_000); // a sweep over every template: seconds of CPU, more on a busy runner
});

describe('a position on the list', () => {
  it('shows that shelter again, with its number and its groups, and sends nothing', () => {
    for (const text of ['number 2', 'the second one', 'how many beds does the second one have', 'número 2']) {
      const { last, all, state } = chat(ctx(), [OAK, NEW, PINE], text);
      expect(last.reply, text).toBe('follow');
      expect(key(last)).toBe('chat.follow.search');
      expect(last.results).toEqual([row(NEW)]);
      expect([last.list, last.first]).toEqual(['search', 2]);
      expect(all).toEqual([{ type: 'metric', intent: 'help', outcome: 'matched' }]);
      expect(state.phase.kind).toBe('result');
      expect(JSON.stringify(last.text)).not.toContain('New Start');
    }
  });

  it('past the end: says how long the list is', () => {
    const { last, all } = chat(ctx(), [OAK, NEW, PINE], 'number 7');
    expect(last.text).toEqual({ key: 'chat.follow.pastEnd.search', values: { n: 3 } });
    expect(last.results).toBeUndefined();
    expect(all.some((e) => e.type === 'execute')).toBe(false);
  });

  it('no list, or an empty one: offers to search first', () => {
    for (const list of [null, []] as Array<ShelterOption[] | null>) {
      const { last } = chat(ctx(), list, 'number 2');
      expect(key(last)).toBe('chat.follow.noList');
      expect(last.chips![0].kind).toBe('searchFirst');
    }
  });

  it('when the newest list is holds, the number means a hold', () => {
    const holds = [{ id: 'h1', shelterId: 's1', shelterName: 'Oak Commons', populationType: 'SINGLE_ADULT', expiresAt: '2026-12-21T02:00:00Z' }, { id: 'h2', shelterId: 's3', shelterName: 'Pine Lodge', populationType: 'SINGLE_ADULT', expiresAt: '2026-12-21T03:00:00Z' }];
    const c = chat(ctx(), [OAK, NEW]);
    c.send({ type: 'executed', intent: 'my_holds', summary: { key: 'chat.result.holds', values: { n: 2 } }, results: holds, patch: { myHolds: holds } });
    c.send({ type: 'utterance', text: 'number 2' });
    const { state } = c.get();
    const last = state.messages[state.messages.length - 1];
    expect(key(last)).toBe('chat.follow.holds');
    expect(last.results).toEqual([holds[1]]);
    expect(last.list).toBe('holds');
  });

  it('a card shown again is not a list: the next number still counts on the search', () => {
    const { last } = chat(ctx(), [OAK, NEW, PINE], 'number 3', 'number 2');
    expect(last.results).toEqual([row(NEW)]);
  });

  it('while a question is open, the question and its buttons stay', () => {
    const { last, state } = chat(ctx(), [OAK, NEW], 'hold the first one', 'what about number 2');
    expect(state.phase.kind).toBe('fillingSlot');
    expect(last.results).toEqual([row(NEW)]);
    expect(last.chips!.some((c) => c.kind === 'slot')).toBe(true);
  });

  it('a shelter question answered with a number is still the answer, not a follow-up', () => {
    for (const text of ['number 2', '2', 'the second one', 'el segundo']) {
      const { state } = chat(ctx(), [OAK, NEW], 'hold a bed', text);
      expect(state.phase, text).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { shelterId: 's2' } });
    }
  });

  it('a DV shelter on the list of a user with access: the same card, and no place in the reply', () => {
    const { last, all } = chat(ctx({ dvAccess: true }), [OAK, HARBOR], 'number 2');
    expect(last.results).toEqual([row(HARBOR)]);
    expect(JSON.stringify(last.text)).not.toContain('Harbor');
    expect(all.some((e) => e.type === 'execute')).toBe(false);
  });
});

describe('changing the choice at a hold\'s Confirm card', () => {
  it.each([
    ['actually make it the first one', 'the first one'], ['make it number 2', 'number 2'], ['no, the second one instead', 'the second one'], ['for a family instead', 'family'],
    ['change it to Pine Lodge', 'pine lodge'], ['mejor el primero', 'el primero'], ['cámbialo a la segunda', 'la segunda'], ['para una familia en su lugar', 'familia'],
  ])('%s', (text, rest) => {
    expect(readChange(text)).toBe(rest);
  });

  it('plain sentences carry no change wording', () => {
    for (const text of ['hold number 2', 'yes', 'number 2', 'Pine Lodge', 'how many beds does the first one have', 'beds for a family']) expect(readChange(text), text).toBeNull();
  });

  it('a position replaces the shelter; only the new choice can be confirmed', () => {
    const c = chat(ctx(), [OAK, NEW, PINE], 'hold number 2', 'actually make it the third one');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { shelterId: 's3', population: 'SINGLE_ADULT' } });
    expect(c.last.reply).toBe('change');
    expect(c.last.card!.lines[0]).toEqual({ key: 'chat.recap.hold', values: { shelter: 'Pine Lodge' } });
    expect(c.all.some((e) => e.type === 'execute')).toBe(false);
    c.send({ type: 'utterance', text: 'yes' });
    expect(c.get().effects).toEqual([{ type: 'execute', intent: 'place_hold', slots: expect.objectContaining({ shelterId: 's3', population: 'SINGLE_ADULT' }) }]);
  });

  it('the group carries over when the new shelter lists it, and is asked when there is a choice', () => {
    const kept = chat(ctx(), [OAK, NEW], 'hold number 2', 'make it the first one');
    expect(kept.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1', population: 'FAMILY_WITH_CHILDREN' } });
    const VETS: ShelterOption = { id: 's4', name: 'Vets Place', dvShelter: false, open: { VETERAN: 2 } };
    const asked = chat(ctx(), [OAK, VETS], 'hold number 2', 'make it the first one');
    expect(asked.state.phase).toMatchObject({ kind: 'fillingSlot', intent: 'place_hold', slot: 'population', slots: { shelterId: 's1' } });
  });

  it('a group replaces the group at the same shelter', () => {
    const c = chat(ctx(), [OAK, NEW], 'hold the first one', 'single adults', 'for a family instead');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1', population: 'FAMILY_WITH_CHILDREN' } });
    expect(c.last.reply).toBe('change');
  });

  it('a shelter name replaces the shelter, with or without change wording', () => {
    for (const text of ['Pine Lodge', 'change it to Pine Lodge', 'pine lodge instead']) {
      const c = chat(ctx(), [OAK, NEW, PINE], 'hold number 2', text);
      expect(c.state.phase, text).toMatchObject({ kind: 'confirming', slots: { shelterId: 's3' } });
    }
  });

  it('a number past the end changes nothing: the card stays and says how long the list is', () => {
    const c = chat(ctx(), [OAK, NEW], 'hold number 2', 'make it number 9');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's2' } });
    expect(key(c.last)).toBe('chat.follow.pastEnd.search');
    expect(c.last.card).toBeDefined();
  });

  it('a question about an entry at the card shows it and leaves the choice alone', () => {
    const c = chat(ctx(), [OAK, NEW], 'hold number 2', 'how many beds does the first one have');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's2' } });
    expect(c.last.results).toEqual([row(OAK)]);
    expect(c.last.chips!.some((x) => x.kind === 'confirm')).toBe(true);
  });

  it('DV: changing to a DV shelter by number, name or wording ends at the screening reply, and nothing can be confirmed', () => {
    for (const text of ['make it number 2', 'number 2', 'Harbor House', 'actually make it Harbor House', 'change it to harbor house', 'mejor el segundo', 'the second one instead']) {
      const c = chat(ctx({ dvAccess: true }), [OAK, HARBOR], 'hold the first one', 'single adults', text);
      expect(key(c.last), text).toBe('chat.dv.referralRequired');
      expect(c.state.phase.kind, text).toBe('idle');
      c.send({ type: 'utterance', text: 'yes' });
      c.send({ type: 'chip', chip: { kind: 'confirm', text: { key: 'chat.chip.confirm' } } });
      expect(c.all.some((e) => e.type === 'execute' && e.intent === 'place_hold'), text).toBe(false);
    }
  });

  it('DV: without access, a protected name and a made-up one get the same reply at the card', () => {
    const run = (name: string, text: string) => {
      const c = chat(ctx(), [OAK, NEW], 'hold number 2', text.replace('N', name));
      return JSON.stringify({ phase: c.state.phase, last: c.last, all: c.all }).split(name).join('N');
    };
    for (const text of ['N', 'make it N', 'actually make it N', 'change it to N', 'N instead', 'mejor N']) {
      expect(run('Harbor House', text), text).toBe(run('Walnut House', text));
    }
  });
});

describe('text typed at a hold\'s Confirm card (independent review, 5a.7)', () => {
  const at = (...lines: string[]) => chat(ctx(), [OAK, NEW, PINE], 'hold number 3', ...lines);
  const shelterOf = (s: DialogueState) => (s.phase as { slots?: { shelterId?: string } }).slots?.shelterId;

  it('a word, a part of a name or a question that mentions a shelter does not replace the choice', () => {
    expect(shelterOf(at().state)).toBe('s3');
    for (const text of ['oak', 'commons', 'new', 'start', 'does Oak Commons take pets', 'is oak commons full', 'not oak commons', 'what about new start beds']) {
      const c = at(text);
      expect(['s3', undefined], text).toContain(shelterOf(c.state));
      // a question may run a search; it never places a hold
      expect(c.all.some((e) => e.type === 'execute' && e.intent === 'place_hold'), text).toBe(false);
    }
  });

  it('the whole name, or change wording with the name or a part of it, does', () => {
    expect(shelterOf(at('New Start').state)).toBe('s2');
    expect(shelterOf(at('the new start').state)).toBe('s2');
    expect(shelterOf(at('change it to New Start').state)).toBe('s2');
    expect(shelterOf(at('actually commons').state)).toBe('s1');
    expect(at('New Start').all.some((e) => e.type === 'execute')).toBe(false);
  });

  it('change wording around a question about a shelter changes nothing', () => {
    expect(['s3', undefined]).toContain(shelterOf(at('actually does oak commons take pets').state));
  });

  it('a new group keeps the shelter on the card, even when a newer list has a shelter with a longer name', () => {
    const c = chat(ctx(), [OAK], 'hold the first one', 'single adults');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1' } });
    const ANNEX: ShelterOption = { id: 's9', name: 'Oak Commons Annex', dvShelter: false, open: { FAMILY_WITH_CHILDREN: 2 } };
    const later: DialogueState = { ...c.state, ctx: { ...c.state.ctx, lastResults: [ANNEX] } };
    const r = reduce(later, { type: 'utterance', text: 'for a family instead' }, { grammar: g });
    expect(shelterOf(r.state)).toBe('s1');
    expect(r.effects.some((e) => e.type === 'execute')).toBe(false);
  });

  it('a group the shelter does not list: chat says so and the card stays as it was', () => {
    const c = chat(ctx(), [OAK], 'hold the first one', 'single adults');
    const before = c.state.phase;
    const r = reduce(c.state, { type: 'utterance', text: 'make it for a veteran' }, { grammar: g });
    const last = r.state.messages[r.state.messages.length - 1];
    expect(last.text).toMatchObject({ key: 'chat.change.groupNotHere', values: { population: 'VETERAN' } });
    expect(r.state.phase).toEqual(before);
    expect(r.effects.some((e) => e.type === 'execute')).toBe(false);
  });
});
