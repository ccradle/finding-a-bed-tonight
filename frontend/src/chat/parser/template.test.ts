import { describe, it, expect } from 'vitest';
import { compileTemplate, matchTemplate, type SlotSpec } from './template';
import { buildLexicon } from '../lexicon/lexicon';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildPopulationLexicon, buildFeatureLexicon } from '../lexicon/lexicon';

const colour = buildLexicon({ RED: ['red', 'rojo'], BLUE: ['blue', 'azul'] });
const slots: Record<string, SlotSpec> = {
  colour: { kind: 'lexicon', lexicon: colour },
  n: { kind: 'number' },
  population: { kind: 'lexicon', lexicon: buildPopulationLexicon(en, es) },
  feature: { kind: 'lexicon', lexicon: buildFeatureLexicon(en, es) },
};

describe('template compiler (design D2)', () => {
  it('matches a literal sentence, folded and whitespace-flexible', () => {
    const t = compileTemplate('show my holds', slots);
    expect(matchTemplate(t, '  Show   MY holds ')).not.toBeNull();
    expect(matchTemplate(t, 'show holds')).toBeNull();
  });

  it('(a|b) is a required alternative', () => {
    const t = compileTemplate('(find|search) beds', slots);
    expect(matchTemplate(t, 'find beds')).not.toBeNull();
    expect(matchTemplate(t, 'search beds')).not.toBeNull();
    expect(matchTemplate(t, 'beds')).toBeNull();
  });

  it('[x] and [a|b] are optional', () => {
    const t = compileTemplate('[please] (find|search) [for] beds', slots);
    for (const s of ['find beds', 'please search for beds', 'search beds', 'please find beds']) {
      expect(matchTemplate(t, s), s).not.toBeNull();
    }
  });

  it('nested groups compile', () => {
    const t = compileTemplate('[(show|list) me] [my] holds', slots);
    expect(matchTemplate(t, 'show me my holds')).not.toBeNull();
    expect(matchTemplate(t, 'holds')).not.toBeNull();
    expect(matchTemplate(t, 'me holds')).toBeNull();
  });

  it('{slot} captures a lexicon form by name, strictly first', () => {
    const t = compileTemplate('paint it {colour}', slots);
    const m = matchTemplate(t, 'Paint it ROJO');
    expect(m?.mode).toBe('strict');
    expect(m?.groups.colour).toBe('rojo');
  });

  it('falls back to a loose capture for a typo so the lexicon can fuzzy-resolve', () => {
    const t = compileTemplate('beds for {population}', slots);
    const m = matchTemplate(t, 'beds for familes');
    expect(m?.mode).toBe('loose');
    expect(m?.groups.population).toBe('familes');
  });

  it('{n:number} captures digits or number words', () => {
    const t = compileTemplate('{n} (singles|families) left', slots);
    expect(matchTemplate(t, '2 singles left')?.groups.n).toBe('2');
    expect(matchTemplate(t, 'twelve families left')?.groups.n).toBe('twelve');
    // a number is one token; a second word is not swallowed into the slot
    expect(matchTemplate(t, 'twenty one families left')).toBeNull();
  });

  it('diacritics in the template and the input both fold', () => {
    const t = compileTemplate('camas para mañana', slots);
    expect(matchTemplate(t, 'CAMAS PARA MANANA')).not.toBeNull();
  });

  it('rejects an unknown slot at compile time', () => {
    expect(() => compileTemplate('beds in {county}', slots)).toThrow(/unknown slot/);
  });

  it('rejects unbalanced brackets', () => {
    expect(() => compileTemplate('find [beds', slots)).toThrow(/Unbalanced/);
  });

  it('records slot names in order of appearance', () => {
    const t = compileTemplate('{n} {colour} beds', slots);
    expect(t.slots).toEqual(['n', 'colour']);
  });

  it('rejects a slot used twice (named groups must be unique)', () => {
    expect(() => compileTemplate('{n} {colour} and {n}', slots)).toThrow(/appears twice/);
  });

  it('a hyphenated number word survives inside a slot', () => {
    const t = compileTemplate('{n} beds', slots);
    expect(matchTemplate(t, 'twenty-one beds')?.groups.n).toBe('twenty-one');
  });

  it('a population form with a feature in the same sentence binds both', () => {
    const t = compileTemplate('[find] beds for [a] {population} with {feature}', slots);
    const m = matchTemplate(t, 'find beds for a family with pets');
    expect(m?.groups.population).toBe('family');
    expect(m?.groups.feature).toBe('pets');
  });
});
