/**
 * Capacity changes in everyday words (chat-capacity-and-surge D2): total beds and temporary (overflow) beds.
 * Strict patterns over the folded sentence. A change must name what it changes: "we now have 60 beds",
 * "add 10 beds", "set overflow to 15". A bare "we have 60 beds" is asked back, never guessed.
 * The reader only says what was stated; limits are checked once the shelter's counts are loaded.
 */
import { prepare } from './words';
import { tableRecognizer } from '../parser/recognizers';

export type CapacityReport =
  | { kind: 'total'; n: number }
  | { kind: 'totalDelta'; n: number }
  | { kind: 'overflow'; n: number }
  /** a number of beds with nothing that says total, open or occupied */
  | { kind: 'bare'; n: number };

const N = '(\\d{1,3}|[a-z]+)';
const WE = '(?:we|i)';
const TOTAL = '(?:total|capacity|total beds|total capacity|bed count|number of beds|bed total)';
const TOTAL_ES = '(?:el total|la capacidad|el total de camas|el numero de camas|la capacidad total)';
const OVER = '(?:overflow|overflow beds|overflow cots|temporary beds|surge beds|emergency beds|cots|mats)';
const OVER_ES = '(?:camas temporales|camas de desborde|camas de desbordamiento|camas de emergencia|catres|colchonetas|el desborde)';
const SET = '(?:set|change|update|put|raise|lower|increase|reduce|make|move)';
const SET_ES = '(?:pon|poner|cambia|cambiar|actualiza|actualizar|sube|subir|baja|bajar)';

const PATTERNS: Array<[CapacityReport['kind'], number, RegExp]> = [
  // total, stated
  ['total', 0, new RegExp(`^${WE} (?:now|currently) have ${N} (?:total )?beds(?: total| in total| now)?$`)],
  ['total', 0, new RegExp(`^(?:we have|weve got|we ve got) ${N} (?:total beds|beds total|beds in total|beds now)$`)],
  ['total', 0, new RegExp(`^${SET} (?:the |our )?${TOTAL} (?:to|at) ${N}(?: beds)?$`)],
  ['total', 0, new RegExp(`^(?:the |our )?${TOTAL} (?:is|is now|are|are now) ${N}(?: beds)?$`)],
  ['total', 0, new RegExp(`^ahora (?:tenemos|hay) ${N} camas(?: en total)?$`)],
  ['total', 0, new RegExp(`^tenemos ${N} camas (?:en total|ahora)$`)],
  ['total', 0, new RegExp(`^${SET_ES} ${TOTAL_ES} (?:a|en) ${N}(?: camas)?$`)],
  ['total', 0, new RegExp(`^${TOTAL_ES} (?:es|ahora es|es ahora) (?:de )?${N}(?: camas)?$`)],
  // total, more or fewer
  ['totalDelta', 1, new RegExp(`^(?:add|adding|we added|we are adding|were adding|we opened|we set up|we brought in) ${N} (?:more |new |extra |additional )?beds$`)],
  ['totalDelta', 1, new RegExp(`^(?:we have|weve got|we ve got|we got) ${N} (?:more|new|extra|additional) beds$`)],
  ['totalDelta', -1, new RegExp(`^(?:remove|take away|take out|we removed|we lost|we closed|we took out|we are down|were down) ${N} beds$`)],
  ['totalDelta', -1, new RegExp(`^(?:we have|weve got|we ve got) ${N} (?:fewer|less) beds$`)],
  ['totalDelta', 1, new RegExp(`^(?:agrega|agregar|anade|anadir|suma|sumar|agregamos|anadimos|abrimos|pusimos) ${N} camas(?: mas| nuevas| adicionales)?$`)],
  ['totalDelta', 1, new RegExp(`^tenemos ${N} camas (?:mas|nuevas|adicionales)$`)],
  ['totalDelta', -1, new RegExp(`^(?:quita|quitar|quitamos|perdimos|cerramos|elimina|eliminar) ${N} camas$`)],
  ['totalDelta', -1, new RegExp(`^tenemos ${N} camas menos$`)],
  // temporary beds
  ['overflow', 0, new RegExp(`^${SET} (?:the |our )?${OVER}(?: count)? (?:to|at) ${N}$`)],
  ['overflow', 0, new RegExp(`^(?:the |our )?${OVER} (?:is|is now|are|are now|to|at) ${N}$`)],
  ['overflow', 0, new RegExp(`^(?:we have|weve got|we ve got|we put out|we set up|we set out|we opened) ${N} ${OVER}$`)],
  ['overflow', 0, new RegExp(`^${SET_ES} (?:las |los )?${OVER_ES} (?:a|en) ${N}$`)],
  ['overflow', 0, new RegExp(`^(?:tenemos|pusimos|abrimos|sacamos) ${N} ${OVER_ES}$`)],
  // a number of beds and nothing else
  ['bare', 0, new RegExp(`^(?:we have|weve got|we ve got|we got|tenemos) ${N} (?:beds|camas)$`)],
];

function clean(raw: string): string {
  return prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

// The number table also reads "no", "none", "a" and "an" as numbers. "we now have no beds" is far more likely
// "we are full" than "our total is zero", so a total or a temporary figure needs digits or a real number word;
// "add a bed" and "we lost a bed" stay.
const NOT_A_COUNT = /^(?:no|none|not|ningun|ninguna|ninguno|nada)$/;
const ARTICLE = /^(?:a|an|un|una)$/;

function single(text: string): CapacityReport | null {
  for (const [kind, sign, rx] of PATTERNS) {
    const m = text.match(rx);
    if (!m) continue;
    if (NOT_A_COUNT.test(m[1]) || (kind !== 'totalDelta' && ARTICLE.test(m[1]))) continue;
    const n = tableRecognizer.number(m[1]);
    if (n === null || n === undefined || n < 0 || n > 999) continue;
    if (kind === 'totalDelta') { if (n >= 1) return { kind, n: sign * n }; continue; }
    return { kind, n };
  }
  return null;
}

/**
 * A capacity change, with the words after "for" or "para" when the sentence names a group
 * ("add 10 beds for families"). The caller resolves the group; an unknown one means no match.
 */
export function readCapacityReport(raw: string): { report: CapacityReport; group?: string } | null {
  // a question is never a change ("do we have 60 beds?")
  if (/[?¿]/.test(raw)) return null;
  // a minus sign before the number, or "minus" / "negative": never a count. Cleaning the text would drop the sign.
  if (/[-\u2212\u2013\u2014]\s*\d/.test(raw) || /\b(?:minus|negative|negativo|negativa)\b/i.test(raw)) return null;
  const text = clean(raw);
  const whole = single(text);
  if (whole) return { report: whole };
  const m = text.match(/^(.+?) (?:for|para) (?:the |our |los |las |el |la )?(.+)$/);
  if (!m) return null;
  const head = single(m[1]);
  return head ? { report: head, group: m[2] } : null;
}
