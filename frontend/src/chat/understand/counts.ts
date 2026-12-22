/**
 * Coordinator reports in everyday words that name no group (chat-natural-questions D14): "someone just
 * left", "2 people checked in", "set occupied to 10", "we have 3 open beds", "we are full". Strict
 * patterns over the folded sentence. The reader only says what was reported; the arithmetic with held
 * beds happens once the shelter's counts are loaded, and every change still needs Confirm.
 */
import { prepare } from './words';
import { tableRecognizer } from '../parser/recognizers';

export type CountReport =
  | { kind: 'delta'; n: number }
  | { kind: 'occupied'; n: number }
  | { kind: 'open'; n: number }
  /** a departure and an open figure in one sentence: two statements about one change */
  | { kind: 'leftAndOpen'; left: number; open: number };

type Single = Exclude<CountReport, { kind: 'leftAndOpen' }>;

const N = '(\\d{1,3}|[a-z]+)';
const ONE = '(someone|somebody|some one|alguien)';
// neutral words only: "individual" is a word for the single-adult group and belongs to the templates
const P = '(?:people|persons|person|guests?|clients?|residents?|folks|guys|men|women|ladies|adults)';
const PE = '(?:personas?|huespedes|huesped|clientes?|residentes?)';
const T = '(?: just now| right now| as of now| today| tonight| tonite| this morning| this evening| now| earlier)?';
const TE = '(?: ahora| ahorita| hoy| esta noche| esta manana| esta tarde| en la manana| en la tarde| en la noche| por la manana| por la tarde)?';
const LEFT = '(?:left|checked out|moved out|walked out|departed|went home|exited|is gone|are gone|was discharged|were discharged|got discharged)';
const CAME = '(?:arrived|checked in|came in|showed up|moved in|was admitted|were admitted)';
const SE_FUE = '(?:se fue|se fueron|salio|salieron|egreso|egresaron|se marcho|se marcharon)';
const LLEGO = '(?:llego|llegaron|ingreso|ingresaron|entro|entraron)';

/** [what it reports, sign for a delta, pattern]. A pattern without a number group reports zero open beds. */
const PATTERNS: Array<['delta' | 'occupied' | 'open', number, RegExp]> = [
  ['delta', -1, new RegExp(`^(?:${ONE}|${N} ${P}) (?:just |has |have |already )*${LEFT}${T}$`)],
  ['delta', 1, new RegExp(`^(?:${ONE}|${N} (?:more |new )?${P}) (?:just |has |have |already )*${CAME}${T}$`)],
  ['delta', -1, new RegExp(`^(?:we )?(?:just )?(?:discharged|checked out) (?:${ONE}|${N}(?: ${P})?)${T}$`)],
  ['delta', 1, new RegExp(`^(?:we )?(?:just )?(?:admitted|checked in|took in) (?:${ONE}|${N}(?: more| new)?(?: ${P})?)${T}$`)],
  ['delta', -1, new RegExp(`^(?:ya )?${SE_FUE} (?:${ONE}|${N}(?: ${PE})?)${TE}$`)],
  ['delta', -1, new RegExp(`^(?:${ONE}|${N} ${PE}) (?:ya )?${SE_FUE}${TE}$`)],
  ['delta', 1, new RegExp(`^(?:ya )?${LLEGO} (?:${ONE}|${N}(?: ${PE})?(?: mas)?)${TE}$`)],
  ['delta', 1, new RegExp(`^(?:${ONE}|${N} ${PE}(?: mas)?) (?:ya )?${LLEGO}${TE}$`)],
  ['occupied', 0, new RegExp(`^(?:set|update|mark|put|change) (?:the )?(?:occupied|occupancy)(?: beds| count| number)? (?:to|at|is) ${N}$`)],
  ['occupied', 0, new RegExp(`^(?:we have|we are at|were at|there are|weve got|we ve got) ${N} (?:beds )?(?:occupied|taken|filled|in use)${T}$`)],
  ['occupied', 0, new RegExp(`^(?:occupied (?:is|to|at) ${N}|${N} (?:beds )?(?:are )?(?:occupied|taken|filled|in use)${T})$`)],
  ['occupied', 0, new RegExp(`^(?:pon|poner|marca|marcar|actualiza|cambia) (?:las )?(?:ocupadas|la ocupacion) (?:en|a) ${N}$`)],
  ['occupied', 0, new RegExp(`^(?:mark|set|put) ${N} (?:beds )?(?:as )?(?:occupied|taken|filled|in use)${T}$`)],
  ['occupied', 0, new RegExp(`^(?:marca|marcar|pon|poner) ${N} (?:camas )?(?:como )?ocupadas${TE}$`)],
  ['delta', -1, new RegExp(`^${N} (?:just )?(?:walked out|checked out|moved out)${T}$`)],
  ['delta', 1, new RegExp(`^(?:acaban?|acabamos) de (?:entrar|llegar|ingresar) ${N}(?: ${PE})?(?: mas)?${TE}$`)],
  ['delta', -1, new RegExp(`^(?:acaban?) de (?:salir|irse) ${N}(?: ${PE})?${TE}$`)],
  ['open', 0, new RegExp(`^(?:only |just )?${N} (?:open|free|empty|available|vacant) (?:beds?|spots?|spaces?)(?: left)?${T}$`)],
  ['occupied', 0, new RegExp(`^(?:(?:tenemos|hay) )?${N} (?:camas )?ocupadas${TE}$`)],
  ['open', 0, new RegExp(`^(?:we have|weve got|we ve got|we got|there are|there is|theres|i have|ive got|i ve got) (?:only |just )?${N} (?:open|free|empty|available|vacant) (?:beds?|spots?|spaces?)(?: left)?${T}$`)],
  ['open', 0, new RegExp(`^(?:we have |weve got |there are |there is |theres )?(?:only |just )?${N} (?:beds?|spots?|spaces?) (?:are |is )?(?:left|open|free|empty|available)${T}$`)],
  ['open', 0, new RegExp(`^(?:tenemos|tengo|hay|quedan|nos quedan|me quedan) (?:solo |solamente )?${N} (?:camas?|lugares?|espacios?) (?:libres?|disponibles?|vacias?)${TE}$`)],
  ['open', 0, new RegExp(`^(?:solo |solamente )?${N} (?:camas?|lugares?|espacios?) (?:libres?|disponibles?|vacias?)${TE}$`)],
  ['open', 0, new RegExp(`^(?:we are|were|we re|the shelter is|this shelter is|shelter is|it is|its) (?:now |completely |totally |all |already )*full(?: up)?${T}$`)],
  ['open', 0, new RegExp(`^(?:completely |totally |all )?full up${T}$`)],
  ['open', 0, new RegExp(`^all (?:of )?(?:the |our )?(?:\\d{1,3} )?beds (?:are )?(?:taken|full|occupied|filled)${T}$`)],
  ['open', 0, new RegExp(`^(?:todas )?las (?:\\d{1,3} )?camas (?:ya )?estan (?:ocupadas|llenas|tomadas)${TE}$`)],
  ['open', 0, new RegExp(`^(?:ya )?(?:estamos|el refugio esta|esta) (?:ya |completamente |totalmente )*(?:llenos|llenas|lleno|llena|completos|completo|al tope)${TE}$`)],
  ['open', 0, new RegExp(`^(?:ya )?(?:no hay|no quedan|no tenemos|no tengo|no nos quedan) camas(?: libres| disponibles)?${TE}$`)],
];

function clean(raw: string): string {
  return prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function single(text: string): Single | null {
  for (const [kind, sign, rx] of PATTERNS) {
    const m = text.match(rx);
    if (!m) continue;
    if (m.length === 1) return { kind: 'open', n: 0 };
    const hit = m.slice(1).find((v) => v);
    const n = hit === undefined ? null : /^(someone|somebody|some one|alguien)$/.test(hit) ? 1 : tableRecognizer.number(hit);
    // a word that is no number ("all beds are taken") is not this pattern: a later one may fit
    if (n === null || n === undefined) continue;
    if (kind === 'delta') { if (n >= 1) return { kind, n: sign * n }; continue; }
    return { kind, n };
  }
  return null;
}

/** "We", "I", "tenemos": the speaker's own shelter. Without it, an open-bed sentence from a searcher is a question. */
export function ownShelter(raw: string): boolean {
  return /^(?:ya )?(?:we|were|weve|i|ive|tenemos|tengo|estamos|nos quedan|me quedan|no tenemos|no tengo|no nos quedan)\b/.test(clean(raw));
}

export function readCountReport(raw: string): CountReport | null {
  // a question is never a report ("hay 2 camas libres?")
  if (/[?¿]/.test(raw)) return null;
  const whole = single(clean(raw));
  if (whole) return whole;
  // Two statements in one sentence. Only a departure with an open figure is one change (D14); anything
  // else with two figures is not read.
  const parts = raw.split(/[,.;]|\s(?:and|y|so|asi que|entonces)\s/i).map(clean).filter(Boolean);
  if (parts.length !== 2) return null;
  const [a, b] = parts.map(single);
  if (!a || !b) return null;
  const left = [a, b].find((r) => r.kind === 'delta' && r.n < 0);
  const open = [a, b].find((r) => r.kind === 'open');
  return left && open ? { kind: 'leftAndOpen', left: -left.n, open: open.n } : null;
}
