/**
 * Everyday questions that are answered by one read (chat-task-coverage 2.6 to 2.8): the state of one's own
 * referral, past holds, a shelter's current counts, which shelters have not reported, and how full it is.
 * Strict patterns over the folded sentence, in English and Spanish. A sentence that names a group of people
 * or a need is left to the bed search. Nothing here reads shelter data.
 */
import { plain } from './rules';

export type EverydayTask =
  | { kind: 'referralStatus' } | { kind: 'pastHolds' } | { kind: 'notUpdated' }
  /** `shelter`: what was typed after "at"; compared with the user's own shelters only */
  | { kind: 'counts'; shelter?: string }
  /** "how many beds do we have open", "how full are we": one shelter for a coordinator, the CoC for its admin */
  | { kind: 'howFull' };

const NOW = '(?: (?:right now|now|tonight|today|currently|at the moment|esta noche|hoy|ahora|ahorita|en este momento))*';
const REFERRAL = '(?:(?:dv )?referrals?|screening requests?|referencias?|solicitud(?:es)?(?: de (?:evaluacion|referencia))?)';
const MINE = '(?:my|our|mis?|nuestras?|la|las|el)';

const REFERRAL_STATUS = [
  new RegExp(`\\b(?:status|update|news|word|estado|estatus|noticias?|respuesta)\\b.*\\b(?:my|our|mis?|nuestras?) ${REFERRAL}\\b`),
  new RegExp(`\\b(?:did|have|has|do)\\b.*\\b(?:accept|accepted|approve|approved|reject|rejected|deny|denied|see|seen|get|got|review|reviewed|respond|responded|answer|answered)\\b.*\\b(?:my|our) ${REFERRAL}\\b`),
  new RegExp(`\\b(?:is|are|was|were|has|have|whats|what is|what|where|hows|how is|how are)\\b.*\\b(?:my|our) ${REFERRAL}\\b(?: (?:been |still |yet )?(?:accepted|approved|rejected|denied|pending|going|at|doing|coming along|waiting|expired|reviewed|seen|yet))*$`),
  new RegExp(`\\b(?:como (?:va|van|esta|estan)|que (?:paso|pasa) con|en que (?:va|quedo)|donde esta) ${MINE} ${REFERRAL}\\b`),
  new RegExp(`\\b(?:aceptaron|acepto|aprobaron|rechazaron|respondieron|contestaron|revisaron|vieron|fue (?:aceptada|aprobada|rechazada))\\b.*\\b(?:mis?|nuestras?) ${REFERRAL}\\b`),
];

const PAST_HOLDS = [
  /\b(?:past|old|previous|earlier|expired|cancelled|canceled|recent) (?:holds?|reservations?)\b|\b(?:hold|reservation) history\b|\bhistory of (?:my )?(?:holds|reservations)\b/,
  /\breserv(?:as?|aciones|acion) (?:anteriores|pasadas?|viejas?|previas?|antiguas?|vencidas?|canceladas?|expiradas?)\b|\bhistorial de (?:mis )?reservas\b/,
];

const COUNT_WORD = '(?:bed )?(?:counts?|numbers|bed numbers)';
const CONTEOS = '(?:conteos?|numeros|cuentas?)';
const AT = '(?: (?:at|for|en|de|para) (?!(?:tonight|today|now)\\b)(.+?))?';
const COUNTS = [
  new RegExp(`^(?:please )?(?:what are|whats|what is|show(?: me)?|see|check|tell me|give me) (?:my |our |the )?(?:current |latest |last |reported )*${COUNT_WORD}${AT}${NOW}$`),
  new RegExp(`^(?:my|our) (?:current |latest )*${COUNT_WORD}${NOW}$|^current ${COUNT_WORD}${AT}${NOW}$`),
  new RegExp(`^(?:cuales son|muestra(?:me)?|ver|dime|dame|como estan) (?:mis |nuestros |los |las )?(?:ultimos )?${CONTEOS}(?: actuales| de camas)*${AT}${NOW}$|^(?:mis|nuestros) ${CONTEOS}(?: actuales)?${NOW}$`),
  new RegExp(`^(?:when (?:did|was|were)|whats the last time|how long (?:ago|since)) .*\\b(?:updated?|report(?:ed)?|change[d]?|submit(?:ted)?|sent?)\\b.*\\b${COUNT_WORD}\\b(?: last)?$|^when was (?:my|our|the) last (?:update|count|report)$|^when did (?:i|we) last (?:update|report)$`),
  new RegExp(`^cuando (?:fue|actualice|actualizamos|reporte|reportamos|cambie)\\b.*\\b(?:${CONTEOS}|actualizacion|reporte|ultima vez)\\b.*$`),
];

const HOW_FULL = [
  new RegExp(`^(?:so )?how (?:full|busy) (?:are we|is it|are the shelters|are shelters|is everyone|is the coc)${NOW}$`),
  new RegExp(`^how many (?:open |free |empty )?beds (?:do we have|have we got|are we showing)(?: (?:open|free|available|left|empty))?${NOW}$`),
  new RegExp(`^(?:que tan (?:llenos|ocupados)|como de llenos) (?:estamos|estan los refugios|estan)${NOW}$`),
  new RegExp(`^cuantas camas (?:(?:libres|abiertas|disponibles) )?tenemos(?: (?:libres|abiertas|disponibles))?${NOW}$`),
];

const WHO = '(?:which|what|who|whos|any|show(?: me)?|list)';
const NOT_DONE = '(?:hasnt|havent|has not|have not|didnt|did not|not|isnt|arent)';
const NOT_UPDATED = [
  new RegExp(`^${WHO}\\b(?: (?:of|the|our|shelters?|ones?|places?))* ${NOT_DONE}(?: been| yet)? (?:updated?|updating|report(?:ed|ing)?|checked in|submitted|sent)(?: (?:their|its|any|a|in))*(?: (?:counts?|numbers|beds))?(?: yet)?${NOW}$`),
  new RegExp(`^${WHO}\\b(?: (?:shelters?|ones?|counts?|are|is|have|has|with|the|our))* (?:old|stale|outdated|out of date|overdue|late)(?: (?:counts?|numbers|reporting|updating))?${NOW}$`),
  new RegExp(`^(?:que|cuales|quien|quienes|muestra(?:me)?|ver)\\b(?: (?:refugios?|albergues?|los|las|de|que))* no (?:ha|han|hayan) (?:actualizado|reportado|informado|enviado)(?: (?:sus?|los|el))?(?: (?:conteos?|numeros|camas|reporte))?${NOW}$`),
  new RegExp(`^(?:que|cuales|muestra(?:me)?|ver)\\b(?: (?:refugios?|albergues?|los|tienen|con))* conteos (?:viejos|antiguos|atrasados|desactualizados)${NOW}$`),
];

const hits = (list: readonly RegExp[], text: string) => list.some((rx) => rx.test(text));

export function readEverydayTask(raw: string): EverydayTask | null {
  const text = plain(raw);
  if (!text) return null;
  if (hits(REFERRAL_STATUS, text)) return { kind: 'referralStatus' };
  if (hits(PAST_HOLDS, text)) return { kind: 'pastHolds' };
  if (hits(NOT_UPDATED, text)) return { kind: 'notUpdated' };
  if (hits(HOW_FULL, text)) return { kind: 'howFull' };
  for (const rx of COUNTS) {
    const m = rx.exec(text);
    if (m) { const shelter = m.slice(1).find(Boolean); return { kind: 'counts', ...(shelter ? { shelter } : {}) }; }
  }
  return null;
}
