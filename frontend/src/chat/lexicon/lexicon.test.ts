import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import {
  buildCountyLexicon, buildFeatureLexicon, buildPopulationLexicon, buildShelterTypeLexicon,
  matchLexicon, POPULATION_LABEL_KEYS, allForms,
} from './lexicon';
import { POPULATION_TYPE_I18N } from '../../utils/populationTypeLabels';

describe('slot lexicons derived from the catalogues (design D3)', () => {
  const population = buildPopulationLexicon(en, es);
  const shelterType = buildShelterTypeLexicon(en, es);
  const feature = buildFeatureLexicon(en, es);
  const county = buildCountyLexicon(['Wake', 'Durham', 'Johnston', 'Orange']);

  it('population labels from en.json and es.json resolve to the enum', () => {
    expect(matchLexicon(population, en['search.family'])?.canonical).toBe('FAMILY_WITH_CHILDREN');
    expect(matchLexicon(population, es['search.family'])?.canonical).toBe('FAMILY_WITH_CHILDREN');
    expect(matchLexicon(population, es['search.singleAdult'])?.canonical).toBe('SINGLE_ADULT');
  });

  it('the lexicon label map stays in step with populationTypeLabels.ts', () => {
    for (const [enumValue, key] of Object.entries(POPULATION_LABEL_KEYS)) {
      expect(POPULATION_TYPE_I18N[enumValue], enumValue).toBe(key);
    }
  });

  it('colloquial synonyms and diacritic-free Spanish resolve', () => {
    expect(matchLexicon(population, 'familias')?.canonical).toBe('FAMILY_WITH_CHILDREN');
    expect(matchLexicon(population, 'singles')?.canonical).toBe('SINGLE_ADULT');
    expect(matchLexicon(feature, 'Mascotas')?.canonical).toBe('petsAllowed');
    expect(matchLexicon(feature, 'silla de ruedas')?.canonical).toBe('wheelchairAccessible');
  });

  it('shelter types come from every shelter.type.* key without a grammar edit', () => {
    expect(matchLexicon(shelterType, en['shelter.type.TRANSITIONAL'])?.canonical).toBe('TRANSITIONAL');
    expect(matchLexicon(shelterType, es['shelter.type.REENTRY_TRANSITIONAL'])?.canonical).toBe('REENTRY_TRANSITIONAL');
    expect(shelterType.entries.size).toBeGreaterThanOrEqual(8);
  });

  it('one typo is tolerated for values of 5+ characters', () => {
    expect(matchLexicon(county, 'Durhm')?.canonical).toBe('Durham');
    expect(matchLexicon(county, 'Durhm')?.distance).toBe(1);
    expect(matchLexicon(county, 'Wak')).toBeNull(); // short values: exact only
    expect(matchLexicon(county, 'Wake')?.canonical).toBe('Wake');
    expect(matchLexicon(county, 'condado de wake')?.canonical).toBe('Wake');
  });

  it('refuses an ambiguous fuzzy match rather than guessing', () => {
    const lex = buildCountyLexicon(['Durham', 'Durhan']);
    // "Durhax" is one edit from both canonicals → refuse
    expect(matchLexicon(lex, 'Durhax')).toBeNull();
    // unambiguous one-edit still resolves
    expect(matchLexicon(buildCountyLexicon(['Durham']), 'Durhax')?.canonical).toBe('Durham');
  });

  it('never exposes a raw enum code as a surface form', () => {
    for (const form of allForms(population)) expect(form).not.toMatch(/^[a-z_]+_[a-z_]+$/);
  });
});
