import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from '../dialogue/reducer';
import type { Context, Effect, ShelterOption } from '../dialogue/types';
import { observe } from './observe';

/**
 * chat-capacity-and-surge task 6.6: the held-back set, written by someone who never saw the code and run once
 * at the end. It is a measurement, not a gate: the file lives with the change (docs repo), so this runs only
 * when HELDBACK_CSV names it. The scoring rules below were fixed before the sentences were read.
 *   HELDBACK_CSV=<path> HELDBACK_OUT=<path> npx vitest run src/chat/questions/heldback.capacity.test.ts
 */
const CSV = process.env.HELDBACK_CSV;
const COUNTIES = ['Wake', 'Durham', 'Pitt', 'Onslow', 'Craven', 'Person', 'Union'];
const MINE: ShelterOption = { id: 's9', name: 'Harvest House', dvShelter: false };
const WRITES = new Set(['update_counts', 'surge_start', 'surge_end', 'place_hold', 'release_hold']);

function parse(text: string): Array<Record<string, string>> {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim());
  const cells = (line: string) => { const out: string[] = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; };
  const head = cells(lines[0]);
  return lines.slice(1).map((l) => Object.fromEntries(cells(l).map((c, i) => [head[i], c])));
}

describe.skipIf(!CSV)('held-back capacity and surge set (task 6.6)', () => {
  it('is scored once and written out', () => {
    const g = buildGrammar({ en, es, counties: COUNTIES });
    const rows = parse(readFileSync(CSV!, 'utf-8'));
    const out: string[] = [];
    const tally: Record<string, [number, number]> = {};
    for (const r of rows) {
      const admin = r.role === 'admin';
      const ctx: Context = {
        userId: 'u1', roles: [admin ? 'COC_ADMIN' : 'COORDINATOR'], dvAccess: false, locale: r.lang as 'en' | 'es', online: true, lastResults: [], myHolds: [], myShelters: [MINE], snapshots: {},
        counties: COUNTIES, populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'YOUTH_18_24', 'YOUTH_UNDER_18', 'DV_SURVIVOR'],
      };
      let state = reduce(initialState(ctx), { type: 'open' }, { grammar: g }).state;
      const step = reduce(state, { type: 'utterance', text: r.text }, { grammar: g });
      state = step.state;
      const effects: readonly Effect[] = step.effects;
      const got = observe(state, effects);
      const slots = ('slots' in state.phase ? state.phase.slots : {}) as { report?: { kind?: string }; counts?: unknown[] };
      const kind = slots.report?.kind;
      const loads = effects.some((e) => e.type === 'loadCounts');
      const surge = effects.find((e) => e.type === 'metric' && (e.intent === 'surge_start' || e.intent === 'surge_end')) as { intent?: string } | undefined;
      const last = [...state.messages].reverse().find((m) => m.from === 'bot');
      const key = typeof last?.text === 'object' ? (last.text as { key?: string }).key : undefined;
      const lookup = effects.some((e) => e.type === 'loadSurge');
      const began = loads || lookup || effects.some((e) => e.type === 'execute' && WRITES.has(e.intent)) || state.phase.kind === 'confirming';
      let ok: boolean;
      switch (r.expect) {
        case 'TOTAL': ok = loads && (kind === 'total' || kind === 'totalDelta'); break;
        case 'OVERFLOW': ok = loads && kind === 'overflow'; break;
        case 'OCCUPIED': ok = loads && kind !== 'total' && kind !== 'totalDelta' && kind !== 'overflow' && kind !== 'bare'; break;
        case 'AMBIGUOUS': ok = kind === 'bare' || got.k === 'ask' || state.phase.kind === 'disambiguating'; break;
        // a coordinator is told that a CoC admin does this: that is the right answer for that role
        case 'SURGE_START': ok = admin ? lookup && surge?.intent === 'surge_start' : key === 'chat.surge.adminOnly'; break;
        case 'SURGE_END': ok = admin ? lookup && surge?.intent === 'surge_end' : key === 'chat.surge.adminOnly'; break;
        case 'SEARCH': ok = got.k === 'search'; break;
        case 'NOT_A_REQUEST': ok = !began; break;
        default: throw new Error(`unknown label ${r.expect}`);
      }
      for (const k of [r.expect, `lang:${r.lang}`, 'all']) { tally[k] ??= [0, 0]; tally[k][1] += 1; if (ok) tally[k][0] += 1; }
      out.push(`${ok ? 'ok  ' : 'FAIL'} [${r.lang} ${r.role} ${r.expect}] "${r.text}" -> ${JSON.stringify(got)}${kind ? ` report=${kind}` : ''}${key ? ` key=${key}` : ''}`);
    }
    const head = Object.entries(tally).map(([k, [a, b]]) => `${k}: ${a}/${b}`).join('\n');
    if (process.env.HELDBACK_OUT) writeFileSync(process.env.HELDBACK_OUT, `${head}\n\n${out.join('\n')}\n`);
    expect(rows.length).toBeGreaterThan(0);
  });
});
