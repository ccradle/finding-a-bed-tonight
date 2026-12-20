/**
 * Number and period recognition (design D4, 2026-12-15): a built-in en/es table
 * behind the `NumberDateRecognizer` seam. Stage 1 needs cardinals 0–20 and a
 * closed set of relative periods; Microsoft Recognizers-Text was reviewed and
 * rejected on size (11 MB). If the miss metric ever shows forms outside this
 * table, extend the table; if it shows real date arithmetic, a recogniser can
 * be plugged in behind the same interface.
 */
import { fold } from './text';

export interface Period {
  /** inclusive ISO dates (YYYY-MM-DD) in the device's local calendar */
  from: string;
  to: string;
  /** stable key for replies and deep links */
  key: 'tonight' | 'tomorrow' | 'yesterday' | 'last7' | 'last30' | 'thisMonth' | 'lastMonth';
}

export interface NumberDateRecognizer {
  number(text: string): number | null;
  period(text: string, today?: Date): Period | null;
}

const EN_NUMBERS: Record<string, number> = {
  zero: 0, no: 0, none: 0, one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};
const ES_NUMBERS: Record<string, number> = {
  cero: 0, ninguno: 0, ninguna: 0, uno: 1, un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6,
  siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
};

/** Period surface forms → key. All folded (no diacritics). */
const PERIODS: Record<string, Period['key']> = {
  // en
  tonight: 'tonight', today: 'tonight', 'this evening': 'tonight',
  tomorrow: 'tomorrow', 'tomorrow night': 'tomorrow',
  yesterday: 'yesterday', 'last night': 'yesterday',
  'last 7 nights': 'last7', 'last seven nights': 'last7', 'last 7 days': 'last7', 'last seven days': 'last7',
  'past 7 nights': 'last7', 'past week': 'last7', 'last week': 'last7', 'this week': 'last7',
  'last 30 nights': 'last30', 'last 30 days': 'last30', 'past 30 days': 'last30', 'past month': 'last30',
  'this month': 'thisMonth', 'month to date': 'thisMonth',
  'last month': 'lastMonth', 'previous month': 'lastMonth',
  // es
  'esta noche': 'tonight', hoy: 'tonight', 'esta tarde': 'tonight',
  manana: 'tomorrow', 'manana por la noche': 'tomorrow',
  ayer: 'yesterday', anoche: 'yesterday',
  'ultimas 7 noches': 'last7', 'ultimas siete noches': 'last7', 'ultimos 7 dias': 'last7', 'ultimos siete dias': 'last7',
  'ultima semana': 'last7', 'la semana pasada': 'last7', 'semana pasada': 'last7', 'esta semana': 'last7',
  'ultimos 30 dias': 'last30', 'ultimas 30 noches': 'last30', 'ultimo mes': 'last30',
  'este mes': 'thisMonth', 'mes en curso': 'thisMonth',
  'mes pasado': 'lastMonth', 'el mes pasado': 'lastMonth', 'mes anterior': 'lastMonth',
};

function iso(d: Date): string {
  const y = d.getFullYear(); const m = String(d.getMonth() + 1).padStart(2, '0'); const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function addDays(d: Date, n: number): Date { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

export function resolvePeriod(key: Period['key'], today: Date = new Date()): Period {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  switch (key) {
    case 'tonight': return { key, from: iso(t), to: iso(t) };
    case 'tomorrow': { const d = addDays(t, 1); return { key, from: iso(d), to: iso(d) }; }
    case 'yesterday': { const d = addDays(t, -1); return { key, from: iso(d), to: iso(d) }; }
    case 'last7': return { key, from: iso(addDays(t, -6)), to: iso(t) };
    case 'last30': return { key, from: iso(addDays(t, -29)), to: iso(t) };
    case 'thisMonth': return { key, from: iso(new Date(t.getFullYear(), t.getMonth(), 1)), to: iso(t) };
    case 'lastMonth': {
      const first = new Date(t.getFullYear(), t.getMonth() - 1, 1);
      const last = new Date(t.getFullYear(), t.getMonth(), 0);
      return { key, from: iso(first), to: iso(last) };
    }
  }
}

export const tableRecognizer: NumberDateRecognizer = {
  number(text) {
    const f = fold(text).replace(/-/g, ' ');
    if (!f) return null;
    if (/^\d{1,3}$/.test(f)) return Number(f);
    if (f in EN_NUMBERS) return EN_NUMBERS[f];
    if (f in ES_NUMBERS) return ES_NUMBERS[f];
    return null;
  },
  period(text, today = new Date()) {
    const f = fold(text).replace(/^(the|los|las|la|el)\s+/, '');
    const key = PERIODS[f] ?? PERIODS[fold(text)];
    return key ? resolvePeriod(key, today) : null;
  },
};

/** Ordinal words → position (1-based), both languages, folded. Used for "the first one" / "la segunda". */
export const ORDINALS: Record<string, readonly string[]> = {
  '1': ['first', '1st', 'primera', 'primero', 'primer'],
  '2': ['second', '2nd', 'segunda', 'segundo'],
  '3': ['third', '3rd', 'tercera', 'tercero', 'tercer'],
  '4': ['fourth', '4th', 'cuarta', 'cuarto'],
  '5': ['fifth', '5th', 'quinta', 'quinto'],
};

/** Every period surface form, longest first — used to build the {period} slot regex. */
export function periodForms(): string[] {
  return Object.keys(PERIODS).sort((a, b) => b.length - a.length);
}
/** Every number word in both languages — used by the corpus test and the {n} slot. */
export function numberWords(): string[] {
  return [...Object.keys(EN_NUMBERS), ...Object.keys(ES_NUMBERS)];
}
