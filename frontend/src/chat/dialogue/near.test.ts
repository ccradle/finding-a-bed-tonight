import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { searchBody } from '../actions/actions';
import { initialState, reduce } from './reducer';
import type { Chip, Context, DialogueState, Effect, Event, Message } from './types';

/** location-and-map L4 and L6: a starting point in chat, and what is asked of the device and the server. */
const COUNTIES = ['Wake', 'Durham'];
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: COUNTIES });
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: COUNTIES, populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'YOUTH_18_24', 'YOUTH_UNDER_18'], ...patch,
} as Context);
const start = (c = ctx()) => reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
const step = (s: DialogueState, e: Event) => reduce(s, e, { grammar: g });
const say = (text: string, s = start()) => step(s, { type: 'utterance', text });
const last = (s: DialogueState): Message => s.messages[s.messages.length - 1];
const chip = <K extends Chip['kind']>(s: DialogueState, kind: K) => last(s).chips!.find((c): c is Extract<Chip, { kind: K }> => c.kind === kind)!;
const effect = <K extends Effect['type']>(effects: Effect[], type: K) => effects.find((e): e is Extract<Effect, { type: K }> => e.type === type);
const ASHEVILLE = { kind: 'city', name: 'Asheville', latitude: 35.571, longitude: -82.554 };
const done = (s: DialogueState) => step(s, { type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: 0 } }, results: [] });

describe('a place in a chat search', () => {
  it('sends only the place, then searches from it', () => {
    const asked = say('beds for a family near Asheville please my name is Pat');
    expect(effect(asked.effects, 'findPlace')).toEqual({ type: 'findPlace', key: 'asheville', q: 'asheville' });
    expect(effect(asked.effects, 'execute')).toBeUndefined();
    const found = step(asked.state, { type: 'places', key: 'asheville', places: [ASHEVILLE] });
    expect(searchBody(effect(found.effects, 'execute')!.slots)).toEqual({ populationType: 'FAMILY_WITH_CHILDREN', location: { latitude: 35.571, longitude: -82.554 } });
    expect(last(done(found.state).state).before).toContainEqual({ kind: 'near', label: 'Asheville' });
  });

  it('"near Durham" is the city, filters nothing, and is not asked about; "near Wake" is the county', () => {
    const at = (kind: string, name: string, latitude: number) => ({ kind, name, latitude, longitude: -78.9 });
    const run = (text: string, key: string, places: ReturnType<typeof at>[]) => {
      const asked = say(text);
      expect(effect(asked.effects, 'findPlace')?.q).toBe(key);
      return searchBody(effect(step(asked.state, { type: 'places', key, places }).effects, 'execute')!.slots);
    };
    expect(run('beds near Durham', 'durham', [at('COUNTY', 'Durham County, NC', 1), at('PLACE', 'Durham, NC', 2)])).toEqual({ location: { latitude: 2, longitude: -78.9 } });
    expect(run('beds near Wake', 'wake', [at('COUNTY', 'Wake County, NC', 1), at('PLACE', 'Wake Forest, NC', 2)])).toEqual({ location: { latitude: 1, longitude: -78.9 } });
  });

  it('asks which place when several match', () => {
    const places = [{ name: 'Fairview (Buncombe)', latitude: 35.5, longitude: -82.4 }, { name: 'Fairview (Union)', latitude: 35.1, longitude: -80.5 }];
    const s = step(say('beds near Fairview').state, { type: 'places', key: 'fairview', places });
    expect(effect(s.effects, 'execute')).toBeUndefined();
    expect(last(s.state).chips!.filter((c) => c.kind === 'place')).toHaveLength(2);
    const picked = step(s.state, { type: 'chip', chip: last(s.state).chips!.filter((c) => c.kind === 'place')[1] });
    expect(searchBody(effect(picked.effects, 'execute')!.slots).location).toEqual({ latitude: 35.1, longitude: -80.5 });
  });

  it.each([['none', { places: [] }], ['error', { places: [], failed: true }]] as const)('still searches, and says so, when the lookup ends in %s', (why, answer) => {
    const s = step(say('beds near Zzyzx').state, { type: 'places', key: 'zzyzx', ...answer, places: [] });
    expect(searchBody(effect(s.effects, 'execute')!.slots)).toEqual({});
    expect(last(done(s.state).state).before).toContainEqual({ kind: 'text', text: { key: `chat.near.${why}`, values: undefined } });
  });

  it('drops an answer to a lookup that was cancelled or replaced', () => {
    const asked = say('beds near Asheville').state;
    expect(step(asked, { type: 'places', key: 'garner', places: [ASHEVILLE] }).effects).toEqual([]);
    const cancelled = step(asked, { type: 'cancel' }).state;
    expect(step(cancelled, { type: 'places', key: 'asheville', places: [ASHEVILLE] }).effects).toEqual([]);
  });

  it('keeps the place through a question about the group', () => {
    const asked = say('a teen needs a bed near 27601').state;
    const answered = step(asked, { type: 'chip', chip: chip(asked, 'slot') });
    expect(effect(answered.effects, 'findPlace')?.q).toBe('27601');
  });
});

describe('near me', () => {
  it.each(['Find shelters near me', 'beds for a family nearby', 'camas cerca de mí', 'refugios cerca'])('%s: offers a button and asks the device nothing', (text) => {
    const s = say(text);
    expect(s.effects.filter((e) => e.type !== 'metric')).toEqual([]);
    expect(chip(s.state, 'useLocation')).toBeDefined();
  });

  it('asks the device only on the press, then searches from there', () => {
    const offered = say('beds for a family near me').state;
    const pressed = step(offered, { type: 'chip', chip: chip(offered, 'useLocation') });
    const { key } = effect(pressed.effects, 'locate')!;
    const s = step(pressed.state, { type: 'located', key, point: { latitude: 35.78, longitude: -78.639 }, at: '2026-12-25T13:00:00.000Z' });
    expect(searchBody(effect(s.effects, 'execute')!.slots)).toEqual({ populationType: 'FAMILY_WITH_CHILDREN', location: { latitude: 35.78, longitude: -78.639 } });
    expect(last(done(s.state).state).before).toContainEqual({ kind: 'near', label: '', at: '2026-12-25T13:00:00.000Z' });
  });

  it('searches without it when the device refuses, or when the user skips', () => {
    const offered = say('shelters near me').state;
    const pressed = step(offered, { type: 'chip', chip: chip(offered, 'useLocation') });
    const refused = step(pressed.state, { type: 'located', key: effect(pressed.effects, 'locate')!.key, point: null, at: '' });
    expect(searchBody(effect(refused.effects, 'execute')!.slots)).toEqual({});
    const skipped = step(offered, { type: 'chip', chip: chip(offered, 'searchAnyway') });
    expect(searchBody(effect(skipped.effects, 'execute')!.slots)).toEqual({});
  });

  it('a late position after Cancel starts nothing', () => {
    const offered = say('shelters near me').state;
    const pressed = step(offered, { type: 'chip', chip: chip(offered, 'useLocation') });
    const cancelled = step(pressed.state, { type: 'cancel' }).state;
    expect(step(cancelled, { type: 'located', key: effect(pressed.effects, 'locate')!.key, point: { latitude: 1, longitude: 1 }, at: '' }).effects).toEqual([]);
  });
});

describe('where a person is does not leave the search', () => {
  it('is not in the metric or the form link', () => {
    const asked = say('beds near 28801');
    const found = step(asked.state, { type: 'places', key: '28801', places: [{ name: '28801', latitude: 35.59, longitude: -82.55 }] });
    const end = done(found.state);
    for (const e of [...asked.effects, ...found.effects, ...end.effects].filter((x) => x.type === 'metric')) expect(JSON.stringify(e)).not.toMatch(/28801|35\.59|82\.55/);
    for (const m of end.state.messages) expect(m.openInForm ?? '').not.toMatch(/28801|35\.59|82\.55/);
  });

  it('danger comes first: no lookup and no device', () => {
    for (const text of ['I need to get out of the house before he gets back, any shelter near 28801', 'necesito salir de la casa antes de que regrese, camas cerca de mí', 'she left last night, he\'s looking for her. need a bed near 28801', 'he is still following me, beds near me', 'my husband is hunting for me, beds near 28801', 'huyo de mi esposo, camas cerca de mí']) {
      const s = say(text);
      expect(s.effects.filter((e) => e.type !== 'metric'), text).toEqual([]);
      expect(last(s.state).reply, text).toBe('safety');
    }
  });

  it('a location question gets the fixed reply, near or not', () => {
    for (const text of ['how far is the shelter near me', 'where is the shelter near 28801', 'what is the address of the one near Asheville']) {
      const s = say(text);
      expect(s.effects.filter((e) => e.type !== 'metric'), text).toEqual([]);
      expect(last(s.state).reply, text).toBe('location');
    }
  });
});
