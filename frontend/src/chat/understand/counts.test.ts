import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { CATALOGUE } from '../parser/catalogue';
import { expandTemplate } from '../parser/corpus';
import { ownShelter, readCountReport } from './counts';
import { applyCount, impossible, openLimit, resultOf } from '../dialogue/counts';

/** chat-natural-questions D14, tasks 5a.1 and 5a.2. */
describe('coordinator reports that name no group', () => {
  it.each([
    ['someone just left', { kind: 'delta', n: -1 }], ['one person left', { kind: 'delta', n: -1 }], ['a guest checked out', { kind: 'delta', n: -1 }], ['3 people left this morning', { kind: 'delta', n: -3 }],
    ['we discharged two', { kind: 'delta', n: -2 }], ['2 people checked in', { kind: 'delta', n: 2 }], ['someone just arrived', { kind: 'delta', n: 1 }], ['two more people came in tonight', { kind: 'delta', n: 2 }],
    ['we admitted 3 people', { kind: 'delta', n: 3 }], ['set occupied to 10', { kind: 'occupied', n: 10 }], ['we have 12 beds occupied', { kind: 'occupied', n: 12 }], ['10 occupied', { kind: 'occupied', n: 10 }],
    ['we have 3 open beds', { kind: 'open', n: 3 }], ["we've got two free beds", { kind: 'open', n: 2 }], ['there is one open bed', { kind: 'open', n: 1 }], ['only 2 beds left', { kind: 'open', n: 2 }],
    ['3 beds are open', { kind: 'open', n: 3 }], ['we have no open beds', { kind: 'open', n: 0 }], ['we are full', { kind: 'open', n: 0 }], ["we're completely full tonight", { kind: 'open', n: 0 }],
    ['the shelter is full', { kind: 'open', n: 0 }], ['all beds are taken', { kind: 'open', n: 0 }],
    ['ya se fue una persona', { kind: 'delta', n: -1 }], ['alguien se fue', { kind: 'delta', n: -1 }], ['salieron 2 personas', { kind: 'delta', n: -2 }], ['llegaron 3 personas', { kind: 'delta', n: 3 }],
    ['llegó alguien', { kind: 'delta', n: 1 }], ['tenemos 10 ocupadas', { kind: 'occupied', n: 10 }], ['tenemos 2 camas libres', { kind: 'open', n: 2 }], ['tengo una cama libre', { kind: 'open', n: 1 }],
    ['quedan 3 camas disponibles', { kind: 'open', n: 3 }], ['estamos llenos', { kind: 'open', n: 0 }], ['ya estamos completamente llenos', { kind: 'open', n: 0 }], ['no hay camas', { kind: 'open', n: 0 }],
  ])('%s', (text, want) => {
    expect(readCountReport(text as string)).toEqual(want);
  });

  it('a departure with an open figure is one report; other pairs are not read', () => {
    expect(readCountReport('ya se fue una persona, tengo una cama libre')).toEqual({ kind: 'leftAndOpen', left: 1, open: 1 });
    expect(readCountReport('someone left and we have 2 open beds')).toEqual({ kind: 'leftAndOpen', left: 1, open: 2 });
    expect(readCountReport('we have 2 open beds, two people left')).toEqual({ kind: 'leftAndOpen', left: 2, open: 2 });
    for (const text of ['2 people checked in and we have 3 open beds', 'we have 3 open beds, we have 4 open beds', 'someone left, someone arrived', 'set occupied to 10 and we have 2 open beds']) {
      expect(readCountReport(text), text).toBeNull();
    }
  });

  it('questions, searches and other sentences are not reports', () => {
    for (const text of ['are you full', 'is the shelter full', 'any open beds', 'how many open beds', 'do you have 3 open beds', 'beds for 2 people', 'i need 2 beds', 'a full meal', 'my hands are full',
      'no people left', 'zero people left', 'someone left their bag', 'he left', 'one woman left', '3 families arrived', 'full', 'hay camas', 'hay camas libres', 'necesito 2 camas', 'se fue',
      'we have 3 open beds at Oak Commons', 'someone is leaving tomorrow', 'two people might check in']) {
      expect(readCountReport(text), text).toBeNull();
    }
  });

  it('a question is never a report', () => {
    for (const text of ['hay 2 camas libres?', '¿Hay dos camas libres?', 'quedan 3 camas libres?', 'there are 2 beds available?', '2 beds available?', 'one bed left?', 'we are full?']) {
      expect(readCountReport(text), text).toBeNull();
    }
  });

  it('"we" and "tenemos" mark the speaker\'s own shelter; "there are" and "hay" do not', () => {
    for (const text of ['we are full', "we've got two free beds", 'tenemos 2 camas libres', 'ya estamos llenos', 'no tenemos camas']) expect(ownShelter(text), text).toBe(true);
    for (const text of ['there are 2 beds available', 'hay 2 camas libres', '2 beds left', 'the shelter is full', 'someone just left']) expect(ownShelter(text), text).toBe(false);
  });

  it('no sample of any template is read as a report', () => {
    const g = buildGrammar({ en, es, counties: ['Wake'] });
    const wrong: string[] = [];
    for (const def of CATALOGUE) for (const s of expandTemplate(g, def, 150, 3)) if (readCountReport(s.sentence)) wrong.push(`${def.intent}: ${s.sentence}`);
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 30_000); // a sweep over every template: seconds of CPU, more on a busy runner
});

describe('count arithmetic with held beds', () => {
  const snap = { populationType: 'SINGLE_ADULT', bedsTotal: 10, bedsOccupied: 6, bedsOnHold: 1, overflowBeds: 0 };
  it('an open figure leaves held beds alone', () => {
    expect(applyCount(snap, { unit: 'SINGLE_ADULT', open: 3 })).toBe(6);
    expect(applyCount(snap, { unit: 'SINGLE_ADULT', open: 0 })).toBe(9);
    expect(resultOf([{ unit: 'SINGLE_ADULT', open: 0 }], { SINGLE_ADULT: snap })).toEqual({ SINGLE_ADULT: { occupied: 9, held: 1, open: 0, total: 10, overflow: 0 } });
  });
  it('more open beds than the total less the held ones is impossible', () => {
    expect(openLimit(snap)).toBe(9);
    expect(impossible(snap, { unit: 'SINGLE_ADULT', open: 9 })).toBe(false);
    expect(impossible(snap, { unit: 'SINGLE_ADULT', open: 10 })).toBe(true);
    expect(impossible(snap, { unit: 'SINGLE_ADULT', delta: 50 })).toBe(false);
  });
  it('changes add up per group, and a group the shelter does not list gives no result', () => {
    expect(resultOf([{ unit: 'SINGLE_ADULT', delta: -1 }, { unit: 'SINGLE_ADULT', delta: -1 }], { SINGLE_ADULT: snap })!.SINGLE_ADULT).toEqual({ occupied: 4, held: 1, open: 5, total: 10, overflow: 0 });
    expect(resultOf([{ unit: 'VETERAN', delta: 1 }], { SINGLE_ADULT: snap })).toBeNull();
  });
});

describe('everyday count wording from the blind sets (2026-12-22)', () => {
  it.each([
    'mark 34 occupied', 'marca 41 ocupadas', '3 guys left', '2 walked out', 'acaban de entrar 4 personas', '7 open beds right now',
    '44 occupied as of now', 'se fueron 2 en la mañana', 'all 30 beds are taken', 'las 30 camas estan ocupadas',
  ])('%s is a count report', (text) => { expect(readCountReport(text), text).not.toBeNull(); });
});
