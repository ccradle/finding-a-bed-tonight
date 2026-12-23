/**
 * Text preparation and spelling slips for the safety checks and the question matcher
 * (chat-natural-questions D12). Nothing here reads shelter data.
 */
import { fold } from '../parser/text';
import { ORDINARY } from './ordinary';

// Characters that look like Latin letters. Without this, "аddress" with a Cyrillic "а" is a different word.
const LOOKALIKE: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ԛ: 'q', ԝ: 'w', к: 'k', м: 'm', т: 't', н: 'h', в: 'b',
  α: 'a', ο: 'o', ε: 'e', ι: 'i', ρ: 'p', τ: 't', υ: 'u', ν: 'v', κ: 'k',
};
// format characters (zero width, direction marks, soft hyphen) and the fillers that render as nothing
const INVISIBLE = /\p{Cf}|\u034f|\u115f|\u1160|\u17b4|\u17b5|\u3164/gu;

/** Folded text with invisible characters removed, look-alike letters mapped and spelled-out letters joined. */
export function prepare(raw: string): string {
  const mapped = raw.normalize('NFKC').replace(INVISIBLE, '').replace(/[\u0370-\u03ff\u0400-\u052f]/g, (c) => LOOKALIKE[c.toLowerCase()] ?? c);
  // "a d d r e s s" and "a-d-d-r-e-s-s": four or more single letters in a row are one word
  return fold(mapped)
    .replace(/\b(?:\p{L}[ -]){3,}\p{L}\b/gu, (run) => run.replace(/[ -]/g, ''));
}

/** One slip apart: a letter missing, added, wrong, or swapped with its neighbour. */
export function oneSlip(a: string, b: string): boolean {
  if (a === b) return false;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  while (i < la && i < lb && a[i] === b[i]) i += 1;
  if (la === lb) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return i + 1 < la && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return la > lb ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

export const MIN_CORRECTED = 5;

/**
 * The known words one slip from `token`, among words of at least five letters.
 * An ordinary word is never corrected, and neither is a word that is itself known.
 */
export function slipsOf(token: string, known: ReadonlySet<string>): string[] {
  if (token.length < MIN_CORRECTED - 1 || known.has(token) || ORDINARY.has(token) || !/^\p{L}+$/u.test(token)) return [];
  const out: string[] = [];
  for (const k of known) if (k.length >= MIN_CORRECTED && oneSlip(token, k)) out.push(k);
  return out;
}

/**
 * Each unknown token replaced by a known word it is a slip of. For the safety checks only: there a
 * correction can add a match and never removes one, so which candidate is taken does not matter.
 */
export function corrected(text: string, known: ReadonlySet<string>): string {
  return text.split(' ').map((tok) => { const c = slipsOf(tok, known); return c.length > 0 ? c[0] : tok; }).join(' ');
}

/**
 * A service animal is not a pet. One list for the search reader (never searched on) and the rules
 * reader (never answered with the pets rule).
 * Support and comfort animals are only in the rules reader: a search for one keeps the pets filter, because
 * a shelter that takes no pets may refuse it.
 */
export const SERVICE_ANIMALS = ['service (?:animal|animals|dog|dogs)', '(?:guide|guiding|seeing eye|assistance) (?:dog|dogs)', '(?:animal|animales|perro|perros) de (?:servicio|asistencia)', '(?:perro|perros) (?:guia|guias|lazarillo|lazarillos)'];
