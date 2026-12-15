import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { parseCandidates, buildGrammar, parseUtterance } from './parser';
import { CATALOGUE } from './catalogue';
import { expandTemplate } from './corpus';

/**
 * Spec: "Every template SHALL be expandable into its sample sentences, and the
 * suite SHALL assert the parsed intent and slots for every sampled sentence."
 * A failure names the sentence, the expected intent and slots, and the template.
 */
const g = buildGrammar({ en, es, counties: ['Wake', 'Durham', 'Johnston', 'Orange', 'Chatham'] });

describe('template corpus (deterministic, seeded, ≤ 500 per template)', () => {
  for (const def of CATALOGUE) {
    it(`${def.lang} ${def.intent}: ${def.template.slice(0, 60)}…`, () => {
      const samples = expandTemplate(g, def, 500, 42);
      expect(samples.length).toBeGreaterThan(0);
      expect(samples.length).toBeLessThanOrEqual(500);
      for (const s of samples) {
        const p = parseUtterance(g, s.sentence, def.lang);
        const where = `\n  sentence: "${s.sentence}"\n  expected: ${def.intent} ${JSON.stringify(s.expected)}\n  template: ${def.template}`;
        expect(p, `no parse${where}`).not.toBeNull();
        // "show all holds" means every hold to a CoC admin and one's own to everyone else: both
        // readings must be found, and the reducer picks by role (usability.test.ts, U8)
        if (def.intent === 'bed_maintenance' && p!.intent === 'my_holds') {
          expect(parseCandidates(g, s.sentence, def.lang).map((c) => c.intent), `candidates${where}`).toContain('bed_maintenance');
          continue;
        }
        expect(p!.intent, `intent${where}\n  got: ${p!.intent} via ${p!.template}`).toBe(def.intent);
        const e = s.expected;
        if (e.population) expect(p!.slots.population, `population${where}`).toBe(e.population);
        if (e.county) expect(p!.slots.county, `county${where}`).toBe(e.county);
        if (e.shelterTypes) expect(p!.slots.shelterTypes, `shelterTypes${where}`).toEqual(e.shelterTypes);
        if (e.features) expect([...(p!.slots.features ?? [])].sort(), `features${where}`).toEqual([...e.features].sort());
        if (e.periodKey) expect(p!.slots.period?.key, `period${where}`).toBe(e.periodKey);
        if (e.counts) expect(p!.slots.counts, `counts${where}`).toEqual(e.counts);
        if (e.ordinal !== undefined) expect(p!.slots.ordinal, `ordinal${where}`).toBe(e.ordinal);
      }
    // 500 parses of the widest template take ~5 s on a throttled laptop running the
    // whole suite; the default 5 s budget is a false negative there, not a regression.
    }, 30_000);
  }
  it('is the same corpus on every run (seeded)', () => {
    const a = expandTemplate(g, CATALOGUE[0], 50, 7).map((s) => s.sentence);
    const b = expandTemplate(g, CATALOGUE[0], 50, 7).map((s) => s.sentence);
    expect(a).toEqual(b);
  });
});
