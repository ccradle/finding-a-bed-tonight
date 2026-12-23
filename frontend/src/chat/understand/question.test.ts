import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { CATALOGUE } from '../parser/catalogue';
import { expandTemplate } from '../parser/corpus';
import { QUESTIONS } from '../questions/questions.corpus';
import { readQuestion, slipsOfQuestionWord, type Question, type QuestionSearch } from './question';

/** chat-natural-questions D4, D5, D12; tasks 5.1 to 5.7. The corpus (questions.corpus.test.ts) is the wider gate. */
const COUNTIES = ['Wake', 'Durham', 'Person', 'Union', 'Onslow', 'Pitt', 'Craven', 'New Hanover', 'Orange'];
const read = (text: string, confirmOpen = false): Question => readQuestion(text, { counties: COUNTIES, confirmOpen });
const search = (text: string): QuestionSearch => {
  const q = read(text);
  expect(q?.kind, `${text} -> ${JSON.stringify(q)}`).toBe('search');
  return q as QuestionSearch;
};
const about = (text: string) => { const q = read(text); return q?.kind === 'ask' ? q.about : q?.kind ?? 'nothing'; };

describe('people to groups (D5)', () => {
  it.each([
    ['What beds are available for men?', 'SINGLE_ADULT', [], true],
    ['a bed for a guy', 'SINGLE_ADULT', [], true],
    ['hay camas para un hombre esta noche', 'SINGLE_ADULT', [], true],
    ['beds for a woman', 'WOMEN_ONLY', ['SINGLE_ADULT'], true],
    ['busco un lugar para una mujer', 'WOMEN_ONLY', ['SINGLE_ADULT'], true],
    ['women only beds', 'WOMEN_ONLY', [], false],
    ['camas solo para mujeres', 'WOMEN_ONLY', [], false],
    ['is there room for a mother and two kids', 'FAMILY_WITH_CHILDREN', [], false],
    ['dad with his son needs a bed', 'FAMILY_WITH_CHILDREN', [], false],
    ['a woman with 2 kids needs a bed', 'FAMILY_WITH_CHILDREN', [], false],
    ['una mamá con dos niños', 'FAMILY_WITH_CHILDREN', [], false],
    ['family of 4 needs a place', 'FAMILY_WITH_CHILDREN', [], false],
    ['a minor needs a bed', 'YOUTH_UNDER_18', [], false],
    ['bed for a 17 year old', 'YOUTH_UNDER_18', [], false],
    ['I need somewhere for a 19 year old', 'YOUTH_18_24', [], false],
    ['un muchacho de 20 años, ¿hay cupo?', 'YOUTH_18_24', [], false],
    ['bed for a 30 year old', 'SINGLE_ADULT', [], false],
    ['wheelchair accessible bed for a man, 68', 'SINGLE_ADULT', [], true],
    ['do you have beds for veterans', 'VETERAN', [], false],
    ['female veteran needs a bed', 'VETERAN', [], true],
    ['beds for a single adult', 'SINGLE_ADULT', [], false],
  ])('%s', (text, population, also, genderNote) => {
    const q = search(text);
    expect(q.population).toBe(population);
    expect(q.also).toEqual(also);
    expect(q.genderNote).toBe(genderNote);
  });

  it("the speaker's own child under 18 is a family search, with the note about ages", () => {
    for (const text of ['Will they take my 16-year-old son?', 'mi hija de 15 necesita un lugar', 'my baby and I need a bed']) {
      const q = search(text);
      expect(q.population, text).toBe('FAMILY_WITH_CHILDREN');
      expect(q.childAgeNote, text).toBe(true);
    }
  });

  it.each([
    ['my son needs a bed', 'childAge'], ['my 22 year old son needs a bed', 'adultChild'], ["he's 16, his mom is here, any beds", 'parent'],
    ['shelter for a teenager', 'youth'], ['una cama para un joven', 'youth'], ['looking for a bed for a pregnant woman', 'pregnant'], ['cama para una mujer embarazada', 'pregnant'],
    ['couple needs a place to stay', 'couple'], ['somos pareja, ¿nos podemos quedar juntos?', 'couple'], ['my wife and I need a bed', 'couple'],
    ['beds for men and families', 'group'], ['beds for veterans and families', 'group'], ['a mom needs a bed', 'who'],
    ['beds but not for families', 'negation'], ['camas pero no para familias', 'negation'], ['a bed, no dogs', 'negation'],
  ])('asks instead of guessing: %s', (text, expected) => {
    expect(about(text)).toBe(expected);
  });

  it('a question back keeps the county and the needs, and offers the groups it is choosing between', () => {
    const q = read('bed for a teenager in Wake county with a dog');
    expect(q).toMatchObject({ kind: 'ask', about: 'youth', keep: { county: 'Wake', features: ['petsAllowed'] }, options: ['YOUTH_UNDER_18', 'YOUTH_18_24'] });
  });

  it('a number is an age only with an age marker', () => {
    expect(search('beds for 3 women')).toMatchObject({ population: 'WOMEN_ONLY', unused: [] });
    expect(search('mom with 2 kids needs somewhere tonight')).toMatchObject({ population: 'FAMILY_WITH_CHILDREN', unused: [] });
    expect(search('female patient 62 in a wheelchair needs a bed')).toMatchObject({ population: 'WOMEN_ONLY', unused: ['62'] });
  });

  it('"you guys" is not a man, and a sentence that is not about a bed asks nothing', () => {
    expect(read('can you guys find a bed')).toMatchObject({ kind: 'search', genderNote: false });
    for (const text of ['my son plays football', 'my wife and I had dinner', 'she is pregnant', 'he is 16']) expect(read(text), text).toBeNull();
  });
});

describe('needs, as whole phrases before the negation check (D4 step 2)', () => {
  it.each([
    ['single male, no id', ['idNotRequired']], ['no tengo identificación', ['idNotRequired']], ['shelter that does not require ID', ['idNotRequired']],
    ['he has been drinking, who will take him', ['sobrietyNotRequired']], ['shelter with no sobriety requirement', ['sobrietyNotRequired']],
    ['he can just walk in, no referral, what\'s open', ['referralNotRequired']],
    ['beds that take people with a record', ['acceptsFelonies']], ['felony from 2009, what\'s open', ['acceptsFelonies']],
    ['need a place that takes his dog', ['petsAllowed']], ['busco un albergue que acepte perros', ['petsAllowed']],
    ['wheelchair accessible beds', ['wheelchairAccessible']], ['a man in a wheelchair with a dog needs a bed', ['petsAllowed', 'wheelchairAccessible']],
  ])('%s', (text, features) => {
    const q = search(text);
    expect([...q.features].sort()).toEqual([...features].sort());
    expect(q.unused, text).toEqual([]);
  });

  it('a need word that is not a need is reported, never searched on', () => {
    const q = search('he is afraid of dogs, any beds');
    expect(q.features).toEqual([]);
    expect(q.unused).toEqual(['afraid of dogs']);
  });

  it('a service animal is not a pet: the words are reported and the pets filter is not applied', () => {
    const cases: Array<[string, string]> = [
      ['beds for a man with a service dog', 'service dog'],
      ['find beds with a service dog', 'service dog'],
      ['any beds that take service animals?', 'service animals'],
      ['beds for a single adult with a guide dog', 'guide dog'],
      ['camas para un hombre con perro de servicio', 'perro de servicio'],
      ['hay camas para una mujer con perro guía', 'perro guía'],
    ];
    for (const [text, words] of cases) {
      const q = search(text);
      expect(q.features, text).toEqual([]);
      expect(q.unused, text).toContain(words);
    }
    // a pet is still a pet
    expect(search('beds for a man with a dog').features).toEqual(['petsAllowed']);
    expect(search('camas para un hombre con perro').features).toEqual(['petsAllowed']);
  });
});

describe('gate: what is never a search (D4 step 1)', () => {
  it.each([
    'we have 3 open beds', 'tenemos 2 camas libres', 'we are full', 'estamos llenos', 'two beds are broken', 'which shelters are full', 'add a shelter', 'someone just left', '2 people checked in',
    'hold a bed for a woman', 'release my hold', 'cancel the bed for the man', 'reserva una cama para una mujer', 'update the beds for families', 'export the beds report',
    'the first one', 'how many beds does the first one have', 'does it take dogs', 'Do they accept pets at this shelter?', 'How long can I stay in a shelter program?',
    'And where did you guys sleep or stay last night?', 'when does the shelter open',
  ])('%s', (text) => {
    expect(read(text)?.kind ?? 'nothing', text).not.toBe('search');
  });

  it('a number of beds with a state and no request gets the "nothing was changed" reply', () => {
    expect(read('two beds look empty but those folks are in the hospital and coming back')).toEqual({ kind: 'setAside' });
    expect(read('are there 2 beds open')?.kind).toBe('search');
  });

  it('"left" and "released" block only when they are the report', () => {
    expect(read('any beds left tonight')).toMatchObject({ kind: 'search', unused: [] });
    expect(read('he is being released tomorrow and needs a bed')).toMatchObject({ kind: 'search', unused: ['released tomorrow'] });
    expect(read('do we have 2 beds for a family')).toMatchObject({ kind: 'search', population: 'FAMILY_WITH_CHILDREN' });
  });

  it('a bed word with words nobody understood is not a search', () => {
    for (const text of ['el nombre del refugio', 'bed frame assembly instructions', 'the shelter newsletter', 'who is staying at Harbor House', 'tell me about Harbor House']) expect(read(text), text).toBeNull();
  });

  it('details alone start a search, but not beside a pronoun or while a Confirm card is open', () => {
    expect(read('Onslow')).toMatchObject({ kind: 'search', county: 'Onslow' });
    expect(read('women')).toMatchObject({ kind: 'search', population: 'WOMEN_ONLY' });
    expect(read('he has been drinking')).toBeNull();
    expect(read('my dog')).toBeNull();
    expect(read('women', true)).toBeNull();
    expect(read('Onslow', true)).toBeNull();
  });

  it('no sample of any template that is not a search produces a search (task 5.5)', () => {
    const g = buildGrammar({ en, es, counties: COUNTIES });
    const wrong: string[] = [];
    let n = 0;
    for (const def of CATALOGUE) {
      if (def.intent === 'search_beds') continue;
      for (const s of expandTemplate(g, def, 200, 7)) {
        n += 1;
        if (read(s.sentence)?.kind === 'search') wrong.push(`${def.intent}: ${s.sentence}`);
      }
    }
    expect(n).toBeGreaterThan(500);
    expect(wrong.slice(0, 40)).toEqual([]);
  }, 30_000); // a sweep over every template: seconds of CPU, more on a busy runner
});

describe('counties (D4 step 5)', () => {
  it('a county that is an ordinary word counts only after a place word or beside "county"', () => {
    expect(search('a bed for a person').county).toBeUndefined();
    expect(search('find beds for a union member').county).toBeUndefined();
    expect(search('beds in Person').county).toBe('Person');
    expect(search('Person county beds').county).toBe('Person');
    expect(search('camas en el condado de Union').county).toBe('Union');
    expect(search('are there any beds open in Wake').county).toBe('Wake');
    expect(read('Wake')).toMatchObject({ kind: 'search', county: 'Wake' });
  });
  it('other counties count anywhere, and a place chat does not know is reported', () => {
    expect(search('Onslow beds').county).toBe('Onslow');
    expect(search('beds in New Hanover for a man')).toMatchObject({ county: 'New Hanover', population: 'SINGLE_ADULT', unused: [] });
    expect(search('beds in Jacksonville')).toMatchObject({ unused: ['Jacksonville'] });
    expect(search('beds near the hospital').unused).toEqual(['near the hospital']);
  });
  it('every North Carolina county name that is an ordinary word or a common name needs that context', () => {
    // checked 2026-12-20 against the list of the 100 North Carolina counties
    for (const name of ['Person', 'Union', 'Wake', 'Orange', 'Dare', 'Clay', 'Lee', 'Gates', 'Craven', 'Greene', 'Martin', 'Jackson', 'Washington', 'Wayne', 'Wilson', 'Franklin', 'Moore', 'Nash', 'Jones', 'Hyde']) {
      const q = readQuestion(`a bed for ${name}`, { counties: [name], confirmOpen: false });
      expect(q?.kind === 'search' ? q.county : undefined, name).toBeUndefined();
      expect(readQuestion(`beds in ${name}`, { counties: [name], confirmOpen: false }), name).toMatchObject({ kind: 'search', county: name });
    }
  });
});

describe('unused words and totals (D4 step 6, D7)', () => {
  it('words that were not used are reported in the user\'s own spelling and order', () => {
    expect(search('Beds for a man near the VA Hospital, ground level').unused).toEqual(['near the VA Hospital', 'ground level']);
    expect(search('client getting out tomorrow needs a bed').unused).toEqual(['tomorrow']);
    expect(search('una cama para un hombre cerca de la clínica').unused).toEqual(['cerca de la clínica']);
  });
  it('"how many" asks for a total', () => {
    expect(search('how many beds are open for women')).toMatchObject({ howMany: true, population: 'WOMEN_ONLY', unused: [] });
    expect(search('cuántas camas hay para mujeres')).toMatchObject({ howMany: true, unused: [] });
    expect(search('any beds for women').howMany).toBe(false);
  });
});

describe('spelling slips (D12)', () => {
  it.each([
    ['fnid beds for a famly', 'FAMILY_WITH_CHILDREN'], ['beds for wemon', 'WOMEN_ONLY'], ['beds for vetrans', 'VETERAN'], ['beds for a veteren', 'VETERAN'],
    ['camas para una famlia', 'FAMILY_WITH_CHILDREN'], ['camas para un hmobre', 'SINGLE_ADULT'], ['beds for a womna', 'WOMEN_ONLY'],
  ])('%s', (text, population) => {
    expect(search(text)).toMatchObject({ population, unused: [] });
  });

  it('an ordinary word is never corrected', () => {
    for (const [text, word] of [['a bed for my other friend', 'other'], ['el nombre del refugio', 'nombre'], ['I need an expert', 'expert'], ['cama sobre todo limpia', 'sobre']] as const) {
      const q = read(text);
      expect(q?.kind === 'search' ? q.population : undefined, `${word} in "${text}"`).toBeUndefined();
    }
    expect(read('I need an expert')).toBeNull();
  });

  it('an action word is corrected too, but only to block a search', () => {
    for (const text of ['relase my hold', 'relase the bed for a man', 'cancle the bed for a woman', 'udpate beds for families']) expect(read(text), text).toEqual({ kind: 'blocked' });
  });

  it('a slip that fits two counties is left as typed and reported; a short word is never corrected', () => {
    expect(readQuestion('beds in Durhaa', { counties: ['Durham', 'Durhan'], confirmOpen: false })).toMatchObject({ kind: 'search', unused: ['Durhaa'] });
    expect(readQuestion('beds in Durhm', { counties: ['Durham'], confirmOpen: false })).toMatchObject({ kind: 'search', county: 'Durham', unused: [] });
    expect(search('find beds for a mam').population).toBeUndefined();
  });

  it('the rule, run over every word in our own messages and question sets, changes no real word (task 5.7)', () => {
    const texts = [...Object.values(en as Record<string, string>), ...Object.values(es as Record<string, string>), ...QUESTIONS.map((row) => row[2])];
    const seen = new Set<string>();
    for (const text of texts) for (const w of text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['‘’]/g, '').split(/[^a-z]+/)) if (w.length >= 4) seen.add(w);
    // slips written into the question sets on purpose
    const meant = new Set(['vetran', 'famlia', 'fnid', 'famly', 'wemon', 'tonite', 'relase', 'adress', 'direcion', 'wher', 'shelterr', 'addres', 'vetrans', 'durhaa', 'locaton', 'refujio']);
    const changed: string[] = [];
    for (const w of seen) {
      if (meant.has(w)) continue;
      const near = slipsOfQuestionWord(w);
      if (near.length) changed.push(`${w} -> ${near.join('/')}`);
    }
    if (process.env.SLIPS_OUT) writeFileSync(process.env.SLIPS_OUT, changed.join('\n'));
    expect(seen.size).toBeGreaterThan(1500);
    expect(changed).toEqual([]);
  });
});
