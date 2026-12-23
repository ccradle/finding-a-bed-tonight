import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import csv from './tasks.csv?raw';
import { buildGrammar } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import { ANSWERED, parseTasks, seen, taskContext, type Task } from './taskCoverage';

const grammar = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake', 'Person'] });

function answered(t: Task): { ok: boolean; got: string } {
  const start = reduce(initialState(taskContext(t.role, t.lang)), { type: 'open' }, { grammar }).state;
  const step = reduce(start, { type: 'utterance', text: t.message }, { grammar });
  const s = seen(step.state, step.effects);
  return { ok: ANSWERED[t.expect](s), got: `${s.key} | ${step.effects.map((e) => ('intent' in e ? `${e.type}:${e.intent}` : e.type)).join(',')}` };
}

/** Raised after each slice, never lowered. The release gate is 80 for each. */
const FLOOR = { en: 95, es: 95 };

describe('chat task coverage', () => {
  const tasks = parseTasks(csv);
  it('names only known outcomes, in both languages, without repeats', () => {
    expect(tasks.filter((t) => !ANSWERED[t.expect]).map((t) => t.message)).toEqual([]);
    expect(new Set(tasks.map((t) => t.message)).size).toBe(tasks.length);
  });
  it('reports the share answered per language and role', () => {
    const results = tasks.map((t) => ({ ...t, ...answered(t) }));
    const share = (rows: typeof results) => Math.round((100 * rows.filter((r) => r.ok).length) / rows.length);
    const by = (k: 'lang' | 'role', v: string) => share(results.filter((r) => r[k] === v));
    const line = `task coverage: ${share(results)}% en ${by('lang', 'en')}% es ${by('lang', 'es')}% | outreach ${by('role', 'O')}% coordinator ${by('role', 'C')}% admin ${by('role', 'A')}%`;
    if (process.env.TASK_REPORT) writeFileSync(process.env.TASK_REPORT, [line, ...results.filter((r) => !r.ok).map((r) => `MISS ${r.role} ${r.lang} ${r.expect} | ${r.message} | ${r.got}`)].join('\n'));
    expect(by('lang', 'en')).toBeGreaterThanOrEqual(FLOOR.en);
    expect(by('lang', 'es')).toBeGreaterThanOrEqual(FLOOR.es);
  });
});
