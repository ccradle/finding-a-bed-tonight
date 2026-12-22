import { describe, it, expect } from 'vitest';
import { readSurgeRequest, readUntil, readUntilAnswer, resolveUntil } from './surge';

/** chat-capacity-and-surge D5 to D7. */
describe('surge requests in words', () => {
  it.each([
    'start a surge', 'Start the surge.', 'activate a surge', 'declare a white flag night', 'please start a surge', 'call a code blue',
    'activar emergencia', 'activa la emergencia', 'declarar bandera blanca', 'iniciar una emergencia',
  ])('%s starts', (text) => { expect(readSurgeRequest(text)).toEqual({ kind: 'start' }); });

  it.each(['end the surge', 'stop the surge', 'deactivate the surge now', 'end the white flag', 'terminar la emergencia', 'desactiva la emergencia', 'termina la emergencia ahora'])(
    '%s ends', (text) => { expect(readSurgeRequest(text)).toEqual({ kind: 'end' }); });

  it('a reason and an end time in the same sentence are read', () => {
    expect(readSurgeRequest('start a surge for extreme cold until 8am tomorrow')).toEqual({ kind: 'start', reason: 'cold', until: { kind: 'clock', hour: 8, minute: 0, day: 'tomorrow' } });
    expect(readSurgeRequest('start a surge because of the storm for 12 hours')).toEqual({ kind: 'start', reason: 'storm', until: { kind: 'hours', n: 12 } });
    expect(readSurgeRequest('activar emergencia por calor hasta las 8 de la mañana')).toEqual({ kind: 'start', reason: 'heat', until: { kind: 'clock', hour: 8, minute: 0 } });
    expect(readSurgeRequest('activar emergencia hasta mañana')).toEqual({ kind: 'start' });
  });

  it('a surge for one area is marked, so it goes to the form', () => {
    expect(readSurgeRequest('start a surge for the north side')).toMatchObject({ kind: 'start', area: true });
    expect(readSurgeRequest('activar emergencia en la zona norte')).toMatchObject({ kind: 'start', area: true });
    expect(readSurgeRequest('start a surge downtown until noon')).toMatchObject({ kind: 'start', area: true, until: { kind: 'clock', hour: 12 } });
  });

  it.each([
    'is there a surge tonight', 'is a surge active?', 'surge', 'what is a surge', 'when does the surge end', 'beds during the surge', 'start', 'end',
    'cancel', 'find beds', 'hay una emergencia', 'esto es una emergencia', 'tengo una emergencia', 'start a search', 'end my hold', 'release my hold',
    'we are in a surge', 'the surge started', 'did the surge end',
  ])('%s is not a request', (text) => { expect(readSurgeRequest(text)).toBeNull(); });
});

describe('review 2026-12-22', () => {
  const morning = new Date(2026, 11, 22, 9, 0, 0); // Tue Dec 22 2026, 9:00 AM local
  const at = (text: string) => { const r = readUntil(text); return r ? resolveUntil(r.until, morning) : undefined; };
  const answer = (text: string) => { const u = readUntilAnswer(text); return u ? resolveUntil(u, morning) : undefined; };

  it('"tonight" and "esta noche" mean the evening', () => {
    expect(at('until 11 tonight')).toEqual(new Date(2026, 11, 22, 23, 0, 0));
    expect(at('until 8 tonight')).toEqual(new Date(2026, 11, 22, 20, 0, 0));
    expect(at('hasta las 9 esta noche')).toEqual(new Date(2026, 11, 22, 21, 0, 0));
    expect(at('until 12 tonight')).toEqual(new Date(2026, 11, 23, 0, 0, 0));
    expect(at('until 2am tonight')).toEqual(new Date(2026, 11, 23, 2, 0, 0));
    expect(at('until 10pm tonight')).toEqual(new Date(2026, 11, 22, 22, 0, 0));
  });
  it('a length typed at "Until when?" is a length, with or without "in"', () => {
    expect(answer('6 hours')).toEqual(new Date(2026, 11, 22, 15, 0, 0));
    expect(answer('12 hours')).toEqual(new Date(2026, 11, 22, 21, 0, 0));
    expect(answer('24 hours')).toEqual(new Date(2026, 11, 23, 9, 0, 0));
    expect(answer('in 6 hours')).toEqual(new Date(2026, 11, 22, 15, 0, 0));
    expect(answer('en 6 horas')).toEqual(new Date(2026, 11, 22, 15, 0, 0));
    expect(answer('8am tomorrow')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
    expect(answer('until noon')).toEqual(new Date(2026, 11, 22, 12, 0, 0));
    expect(answer('99 hours')).toBeUndefined();
    expect(answer('a while')).toBeUndefined();
  });
  it('a day, a date or a unit after the time means the time is not read', () => {
    for (const text of ['until 8am friday', 'until 5 degrees', 'until 8am on the 24th', 'until 8 next week', 'hasta las 8 del viernes', 'for 12 hours a day', 'until noon friday', 'until midnight tomorrow']) {
      expect(readUntil(text), text).toBeNull();
    }
    expect(readSurgeRequest('start a surge until 8am friday')).toEqual({ kind: 'start' });
    expect(readSurgeRequest('start a surge until 5 degrees')).toEqual({ kind: 'start' });
  });
  it('a reason may follow the time', () => {
    expect(readSurgeRequest('start a surge until 8am tomorrow because of the cold')).toEqual({ kind: 'start', reason: 'cold', until: { kind: 'clock', hour: 8, minute: 0, day: 'tomorrow' } });
    expect(readSurgeRequest('start a surge for 12 hours for the storm')).toEqual({ kind: 'start', reason: 'storm', until: { kind: 'hours', n: 12 } });
  });
  it('"de mañana" after the time is tomorrow', () => {
    expect(at('hasta el mediodia de mañana')).toEqual(new Date(2026, 11, 23, 12, 0, 0));
    expect(at('hasta las 8 de mañana')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
    expect(at('hasta las 8 de la mañana')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
  });
  it('"the whole county" and "all areas" are the whole CoC, not an area', () => {
    for (const text of ['start a surge for the whole county', 'start a surge for all areas', 'start a surge for the entire area', 'activar emergencia en todo el condado']) {
      expect(readSurgeRequest(text), text).toEqual({ kind: 'start' });
    }
    expect(readSurgeRequest('start a surge for the north side')).toMatchObject({ area: true });
  });
  it('temporary beds and other emergencies are not a surge request', () => {
    for (const text of ['open surge beds', 'enable surge beds', 'open the surge cots', 'declara emergencia medica', 'declarar emergencia médica', 'declarar una emergencia familiar', 'abrir emergencia de salud']) {
      expect(readSurgeRequest(text), text).toBeNull();
    }
  });
});

describe('everyday wording from the first held-back set (2026-12-22)', () => {
  it.each([
    'calling code blue, temps dropping below 20', 'we need to turn on white flag, heat index over 105', 'open up surge now pls', 'put code blue on thru 7 am',
    'declaro emergencia por frio, va a bajar a 15 grados', 'hay que activar la emergencia por la tormenta de hielo, termina el viernes al mediodia',
    'prende bandera blanca, hace demasiado calor', 'empiece la emergencia ya por favor', 'pon bandera blanca hasta las 7 de la manana', 'activen emergencia por frío extremo las proximas 24 hrs',
  ])('%s is a start', (text) => { expect(readSurgeRequest(text)).toMatchObject({ kind: 'start' }); });
  it.each([
    'white flag is over, shut it off', 'cancel code blue', 'deactivate the surge now, weather cleared up', 'pls close out the surge activation',
    'ya se acabo la bandera blanca, apagala', 'cancela la emergencia', 'desactivar el surge, ya mejoró el clima', 'favor de cerrar la activacion de emergencia',
  ])('%s is an end', (text) => { expect(readSurgeRequest(text)).toEqual({ kind: 'end' }); });
  it('reads the reason and the end time out of those sentences, and guesses neither', () => {
    expect(readSurgeRequest('put code blue on thru 7 am')).toEqual({ kind: 'start', until: { kind: 'clock', hour: 7, minute: 0 } });
    expect(readSurgeRequest('activen emergencia por frío extremo las proximas 24 hrs')).toEqual({ kind: 'start', reason: 'cold', until: { kind: 'hours', n: 24 } });
    expect(readSurgeRequest('we need to turn on white flag, heat index over 105')).toEqual({ kind: 'start', reason: 'heat' });
    // "ends Friday at noon" is not an end time chat reads: it is asked
    expect(readSurgeRequest('hay que activar la emergencia por la tormenta de hielo, termina el viernes al mediodia')).toEqual({ kind: 'start', reason: 'storm' });
    expect(readSurgeRequest('calling code blue, temps dropping below 20')).toEqual({ kind: 'start' });
  });
  it('talking about a surge is not asking for one', () => {
    for (const text of ['is the surge over', 'the surge is not over', 'when does code blue end', 'who can cancel a surge', 'surge', 'we had a surge last week', 'la emergencia de ayer', 'cancel']) {
      expect(readSurgeRequest(text), text).toBeNull();
    }
  });
});

describe('surge requests read by what they contain (second blind set, 2026-12-22)', () => {
  it.each([
    'code purple in effect for the next 48 hrs', 'calling a weather emergency for the whole coc', "we're going code blue starting now, ice storm coming", 'surge on for 3 days',
    'emergencia de clima para todo el coc porfa', 'codigo azul activo hasta el domingo', 'arranca el surge por 2 dias',
  ])('%s is a start', (text) => { expect(readSurgeRequest(text)).toMatchObject({ kind: 'start' }); });
  it.each([
    'pls lift the weather emergency', 'stand down from code purple, storm passed', 'favor de cerrar la emergencia de clima', 'desactiva el surge ya paso la tormenta',
  ])('%s is an end', (text) => { expect(readSurgeRequest(text)).toEqual({ kind: 'end' }); });
  it('days are hours, the whole CoC is not an area, and a day of the week is asked', () => {
    expect(readSurgeRequest('code purple in effect for the next 48 hrs')).toEqual({ kind: 'start', until: { kind: 'hours', n: 48 } });
    expect(readSurgeRequest('surge on for 3 days')).toEqual({ kind: 'start', until: { kind: 'hours', n: 72 } });
    expect(readSurgeRequest('surge on for 5 days')).toEqual({ kind: 'start' });
    expect(readSurgeRequest('calling a weather emergency for the whole coc')).toEqual({ kind: 'start' });
    expect(readSurgeRequest('codigo azul activo hasta el domingo')).toEqual({ kind: 'start' });
    expect(readSurgeRequest("we're going code blue starting now, ice storm coming")).toEqual({ kind: 'start', reason: 'storm' });
  });
  it('the signals have vetoes: questions, doubt, denial, the past, and a sentence with both a start and an end word', () => {
    for (const text of [
      'is code blue in effect', 'is the surge on', 'when does the surge start', 'who can call a code blue', 'what does white flag mean', 'code blue was on last night',
      'we had a surge on tuesday', 'the surge is not on', 'do not start the surge', 'if it drops below 20 we go code blue', 'maybe call a code blue', 'start or stop the surge',
      'the shelter across town always runs 20 cots on code blue nights', 'el codigo azul se apaga solo o hay que cerrarlo', 'do we start or wait on the surge',
      'the surge', 'code blue', 'surge beds', 'está activa la emergencia', 'cuándo empieza la emergencia', 'la emergencia fue activada ayer', 'no activen la emergencia', 'si hace frio activamos bandera blanca',
    ]) expect(readSurgeRequest(text), text).toBeNull();
  });
});

describe('end times', () => {
  const now = new Date(2026, 11, 22, 21, 30, 0); // Tue Dec 22 2026, 9:30 PM local
  const at = (text: string) => { const r = readUntil(text); return r ? resolveUntil(r.until, now) : undefined; };

  it('a clock time with no day is the next time the clock shows it', () => {
    expect(at('until 8am')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
    expect(at('until 11pm')).toEqual(new Date(2026, 11, 22, 23, 0, 0));
    expect(at('until 8:30 am')).toEqual(new Date(2026, 11, 23, 8, 30, 0));
    expect(at('hasta las 8 de la mañana')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
    expect(at('hasta las 7 de la tarde')).toEqual(new Date(2026, 11, 23, 19, 0, 0));
  });
  it('tomorrow, noon and midnight', () => {
    expect(at('until 8am tomorrow')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
    expect(at('until noon tomorrow')).toEqual(new Date(2026, 11, 23, 12, 0, 0));
    expect(at('until midnight')).toEqual(new Date(2026, 11, 23, 0, 0, 0));
    expect(at('hasta el mediodia')).toEqual(new Date(2026, 11, 23, 12, 0, 0));
    expect(at('hasta las 8 mañana')).toEqual(new Date(2026, 11, 23, 8, 0, 0));
  });
  it('hours from now', () => {
    expect(at('for 12 hours')).toEqual(new Date(2026, 11, 23, 9, 30, 0));
    expect(at('por 24 horas')).toEqual(new Date(2026, 11, 23, 21, 30, 0));
    expect(at('for two hours')).toEqual(new Date(2026, 11, 22, 23, 30, 0));
  });
  it('a time today that has passed is refused, not moved', () => {
    expect(at('until 8am today')).toBeNull();
    expect(at('hasta las 8 hoy')).toBeNull();
  });
  it('what is no end time', () => {
    for (const text of ['until it warms up', 'for a while', 'until 25', 'for 100 hours', 'until 13pm', 'tomorrow', 'hasta que pase']) expect(readUntil(text), text).toBeNull();
  });
});
