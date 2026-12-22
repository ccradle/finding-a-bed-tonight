/**
 * Surge requests in everyday words (chat-capacity-and-surge D5 to D7): start, end, an optional reason and
 * an optional end time. Strict patterns over the folded sentence. Nothing here reads shelter data, and the
 * reader starts nothing: a CoC admin still chooses a reason and confirms on a card.
 */
import { prepare } from './words';
import { tableRecognizer } from '../parser/recognizers';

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

const NAME = '(?:surge|white flag|code blue|code purple)';
const NAME_ES = '(?:emergencia|bandera blanca|codigo azul|surge)';
const START = new RegExp(`^(?:please )?(?:start|activate|declare|begin|open|call|turn on|enable|trigger) (?:a |the |an )?${NAME}(?: event| night| mode)?(?: (.+))?$`);
const START_ES = new RegExp(`^(?:por favor )?(?:activa|activar|inicia|iniciar|declara|declarar|empieza|empezar|comienza|comenzar|abre|abrir) (?:una |la |el )?${NAME_ES}(?: (.+))?$`);
const END = new RegExp(`^(?:please )?(?:end|stop|deactivate|close|turn off|finish|lift|call off) (?:the |a |this )?${NAME}(?: event| night| mode)?(?: now)?$`);
const END_ES = new RegExp(`^(?:por favor )?(?:termina|terminar|finaliza|finalizar|desactiva|desactivar|deten|detener|cierra|cerrar|levanta|levantar) (?:la |el |esta )?${NAME_ES}(?: ahora)?$`);

const REASONS: Array<[ReasonKey, RegExp]> = [
  ['cold', /\b(?:cold|freezing|freeze|frio|helada|heladas|bajo cero)\b/],
  ['heat', /\b(?:heat|hot|heat wave|calor|ola de calor)\b/],
  ['storm', /\b(?:storm|hurricane|snow|ice|flood|flooding|tornado|tormenta|huracan|nieve|hielo|inundacion|inundaciones)\b/],
];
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

/** An end time anywhere in the text, and the text without it. */
export function readUntil(raw: string): { until: Until; rest: string } | null {
  const text = clean(raw);
  const cut = (m: RegExpMatchArray) => (text.slice(0, m.index) + ' ' + text.slice((m.index ?? 0) + m[0].length)).replace(/\s+/g, ' ').trim();
  const hours = text.match(/(?:^| )(?:for|por|durante) (\d{1,2}|[a-z]+) (?:hours|hour|hrs|horas|hora)(?= |$)/);
  if (hours) {
    const n = tableRecognizer.number(hours[1]);
    if (n !== null && n !== undefined && n >= 1 && n <= 72) return { until: { kind: 'hours', n }, rest: cut(hours) };
  }
  const named = text.match(/(?:^| )(?:until|till|hasta) (?:el |la )?(noon|midnight|mediodia|medianoche)( today| tonight| tomorrow| hoy| manana)?(?= |$)/);
  if (named) {
    const midnight = /midnight|medianoche/.test(named[1]);
    const day = named[2] ? (/tomorrow|manana/.test(named[2]) ? 'tomorrow' : 'today') : undefined;
    // "midnight tonight" is the start of tomorrow
    return { until: { kind: 'clock', hour: midnight ? 0 : 12, minute: 0, ...(midnight ? { day: 'tomorrow' as const } : day ? { day } : {}) }, rest: cut(named) };
  }
  const clock = text.match(/(?:^| )(?:until|till|hasta)(?: las| la)? (\d{1,2})(?: (\d{2}))? ?(am|pm|a m|p m|de la manana|de la tarde|de la noche)?( today| tonight| tomorrow| tomorrow morning| hoy| esta noche| manana)?(?= |$)/);
  if (clock) {
    const hour = hour24(Number(clock[1]), clock[3]);
    const minute = clock[2] ? Number(clock[2]) : 0;
    if (hour !== null && minute <= 59) {
      const day = clock[4] ? (/tomorrow|manana/.test(clock[4]) ? 'tomorrow' : 'today') : undefined;
      return { until: { kind: 'clock', hour, minute, ...(day ? { day } : {}) }, rest: cut(clock) };
    }
  }
  return null;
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
  const text = clean(raw);
  if (END.test(text) || END_ES.test(text)) return { kind: 'end' };
  const m = text.match(START) ?? text.match(START_ES);
  if (!m) return null;
  let rest = m[1] ?? '';
  const out: Extract<SurgeRequest, { kind: 'start' }> = { kind: 'start' };
  const timed = rest ? readUntil(rest) : null;
  if (timed) { out.until = timed.until; rest = timed.rest; }
  const reason = REASONS.find(([, rx]) => rx.test(rest));
  if (reason) out.reason = reason[0];
  if (AREA.test(rest)) out.area = true;
  return out;
}
