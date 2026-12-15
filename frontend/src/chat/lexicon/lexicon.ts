/**
 * Slot lexicons (design D3). A lexicon maps a canonical value (the enum the API
 * expects) to every surface form a user may type, in both languages. Population
 * types, shelter types and features derive from the react-intl catalogues so a
 * new shelter type gains chat vocabulary with no grammar edit; counties come from
 * `GET /api/v1/active-counties` at sheet open. Matching is folded (case and
 * diacritics) and tolerates Levenshtein distance 1 for values of 5+ characters.
 */
import { fold, levenshtein } from '../parser/text';
import { POPULATION_TYPE_I18N } from '../../utils/populationTypeLabels';

export interface Lexicon {
  /** canonical value → folded surface forms (deduplicated) */
  readonly entries: ReadonlyMap<string, readonly string[]>;
}

export interface LexiconMatch {
  canonical: string;
  /** the surface form that matched (folded) */
  form: string;
  /** 0 = exact, 1 = one edit */
  distance: 0 | 1;
}

type Messages = Record<string, string>;

export function buildLexicon(forms: Record<string, readonly string[]>): Lexicon {
  const entries = new Map<string, string[]>();
  for (const [canonical, list] of Object.entries(forms)) {
    const folded = Array.from(new Set(list.map(fold).filter((f) => f.length > 0)));
    if (folded.length > 0) entries.set(canonical, folded);
  }
  return { entries };
}

/** Every surface form across the lexicon, longest first (for regex alternation). */
export function allForms(lexicon: Lexicon): string[] {
  const out: string[] = [];
  for (const forms of lexicon.entries.values()) out.push(...forms);
  return Array.from(new Set(out)).sort((a, b) => b.length - a.length || a.localeCompare(b));
}

/** Resolve a user-typed value to a canonical entry, or null. */
export function matchLexicon(lexicon: Lexicon, raw: string): LexiconMatch | null {
  const value = fold(raw);
  if (!value) return null;
  for (const [canonical, forms] of lexicon.entries) {
    if (forms.includes(value)) return { canonical, form: value, distance: 0 };
  }
  if (value.length < 5) return null;
  let best: LexiconMatch | null = null;
  for (const [canonical, forms] of lexicon.entries) {
    for (const form of forms) {
      if (form.length < 5 || Math.abs(form.length - value.length) > 1) continue;
      if (levenshtein(form, value) === 1) {
        if (best) return null; // ambiguous between two canonicals: refuse rather than guess
        best = { canonical, form, distance: 1 };
        break;
      }
    }
  }
  return best;
}

/**
 * Every canonical within one edit of `raw` (same length rule as matchLexicon).
 * Two or more results mean "ask which one" rather than guess (dialogue spec:
 * disambiguation instead of guessing).
 */
export function nearLexicon(lexicon: Lexicon, raw: string): string[] {
  const value = fold(raw);
  if (value.length < 5) return [];
  const out: string[] = [];
  for (const [canonical, forms] of lexicon.entries) {
    if (forms.some((f) => f.length >= 5 && Math.abs(f.length - value.length) <= 1 && levenshtein(f, value) <= 1)) out.push(canonical);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Derivation from the message catalogues (design D3)
// ---------------------------------------------------------------------------

/** Enum → i18n key, shared with the UI so labels can never drift (design D3). */
export const POPULATION_LABEL_KEYS: Record<string, string> = POPULATION_TYPE_I18N;

/** Colloquial synonyms beside the derived labels (design D3). Person-first; no codes. */
const POPULATION_SYNONYMS: Record<string, string[]> = {
  SINGLE_ADULT: ['single', 'singles', 'single adult', 'one adult', 'an adult', 'adult', 'adults', 'individual',
    'soltero', 'soltera', 'solteros', 'adulto solo', 'adulta sola', 'un adulto', 'una adulta', 'adulto', 'adultos', 'individuo', 'persona sola'],
  FAMILY_WITH_CHILDREN: ['family', 'families', 'family with children', 'family with kids', 'kids', 'children',
    'familia', 'familias', 'familia con ninos', 'familia con hijos', 'ninos', 'hijos'],
  WOMEN_ONLY: ['women', 'woman', 'women only', 'mujer', 'mujeres', 'solo mujeres'],
  VETERAN: ['veteran', 'veterans', 'vet', 'veterano', 'veteranos', 'veterana'],
  DV_SURVIVOR: ['survivor', 'survivors', 'dv survivor', 'domestic violence survivor',
    'sobreviviente', 'sobrevivientes', 'violencia domestica'],
};

const SHELTER_TYPE_SYNONYMS: Record<string, string[]> = {
  EMERGENCY: ['emergency', 'emergency shelter', 'emergencia', 'refugio de emergencia'],
  TRANSITIONAL: ['transitional', 'transitional housing', 'transicional', 'vivienda transicional'],
  REENTRY_TRANSITIONAL: ['reentry', 're-entry', 'reentry housing', 'reingreso', 'reinsercion'],
  PERMANENT_SUPPORTIVE: ['permanent supportive', 'psh', 'permanente', 'vivienda permanente'],
  RAPID_REHOUSING: ['rapid rehousing', 'rapid re-housing', 'rrh', 'realojamiento rapido'],
  SUBSTANCE_USE_TREATMENT: ['substance use', 'substance use treatment', 'recovery', 'rehab',
    'tratamiento de sustancias', 'recuperacion'],
  MENTAL_HEALTH_TREATMENT: ['mental health', 'mental health treatment', 'salud mental'],
  DV: ['dv', 'domestic violence', 'violencia domestica'],
};

/** Feature flags → BedSearchRequest field. Labels derive from `search.*` keys. */
export const FEATURE_LABEL_KEYS: Record<string, string> = {
  petsAllowed: 'search.pets',
  wheelchairAccessible: 'search.wheelchair',
  acceptsFelonies: 'search.acceptsFelonies',
};

const FEATURE_SYNONYMS: Record<string, string[]> = {
  petsAllowed: ['pets', 'pet', 'with pets', 'with a pet', 'dog', 'cat', 'pet friendly', 'pets ok',
    'mascotas', 'mascota', 'con mascotas', 'con mascota', 'perro', 'gato'],
  wheelchairAccessible: ['wheelchair', 'wheelchair accessible', 'accessible', 'ada',
    'silla de ruedas', 'accesible'],
  acceptsFelonies: ['felony', 'felonies', 'accepts felonies', 'felony conviction', 'record', 'criminal record',
    'delitos graves', 'antecedentes', 'con antecedentes', 'condena'],
};

function derive(
  labelKeys: Record<string, string>,
  synonyms: Record<string, string[]>,
  catalogues: Messages[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const canonicals = new Set([...Object.keys(labelKeys), ...Object.keys(synonyms)]);
  for (const canonical of canonicals) {
    const forms: string[] = [];
    const key = labelKeys[canonical];
    if (key) for (const m of catalogues) if (m[key]) forms.push(m[key]);
    forms.push(...(synonyms[canonical] ?? []));
    out[canonical] = forms;
  }
  return out;
}

export function buildPopulationLexicon(...catalogues: Messages[]): Lexicon {
  return buildLexicon(derive(POPULATION_LABEL_KEYS, POPULATION_SYNONYMS, catalogues));
}

/** Shelter types: every `shelter.type.<ENUM>` key in the catalogues, plus synonyms. */
export function buildShelterTypeLexicon(...catalogues: Messages[]): Lexicon {
  const labelKeys: Record<string, string> = {};
  for (const m of catalogues) {
    for (const k of Object.keys(m)) {
      const match = /^shelter\.type\.([A-Z_]+)$/.exec(k);
      if (match) labelKeys[match[1]] = k;
    }
  }
  return buildLexicon(derive(labelKeys, SHELTER_TYPE_SYNONYMS, catalogues));
}

export function buildFeatureLexicon(...catalogues: Messages[]): Lexicon {
  return buildLexicon(derive(FEATURE_LABEL_KEYS, FEATURE_SYNONYMS, catalogues));
}

/** Counties from `GET /api/v1/active-counties`; the canonical is the API spelling. */
export function buildCountyLexicon(counties: readonly string[]): Lexicon {
  const forms: Record<string, string[]> = {};
  for (const c of counties) forms[c] = [c, `${c} county`, `condado de ${c}`, `condado ${c}`];
  return buildLexicon(forms);
}
