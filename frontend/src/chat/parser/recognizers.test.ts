import { describe, it, expect } from 'vitest';
import { tableRecognizer as r, resolvePeriod, numberWords, periodForms } from './recognizers';

const EN = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
const ES = ['cero','uno','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce','trece','catorce','quince','dieciséis','diecisiete','dieciocho','diecinueve','veinte'];

describe('built-in number table (design D4)', () => {
  it('every English cardinal 0–20', () => { EN.forEach((w, i) => expect(r.number(w), w).toBe(i)); });
  it('every Spanish cardinal 0–20, with and without accents', () => {
    ES.forEach((w, i) => expect(r.number(w), w).toBe(i));
    expect(r.number('dieciseis')).toBe(16);
  });
  it('digits, articles and gender forms', () => {
    expect(r.number('12')).toBe(12);
    expect(r.number('a')).toBe(1); expect(r.number('an')).toBe(1);
    expect(r.number('una')).toBe(1); expect(r.number('un')).toBe(1);
    expect(r.number('Two')).toBe(2);
  });
  it('unknown words are null, not guessed', () => {
    expect(r.number('twenty-five')).toBeNull();
    expect(r.number('many')).toBeNull();
    expect(r.number('')).toBeNull();
  });
  it('table exports are non-empty for the corpus and slot regex', () => {
    expect(numberWords().length).toBeGreaterThan(40);
    expect(periodForms()[0].length).toBeGreaterThanOrEqual(periodForms().at(-1)!.length);
  });
});

describe('period words → date ranges', () => {
  const today = new Date(2026, 11, 15); // 2026-12-15 local
  it('tonight / esta noche / hoy', () => {
    for (const w of ['tonight', 'Esta noche', 'hoy', 'today']) expect(r.period(w, today), w).toEqual({ key: 'tonight', from: '2026-12-15', to: '2026-12-15' });
  });
  it('tomorrow / mañana (folded)', () => {
    expect(r.period('mañana', today)?.from).toBe('2026-12-16');
    expect(r.period('MANANA', today)?.key).toBe('tomorrow');
  });
  it('last 7 nights is seven inclusive nights ending today', () => {
    for (const w of ['last 7 nights', 'last seven nights', 'últimas 7 noches', 'la semana pasada']) {
      expect(r.period(w, today), w).toEqual({ key: 'last7', from: '2026-12-09', to: '2026-12-15' });
    }
  });
  it('this month runs from the 1st through today (spec scenario)', () => {
    expect(r.period('this month', today)).toEqual({ key: 'thisMonth', from: '2026-12-01', to: '2026-12-15' });
    expect(r.period('este mes', today)?.key).toBe('thisMonth');
  });
  it('last month is the whole previous calendar month, across a year boundary', () => {
    expect(r.period('last month', new Date(2027, 0, 10))).toEqual({ key: 'lastMonth', from: '2026-12-01', to: '2026-12-31' });
    expect(r.period('el mes pasado', today)?.from).toBe('2026-11-01');
  });
  it('unknown periods are null', () => {
    expect(r.period('next Tuesday', today)).toBeNull();
    expect(r.period('between the 3rd and 10th', today)).toBeNull();
  });
  it('resolvePeriod is deterministic for a given today', () => {
    expect(resolvePeriod('last30', today).from).toBe('2026-11-16');
  });
});
