/**
 * Corpus expander (spec: Enumerable test corpus). Expands a template into its
 * sample sentences, substituting one surface form per slot value, and records the
 * canonical slot values each sentence must parse to. Expansions over `limit` are
 * sampled deterministically with a seeded PRNG so the corpus test is reproducible.
 */
import type { Grammar } from './parser';
import type { TemplateDef } from './catalogue';
import type { CountChange } from './intents';
import { periodForms } from './recognizers';

export interface Sample {
  sentence: string;
  expected: {
    population?: string; county?: string; shelterTypes?: string[]; features?: string[];
    periodKey?: string; counts?: CountChange[]; ordinal?: number; shelter?: string; reservation?: string;
  };
}

type Node = { kind: 'lit'; text: string } | { kind: 'slot'; name: string } | { kind: 'group'; optional: boolean; alts: Node[][] };

function parseNodes(src: string): Node[] {
  const out: Node[] = []; let i = 0; let lit = '';
  const flush = () => { if (lit.trim()) out.push({ kind: 'lit', text: lit.trim() }); lit = ''; };
  const readGroup = (open: string, close: string): string => {
    let depth = 0; let j = i;
    for (; j < src.length; j++) { if (src[j] === open) depth++; else if (src[j] === close && --depth === 0) break; }
    const body = src.slice(i + 1, j); i = j + 1; return body;
  };
  const splitAlts = (body: string): string[] => {
    const parts: string[] = []; let depth = 0; let cur = '';
    for (const ch of body) {
      if ('([{'.includes(ch)) depth++; if (')]}'.includes(ch)) depth--;
      if (ch === '|' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur); return parts;
  };
  while (i < src.length) {
    const ch = src[i];
    if (ch === '(' || ch === '[') {
      flush();
      const optional = ch === '[';
      const alts = splitAlts(readGroup(ch, optional ? ']' : ')')).map((a) => parseNodes(a.trim()));
      out.push({ kind: 'group', optional, alts });
    } else if (ch === '{') { flush(); const body = readGroup('{', '}'); out.push({ kind: 'slot', name: body.split(':')[0] }); }
    else { lit += ch; i++; }
  }
  flush();
  return out;
}

/** Mulberry32: tiny seeded PRNG, enough for reproducible sampling. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

interface SlotPick { text: string; canonical: string }

/**
 * The picks for a slot are the same for every partial sentence of a template, and the period list is costly to
 * build (every form goes through the recognizer), so they are computed once per grammar, slot and language.
 * Callers only read the list.
 */
const PICKS = new WeakMap<Grammar, Map<string, SlotPick[]>>();
function slotPicks(g: Grammar, name: string, lang: 'en' | 'es'): SlotPick[] {
  let byName = PICKS.get(g);
  if (!byName) { byName = new Map(); PICKS.set(g, byName); }
  const key = `${name}|${lang}`;
  let picks = byName.get(key);
  if (!picks) { picks = computePicks(g, name, lang); byName.set(key, picks); }
  return picks;
}

function computePicks(g: Grammar, name: string, lang: 'en' | 'es'): SlotPick[] {
  const fromLex = (lex: Grammar['lexicons'][keyof Grammar['lexicons']]): SlotPick[] => {
    const picks: SlotPick[] = [];
    for (const [canonical, forms] of lex.entries) for (const f of forms) picks.push({ text: f, canonical });
    return picks;
  };
  switch (name) {
    case 'population': return fromLex(g.lexicons.population);
    case 'feature': case 'feature2': return fromLex(g.lexicons.feature);
    case 'shelterType': return fromLex(g.lexicons.shelterType);
    case 'county': return fromLex(g.lexicons.county);
    case 'ord': return fromLex(g.lexicons.ordinal);
    case 'period': return periodForms().map((f) => ({ text: f, canonical: g.recognizer.period(f)!.key }));
    case 'n': return lang === 'es'
      ? [{ text: '2', canonical: '2' }, { text: 'tres', canonical: '3' }, { text: 'una', canonical: '1' }, { text: 'doce', canonical: '12' }]
      : [{ text: '2', canonical: '2' }, { text: 'three', canonical: '3' }, { text: 'one', canonical: '1' }, { text: 'twelve', canonical: '12' }];
    case 'shelter': return [{ text: 'hope house', canonical: 'hope house' }, { text: 'casa esperanza', canonical: 'casa esperanza' }];
    case 'reservation': return [{ text: 'hope house', canonical: 'hope house' }];
    default: throw new Error(`corpus: unknown slot ${name}`);
  }
}

/** Expand a template; returns at most `limit` samples, sampled with `seed` when larger. */
export function expandTemplate(g: Grammar, def: TemplateDef, limit = 500, seed = 42): Sample[] {
  const nodes = parseNodes(def.template);
  const random = rng(seed);
  type Partial = { words: string[]; slots: Record<string, SlotPick> };
  const shuffleTrim = (arr: Partial[], max: number) => {
    for (let k = arr.length - 1; k > 0; k--) { const j = Math.floor(random() * (k + 1)); [arr[k], arr[j]] = [arr[j], arr[k]]; }
    arr.length = Math.min(arr.length, max);
  };
  const expandNodes = (ns: Node[], acc: Partial[]): Partial[] => {
    let cur = acc;
    for (const n of ns) {
      const next: Partial[] = [];
      for (const p of cur) {
        if (n.kind === 'lit') next.push({ words: [...p.words, n.text], slots: p.slots });
        else if (n.kind === 'slot') {
          const picks = slotPicks(g, n.name, def.lang);
          // keep the fan-out bounded: 3 picks per slot occurrence, chosen deterministically
          const chosen = picks.length <= 3 ? picks : [0, 1, 2].map(() => picks[Math.floor(random() * picks.length)]);
          for (const pick of chosen) next.push({ words: [...p.words, pick.text], slots: { ...p.slots, [n.name]: pick } });
        } else {
          if (n.optional) next.push(p);
          for (const alt of n.alts) next.push(...expandNodes(alt, [p]));
        }
      }
      if (next.length > limit * 4) shuffleTrim(next, limit * 4);
      cur = next;
    }
    return cur;
  };
  const all = expandNodes(nodes, [{ words: [], slots: {} }]);
  if (all.length > limit) shuffleTrim(all, limit);
  return all.map((p) => {
    const expected: Sample['expected'] = {};
    const n = p.slots.n ? Number(p.slots.n.canonical) : undefined;
    const effect = def.effect ?? { kind: 'none' };
    if (p.slots.population && effect.kind === 'none') expected.population = p.slots.population.canonical;
    if (p.slots.county) expected.county = p.slots.county.canonical;
    if (p.slots.shelterType) expected.shelterTypes = [p.slots.shelterType.canonical];
    const feats = [p.slots.feature, p.slots.feature2].filter(Boolean).map((f) => f!.canonical);
    if (feats.length) expected.features = Array.from(new Set(feats));
    if (p.slots.period) expected.periodKey = p.slots.period.canonical;
    if (p.slots.shelter) expected.shelter = p.slots.shelter.canonical;
    if (p.slots.reservation) expected.reservation = p.slots.reservation.canonical;
    if (effect.kind === 'counts-delta' && n !== undefined && p.slots.population) expected.counts = [{ unit: p.slots.population.canonical, delta: effect.sign * n }];
    else if (effect.kind === 'counts-occupied' && n !== undefined && p.slots.population) expected.counts = [{ unit: p.slots.population.canonical, occupied: n }];
    else if (n !== undefined) expected.ordinal = n;
    if (p.slots.ord) expected.ordinal = Number(p.slots.ord.canonical);
    return { sentence: p.words.join(' ').replace(/\s+/g, ' ').trim(), expected };
  });
}
