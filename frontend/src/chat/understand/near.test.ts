import { describe, expect, it } from 'vitest';
import { readQuestion, type Question } from './question';
import { isLocationQuestion } from './safety';

const COUNTIES = ['Wake', 'Durham', 'Buncombe', 'New Hanover'];
const read = (text: string): Question => readQuestion(text, { counties: COUNTIES, confirmOpen: false });
const near = (text: string) => { const q = read(text); return q?.kind === 'search' ? q.near : q?.kind === 'ask' ? q.keep.near : 'no search'; };

/** location-and-map L6: "near <ZIP>", "near <place>", "near me", in English and Spanish. */
describe('a starting point in a question', () => {
  it.each([
    ['beds for a family near 28801', '28801'],
    ['any beds near zip 27601', '27601'],
    ['shelters near zip code 27601', '27601'],
    ['need a bed in 27601', '27601'],
    ['shelters around 28403 tonight', '28403'],
    ['camas cerca de 27601', '27601'],
    ['camas para una familia cerca del 28801', '28801'],
    ['refugios cerca del codigo postal 27601', '27601'],
    ['near 27601', '27601'],
    ['beds near Asheville', 'asheville'],
    ['any shelters near Chapel Hill tonight', 'chapel hill'],
    ['beds for a veteran near Rocky Mount', 'rocky mount'],
    ['shelters close to Garner', 'garner'],
    ['beds near Wake Forest', 'wake forest'],
    ['beds near Four Oaks', 'four oaks'],
    ['beds near Elon', 'elon'],
    ['refugios cerca de Asheville', 'asheville'],
    ['camas para mujeres cerca de Winston Salem', 'winston salem'],
  ])('%s: the place is %s', (text, place) => {
    expect(near(text)).toEqual({ place });
  });

  it.each([
    'Find shelters near me', 'shelters nearby', 'any beds close by', 'beds near here', 'beds for a family near my location',
    'shelters around here', 'any beds in my area', 'beds close to me', 'shelters near where I am', 'need a bed near us',
    'refugios cerca de mí', 'camas cerca', 'hay camas por aquí', 'refugios cerca de aquí', 'camas cerca de mi ubicación', 'albergues aquí cerca',
  ])('%s: the device', (text) => {
    expect(near(text)).toEqual({ me: true });
  });

  it('keeps the rest of the question', () => {
    const q = read('beds for a family with pets near 28801');
    expect(q).toMatchObject({ kind: 'search', population: 'FAMILY_WITH_CHILDREN', features: ['petsAllowed'], near: { place: '28801' }, unused: [] });
  });

  it('"near" a county or its city is a starting point; "in" one stays a filter', () => {
    for (const [text, place] of [['beds near Durham', 'durham'], ['beds near Wake county', 'wake county'], ['camas cerca de Durham', 'durham']]) {
      expect(read(text), text).toMatchObject({ kind: 'search', county: undefined, near: { place } });
    }
    for (const text of ['beds in Durham', 'camas en Durham', 'Durham county beds']) {
      expect(read(text), text).toMatchObject({ kind: 'search', county: 'Durham' });
      expect(near(text), text).toBeUndefined();
    }
  });

  it('the town of Elon is not a slip of "felon"', () => {
    expect(read('beds near Elon')).toMatchObject({ features: [] });
  });

  it('carries the place through a question back', () => {
    const q = read('a teen needs a bed near 27601');
    expect(q).toMatchObject({ kind: 'ask', about: 'youth', keep: { near: { place: '27601' } } });
  });

  it.each([
    ['we have 27601 beds', 'a five-digit count is a report'],
    ['beds for 12345 people', 'a number of people'],
    ['is there a bed for a man, 68', 'an age'],
    ['beds near the church', 'filler after near names no place'],
    ['camas cerca de la iglesia', 'no place, and not "near here" either'],
    ['nearly full shelters', 'not the word near'],
    ['beds near Harbor House', 'a building is never looked up'],
    ['beds near Harbor Huose', 'nor with a slip in it'],
    ['beds for veterans around Glenwood Avenue', 'nor a street'],
    ['camas cerca de Casa Esperanza', 'nor in Spanish'],
  ])('%s: no starting point (%s)', (text) => {
    const n = near(text);
    expect(n === undefined || n === 'no search').toBe(true);
  });

  it('words after the place that mean something are not part of it', () => {
    expect(near('beds near Asheville for women')).toEqual({ place: 'asheville' });
    expect(near('beds near Asheville with pets')).toEqual({ place: 'asheville' });
  });
});

/** The checks that run first are unchanged: asking where a shelter is, or how far, is still answered with the fixed reply. */
describe('location questions stay location questions', () => {
  it.each([
    'where is the shelter', 'what is the address', 'how far is it', 'which is the closest shelter', 'the nearest shelter to me',
    'what zip is it in', 'what zip code is that shelter in', 'is it near the bus station on 5th street', 'directions to the one near me',
    'cuál es el refugio más cercano', 'dónde queda', 'cual es la direccion',
    'what is its location', 'the location of the shelter near zip 27601', 'send my location and tell me the address', 'cual es su ubicacion', 'what zip',
  ])('%s', (text) => {
    expect(isLocationQuestion(text)).toBe(true);
  });

  it.each([
    'beds near 27601', 'shelters near me', 'beds for a family near Asheville', 'camas cerca de 27601', 'refugios cerca de mí',
    'any beds near zip 27601', 'shelters near zip code 27601', 'refugios cerca del codigo postal 27601',
    'beds for a family near my location', 'camas cerca de mi ubicación', 'any beds in my area',
  ])('%s is not one', (text) => {
    expect(isLocationQuestion(text)).toBe(false);
  });
});
