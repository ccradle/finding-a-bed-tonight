/**
 * Template grammar compiler (design D2). Templates are plain sentences with:
 *   (a|b)      required alternatives
 *   [a|b]      optional alternatives (also plain [x] = optional word)
 *   {slot}     a slot whose vocabulary comes from a Lexicon
 *   {slot:num} a slot handled by a named recogniser (number, period)
 * Everything is matched folded (case/diacritics) with flexible whitespace.
 *
 * Two regexes are compiled per template: STRICT, where each lexicon slot is the
 * alternation of its known surface forms, and LOOSE, where a lexicon slot is a
 * 1–4 word run resolved afterwards through the lexicon with Levenshtein ≤ 1.
 * STRICT is tried first so exact vocabulary never loses to a fuzzy guess.
 */
import { escapeRegex, fold } from './text';
import { allForms, type Lexicon } from '../lexicon/lexicon';

export interface SlotSpec {
  /** 'lexicon' slots resolve through `lexicon`; 'number' and 'period' through recognisers */
  kind: 'lexicon' | 'number' | 'period' | 'text';
  lexicon?: Lexicon;
  /** a slot may repeat (e.g. several features): captured values are split later */
  multi?: boolean;
}

export interface CompiledTemplate {
  source: string;
  strict: RegExp;
  loose: RegExp;
  slots: string[];
}

/** One token: digits or a single (possibly hyphenated) number word. Spaces separate tokens. */
const NUMBER_SRC = String.raw`(?:\d{1,3}|[\p{L}]+(?:-[\p{L}]+)?)`;
const PERIOD_SRC = String.raw`[\p{L}\d]+(?: [\p{L}\d]+){0,4}?`;
/** Placeholder for a literal template space; never appears in folded text. */
const SPACE = '\u0001';
/**
 * 1–4 word run, LAZY: the shortest run that lets the rest of the template match
 * wins, so optional groups after a free-text slot still get their words.
 */
const LOOSE_SRC = String.raw`[\p{L}\d'-]+(?: [\p{L}\d'-]+){0,3}?`;

function slotSource(name: string, spec: SlotSpec | undefined, strict: boolean): string {
  if (!spec) throw new Error(`Template references unknown slot {${name}}`);
  let inner: string;
  switch (spec.kind) {
    case 'number': inner = NUMBER_SRC; break;
    case 'period': inner = PERIOD_SRC; break;
    case 'text': inner = LOOSE_SRC; break;
    case 'lexicon': {
      if (!strict) { inner = LOOSE_SRC; break; }
      const forms = spec.lexicon ? allForms(spec.lexicon) : [];
      // An empty lexicon (counties before the active-county list has loaded, or a
      // tenant with none configured) must not break the grammar: the slot simply
      // cannot match until values exist. Throwing here took the whole PWA down.
      inner = forms.length === 0 ? '(?!x)x' : `(?:${forms.map(escapeRegex).join('|')})`;
      break;
    }
  }
  return `\\b(?<${name}>${inner})\\b`;
}

/** Tokenise the template into literal text, groups and slot references. */
function compileSource(template: string, slots: Record<string, SlotSpec>, strict: boolean, seen: string[]): string {
  let out = '';
  let i = 0;
  const src = template;
  const readGroup = (open: string, close: string): string => {
    let depth = 0; let j = i;
    for (; j < src.length; j++) {
      if (src[j] === open) depth++;
      else if (src[j] === close) { depth--; if (depth === 0) break; }
    }
    if (depth !== 0) throw new Error(`Unbalanced ${open}${close} in template: ${template}`);
    const body = src.slice(i + 1, j);
    i = j + 1;
    return body;
  };
  const splitAlternatives = (body: string): string[] => {
    const parts: string[] = []; let depth = 0; let cur = '';
    for (const ch of body) {
      if (ch === '(' || ch === '[' || ch === '{') depth++;
      if (ch === ')' || ch === ']' || ch === '}') depth--;
      if (ch === '|' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    return parts;
  };
  // Literal words are wrapped in \b so "reserva" can never match inside "reservaciones"
  // once template spaces have become \s*.
  let lit = '';
  const flushLit = () => {
    if (!lit) return;
    out += fold(lit).split(' ').filter(Boolean).map((w) => `\\b${escapeRegex(w)}\\b`).join('\\s*');
    lit = '';
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === '(') {
      flushLit();
      const alts = splitAlternatives(readGroup('(', ')')).map((a) => compileSource(a.trim(), slots, strict, seen));
      out += `(?:${alts.join('|')})`;
    } else if (ch === '[') {
      flushLit();
      const alts = splitAlternatives(readGroup('[', ']')).map((a) => compileSource(a.trim(), slots, strict, seen));
      out += `(?:${alts.join('|')})?`;
    } else if (ch === '{') {
      flushLit();
      const body = readGroup('{', '}');
      const [name] = body.split(':');
      if (seen.includes(name)) throw new Error(`Slot {${name}} appears twice in template: ${template}`);
      seen.push(name);
      out += slotSource(name, slots[name], strict);
    } else if (/\s/.test(ch)) {
      flushLit();
      out += SPACE;
      i++;
    } else {
      lit += ch;
      i++;
    }
  }
  flushLit();
  // Collapse the spaces produced around optional groups into "zero or more spaces".
  // Only template spaces (the placeholder) are rewritten; slot sources stay intact.
  return out.replace(new RegExp(`${SPACE}+`, 'g'), '\\s*');
}

export function compileTemplate(template: string, slots: Record<string, SlotSpec>): CompiledTemplate {
  const seen: string[] = [];
  const strictSrc = compileSource(template, slots, true, seen);
  const looseSrc = compileSource(template, slots, false, []);
  // `seen` is filled by the strict pass; the loose pass uses a scratch list.
  const wrap = (s: string) => new RegExp(`^\\s*${s}\\s*$`, 'iu');
  return { source: template, strict: wrap(strictSrc), loose: wrap(looseSrc), slots: seen };
}

export interface RawMatch {
  template: CompiledTemplate;
  /** slot name → raw captured text (folded) */
  groups: Record<string, string>;
  /** which regex produced the match */
  mode: 'strict' | 'loose';
}

/** Match a folded utterance against one compiled template. */
export function matchTemplate(template: CompiledTemplate, utterance: string): RawMatch | null {
  const text = fold(utterance);
  for (const mode of ['strict', 'loose'] as const) {
    const m = template[mode].exec(text);
    if (m) {
      const groups: Record<string, string> = {};
      for (const [k, v] of Object.entries(m.groups ?? {})) if (v !== undefined) groups[k] = v.trim();
      return { template, groups, mode };
    }
  }
  return null;
}
