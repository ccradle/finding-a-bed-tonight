import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar, parseUtterance, parseCandidates, isTie } from './parser';

const g = buildGrammar({ en, es, counties: ['Wake', 'Durham', 'Johnston', 'Orange'] });

describe('candidates, ties and ambiguity', () => {
  it('parseCandidates returns every resolving template, best first', () => {
    const c = parseCandidates(g, 'beds', 'en');
    expect(c.length).toBeGreaterThan(1);
    expect(c.every((x) => x.intent === 'search_beds')).toBe(true);
    expect(c[0].bound).toBeGreaterThanOrEqual(c[c.length - 1].bound);
  });
  it('isTie needs equal evidence and different intents', () => {
    const [a, b] = parseCandidates(g, 'find beds for a family in Wake', 'en');
    expect(isTie(a, b)).toBe(false); // same intent
    expect(isTie(a, undefined)).toBe(false);
  });
  it('a county one edit from two counties is reported as ambiguous, not guessed', () => {
    const g2 = buildGrammar({ en, es, counties: ['Durham', 'Durhan'] });
    const p = parseUtterance(g2, 'beds in Durhaa', 'en');
    expect(p?.ambiguous).toEqual({ slot: 'county', options: ['Durham', 'Durhan'] });
    expect(p?.slots.county).toBeUndefined();
  });
});

describe('parseUtterance — spec scenarios (chat-intent-grammar)', () => {
  it('English search sentence matches', () => {
    const p = parseUtterance(g, 'find beds for a family with pets in Wake', 'en');
    expect(p?.intent).toBe('search_beds');
    expect(p?.slots).toMatchObject({ population: 'FAMILY_WITH_CHILDREN', features: ['petsAllowed'], county: 'Wake' });
  });
  it('Spanish search sentence yields the same slots', () => {
    const p = parseUtterance(g, 'busca camas para una familia con mascotas en Wake', 'es');
    expect(p?.intent).toBe('search_beds');
    expect(p?.slots).toMatchObject({ population: 'FAMILY_WITH_CHILDREN', features: ['petsAllowed'], county: 'Wake' });
  });
  it('both grammars run every turn: Spanish utterance under an English UI', () => {
    const p = parseUtterance(g, 'tres familias ingresaron', 'en');
    expect(p?.intent).toBe('update_counts');
    expect(p?.slots.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', delta: 3 }]);
    expect(p?.lang).toBe('es');
  });
  it('unmatched utterance yields null', () => {
    expect(parseUtterance(g, 'what is the weather like', 'en')).toBeNull();
    expect(parseUtterance(g, '', 'en')).toBeNull();
  });
  it('one typo in a county resolves (Durhm → Durham)', () => {
    const p = parseUtterance(g, 'camas para familia en Durhm', 'es');
    expect(p?.slots.county).toBe('Durham');
  });
  it('number words become signed counts', () => {
    expect(parseUtterance(g, 'two singles left', 'en')?.slots.counts).toEqual([{ unit: 'SINGLE_ADULT', delta: -2 }]);
    expect(parseUtterance(g, 'add 4 families', 'en')?.slots.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', delta: 4 }]);
    expect(parseUtterance(g, 'dos solteros salieron', 'en')?.slots.counts).toEqual([{ unit: 'SINGLE_ADULT', delta: -2 }]);
  });
  it("Sandra's three-tap sentence: absolute occupied count", () => {
    expect(parseUtterance(g, 'family beds 12 occupied', 'en')?.slots.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', occupied: 12 }]);
    expect(parseUtterance(g, 'camas de familias en 12 ocupadas', 'es')?.slots.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', occupied: 12 }]);
  });
  it('period words become a date range', () => {
    const p = parseUtterance(g, 'unmet demand this month', 'en');
    expect(p?.intent).toBe('unmet_demand');
    expect(p?.slots.period?.key).toBe('thisMonth');
    expect(parseUtterance(g, 'demanda insatisfecha de la semana pasada', 'es')?.slots.period?.key).toBe('last7');
  });
  it('shelter type from the catalogue, two features joined by and', () => {
    const p = parseUtterance(g, 'any reentry beds for a veteran with pets and wheelchair in Johnston', 'en');
    expect(p?.intent).toBe('search_beds');
    expect(p?.slots).toMatchObject({ shelterTypes: ['REENTRY_TRANSITIONAL'], population: 'VETERAN', county: 'Johnston' });
    expect(p?.slots.features?.sort()).toEqual(['petsAllowed', 'wheelchairAccessible']);
  });
  it('hold, release, my holds, help, cancel, open form', () => {
    expect(parseUtterance(g, 'hold a bed at Hope House', 'en')).toMatchObject({ intent: 'place_hold', slots: { shelter: 'hope house' } });
    expect(parseUtterance(g, 'reserve the first one', 'en')?.intent).toBe('place_hold');
    expect(parseUtterance(g, 'release my hold', 'en')?.intent).toBe('release_hold');
    expect(parseUtterance(g, 'cancel the hold on Hope House', 'en')).toMatchObject({ intent: 'release_hold', slots: { reservation: 'hope house' } });
    expect(parseUtterance(g, 'client is not coming', 'en')?.intent).toBe('release_hold');
    expect(parseUtterance(g, 'my holds', 'en')?.intent).toBe('my_holds');
    expect(parseUtterance(g, 'mis reservas', 'en')?.intent).toBe('my_holds');
    expect(parseUtterance(g, 'help', 'es')?.intent).toBe('help');
    expect(parseUtterance(g, 'cancelar', 'en')?.intent).toBe('cancel');
    expect(parseUtterance(g, 'never mind', 'en')?.intent).toBe('cancel');
    expect(parseUtterance(g, 'open the form', 'en')?.intent).toBe('open_form');
  });
  it('no template yields an address: "where is" does not parse to anything', () => {
    expect(parseUtterance(g, 'where is Safe Haven', 'en')).toBeNull();
    expect(parseUtterance(g, 'donde esta Casa Segura', 'es')).toBeNull();
  });
  it('tie-break: an ambiguous one-word utterance follows the UI locale', () => {
    // "no" is a cancel word in both catalogues
    expect(parseUtterance(g, 'no', 'es')?.lang).toBe('es');
    expect(parseUtterance(g, 'no', 'en')?.lang).toBe('en');
  });
});
