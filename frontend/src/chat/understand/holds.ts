/**
 * Questions about holds (chat-natural-questions D15). Strict patterns over the folded sentence.
 * None of them changes anything, and none reads a shelter's holds: that response can carry client
 * names and dates of birth, and reading it is audited. Chat states no hold length either, because
 * each CoC sets its own and only a CoC admin may read that setting.
 */
import { prepare } from './words';

export type HoldQuestion = 'extend' | 'shelter' | 'mine' | 'length';

const HOLD = '(?:hold|holds|reservation|reservations|bed|it|reserva|reservas|reservacion|cama)';
const AMOUNT = '(?:\\d+|an?|one|two|three|four|five|six|una?|dos|tres|cuatro|cinco|seis|media|half an?)';
const UNIT = '(?:minutes?|mins?|hours?|hrs?|days?|nights?|minutos?|horas?|dias?|noches?)';

const PATTERNS: Array<[HoldQuestion, RegExp]> = [
  // set or extend the length: chat cannot
  ['extend', new RegExp(`\\b(?:extend|extending|renew|prolong|lengthen|extender|extiende|extiendan|alargar|alarga|renovar|renueva|prorrogar)\\b.*\\b${HOLD}\\b|\\b${HOLD}\\b.*\\b(?:extend|extended|longer|renewed|extender|alargar)\\b`)],
  ['extend', new RegExp(`\\b(?:hold|keep|save|reserve|guardar?|guarden|reservar?|apartar?|mantener|mantengan)\\b.*\\b(?:for )?(?:another|more|${AMOUNT}(?: more)?|otra|otro|mas|por ${AMOUNT}) ${UNIT}\\b`)],
  ['extend', new RegExp(`\\b(?:more time|a little longer|a bit longer|any longer|mas tiempo|un poco mas|otra hora)\\b.*\\b${HOLD}\\b|\\b${HOLD}\\b.*\\b(?:more time|a little longer|a bit longer|any longer|another ${UNIT}|mas tiempo|un poco mas|otra hora)\\b`)],
  // "what happens when it expires" is about holds in general, and is checked before "when does my hold expire"
  ['length', /\b(?:what happens|que pasa)\b.*\b(?:expires?|ends?|runs? out|is up|lapses?|vence|expira|termina|se acaba)\b/],
  // holds at the shelter the user works at: a page, never a request from chat
  ['shelter', /\b(?:holds?|reservations?|reservas?)\b.*\b(?:at|in|for|on|en|de) (?:my|our|the|this|mi|nuestro|el|este) (?:shelter|refugio|albergue)\b|\b(?:who is|whos|who has|quien) .{0,20}\b(?:holding|held|hold|reservo|reservado)\b.*\b(?:here|aqui|shelter|refugio|albergue|beds?|camas?)\b/],
  // how long is left on the user's own hold: the holds list shows when each one ends
  ['mine', /\b(?:how long|how much time|how many (?:minutes|hours)|when)\b.*\b(?:my|our|the|this) (?:hold|holds|reservation|bed)\b.*\b(?:left|have|got|end|ends|expire|expires|run out|runs out|up|good for)\b|\b(?:how long|how much time)\b.*\b(?:do i have|have i got|is left|left)\b.*\b(?:hold|holds|reservation)\b/],
  ['mine', /\bwhen (?:does|do|will) (?:my|our|the|this) (?:hold|holds|reservation)s? (?:end|expire|run out|lapse)\b|\b(?:cuanto tiempo|cuantos minutos|cuantas horas|hasta cuando|cuando)\b.*\b(?:me|nos) (?:guardan|guarda|reservan|apartan|queda|quedan)\b|\b(?:cuando|a que hora) (?:vence|expira|termina|se acaba) (?:mi|la|nuestra) (?:reserva|reservacion)\b|\bcuanto (?:tiempo )?(?:me|nos|le|les) quedan?\b.*\b(?:reserva|cama)\b/],
  // how holds work in general: fixed text, no length stated
  ['length', /\bhow long\b.*\b(?:does|do|is|are|can|will)\b.*\b(?:a|the|each) ?(?:hold|holds|reservation|reservations)\b|\bwhat happens\b.*\b(?:hold|holds|reservation|it)\b.*\b(?:expires?|ends?|runs? out|is up|lapses?)\b|\bwhat happens (?:when|if|after)\b.*\b(?:expires?|runs? out)\b.*\b(?:hold|reservation)?\b|\bhow (?:do|does) (?:a |the )?holds? work\b/],
  ['length', /\bcuanto (?:tiempo )?(?:dura|duran)\b.*\b(?:reserva|reservas|reservacion)\b|\bque pasa\b.*\b(?:vence|expira|termina|se acaba)\b|\bcomo funcionan? (?:la|las|una)? ?reservas?\b/],
];

export function readHoldQuestion(raw: string): HoldQuestion | null {
  const text = prepare(raw).replace(/'/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  for (const [kind, rx] of PATTERNS) if (rx.test(text)) return kind;
  return null;
}
