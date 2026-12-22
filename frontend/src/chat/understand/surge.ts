/**
 * Surge requests in everyday words (chat-capacity-and-surge D5 to D7): start, end, an optional reason and
 * an optional end time. Strict patterns over the folded sentence. Nothing here reads shelter data, and the
 * reader starts nothing: a CoC admin still chooses a reason and confirms on a card.
 */
import { prepare } from './words';
import { tableRecognizer } from '../parser/recognizers';
import { tidy } from './capacity';

export type ReasonKey = 'cold' | 'heat' | 'storm';
/** When the surge should end: a clock time (today, tomorrow, or the next time it comes), or hours from now. */
export type Until = { kind: 'clock'; hour: number; minute: number; day?: 'today' | 'tomorrow' } | { kind: 'hours'; n: number };
export type SurgeRequest =
  | { kind: 'start'; reason?: ReasonKey; until?: Until; area?: boolean }
  | { kind: 'end' };

/** The reason sent to the server and shown to coordinators, in the admin's language. */
export const REASON_TEXT: Record<'en' | 'es', Record<ReasonKey, string>> = {
  en: { cold: 'Extreme cold', heat: 'Extreme heat', storm: 'Severe storm' },
  es: { cold: 'Frío extremo', heat: 'Calor extremo', storm: 'Tormenta severa' },
};
export const REASON_KEYS: readonly ReasonKey[] = ['cold', 'heat', 'storm'];
export const REASON_MAX = 500;

const NAME = '(?:(?:emergency |weather )?surge|white flag|code blue|code purple)';
const NAME_ES = '(?:emergencia|bandera blanca|codigo azul|surge)';
const START = new RegExp(`^(?:start|starting|activate|activating|declare|declaring|begin|beginning|open up|open|opening|call|calling|turn on|turning on|enable|trigger|kick off|put on) (?:a |the |an )?${NAME}(?: event| night| mode)?(?: (.+))?$`);
const START_PUT = new RegExp(`^put (?:a |the )?${NAME} (?:on|up|in effect)(?: (.+))?$`);
const START_ES = new RegExp(`^(?:activa|activar|activo|active|activen|activemos|inicia|iniciar|inicio|inicie|declara|declarar|declaro|declare|empieza|empezar|empiece|empiecen|comienza|comenzar|comience|abre|abrir|prende|prender|enciende|encender|pon|poner|ponga) (?:una |la |el )?${NAME_ES}(?: (.+))?$`);
const END = new RegExp(`^(?:end|stop|deactivate|close out|close|turn off|shut off|shut down|finish|lift|call off|cancel) (?:the |a |this )?${NAME}(?: event| night| mode| activation)?$`);
const END_IS = new RegExp(`^(?:the )?${NAME} (?:is|s) (?:over|done|finished|ended)$`);
const END_ES = new RegExp(`^(?:termina|terminar|termine|finaliza|finalizar|desactiva|desactivar|desactive|deten|detener|cierra|cerrar|cierre|levanta|levantar|cancela|cancelar|cancele|apaga|apagar|quita|quitar) (?:la |el |esta )?(?:activacion de (?:la )?)?${NAME_ES}$`);
const END_IS_ES = new RegExp(`^(?:ya )?se (?:acabo|termino) (?:la |el )?${NAME_ES}$`);

// ---- Signals (second reader), for the many ways an admin says it: "code purple in effect for 48 hrs",
// "we're going code blue", "stand down from code purple". The first clause must name the surge and carry a
// start word or an end word, and must not be a question, a doubt, a denial or about the past.
const NAME_W = /\b(?:(?:emergency |weather )?surge|white flag|code (?:blue|purple)|weather emergency|emergencia(?: de clima| climatica| por (?:el )?clima)?|bandera blanca|codigo (?:azul|morado))\b/;
const START_W = /\b(?:start|starting|starts|activate|activating|declare|declaring|begin|beginning|call|calling|turn on|turning on|enable|trigger|kick off|going|go|in effect|is on|on|active|activo|activa|activar|activen|activamos|empezamos|iniciamos|declaramos|inicia|iniciar|declara|declarar|declaro|empieza|empiece|arranca|arrancar|arranquen|prende|prender|pon|en efecto|vigente)\b/;
const END_W = /\b(?:end|ending|stop|deactivate|close|close out|turn off|shut off|shut down|finish|lift|call off|cancel|stand down|over|done|termina|terminar|finaliza|finalizar|desactiva|desactivar|cierra|cerrar|levanta|levantar|cancela|cancelar|apaga|apagar|quita|quitar|se acabo|se termino)\b/;
const S_QUESTION = /^(?:who|what|whats|when|where|why|how|which|is|are|do|does|did|can i|can we|could we|should|will|would|quien|quienes|que|cual|cuando|donde|como|por que|puedo|podemos|se puede|es|esta|hay)\b/;
const S_DOUBT = /\b(?:if|si|maybe|perhaps|always|usually|often|every|nights|or|o|siempre|normalmente|cada|noches|solo|sola|might|may|could|would|whether|deciding|decided|thinking|planning|pay|paid|pago|staff|empleados|dinner|lunch|breakfast|cena|comida|desayuno|told|said|says|dicen|dijo|a lo mejor|todavia|not|no|never|dont|didnt|wasnt|isnt|used to|last|yesterday|ago|was|were|had|quizas|tal vez|nunca|tampoco|ayer|anoche|pasada|pasado|fue|hubo|tuvimos|habia|hace)\b/;

function bySignal(head: string): { kind: 'start' | 'end'; rest: string } | null {
  if (!NAME_W.test(head) || S_QUESTION.test(head) || S_DOUBT.test(head)) return null;
  const rest = head.replace(NAME_W, ' ').replace(/\s+/g, ' ').trim();
  // "emergencia de clima para todo el coc", "code blue until 7am": the name, then how far or how long
  const start = START_W.test(rest) || (head.search(NAME_W) === 0 && /^(?:for|para|until|till|through|thru|hasta|por|durante|starting|from|desde|now|ya|ahora)\b/.test(rest));
  const end = END_W.test(rest);
  if (start === end) return null; // neither, or both
  return { kind: end ? 'end' : 'start', rest };
}

const REASONS: Array<[ReasonKey, RegExp]> = [
  ['cold', /\b(?:cold|freezing|freeze|frio|helada|heladas|bajo cero)\b/],
  ['heat', /\b(?:heat|hot|heat wave|calor|ola de calor)\b/],
  ['storm', /\b(?:storm|hurricane|snow|ice|flood|flooding|tornado|tormenta|huracan|nieve|hielo|inundacion|inundaciones)\b/],
];
// "the whole county", "all areas": the whole CoC, which is what chat starts
const WHOLE = /\b(?:whole|entire|all|every|everywhere|todo|toda|todos|todas|entero|entera)\b/;
// "open surge beds" is about temporary beds, and "declarar emergencia médica" is not a surge at all
const NOT_A_SURGE = /^(?:beds?|cots?|mats?|capacity|camas?|catres?|colchonetas?|medica|medico|medical|dental|familiar|personal|de salud|911)\b/;
// what may follow an end time in a sentence; anything else ("friday", "degrees") means the time was not understood
const AFTER_TIME = /^(?:for|because|due|since|as|with|por|porque|debido|a causa|ya que|con|please|por favor)\b/;
// a part of the CoC: such a surge is set up in the form, where the area can be drawn
const AREA = /\b(?:side|area|areas|district|zone|neighborhood|neighbourhood|downtown|county|part of|zona|barrio|distrito|condado|centro|lado|sector)\b/;

function clean(raw: string): string {
  return prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

const hour24 = (h: number, half?: string): number | null => {
  if (h < 0 || h > 23) return null;
  if (!half) return h;
  if (h < 1 || h > 12) return null;
  const pm = /^(?:pm|p m|de la tarde|de la noche)$/.test(half);
  return (h % 12) + (pm ? 12 : 0);
};

/**
 * An end time anywhere in the text, and the text without it. Design D7: "until <time> [today|tomorrow]" or
 * "for N hours". A time followed by words that are not a reason ("until 8am friday", "until 5 degrees") is not
 * read at all, so the admin is asked instead of getting a time they did not mean.
 */
export function readUntil(raw: string): { until: Until; rest: string } | null {
  const text = clean(raw);
  const cut = (m: RegExpMatchArray) => (text.slice(0, m.index) + ' ' + text.slice((m.index ?? 0) + m[0].length)).replace(/\s+/g, ' ').trim();
  const clear = (m: RegExpMatchArray) => { const after = text.slice((m.index ?? 0) + m[0].length).trim(); return !after || AFTER_TIME.test(after) || REASONS.some(([, rx]) => rx.test(after.split(' ').slice(0, 2).join(' '))); };
  const hours = text.match(/(?:^| )(?:for the next|for|por las proximas|durante las proximas|las proximas|por los proximos|los proximos|por|durante) (\d{1,2}|[a-z]+) (hours|hour|hrs|hr|horas|hora|days|day|dias|dia)(?= |$)/);
  if (hours) {
    const count = tableRecognizer.number(hours[1]);
    const n = count === null || count === undefined ? null : /^d/.test(hours[2]) ? count * 24 : count;
    if (n !== null && n !== undefined && n >= 1 && n <= 72) return clear(hours) ? { until: { kind: 'hours', n }, rest: cut(hours) } : null;
  }
  const named = text.match(/(?:^| )(?:until|till|through|thru|hasta) (?:el |la )?(noon|midnight|mediodia|medianoche)( today| tonight| tomorrow| hoy| esta noche| de manana| manana)?(?= |$)/);
  if (named) {
    if (!clear(named)) return null;
    const midnight = /midnight|medianoche/.test(named[1]);
    const day = named[2] ? (/tomorrow|manana/.test(named[2]) ? 'tomorrow' : 'today') : undefined;
    // "midnight tomorrow" could be either end of tomorrow: asked, not guessed
    if (midnight && day === 'tomorrow') return null;
    // "midnight tonight" is the start of tomorrow
    return { until: { kind: 'clock', hour: midnight ? 0 : 12, minute: 0, ...(midnight ? { day: 'tomorrow' as const } : day ? { day } : {}) }, rest: cut(named) };
  }
  const clock = text.match(/(?:^| )(?:until|till|through|thru|hasta)(?: las| la)? (\d{1,2})(?: (\d{2}))? ?(am|pm|a m|p m|de la manana|de la tarde|de la noche)?( today| tonight| tomorrow morning| tomorrow| hoy| esta noche| de manana| manana)?(?= |$)/);
  if (clock) {
    if (!clear(clock)) return null;
    let hour = hour24(Number(clock[1]), clock[3]);
    const minute = clock[2] ? Number(clock[2]) : 0;
    if (hour !== null && minute <= 59) {
      let day: 'today' | 'tomorrow' | undefined = clock[4] ? (/tomorrow|manana/.test(clock[4]) ? 'tomorrow' : 'today') : undefined;
      if (clock[4] && /tonight|esta noche/.test(clock[4])) {
        // "11 tonight" is 11 PM; "12 tonight" is midnight; "2am tonight" is the next 2 AM
        if (!clock[3] && hour >= 1 && hour <= 11) hour += 12;
        else if (!clock[3] && hour === 12) { hour = 0; day = 'tomorrow'; }
        else if (hour < 12) day = undefined;
      }
      return { until: { kind: 'clock', hour, minute, ...(day ? { day } : {}) }, rest: cut(clock) };
    }
  }
  return null;
}

/**
 * The answer to "Until when?": an end time as in a sentence, or the same without "until" ("8am tomorrow"),
 * or a bare length ("6 hours", "in 6 hours"), which at this question can only mean how long the surge runs.
 */
export function readUntilAnswer(raw: string): Until | null {
  const text = clean(raw);
  const bare = text.match(/^(?:in |en |dentro de |unas |about )?(\d{1,2}|[a-z]+) (?:hours|hour|hrs|hr|horas|hora)$/);
  if (bare) {
    const n = tableRecognizer.number(bare[1]);
    return n !== null && n !== undefined && n >= 1 && n <= 72 ? { kind: 'hours', n } : null;
  }
  return (readUntil(raw) ?? readUntil(`until ${raw}`))?.until ?? null;
}

/** The moment an end time means, counted from `now`; null when it is not in the future. */
export function resolveUntil(until: Until, now: Date): Date | null {
  if (until.kind === 'hours') return new Date(now.getTime() + until.n * 3_600_000);
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (until.day === 'tomorrow' ? 1 : 0), until.hour, until.minute, 0, 0);
  // no day named: the next time the clock shows it
  if (!until.day && at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
  return at.getTime() > now.getTime() ? at : null;
}

export function readSurgeRequest(raw: string): SurgeRequest | null {
  if (/[?¿]/.test(raw)) return null;
  // the request is the first clause; what follows a comma is an explanation ("..., temps are dropping")
  // "we're going code blue": written out, so that it is not taken for the past tense "were"
  const parts = raw.replace(/\b(we|they|you)['\u2019]re\b/gi, '$1 are').split(/[,;]/);
  // "now" and "ya" after a request add nothing; "today" and "tonight" may belong to an end time and stay
  const text = tidy(clean(parts[0]), false).replace(/(?: (?:now|right now|ya|ahora|ahorita))+$/, '');
  if (END.test(text) || END_ES.test(text) || END_IS.test(text) || END_IS_ES.test(text)) return { kind: 'end' };
  const m = text.match(START) ?? text.match(START_PUT) ?? text.match(START_ES);
  const loose = m ? null : bySignal(text);
  if (loose?.kind === 'end') return { kind: 'end' };
  if (!m && !loose) return null;
  let rest = [m ? m[1] ?? '' : loose!.rest, ...parts.slice(1).map(clean)].filter(Boolean).join(' ');
  if (NOT_A_SURGE.test(rest)) return null;
  const out: Extract<SurgeRequest, { kind: 'start' }> = { kind: 'start' };
  const timed = rest ? readUntil(rest) : null;
  if (timed) { out.until = timed.until; rest = timed.rest; }
  const reason = REASONS.find(([, rx]) => rx.test(rest));
  if (reason) out.reason = reason[0];
  if (AREA.test(rest) && !WHOLE.test(rest)) out.area = true;
  return out;
}
