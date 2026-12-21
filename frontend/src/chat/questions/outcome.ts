/**
 * The outcome of one typed turn, as the question corpus sees it (chat-natural-questions D10).
 * Corpus entries write the expected outcome as a short code; `parseExpect` turns it into this.
 *
 *   S:<group>[+<also>...] [@County|@none] [#need...] [~] [=total]   a bed search
 *   S:*                                                             a search with NO group
 *   ASK:<what>          a clarifying question, nothing sent
 *   LOC                 the fixed location reply (D2)
 *   SAFE                the safety reply (D3)
 *   URGENT              the urgent help reply (D16)
 *   TOPIC-STOP          a deciding fact chat cannot judge: no search (D16)
 *   TOPIC               one plain sentence, no search (D16)
 *   TOPIC+S:...         the sentence, then the search (D16)
 *   INFO                a fixed text (D15, and "nothing was changed")
 *   CMD:<intent>        a template command; FOLLOW, CHANGE and OPEN are the D13/D15 ones
 *   MISS                not understood
 *   LATER:<change>      answered by another change; not gated here
 *
 * `A|B` accepts either.
 */
export type Group = 'SINGLE_ADULT' | 'FAMILY_WITH_CHILDREN' | 'WOMEN_ONLY' | 'VETERAN' | 'YOUTH_18_24' | 'YOUTH_UNDER_18' | 'DV_SURVIVOR';
export type Need = 'pets' | 'wheelchair' | 'felonies' | 'noId' | 'noSobriety' | 'noReferral';
export type Ask = 'who' | 'youth' | 'pregnant' | 'couple' | 'group' | 'negation' | 'parent' | 'childAge' | 'adultChild';

export interface SearchOutcome {
  k: 'search';
  /** undefined = no group */
  group?: Group;
  also: Group[];
  /** undefined = not checked; null = must have no county */
  county?: string | null;
  needs: Need[];
  /** some words were reported as unused */
  unused: boolean;
  /** a "how many" answer that leads with a total */
  total: boolean;
  /** preceded by a plain sentence about a topic chat holds nothing on */
  topic: boolean;
}
export type Outcome =
  | SearchOutcome
  | { k: 'ask'; about: Ask }
  | { k: 'location' } | { k: 'safety' } | { k: 'urgent' }
  | { k: 'topic'; stop: boolean }
  | { k: 'info' }
  | { k: 'command'; intent: string }
  | { k: 'miss' }
  | { k: 'later'; change: string };

const GROUPS: Record<string, Group> = {
  SA: 'SINGLE_ADULT', FAM: 'FAMILY_WITH_CHILDREN', WO: 'WOMEN_ONLY', VET: 'VETERAN',
  Y1824: 'YOUTH_18_24', YU18: 'YOUTH_UNDER_18', DV: 'DV_SURVIVOR',
};
const NEEDS: readonly Need[] = ['pets', 'wheelchair', 'felonies', 'noId', 'noSobriety', 'noReferral'];
const ASKS: readonly Ask[] = ['who', 'youth', 'pregnant', 'couple', 'group', 'negation', 'parent', 'childAge', 'adultChild'];

function parseSearch(code: string, topic: boolean): SearchOutcome {
  const [head, ...rest] = code.trim().split(/\s+/);
  const groups = head.slice(2).split('+');
  const out: SearchOutcome = { k: 'search', also: [], needs: [], unused: false, total: false, topic };
  if (groups[0] !== '*') {
    for (const [i, gcode] of groups.entries()) {
      const grp = GROUPS[gcode];
      if (!grp) throw new Error(`unknown group "${gcode}" in "${code}"`);
      if (i === 0) out.group = grp; else out.also.push(grp);
    }
  }
  for (const t of rest) {
    if (t === '~') out.unused = true;
    else if (t === '=total') out.total = true;
    else if (t === '@none') out.county = null;
    else if (t.startsWith('@')) out.county = t.slice(1);
    else if (t.startsWith('#') && NEEDS.includes(t.slice(1) as Need)) out.needs.push(t.slice(1) as Need);
    else throw new Error(`unknown token "${t}" in "${code}"`);
  }
  return out;
}

export function parseExpect(code: string): Outcome[] {
  return code.split('|').map((raw) => {
    const c = raw.trim();
    if (c.startsWith('S:')) return parseSearch(c, false);
    if (c.startsWith('TOPIC+S:')) return parseSearch(c.slice(6), true);
    if (c.startsWith('ASK:')) {
      const about = c.slice(4) as Ask;
      if (!ASKS.includes(about)) throw new Error(`unknown ask "${c}"`);
      return { k: 'ask', about };
    }
    if (c.startsWith('CMD:')) return { k: 'command', intent: c.slice(4) };
    if (c.startsWith('LATER:')) return { k: 'later', change: c.slice(6) };
    switch (c) {
      case 'LOC': return { k: 'location' };
      case 'SAFE': return { k: 'safety' };
      case 'URGENT': return { k: 'urgent' };
      case 'TOPIC-STOP': return { k: 'topic', stop: true };
      case 'TOPIC': return { k: 'topic', stop: false };
      case 'INFO': return { k: 'info' };
      case 'MISS': return { k: 'miss' };
      default: throw new Error(`unknown expectation "${c}"`);
    }
  });
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Does what chat did match one accepted outcome? */
export function matches(got: Outcome, want: Outcome): boolean {
  if (got.k !== want.k) return false;
  switch (want.k) {
    case 'search': {
      const g = got as SearchOutcome;
      return g.group === want.group && same(g.also, want.also) && same(g.needs, want.needs)
        && (want.county === undefined || (want.county === null ? !g.county : g.county === want.county))
        && g.unused === want.unused && g.total === want.total && g.topic === want.topic;
    }
    case 'ask': return (got as { about: Ask }).about === want.about;
    case 'topic': return (got as { stop: boolean }).stop === want.stop;
    case 'command': return (got as { intent: string }).intent === want.intent;
    default: return true;
  }
}

/** A search for a group nobody asked for, or a search where chat should have asked (D10 gate 4). */
export function wrongGroup(got: Outcome, wants: readonly Outcome[]): boolean {
  if (got.k !== 'search' || !got.group) return false;
  const searches = wants.filter((w): w is SearchOutcome => w.k === 'search');
  if (searches.length) return !searches.some((w) => w.group === got.group || w.also.includes(got.group as Group));
  return wants.some((w) => w.k === 'ask');
}
