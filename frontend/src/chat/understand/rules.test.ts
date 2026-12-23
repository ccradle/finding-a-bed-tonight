import { describe, expect, it } from 'vitest';
import { isSurgeQuestion, readRulesQuestion, surgeOnNow, type Rule } from './rules';

const rule = (text: string) => readRulesQuestion(text)?.rule ?? null;

describe('readRulesQuestion: which rule', () => {
  const cases: Array<[string, Rule]> = [
    ['Do they accept pets at this shelter?', 'pets'],
    ['can i bring my dog', 'pets'],
    ['¿Habrá recursos o adaptaciones para las mascotas?', 'pets'],
    ['¿aceptan perros?', 'pets'],
    ['is it wheelchair accessible', 'wheelchair'],
    ['¿Qué pasa si tengo una discapacidad?', 'wheelchair'],
    ['do they need ID', 'id'],
    ['is id required', 'id'],
    ['¿piden identificación?', 'id'],
    ['do you have to be sober', 'sobriety'],
    ['¿Se espera que las personas estén sobrias?', 'sobriety'],
    ['do I need a referral', 'referral'],
    ['can I just show up', 'referral'],
    ['¿necesito una referencia?', 'referral'],
    ['Do shelters have curfews?', 'curfew'],
    ["what's the curfew at the second one", 'curfew'],
    ['what time must they be back', 'curfew'],
    ['¿hay toque de queda?', 'curfew'],
    ['¿a qué hora hay que volver?', 'curfew'],
    ['When is check in time for overnight shelter guests?', 'intake'],
    ['what time can they arrive', 'intake'],
    ['¿a qué hora puedo llegar?', 'intake'],
    ['How long can I stay in a shelter program?', 'maxStay'],
    ['how many nights can he stay', 'maxStay'],
    ['how long can someone stay', 'maxStay'],
    ['¿es accesible en silla de ruedas?', 'wheelchair'],
    ['¿cuánto tiempo puedo quedarme?', 'maxStay'],
    ['what documents do I need', 'papers'],
    ['¿Qué debo traer conmigo?', 'papers'],
    ['what should I bring', 'papers'],
  ];
  it.each(cases)('%s → %s', (text, expected) => { expect(rule(text)).toBe(expected); });

  it('curfew and intake hours are different facts', () => {
    expect(rule('what time must they be back')).toBe('curfew');
    expect(rule('what time can they arrive')).toBe('intake');
    expect(rule('when is check in')).toBe('intake');
  });
});

describe('readRulesQuestion: not a rules question', () => {
  it.each([
    'which of these take pets', 'any place that takes dogs', 'beds for a man with a dog', 'find a shelter that allows pets',
    'I need a shelter that takes pets', '¿cuáles aceptan mascotas?', 'busco un refugio que acepte perros', 'camas para una mujer con un perro',
    'pets', 'curfew', "I'd like a bed for a man", 'do they take service dogs', 'hold a bed', 'thanks', 'the second one',
  ])('%s', (text) => { expect(readRulesQuestion(text)).toBeNull(); });
});

describe('readRulesQuestion: which shelter', () => {
  it('reads a position', () => {
    expect(readRulesQuestion("what's the curfew at the second one")).toEqual({ rule: 'curfew', position: 2 });
    expect(readRulesQuestion('does number 3 take dogs')).toEqual({ rule: 'pets', position: 3 });
    expect(readRulesQuestion('¿el primero acepta mascotas?')).toEqual({ rule: 'pets', position: 1 });
  });
  it('reads a name, and never treats words for shelters in general as one', () => {
    expect(readRulesQuestion('does Harbor House allow pets')).toEqual({ rule: 'pets', name: 'harbor house' });
    expect(readRulesQuestion('is there a curfew at Oak Street Mission?')).toEqual({ rule: 'curfew', name: 'oak street mission' });
    expect(readRulesQuestion('¿Casa Esperanza acepta mascotas?')).toEqual({ rule: 'pets', name: 'casa esperanza' });
    expect(readRulesQuestion('is Harbor House wheelchair accessible')).toEqual({ rule: 'wheelchair', name: 'harbor house' });
    expect(readRulesQuestion('how long can someone stay at Harbor House')).toEqual({ rule: 'maxStay', name: 'harbor house' });
    expect(readRulesQuestion('¿hay toque de queda en Casa Esperanza?')).toEqual({ rule: 'curfew', name: 'casa esperanza' });
    expect(readRulesQuestion('what time can they arrive at Harbor House')).toEqual({ rule: 'intake', name: 'harbor house' });
    for (const text of ['Do they accept pets at this shelter?', 'Do shelters have curfews?', 'How long can I stay in a shelter program?',
      'When is check in time for overnight shelter guests?', 'do i need id', '¿el refugio acepta mascotas?', 'are pets allowed at night',
      '¿es accesible en silla de ruedas?', 'how long can someone stay', 'what time can they arrive', '¿qué documentos piden?', '¿piden identificación?',
      'can i bring my dog', 'is id required', 'do you have to be sober', '¿a qué hora hay que volver?', 'what should I bring']) {
      expect(readRulesQuestion(text)?.name, text).toBeUndefined();
    }
  });
});

describe('isSurgeQuestion', () => {
  it.each([
    'is tonight a White Flag night?', 'is it a white flag night', 'is there a surge on', 'is code blue in effect', 'is the cold weather shelter open',
    'white flag tonight', '¿hay bandera blanca esta noche?', '¿está activa la emergencia?', '¿hay código azul?',
  ])('%s', (text) => { expect(isSurgeQuestion(text)).toBe(true); });
  it.each([
    'any white flag beds for a man', 'start a surge', 'end the surge', 'activate white flag', 'white flag', 'beds tonight', 'termina la emergencia',
    'is it an emergency', 'es una emergencia', 'is Harbor House in the surge', 'is the second one a white flag shelter',
  ])('not: %s', (text) => { expect(isSurgeQuestion(text)).toBe(false); });
});

describe('surgeOnNow', () => {
  const now = Date.parse('2026-12-23T02:00:00Z');
  it('is on when active with no end or an end ahead', () => {
    expect(surgeOnNow([{ status: 'ACTIVE', reason: 'Cold', activatedAt: '2026-12-22T22:10:00Z' }], now)).toEqual({ reason: 'Cold', activatedAt: '2026-12-22T22:10:00Z' });
    expect(surgeOnNow([{ status: 'ACTIVE', reason: 'Cold', activatedAt: '2026-12-22T22:10:00Z', scheduledEnd: '2026-12-23T13:00:00Z' }], now)?.scheduledEnd).toBe('2026-12-23T13:00:00Z');
  });
  it('is not on when the planned end passed 30 seconds ago, whatever the status says', () => {
    expect(surgeOnNow([{ status: 'ACTIVE', reason: 'Cold', activatedAt: '2026-12-22T22:10:00Z', scheduledEnd: '2026-12-23T01:59:30Z' }], now)).toBeNull();
  });
  it('is not on when none is active', () => {
    expect(surgeOnNow([{ status: 'DEACTIVATED' }, { status: 'EXPIRED' }], now)).toBeNull();
    expect(surgeOnNow([], now)).toBeNull();
  });
});
