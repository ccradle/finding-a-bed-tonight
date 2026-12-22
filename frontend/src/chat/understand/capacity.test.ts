import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { CATALOGUE } from '../parser/catalogue';
import { expandTemplate } from '../parser/corpus';
import { readSurgeRequest } from './surge';
import { readCapacityReport, tidy } from './capacity';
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
    expect(readCapacityReport('we lost a bed')).toEqual({ report: { kind: 'totalDelta', n: -1 } });
    for (const text of ['we have a bed', 'we now have a bed', 'a bed', 'there is a bed open', 'need a bed for a woman', 'hold a bed']) expect(readCapacityReport(text), text).toBeNull();
    expect(readCapacityReport('set overflow to zero')).toEqual({ report: { kind: 'overflow', n: 0 } });
    expect(readCapacityReport('set overflow to 0')).toEqual({ report: { kind: 'overflow', n: 0 } });
  });
});

describe('everyday wording from the first held-back set (2026-12-22)', () => {
  const total = (n: number) => ({ report: { kind: 'total', n } });
  const more = (n: number) => ({ report: { kind: 'totalDelta', n } });
  const temp = (n: number) => ({ report: { kind: 'overflow', n } });
  it.each([
    ['add 10 beds to our capacity', more(10)], ['lost 5 beds, back room is closed for repairs', more(-5)], ['capacity went down by 3 beds', more(-3)],
    ['pls update our bed count, total is 32 now', total(32)], ['raise the total by 8', more(8)], ['lower the capacity by 2', more(-2)],
    ['agrega 10 camas a la capacidad', more(10)], ['perdimos 5 camas, se cerro un cuarto', more(-5)], ['la capacidad bajó 4 camas', more(-4)], ['suma 6 al total', more(6)],
    ['putting out 12 cots tonight', temp(12)], ['we have 20 mats down in the gym for overflow', temp(20)], ['overflow beds 0, we picked up all the cots', temp(0)],
    ['temporary beds are at 25 now', temp(25)], ['can u make overflow 8', temp(8)], ['emergency cots set up: 10', temp(10)],
    ['pon el overflow en 15', temp(15)], ['esta noche ponemos 12 catres', temp(12)], ['tenemos 20 colchonetas en el gimnasio como camas extra', temp(20)],
    ['camas temporales en 0, ya recogimos los catres', temp(0)], ['las camas temporales ahora son 25', temp(25)], ['me puede poner 8 camas de overflow', temp(8)], ['catres de emergencia puestos: 10', temp(10)],
    ['40 beds', { report: { kind: 'bare', n: 40 } }], ['we got 22 beds here', { report: { kind: 'bare', n: 22 } }], ['aqui hay 22 camas', { report: { kind: 'bare', n: 22 } }],
  ])('%s', (text, want) => { expect(readCapacityReport(text)).toEqual(want); });
  it('the group may sit in the middle of the sentence', () => {
    expect(readCapacityReport('change total beds for families to 24')).toEqual({ report: { kind: 'total', n: 24 }, group: 'families' });
    expect(readCapacityReport('cambia el total de camas de familias a 22')).toEqual({ report: { kind: 'total', n: 22 }, group: 'familias' });
    expect(readCapacityReport('bump our total up to 45 for single men')).toEqual({ report: { kind: 'total', n: 45 }, group: 'single men' });
  });
  it('two clauses that state different changes are not read; an explanation beside one change is', () => {
    expect(readCapacityReport('add 10 beds, set overflow to 5')).toBeNull();
    expect(readCapacityReport('add 10 beds, add 12 beds')).toBeNull();
    expect(readCapacityReport('add 10 beds because the new wing opened')).toEqual(more(10));
  });
  it('filler words are not a way around the rules: a sign, "no" and a question still stop it', () => {
    for (const text of ['pls set the total to -5', 'can you add -3 beds now', 'please we now have no beds', 'can we add 10 beds?', 'do we have 60 beds?', 'pls add 1000 beds']) {
      expect(readCapacityReport(text), text).toBeNull();
    }
  });
  it('a polite request with a question mark is a request; asking whether something is possible is not', () => {
    expect(readCapacityReport('can you add 10 beds?')).toEqual(more(10));
    expect(readCapacityReport('can you add 10 more beds to our total capacity? new dorm opened')).toEqual(more(10));
    expect(readCapacityReport('¿me puedes poner el total en 40?')).toEqual(total(40));
  });
  it('reads by what the sentence contains when no shape fits (second blind set, 2026-12-22)', () => {
    const cases: Array<[string, unknown]> = [
      ['capacity is 32 now not 40', total(32)], ['take 4 beds off our total, frames broke', more(-4)], ['update bed capacity 52', total(52)],
      ['added 8 bunks in the back room so bump our total up 8', more(8)], ['la capacidad ya no es 40 es 36', total(36)], ['porfa súmale 12 camas al total del refugio', more(12)],
      ['actualizar capacidad 64 camas', total(64)], ['nos llegaron 4 camas nuevas, ponlas en el total', more(4)], ['agregamos 6 literas asi que sube el total 6', more(6)],
      ['20 mats down tonite for white flag', temp(20)], ['temp beds should be 25 pls', temp(25)], ['we can do 10 overflow beds thru the weekend', temp(10)],
      ['sacamos 15 catres al comedor', temp(15)], ['ya no hay catres, deja las temporales en 0', temp(0)], ['overflow de 12 esta noche', temp(12)], ['vamos a tener 6 colchonetas por el frio', temp(6)],
      ['beds 14', { report: { kind: 'bare', n: 14 } }], ['its 30 beds now', { report: { kind: 'bare', n: 30 } }], ['camas 27', { report: { kind: 'bare', n: 27 } }], ['son 35 camas', { report: { kind: 'bare', n: 35 } }],
    ];
    for (const [text, want] of cases) expect(readCapacityReport(text), text).toEqual(want);
  });
  it('the signals have vetoes: questions, doubt, the past, denial, people, searching, two figures', () => {
    for (const text of [
      'what is our capacity', 'who can change the total', 'how many cots do we have', 'is the total 40', 'our capacity was 40 last week', 'we used to have 12 cots',
      'if we add 10 beds to the total will it show', 'maybe raise the total to 50', 'the total is not 40', 'we have no cots', 'no mats tonight', 'a total of 3 families arrived',
      'total of 12 people in overflow', 'need 2 cots for a family', 'looking for 3 beds total', 'find 2 beds', 'hold 2 beds', 'capacity 40 overflow 10', 'total 40 or 45',
      'cuál es la capacidad', 'la capacidad era 40 ayer', 'si subimos el total a 50', 'busco 2 camas en total', 'necesito 3 catres para una familia', 'no tenemos catres',
      'permanent supportive housing for youth under 18', '2 beds for a family of 4', '18 and over only',
    ]) expect(readCapacityReport(text), text).toBeNull();
  });
  it('remarks about plans, other shelters and supplies are left alone (third blind set, 2026-12-22)', () => {
    for (const text of [
      'we might put out 10 mats this weekend, will let you know', 'board is still deciding whether to cut capacity to 40', 'the other shelter told me they run 20 overflow mats every surge',
      '8 cots on backorder, should ship next week', 'pedimos 12 catres nuevos, llegan el jueves', 'faltan 20 cobijas para las colchonetas', 'we ordered 10 new cots', 'need 30 more blankets for the overflow room',
      '3 cots are broken', 'they donated 15 mats', 'planning to raise capacity to 60 next year', 'el condado quiere subir la capacidad a 60',
    ]) expect(readCapacityReport(text), text).toBeNull();
  });
  it('a sentence that is mostly about something else is left alone (fourth blind set, 2026-12-22)', () => {
    for (const text of [
      'fyi the county shelter runs 25 overflow mats every code blue', 'honestly 12 cots in that hallway is too tight, guests keep complaining',
      'dinner count for tonight is 60 plates even with the overflow crowd', 'la gente se queja de que los 20 catres del pasillo estan muy pegados',
      'el camion trae 30 colchonetas nuevas el jueves, hay que pagar el flete', 'the inspector counted 14 mats stacked behind the kitchen door',
      'volunteers folded 30 cots after the church group finished', 'capacity crowd of 80 at the fundraiser',
    ]) expect(readCapacityReport(text), text).toBeNull();
  });
  it('one bed is read like several', () => {
    expect(readCapacityReport('add 1 bed')).toEqual(more(1));
    expect(readCapacityReport('add a bed')).toEqual(more(1));
    expect(readCapacityReport('we lost a bed')).toEqual(more(-1));
    expect(readCapacityReport('agrega una cama')).toEqual(more(1));
    expect(readCapacityReport('quita 1 cama')).toEqual(more(-1));
    expect(readCapacityReport('set the bed count to 40')).toEqual(total(40));
  });
  it('the figure in one clause and what it is in another', () => {
    expect(readCapacityReport('no more overflow, cots are put away, set it to 0')).toEqual(temp(0));
    expect(readCapacityReport('ya no hay camas de emergencia, ponlo en 0')).toEqual(temp(0));
    expect(readCapacityReport("we're at 45 beds total now, pls update")).toEqual(total(45));
    expect(readCapacityReport('lost 4 beds to the roof leak, take them off our total')).toEqual(more(-4));
    expect(readCapacityReport('set it to 0')).toBeNull();
    expect(readCapacityReport('the cots and the total, set it to 0')).toBeNull();
  });
  it('"ahora tenemos" keeps its meaning, and tidy leaves the words that matter', () => {
    expect(readCapacityReport('ahora tenemos 60 camas')).toEqual(total(60));
    expect(tidy('pls can u set overflow to 8 now thanks')).toBe('set overflow to 8');
    expect(tidy('start a surge until 8am today', false)).toBe('start a surge until 8am today');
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

describe('the widened readers and the command templates', () => {
  it('no sample of any template is read as a capacity change or a surge request', () => {
    const g = buildGrammar({ en, es, counties: ['Wake'] });
    const wrong: string[] = [];
    for (const def of CATALOGUE) {
      for (const s of expandTemplate(g, def, 150, 3)) {
        if (readCapacityReport(s.sentence)) wrong.push(`capacity <- ${def.intent}: ${s.sentence}`);
        if (readSurgeRequest(s.sentence)) wrong.push(`surge <- ${def.intent}: ${s.sentence}`);
      }
    }
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 30_000); // a sweep over every template
});
