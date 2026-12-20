/**
 * Follow-ups on the list that is on screen (chat-natural-questions D13). Strict patterns over the
 * folded sentence: a position on the list, and wording that replaces the choice on a hold's Confirm card.
 * Nothing here reads shelter data, and a position is never a place: "where is the first one" is a
 * location question, which is checked before this.
 */
import { prepare } from './words';
import { ORDINALS, tableRecognizer } from '../parser/recognizers';

/** `ask`: the sentence asks about the entry ("how many beds does the first one have"), so it is shown, never chosen. */
export interface Position { n: number; ask: boolean }

const ORD = new Map<string, number>(Object.entries(ORDINALS).flatMap(([n, forms]) => forms.map((f): [string, number] => [f, Number(n)])));
const ORD_WORDS = [...ORD.keys()].sort((a, b) => b.length - a.length).join('|');
const NUM = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)';
const THING = '(?: one| option| shelter| place| refugio| albergue| opcion| lugar)?';
const REF = `(?:(?:the |el |la |al |del )?(?:number|num|no|numero|nro|#) ?(${NUM})|(?:the |el |la |al |a la |del |de la )?(${ORD_WORDS})${THING}|(\\d{1,2}))`;

const SHOW = '(?:what about|how about|and|tell me (?:more )?about|show me|show|more (?:on|about)|details (?:on|for|about)|open|see|y|que tal|muestrame|muestra|dime (?:mas )?(?:de|sobre)|ver|mas (?:de|sobre))';
const BEDS_EN = `how many (?:open )?(?:beds|spots|spaces) (?:does|do|did|has|at|in|are (?:open |left |available )?(?:at|in)|(?:are |is )?there (?:at|in)) ${REF}(?: have| has| got)?(?: open| left| available)?`;
const BEDS_ES = `cuantas camas (?:libres |disponibles )?(?:tiene|tienen|hay en|quedan en|le quedan a) ${REF}`;

const BARE = new RegExp(`^${REF}(?: please| por favor)?$`);
const ASK = new RegExp(`^(?:${SHOW} ${REF}|${BEDS_EN}|${BEDS_ES})(?: please| por favor)?$`);

function clean(raw: string): string {
  return prepare(raw).replace(/'/g, '').replace(/[^a-z0-9# ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function position(m: RegExpMatchArray): number | null {
  // the groups repeat once per REF in the pattern: the first one that matched is the position
  for (let i = 1; i < m.length; i += 1) {
    const v = m[i];
    if (!v) continue;
    const n = ORD.get(v) ?? tableRecognizer.number(v);
    return n !== null && n !== undefined && n >= 1 ? n : null;
  }
  return null;
}

export function readPosition(raw: string): Position | null {
  const text = clean(raw);
  if (!text) return null;
  const ask = text.match(ASK);
  if (ask) { const n = position(ask); return n ? { n, ask: true } : null; }
  const bare = text.match(BARE);
  if (bare) { const n = position(bare); return n ? { n, ask: false } : null; }
  return null;
}

const LEAD = '(?:actually |no |wait |sorry |oh |ok |mejor |perdon |espera )*';
const TO = '(?:make it|make that|change (?:it |that )?to|switch (?:it |that )?to|i meant|i mean|use|lets do|let s do|do|cambia(?:lo|la)? (?:a|por)|cambiar (?:a|por)|que sea|quise decir|mejor|pon(?:me|ga)?)';
const TAIL = '(?: instead| please| rather| en su lugar| en cambio| por favor)*';
const CHANGE = new RegExp(`^${LEAD}(?:${TO} (.+?)|(.+?) (?:instead|rather|en su lugar|en cambio)|(?:actually|no|wait|mejor) (.+?))${TAIL}$`);

/**
 * Wording that replaces a choice ("actually make it the first one", "for a family instead"): returns what
 * was named, to be read as a position, a group or a shelter name by the caller. Null when the sentence
 * has no such wording.
 */
export function readChange(raw: string): string | null {
  const m = clean(raw).match(CHANGE);
  if (!m) return null;
  const rest = (m[1] ?? m[2] ?? m[3] ?? '').replace(/^(?:for|para) (?:an? |the |una? |el |la |los |las )?/, '').trim();
  return rest || null;
}
