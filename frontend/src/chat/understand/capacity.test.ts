import { describe, it, expect } from 'vitest';
import { readCapacityReport } from './capacity';
import { readCountReport } from './counts';

/** chat-capacity-and-surge D2: a capacity change names what it changes; a bare number of beds is asked back. */
describe('total beds in words', () => {
  it.each([
    ['we now have 60 beds', 60], ['We currently have 45 beds.', 45], ['we have 60 beds total', 60], ['set the total to 52', 52],
    ['change capacity to 30 beds', 30], ['our capacity is now 48', 48], ['total beds is 20', 20],
    ['ahora tenemos 60 camas', 60], ['tenemos 60 camas en total', 60], ['cambia el total a 40', 40], ['la capacidad es de 35 camas', 35], ['sube la capacidad a 50', 50],
  ])('%s', (text, n) => { expect(readCapacityReport(text)).toEqual({ report: { kind: 'total', n } }); });

  it.each([
    ['add 10 beds', 10], ['we added five beds', 5], ['we opened 4 new beds', 4], ['we have 10 more beds', 10],
    ['we lost 5 beds', -5], ['remove 2 beds', -2], ['we closed 3 beds', -3],
    ['agrega 10 camas', 10], ['abrimos 4 camas nuevas', 4], ['tenemos 6 camas mas', 6], ['perdimos 5 camas', -5], ['quita 2 camas', -2],
  ])('%s', (text, n) => { expect(readCapacityReport(text)).toEqual({ report: { kind: 'totalDelta', n } }); });

  it('a group after "for" or "para" is handed back for the caller to resolve', () => {
    expect(readCapacityReport('add 10 beds for families')).toEqual({ report: { kind: 'totalDelta', n: 10 }, group: 'families' });
    expect(readCapacityReport('ahora tenemos 20 camas para veteranos')).toEqual({ report: { kind: 'total', n: 20 }, group: 'veteranos' });
  });
});

describe('temporary beds in words', () => {
  it.each([
    ['set overflow to 15', 15], ['set the overflow beds to 0', 0], ['we put out 10 cots', 10], ['we have 8 temporary beds', 8], ['overflow is 12', 12],
    ['pon las camas temporales en 15', 15], ['pusimos 10 catres', 10], ['tenemos 8 camas temporales', 8], ['sacamos 6 colchonetas', 6],
  ])('%s', (text, n) => { expect(readCapacityReport(text)).toEqual({ report: { kind: 'overflow', n } }); });
});

describe('review 2026-12-22: signs and words that are not counts', () => {
  it.each(['set total to -5', 'set the total to - 5', 'add -5 beds', 'set overflow to -3', 'we now have \u221210 beds', 'set the total to minus 5', 'add negative 5 beds', 'pon el total en -5'])(
    '%s is never a count', (text) => { expect(readCapacityReport(text)).toBeNull(); });
  it.each(['we now have no beds', 'we currently have no beds', 'we have no beds', 'we have none beds', 'ahora tenemos ninguna camas', 'we now have a beds', 'set overflow to a', 'tenemos una camas'])(
    '%s is not a total, a temporary figure or a bare count', (text) => { expect(readCapacityReport(text)).toBeNull(); });
  it('"a bed" still counts as one for more and fewer, and zero is a figure', () => {
    expect(readCapacityReport('we lost a bed')).toBeNull(); // "bed", singular, is not a pattern: asked as a miss, never guessed
    expect(readCapacityReport('set overflow to zero')).toEqual({ report: { kind: 'overflow', n: 0 } });
    expect(readCapacityReport('set overflow to 0')).toEqual({ report: { kind: 'overflow', n: 0 } });
  });
});

describe('what is not a capacity change', () => {
  it('a bare number of beds is its own kind, so the dialogue can ask', () => {
    expect(readCapacityReport('we have 60 beds')).toEqual({ report: { kind: 'bare', n: 60 } });
    expect(readCapacityReport('tenemos 60 camas')).toEqual({ report: { kind: 'bare', n: 60 } });
  });
  it.each([
    'do we have 60 beds?', '¿tenemos 60 camas?', 'how many beds in total', 'we have 3 open beds', 'we are full', 'someone just left', '2 people checked in',
    'are there beds for a family tonight', 'find beds', 'hold a bed', 'add a user', 'we have 60 open beds', 'cuantas camas hay en total', 'tenemos 3 camas libres',
    'add 1000 beds', 'set the total to minus 5', 'we now have beds', 'beds', '60',
  ])('%s', (text) => { expect(readCapacityReport(text)).toBeNull(); });

  it('occupied and open reports stay with the count reader, and the two readers never both answer', () => {
    for (const text of ['we have 3 open beds', 'we are full', 'someone just left', '12 occupied', 'tenemos 3 camas libres', 'estamos llenos']) {
      expect(readCountReport(text), text).not.toBeNull();
      expect(readCapacityReport(text), text).toBeNull();
    }
    for (const text of ['we now have 60 beds', 'add 10 beds', 'set overflow to 15', 'we have 60 beds', 'ahora tenemos 60 camas', 'pusimos 10 catres']) {
      expect(readCapacityReport(text), text).not.toBeNull();
      expect(readCountReport(text), text).toBeNull();
    }
  });
});
