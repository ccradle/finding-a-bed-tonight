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
const FLOOR = { en: 98, es: 98 };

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

/**
 * The held-back set (task 7.4): written separately before any pattern, run once at the end, never tuned
 * against. It runs only when HELD_BACK_REPORT names a file, and has no floor: the number is reported as it is.
 */
describe.runIf(Boolean(process.env.HELD_BACK_REPORT))('chat task coverage: held-back set', () => {
  it('reports the share answered, whatever it is', async () => {
    const held = parseTasks(process.env.HELD_BACK_SET === '3' ? (await import('./heldBackTasks3.csv?raw')).default : process.env.HELD_BACK_SET === '2' ? (await import('./heldBackTasks2.csv?raw')).default : (await import('./heldBackTasks.csv?raw')).default);
    const results = held.map((t) => ({ ...t, ...answered(t) }));
    const share = (rows: typeof results) => (rows.length ? Math.round((100 * rows.filter((r) => r.ok).length) / rows.length) : 0);
    const by = (k: 'lang' | 'role', v: string) => share(results.filter((r) => r[k] === v));
    const kinds = [...new Set(results.map((r) => r.expect))].map((k) => `${k} ${results.filter((r) => r.expect === k && r.ok).length}/${results.filter((r) => r.expect === k).length}`);
    const line = `held-back: ${share(results)}% of ${results.length} | en ${by('lang', 'en')}% es ${by('lang', 'es')}% | outreach ${by('role', 'O')}% coordinator ${by('role', 'C')}% admin ${by('role', 'A')}%`;
    writeFileSync(process.env.HELD_BACK_REPORT as string, [line, ...kinds, ...results.filter((r) => !r.ok).map((r) => `MISS ${r.role} ${r.lang} ${r.expect} | ${r.message} | ${r.got}`)].join('\n'));
    expect(results.length).toBeGreaterThan(0);
  });
});
