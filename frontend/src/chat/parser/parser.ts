/**
 * Utterance → ParsedIntent (designs D2, D3, D5, D7). Both grammars run on every
 * turn; the UI locale only breaks ties. Nothing here touches the network.
 */
import { compileTemplate, matchTemplate, type CompiledTemplate, type SlotSpec } from './template';
import { CATALOGUE, type TemplateDef } from './catalogue';
import { INTENTS, type CountChange, type IntentName, type Lang } from './intents';
import { tableRecognizer, periodForms, type NumberDateRecognizer, type Period } from './recognizers';
import {
  buildCountyLexicon, buildFeatureLexicon, buildPopulationLexicon, buildShelterTypeLexicon,
  matchLexicon, type Lexicon,
} from '../lexicon/lexicon';
import { fold } from './text';

type Messages = Record<string, string>;

export interface ParsedSlots {
  population?: string;
  features?: string[];
  shelterTypes?: string[];
  county?: string;
  shelter?: string;      // raw text, resolved against last results by the dialogue
  reservation?: string;  // raw text, resolved against my holds by the dialogue
  ordinal?: number;      // "the first one", "number 2"
  counts?: CountChange[];
  period?: Period;
}

export interface ParsedIntent {
  intent: IntentName;
  lang: Lang;
  slots: ParsedSlots;
  /** lexicon/number/period slots bound from the utterance (used for cross-language resolution) */
  bound: number;
  /** free-text slots captured; a tie on `bound` prefers fewer of these (text is the weakest evidence) */
  textSlots: number;
  mode: 'strict' | 'loose';
  template: string;
}

export interface Grammar {
  templates: Array<{ def: TemplateDef; compiled: CompiledTemplate }>;
  lexicons: { population: Lexicon; feature: Lexicon; shelterType: Lexicon; county: Lexicon };
  recognizer: NumberDateRecognizer;
}

export interface GrammarOptions {
  /** react-intl catalogues; both are always loaded so both grammars can run */
  en: Messages;
  es: Messages;
  counties: readonly string[];
  recognizer?: NumberDateRecognizer;
}

/** Build (compile) the grammar once per sheet open; counties come from the API. */
export function buildGrammar(opts: GrammarOptions): Grammar {
  const lexicons = {
    population: buildPopulationLexicon(opts.en, opts.es),
    feature: buildFeatureLexicon(opts.en, opts.es),
    shelterType: buildShelterTypeLexicon(opts.en, opts.es),
    county: buildCountyLexicon(opts.counties),
  };
  const period: Lexicon = { entries: new Map(periodForms().map((f) => [f, [f]])) };
  const slots: Record<string, SlotSpec> = {
    population: { kind: 'lexicon', lexicon: lexicons.population },
    feature: { kind: 'lexicon', lexicon: lexicons.feature },
    feature2: { kind: 'lexicon', lexicon: lexicons.feature },
    shelterType: { kind: 'lexicon', lexicon: lexicons.shelterType },
    county: { kind: 'lexicon', lexicon: lexicons.county },
    period: { kind: 'lexicon', lexicon: period },
    n: { kind: 'number' },
    shelter: { kind: 'text' },
    reservation: { kind: 'text' },
  };
  const templates = CATALOGUE.map((def) => ({ def, compiled: compileTemplate(def.template, slots) }));
  return { templates, lexicons, recognizer: opts.recognizer ?? tableRecognizer };
}

/** Resolve one template match into typed slots; null if any captured slot fails to resolve. */
function resolve(g: Grammar, def: TemplateDef, groups: Record<string, string>, mode: 'strict' | 'loose'): ParsedIntent | null {
  const slots: ParsedSlots = {};
  let bound = 0;
  const lex = (name: keyof Grammar['lexicons'], raw: string): string | null => {
    const m = matchLexicon(g.lexicons[name], raw);
    return m ? m.canonical : null;
  };
  if (groups.population) { const v = lex('population', groups.population); if (!v) return null; slots.population = v; bound++; }
  if (groups.county) { const v = lex('county', groups.county); if (!v) return null; slots.county = v; bound++; }
  if (groups.shelterType) { const v = lex('shelterType', groups.shelterType); if (!v) return null; slots.shelterTypes = [v]; bound++; }
  for (const key of ['feature', 'feature2'] as const) {
    if (groups[key]) { const v = lex('feature', groups[key]); if (!v) return null; (slots.features ??= []).push(v); bound++; }
  }
  if (groups.period) { const p = g.recognizer.period(groups.period); if (!p) return null; slots.period = p; bound++; }
  let textSlots = 0;
  if (groups.shelter) { slots.shelter = groups.shelter; textSlots++; }
  if (groups.reservation) { slots.reservation = groups.reservation; textSlots++; }
  let n: number | null = null;
  if (groups.n !== undefined) { n = g.recognizer.number(groups.n); if (n === null) return null; }
  const effect = def.effect ?? { kind: 'none' };
  if (effect.kind === 'counts-delta' || effect.kind === 'counts-occupied') {
    if (n === null || !slots.population) return null;
    slots.counts = [effect.kind === 'counts-delta' ? { unit: slots.population, delta: effect.sign * n } : { unit: slots.population, occupied: n }];
    delete slots.population; // the unit lives inside counts for this intent
    bound++;
  } else if (n !== null) {
    slots.ordinal = n; bound++;
  }
  if (slots.features) slots.features = Array.from(new Set(slots.features));
  return { intent: def.intent, lang: def.lang, slots, bound, textSlots, mode, template: def.template };
}

/**
 * Parse one utterance. Every template in both languages is tried (design D5);
 * the candidate with the most bound slots wins, then the one that leaned least
 * on free text, then the UI locale, then strict over loose, then catalogue order.
 */
export function parseUtterance(g: Grammar, utterance: string, uiLocale: Lang): ParsedIntent | null {
  const text = fold(utterance);
  if (!text) return null;
  const candidates: ParsedIntent[] = [];
  for (const { def, compiled } of g.templates) {
    const m = matchTemplate(compiled, text);
    if (!m) continue;
    const parsed = resolve(g, def, m.groups, m.mode);
    if (parsed) candidates.push(parsed);
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) =>
    b.bound - a.bound
    || a.textSlots - b.textSlots
    || Number(b.lang === uiLocale) - Number(a.lang === uiLocale)
    || Number(a.mode === 'loose') - Number(b.mode === 'loose'));
  return candidates[0];
}

export { INTENTS };
