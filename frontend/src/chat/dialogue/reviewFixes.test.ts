import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { readRulesQuestion, sameShelter } from '../understand/rules';
import { screeningTarget } from './context';
import { initialState, reduce } from './reducer';
import type { Context, DialogueState, ShelterOption } from './types';

// Cases from the independent review of v0.69.0. Each gave an answer about the wrong shelter, the pets
// rule for a service animal, or a DV reply that led nowhere.
const rules = { petsAllowed: false, idRequired: true, curfewTime: '21:00' };
const oak: ShelterOption = { id: 'oak', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 2 }, rules };
const dv = (name: string, open: Record<string, number> = { DV_SURVIVOR: 1 }): ShelterOption => ({ id: 'dv1', name, dvShelter: true, open });
const start = (lastResults: ShelterOption[], extra: Partial<Context> = {}): DialogueState =>
  initialState({ roles: ['OUTREACH_WORKER'], dvAccess: true, online: true, locale: 'en', lastResults, myHolds: [], myShelters: [], snapshots: {}, ...extra } as Context);
const deps = { grammar: buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] }) };
const say = (s: DialogueState, text: string) => reduce(s, { type: 'utterance', text }, deps);
const last = (s: DialogueState) => s.messages.filter((m) => m.from === 'bot').at(-1)!;
const key = (s: DialogueState) => { const x = last(s).text; return typeof x === 'string' ? x : x.key; };
const shelter = (s: DialogueState) => { const x = last(s).text; return typeof x === 'string' ? undefined : x.values?.shelter; };

describe('a shelter name that holds an ordinal is a name', () => {
  it.each(['is there a curfew at First Step', 'does First Step require ID', 'does First Step allow pets'])('%s', (q) => {
    const s = say(start([oak, dv('First Step')]), q).state;
    expect(key(s)).toBe('chat.rules.dv');
    expect(last(s).results).toEqual({ referralShelterId: 'dv1' });
  });
  it('the reverse: an ordinary shelter is not answered as the first result', () => {
    const s = say(start([dv('Harbor House'), { ...oak, id: 'fb', name: 'First Baptist Shelter' }]), 'does First Baptist Shelter allow pets').state;
    expect([key(s), shelter(s)]).toEqual(['chat.rules.pets.no', 'First Baptist Shelter']);
  });
  it('Spanish, and a listed name made of an ordinal and "place"', () => {
    expect(shelter(say(start([oak, { ...oak, id: 'cp', name: 'Casa Primera' }]), '¿Casa Primera acepta mascotas?').state)).toBe('Casa Primera');
    expect(shelter(say(start([oak, { ...oak, id: 'fp', name: 'First Place' }]), 'does First Place allow pets').state)).toBe('First Place');
  });
  it('a name that is not listed gets the not-listed reply, never the first result', () => {
    expect(key(say(start([oak]), 'does First Step allow pets').state)).toBe('chat.rules.notListed');
  });
  it.each(['does the first one allow pets', 'does the first allow pets', 'is there a curfew at the first', 'does the first one on the list allow pets', 'do they need id at the first shelter',
    'does the first still allow pets', 'hay toque de queda en la primera', 'la primera acepta mascotas', 'does number 1 allow pets'])('still a position: %s', (q) => {
    expect(readRulesQuestion(q)).toMatchObject({ position: 1 });
  });
});

describe('an open Confirm card', () => {
  const confirming = (list: ShelterOption[]): DialogueState => ({ ...start(list, { dvFlags: { oak: false } }), phase: { kind: 'confirming', intent: 'place_hold', slots: { shelterId: 'oak', shelterName: 'Oak Commons', population: 'SINGLE_ADULT' } } }) as DialogueState;
  it.each([[[dv('Harbor House')]], [[{ ...oak, id: 'b', name: 'Birch Hall' }]]])('is never answered with another shelter', (list) => {
    expect(key(say(confirming(list), 'is there a curfew').state)).toBe('chat.rules.notListed');
  });
  it('is answered when its shelter is listed', () => expect(shelter(say(confirming([oak]), 'is there a curfew').state)).toBe('Oak Commons'));
});

describe('service and support animals are never answered with the pets rule', () => {
  const asks = ['does Oak Commons allow guide dogs', 'can I bring a seeing eye dog', 'do they allow assistance dogs', 'do they take therapy dogs', 'is my guide dog allowed', 'does Oak Commons allow service dogs',
    'do they allow emotional support animals', 'do they allow emotional support cats', 'do they allow comfort dogs', 'do they allow hearing dogs', 'are support pets allowed',
    '¿aceptan animales de soporte emocional?', '¿aceptan perros de soporte emocional?', '¿animal de asistencia emocional se permite?', '¿aceptan perros guía?', '¿aceptan perros lazarillos?', '¿aceptan animales de servicio?'];
  it.each(asks)('%s', (q) => expect(key(say(start([oak]), q).state)).toBe('chat.rules.serviceAnimal'));
  it.each(asks.filter((q) => !q.includes('Oak')))('one DV sentence: %s', (q) => expect(key(say(start([dv('Harbor House')]), q).state)).toBe('chat.rules.dv'));
  it('pets are still pets, and another rule in the sentence is still read', () => {
    expect(readRulesQuestion('do they allow dogs')?.rule).toBe('pets');
    expect(readRulesQuestion('¿esa acepta perros?')?.rule).toBe('pets'); // "esa" is "that one"
    expect(readRulesQuestion('do they allow companion animals')?.rule).toBe('pets');
    expect(readRulesQuestion('do they support pets')?.rule).toBe('pets');
    expect(readRulesQuestion('is there a curfew if I have a guide dog')?.rule).toBe('curfew');
    expect(readRulesQuestion('beds for a man with a service dog')).toBeNull();
  });
});

describe('names match by whole words', () => {
  it.each([['Hope', 'new hopewell', false], ['Hope', 'new hope refuge', false], ['Hope', 'hope', true], ['Hope', 'hope shelter', true], ['Oak Commons', 'commons', true], ['House of the Good Shepherd', 'house good shepherd', true],
    ['Women of Hope Shelter', 'hope', true], ['Oak Commons', 'tell if oak commons', true]])('%s / %s', (name, want, same) => expect(sameShelter(name, want)).toBe(same));
  it('the reported case', () => expect(key(say(start([{ ...oak, name: 'Hope' }]), 'does New Hopewell Refuge allow pets').state)).toBe('chat.rules.notListed'));
});

describe('DV memory, reopening and screening', () => {
  it('a shelter seen as DV before gets the DV sentence even when the newest list says otherwise', () => {
    expect(key(say(start([oak], { dvFlags: { oak: true } }), 'is there a curfew').state)).toBe('chat.rules.dv');
  });
  it('a shelter of unknown kind gives no rule and no screening request', () => {
    const s = say(start([{ ...oak, dvShelter: undefined }]), 'does Oak Commons allow pets').state;
    expect(key(s)).toBe('chat.rules.dv');
    expect(last(s).results).toBeUndefined();
  });
  it('reopening chat forgets the list but not which shelters are DV', () => {
    const opened = reduce(start([dv('Harbor House')], { dvFlags: { dv1: true } }), { type: 'open' }, deps).state;
    const s = reduce(opened, { type: 'open' }, deps).state;
    expect(s.ctx.lastResults).toEqual([]);
    expect(s.ctx.dvFlags).toEqual({ dv1: true });
    expect(key(say(s, 'does Harbor House allow pets').state)).toBe(key(say(s, 'does Nowhere House allow pets').state));
  });
  it('the screening button knows which groups are open, and that none is', () => {
    expect(screeningTarget(start([dv('Harbor House')]).ctx, 'dv1')).toEqual({ name: 'Harbor House', groups: ['DV_SURVIVOR'], counted: true });
    expect(screeningTarget(start([dv('Harbor House', { DV_SURVIVOR: 0 })]).ctx, 'dv1')).toMatchObject({ groups: [], counted: true });
    expect(screeningTarget(start([dv('Harbor House', {})]).ctx, 'dv1')).toMatchObject({ groups: [], counted: false }); // no counts is not the same as full
    expect(screeningTarget(start([]).ctx, 'dv1')).toBeUndefined();
  });
});
