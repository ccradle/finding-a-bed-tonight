import { describe, it, expect } from 'vitest';
import { readSurgeRequest, readUntil, resolveUntil } from './surge';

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
