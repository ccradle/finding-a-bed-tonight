import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from './reducer';
import { toShelterOption, type BedSearchRow } from '../actions/actions';
import type { Context, DialogueState, Effect, Event, Message, ShelterOption } from './types';

/**
 * Rules questions and the surge question (shelter-facts-in-answers D4 to D8, tasks 6.2 to 6.7).
 * Everything is answered from the results already in the conversation.
 */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake', 'Person'] });
const deps = { grammar: g };
const POPS = ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'];

const FULL: ShelterOption = {
  id: 's1', name: 'Oak Commons', dvShelter: false, county: 'Wake', open: { SINGLE_ADULT: 4 }, ageSeconds: 600,
  rules: { petsAllowed: true, wheelchairAccessible: true, sobrietyRequired: true, idRequired: true, referralRequired: true, curfewTime: '21:00', maxStayDays: 90, intakeHours: '4 PM to 7 PM daily', documentationRequired: ['Photo ID', 'TB test'] },
};
const BARE: ShelterOption = {
  id: 's2', name: 'Pine Ridge Mission', dvShelter: false, county: 'Wake', open: { SINGLE_ADULT: 2 }, ageSeconds: 600,
  rules: { petsAllowed: false, wheelchairAccessible: false, sobrietyRequired: false, idRequired: false, referralRequired: false },
};
const NO_RULES: ShelterOption = { id: 's3', name: 'Maple House', dvShelter: false, county: 'Wake', open: { SINGLE_ADULT: 1 }, ageSeconds: 600, rules: null };
const DV: ShelterOption = { id: 'dv1', name: 'Harbor House', dvShelter: true, county: 'Person', open: { DV_SURVIVOR: 3 } };

const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true,
  lastResults: [FULL], myHolds: [], myShelters: [], snapshots: {}, counties: ['Wake', 'Person'], populations: POPS, ...patch,
} as Context);

function say(c: Context, lines: Array<string | Event>): { state: DialogueState; effects: Effect[]; last: Message; replies: Message[] } {
  let state = reduce(initialState(c), { type: 'open' }, deps).state;
  const effects: Effect[] = [];
  const before = state.messages.length;
  for (const line of lines) {
    const step = reduce(state, typeof line === 'string' ? { type: 'utterance', text: line } : line, deps);
    state = step.state;
    effects.push(...step.effects);
  }
  const replies = state.messages.slice(before).filter((m) => m.from === 'bot');
  return { state, effects, last: replies[replies.length - 1], replies };
}
const key = (m: Message) => (typeof m.text === 'string' ? m.text : m.text.key);
const values = (m: Message) => (typeof m.text === 'string' ? {} : m.text.values ?? {});

describe('rules questions: the answer says what is stored', () => {
  const stored: Array<[string, string, Record<string, unknown>]> = [
    ['do they accept pets at this shelter?', 'chat.rules.pets.yes', {}],
    ['is it wheelchair accessible', 'chat.rules.wheelchair.yes', {}],
    ['do they need ID', 'chat.rules.id.yes', {}],
    ['do you have to be sober', 'chat.rules.sobriety.yes', {}],
    ['do I need a referral', 'chat.rules.referral.yes', {}],
    ['what time must they be back', 'chat.rules.curfew.set', { time: '9:00 PM' }],
    ['how long can I stay', 'chat.rules.maxStay.set', { days: 90 }],
    ['what time can they arrive', 'chat.rules.intake.set', { text: '“4 PM to 7 PM daily”' }],
    ['what documents do I need', 'chat.rules.papers.set', { text: '“Photo ID, TB test”' }],
  ];
  it.each(stored)('%s', (text, expected, extra) => {
    const { last } = say(ctx(), [text]);
    expect(key(last)).toBe(expected);
    expect(values(last)).toMatchObject({ shelter: 'Oak Commons', ...extra });
    expect(last.after).toEqual([{ kind: 'text', text: { key: 'chat.rules.check', values: undefined } }]);
    expect(last.reply).toBe('rules');
  });

  const notListed: Array<[string, string]> = [
    ['do they accept pets', 'chat.rules.pets.no'], ['is it wheelchair accessible', 'chat.rules.wheelchair.no'], ['do they need ID', 'chat.rules.id.no'],
    ['do you have to be sober', 'chat.rules.sobriety.no'], ['do I need a referral', 'chat.rules.referral.no'], ['is there a curfew', 'chat.rules.curfew.none'],
    ['how long can I stay', 'chat.rules.maxStay.none'], ['when is check in time', 'chat.rules.intake.none'], ['what documents do I need', 'chat.rules.papers.none'],
  ];
  it.each(notListed)('a "no" or an empty field is "not listed": %s', (text, expected) => {
    for (const shelter of [BARE, NO_RULES]) expect(key(say(ctx({ lastResults: [shelter] }), [text]).last), shelter.name).toBe(expected);
  });
  it('the "not listed" wording never says a rule does not apply', () => {
    for (const lang of [en, es] as Array<Record<string, string>>) {
      for (const k of Object.keys(lang).filter((x) => /^chat\.rules\..*\.(no|none)$/.test(x))) {
        expect(lang[k], k).toMatch(/not listed|is listed|are listed|no figura/i);
        expect(lang[k], k).not.toMatch(/not required|not needed|no id needed|no se requiere|no hace falta/i);
      }
    }
  });
  it('curfew is not given in place of intake hours', () => {
    const onlyCurfew = { ...BARE, rules: { ...BARE.rules, curfewTime: '22:00' } };
    const { last } = say(ctx({ lastResults: [onlyCurfew] }), ['when is check in time']);
    expect(key(last)).toBe('chat.rules.intake.none');
    expect(JSON.stringify(last)).not.toMatch(/22:00|10:00/);
  });
  it('ID with no other papers stored is said as that', () => {
    const idOnly = { ...BARE, rules: { ...BARE.rules, idRequired: true } };
    expect(key(say(ctx({ lastResults: [idOnly] }), ['what should I bring']).last)).toBe('chat.rules.papers.idOnly');
  });
});

describe('rules questions: which shelter', () => {
  const three = ctx({ lastResults: [FULL, BARE, NO_RULES] });
  it('by position', () => {
    const { last } = say(three, ["what's the curfew at the second one"]);
    expect(key(last)).toBe('chat.rules.curfew.none');
    expect(values(last).shelter).toBe('Pine Ridge Mission');
    expect(values(say(three, ['does the first one take dogs']).last).shelter).toBe('Oak Commons');
  });
  it('a position past the end of the list says how long the list is', () => {
    expect(key(say(three, ["what's the curfew at the ninth one"]).last)).toBe('chat.follow.pastEnd.search');
  });
  it('by a listed name, whole or in part', () => {
    expect(values(say(three, ['does Pine Ridge Mission allow pets']).last).shelter).toBe('Pine Ridge Mission');
    expect(values(say(three, ['is there a curfew at oak commons?']).last)).toMatchObject({ shelter: 'Oak Commons', time: '9:00 PM' });
    expect(values(say(three, ['does maple allow pets']).last).shelter).toBe('Maple House');
  });
  it('several shelters and none named: chat asks which, and answers the one chosen', () => {
    const asked = say(three, ['how long can I stay']);
    expect(key(asked.last)).toBe('chat.rules.which');
    expect(asked.last.chips?.filter((c) => c.kind === 'rule').map((c) => (c.kind === 'rule' ? c.shelterId : ''))).toEqual(['s1', 's2', 's3']);
    const chip = asked.last.chips!.find((c) => c.kind === 'rule' && c.shelterId === 's1')!;
    const picked = say(three, ['how long can I stay', { type: 'chip', chip }]);
    expect(key(picked.last)).toBe('chat.rules.maxStay.set');
    for (const answer of ['2', 'the second one', 'pine ridge mission']) {
      const typed = say(three, ['how long can I stay', answer]);
      expect(key(typed.last), answer).toBe('chat.rules.maxStay.none');
      expect(values(typed.last).shelter, answer).toBe('Pine Ridge Mission');
    }
  });
  it('"which shelter" is open for one message only', () => {
    const { last } = say(three, ['how long can I stay', 'thanks', '2']);
    expect(key(last)).not.toMatch(/^chat\.rules\./);
  });
  it('no list: rules differ by shelter, search first', () => {
    const { last, effects } = say(ctx({ lastResults: [] }), ['Do shelters have curfews?']);
    expect(key(last)).toBe('chat.rules.noList');
    expect(last.chips?.[0].kind).toBe('searchFirst');
    expect(effects.every((e) => e.type === 'metric')).toBe(true);
  });
  it('at a hold that is open, the question is about that shelter, and the card stays', () => {
    const hold = say(three, [{ type: 'chip', chip: { kind: 'hold', shelter: BARE, text: { key: 'chat.card.hold' } } }, { type: 'chip', chip: { kind: 'slot', slot: 'population', value: 'SINGLE_ADULT', text: { key: 'x' } } }]);
    expect(hold.state.phase.kind).toBe('confirming');
    const asked = reduce(hold.state, { type: 'utterance', text: 'is there a curfew' }, deps);
    const last = asked.state.messages[asked.state.messages.length - 1];
    expect(values(last).shelter).toBe('Pine Ridge Mission');
    expect(asked.state.phase.kind).toBe('confirming');
    expect(last.card).toBeDefined();
  });
  it('a search is still a search', () => {
    for (const text of ['which of these take pets', 'any place that takes dogs']) {
      const { effects, replies } = say(three, [text]);
      expect(replies.some((m) => m.reply === 'rules'), text).toBe(false);
      expect(effects.some((e) => e.type === 'execute' && e.intent === 'search_beds'), text).toBe(true);
    }
  });
  it('Spanish', () => {
    const c = ctx({ locale: 'es', lastResults: [FULL, BARE] });
    expect(key(say(ctx({ locale: 'es' }), ['¿Se espera que las personas estén sobrias?']).last)).toBe('chat.rules.sobriety.yes');
    expect(key(say(ctx({ locale: 'es' }), ['¿Habrá recursos o adaptaciones para las mascotas?']).last)).toBe('chat.rules.pets.yes');
    expect(key(say(ctx({ locale: 'es' }), ['¿Qué pasa si tengo una discapacidad?']).last)).toBe('chat.rules.wheelchair.yes');
    expect(key(say(ctx({ locale: 'es' }), ['¿Qué debo traer conmigo?']).last)).toBe('chat.rules.papers.set');
    expect(values(say(c, ['¿el segundo acepta mascotas?']).last).shelter).toBe('Pine Ridge Mission');
    expect(key(say(c, ['¿cuánto tiempo puedo quedarme?']).last)).toBe('chat.rules.which');
  });
});

describe('public question set, rows 20, 22, 23, 35, 62, 64, 65, 71 (task 6.6)', () => {
  const one = ctx({ lastResults: [BARE] });
  const rows: Array<[number, string, string]> = [
    [20, 'Do they accept pets at this shelter?', 'chat.rules.pets.no'],
    [22, 'How long can I stay in a shelter program?', 'chat.rules.maxStay.none'],
    [23, 'Do shelters have curfews?', 'chat.rules.curfew.none'],
    [35, 'When is check in time for overnight shelter guests?', 'chat.rules.intake.none'],
    [62, '¿Se espera que las personas estén sobrias?', 'chat.rules.sobriety.no'],
    [64, '¿Habrá recursos o adaptaciones para las mascotas?', 'chat.rules.pets.no'],
    [65, '¿Qué pasa si tengo una discapacidad?', 'chat.rules.wheelchair.no'],
    [71, '¿Qué debo traer conmigo?', 'chat.rules.papers.none'],
  ];
  it.each(rows)('row %i: %s', (_n, text, expected) => {
    expect(key(say(one, [text]).last)).toBe(expected);
    expect(key(say(ctx({ lastResults: [FULL, BARE] }), [text]).last)).toBe('chat.rules.which');
    expect(key(say(ctx({ lastResults: [] }), [text]).last)).toBe('chat.rules.noList');
  });
  it('row 65: the reply says other access needs are not recorded', () => {
    for (const lang of [en, es] as Array<Record<string, string>>) {
      expect(lang['chat.rules.wheelchair.yes']).toMatch(/not recorded|No se registran/);
      expect(lang['chat.rules.wheelchair.no']).toMatch(/not recorded|No se registran/);
    }
  });
});

describe('rules questions send no request (task 6.7)', () => {
  const QUESTIONS = ['do they accept pets', 'is it wheelchair accessible', 'do they need ID', 'do you have to be sober', 'do I need a referral',
    'is there a curfew', 'how long can I stay', 'when is check in time', 'what documents do I need', "what's the curfew at the second one", 'does Harbor House allow pets'];
  it('the only effect is the turn counter, which carries no words', () => {
    for (const c of [ctx(), ctx({ lastResults: [] }), ctx({ lastResults: [FULL, BARE] }), ctx({ dvAccess: true, lastResults: [FULL, DV] })]) {
      for (const text of QUESTIONS) {
        const { effects } = say(c, [text]);
        expect(effects, text).toEqual([{ type: 'metric', intent: 'help', outcome: 'matched' }]);
      }
    }
  });
});

describe('text written by a shelter is shown as text, cut at 200 characters', () => {
  it('markup and template syntax stay characters', () => {
    const hostile = { ...FULL, rules: { ...FULL.rules, intakeHours: '<img src=x onerror=alert(1)> {shelter} ${x} chat.safety.reply', documentationRequired: ['chat.safety.reply'] } };
    const intake = say(ctx({ lastResults: [hostile] }), ['what time can they arrive']).last;
    expect(values(intake).text).toBe('“<img src=x onerror=alert(1)> {shelter} ${x} chat.safety.reply”');
    // in quotes, so the text layer never looks it up as a message key
    expect(String(values(say(ctx({ lastResults: [hostile] }), ['what documents do I need']).last).text).startsWith('“')).toBe(true);
  });
  it('long text is cut', () => {
    const long = { ...FULL, rules: { ...FULL.rules, intakeHours: 'x'.repeat(500) } };
    const shown = String(values(say(ctx({ lastResults: [long] }), ['what time can they arrive']).last).text);
    expect(shown.length).toBe(203);
    expect(shown.endsWith('…”')).toBe(true);
  });
});

describe('search rows become options: rules are kept only for a shelter marked as not DV', () => {
  const row = (patch: Partial<BedSearchRow>): BedSearchRow => ({
    shelterId: 's1', shelterName: 'Oak Commons', address: '', phone: '', availability: [], dataAgeSeconds: 600, dataFreshness: 'FRESH', distanceMiles: null,
    dvShelter: false, requiresVerificationCall: false, shelterType: 'EMERGENCY', county: 'Wake', groups: [], constraints: { petsAllowed: true, curfewTime: '21:00' }, ...patch,
  });
  it('keeps them for an open shelter, null when there is no rules row', () => {
    expect(toShelterOption(row({})).rules).toEqual({ petsAllowed: true, curfewTime: '21:00' });
    expect(toShelterOption(row({ constraints: undefined })).rules).toBeNull();
  });
  it('drops them for a DV-flagged row, and for a row with no flag', () => {
    expect('rules' in toShelterOption(row({ dvShelter: true }))).toBe(false);
    expect('rules' in toShelterOption(row({ dvShelter: undefined as unknown as boolean }))).toBe(false);
  });
  it('an unknown age is kept as unknown', () => {
    expect(toShelterOption(row({ dataAgeSeconds: undefined as unknown as null })).ageSeconds).toBeNull();
  });
});

describe('old counts on the Confirm card (task 6.1)', () => {
  const pick = { type: 'chip', chip: { kind: 'slot', slot: 'population', value: 'SINGLE_ADULT', text: { key: 'x' } } } as Event;
  const card = (shelter: ShelterOption, c = ctx({ lastResults: [shelter] })) =>
    say(c, [{ type: 'chip', chip: { kind: 'hold', shelter, text: { key: 'chat.card.hold' } } }, pick]);
  it('an old count adds its age and the advice; Confirm is still offered', () => {
    const { last, state } = card({ ...FULL, ageSeconds: 20 * 3600 });
    expect(last.card?.lines).toContainEqual({ key: 'data.age.advice.hours', values: { hours: 20 } });
    expect(state.phase.kind).toBe('confirming');
    expect(last.chips?.some((c) => c.kind === 'confirm')).toBe(true);
  });
  it('days past 48 hours, and its own words when the time is unknown', () => {
    expect(card({ ...FULL, ageSeconds: 3 * 86400 }).last.card?.lines).toContainEqual({ key: 'data.age.advice.days', values: { days: 3 } });
    expect(card({ ...FULL, ageSeconds: null }).last.card?.lines).toContainEqual({ key: 'data.age.advice.unknown', values: undefined });
  });
  it('a fresh count adds nothing', () => {
    expect(JSON.stringify(card(FULL).last.card)).not.toContain('data.age.advice');
  });
  it('the age is that of the card the hold was started from, even after a newer search', () => {
    const old = { ...FULL, ageSeconds: 20 * 3600 };
    expect(card(old, ctx({ lastResults: [BARE] })).last.card?.lines).toContainEqual({ key: 'data.age.advice.hours', values: { hours: 20 } });
  });
  it('a typed hold reads the age from the list', () => {
    const { last } = say(ctx({ lastResults: [{ ...FULL, ageSeconds: 9 * 3600 }] }), ['hold a bed at Oak Commons for a single adult']);
    expect(JSON.stringify(last.card ?? {})).toContain('data.age.advice.hours');
  });
});

describe('is a surge on? (D8)', () => {
  it('asks the server once, with no words in the request', () => {
    const { effects, replies } = say(ctx(), ['is tonight a White Flag night?']);
    expect(effects).toEqual([{ type: 'metric', intent: 'help', outcome: 'matched' }, { type: 'checkSurge' }]);
    expect(replies).toEqual([]);
  });
  it('on: since when, the planned end, and the reason as text in quotes', () => {
    const on = say(ctx(), ['is tonight a White Flag night?', { type: 'surgeNow', surge: { reason: 'White Flag <b>cold</b>', activatedAt: '2026-12-22T22:10:00Z', scheduledEnd: '2026-12-23T13:00:00Z' } }]).last;
    expect(key(on)).toBe('chat.whiteFlag.onUntil');
    expect(String(values(on).since)).toMatch(/Dec 22/);
    expect(on.after).toEqual([{ kind: 'text', text: { key: 'chat.whiteFlag.reason', values: { reason: '“White Flag <b>cold</b>”' } } }]);
    expect(key(say(ctx(), ['is a surge on', { type: 'surgeNow', surge: { reason: '', activatedAt: '2026-12-22T22:10:00Z' } }]).last)).toBe('chat.whiteFlag.on');
  });
  it('off: none is switched on here, which does not say which shelters are open', () => {
    const off = say(ctx(), ['is code blue in effect', { type: 'surgeNow', surge: null }]).last;
    expect(key(off)).toBe('chat.whiteFlag.off');
    for (const lang of [en, es] as Array<Record<string, string>>) expect(lang['chat.whiteFlag.off']).toMatch(/does not tell you which shelters are open|no indica qué refugios están abiertos/);
  });
  it('a failed read, or no connection, is "could not check", never "no"', () => {
    expect(key(say(ctx(), ['is a surge on', { type: 'surgeNow', surge: null, failed: true }]).last)).toBe('chat.whiteFlag.unknown');
    const offline = say(ctx({ online: false }), ['is a surge on']);
    expect(key(offline.last)).toBe('chat.whiteFlag.unknown');
    expect(offline.effects.some((e) => e.type === 'checkSurge')).toBe(false);
  });
  it('Spanish', () => {
    expect(say(ctx({ locale: 'es' }), ['¿hay bandera blanca esta noche?']).effects).toContainEqual({ type: 'checkSurge' });
  });
  it('a search and a command are not this question', () => {
    expect(say(ctx(), ['any white flag beds for a man']).effects.some((e) => e.type === 'checkSurge')).toBe(false);
    expect(say(ctx({ roles: ['COC_ADMIN'] }), ['start a surge']).effects.some((e) => e.type === 'checkSurge')).toBe(false);
  });
});
