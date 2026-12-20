import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => {
  class ApiError extends Error {
    status: number; error: string; context?: Record<string, unknown>;
    constructor(r: { status: number; error: string; message: string; context?: Record<string, unknown> }) {
      super(r.message); this.name = 'ApiError'; this.status = r.status; this.error = r.error; this.context = r.context;
    }
  }
  return { api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError };
});

import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { api } from '../services/api';
import { runAction } from './actions/actions';
import { buildGrammar } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import { toTurnReport } from './telemetry';
import type { Chip, Context, DialogueState, Effect, Event, ShelterOption } from './dialogue/types';
import { intentOf } from './questions/understood';

/** chat-usability-fixes, U1 to U14: each block names the finding it covers. */
const mocked = api as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn> };
beforeEach(() => { mocked.get.mockReset(); mocked.post.mockReset(); mocked.patch.mockReset(); });

const messages = { en: en as Record<string, string>, es: es as Record<string, string> };
// no Wake: suggestions must work in a CoC that does not have it
const g = buildGrammar({ ...messages, counties: ['Pitt', 'Onslow'] });
const DOWNTOWN: ShelterOption = { id: 's1', name: 'Downtown Station', dvShelter: false, open: { SINGLE_ADULT: 15 } };
const FAMILY: ShelterOption = { id: 's2', name: 'New Start', dvShelter: false, open: { FAMILY_WITH_CHILDREN: 13 } };
const DV: ShelterOption = { id: 'dv1', name: 'Harbor House', dvShelter: true };
const HOLD = { id: 'r1', shelterId: 's1', shelterName: 'Downtown Station', populationType: 'SINGLE_ADULT', expiresAt: '' };
const SNAP = { FAMILY_WITH_CHILDREN: { populationType: 'FAMILY_WITH_CHILDREN', bedsTotal: 8, bedsOccupied: 5, bedsOnHold: 0, overflowBeds: 0 } };

const base: Context = {
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Pitt', 'Onslow'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'],
};
function run(ctx: Partial<Context>, events: Event[], from?: DialogueState) {
  let state = from ?? reduce(initialState({ ...base, ...ctx }), { type: 'open' }, { grammar: g }).state;
  const effects: Effect[] = [];
  for (const e of events) { const r = reduce(state, e, { grammar: g }); state = r.state; effects.push(...r.effects); }
  return { state, effects };
}
const say = (text: string): Event => ({ type: 'utterance', text });
const tap = (chip: Chip): Event => ({ type: 'chip', chip });
const intent = (i: string) => tap({ kind: 'intent', intent: i, text: { key: 'x' } } as Chip);
const found = (...list: ShelterOption[]): Event => ({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: list.length } }, results: list, patch: { lastResults: list } });
const last = (s: DialogueState) => s.messages[s.messages.length - 1];
const key = (s: DialogueState) => (last(s).text as { key: string }).key;
const executes = (e: Effect[]) => e.filter((x): x is Extract<Effect, { type: 'execute' }> => x.type === 'execute');


describe('U1: card buttons act on their own card', () => {
  it('Hold on an earlier list names that card, also when it is not in the newest results', () => {
    const { state } = run({}, [say('find beds'), found(DOWNTOWN, FAMILY), say('find beds for a family'), found(FAMILY), tap({ kind: 'hold', shelter: DOWNTOWN, text: { key: 'x' } })]);
    expect(state.phase).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { shelterId: 's1', shelterName: 'Downtown Station', population: 'SINGLE_ADULT' } });
  });
  it('a typed ordinal still means the newest list', () => {
    const { state } = run({}, [say('find beds'), found(DOWNTOWN), say('find beds for a family'), found(FAMILY), say('hold the first one')]);
    expect(state.phase).toMatchObject({ slots: { shelterId: 's2' } });
  });
  it('Release acts on the hold on its card, and looks again when that hold is gone', () => {
    const other = { ...HOLD, id: 'r2', shelterName: 'New Start' };
    const release: Chip = { kind: 'release', reservationId: 'r2', text: { key: 'x' } };
    expect(run({ myHolds: [HOLD, other] }, [tap(release)]).state.phase).toMatchObject({ kind: 'confirming', slots: { reservationId: 'r2' } });
    expect(executes(run({ myHolds: [HOLD] }, [tap(release)]).effects)).toMatchObject([{ intent: 'my_holds' }]);
  });
});

describe('U2: every chip leads somewhere for every role that sees it', () => {
  for (const roles of [['OUTREACH_WORKER'], ['COORDINATOR'], ['COC_ADMIN']]) {
    it(roles[0], async () => {
      mocked.get.mockResolvedValue([]); mocked.post.mockResolvedValue({ results: [], totalCount: 0 });
      const ctx = { roles, dvAccess: true, myHolds: [HOLD], lastResults: [DOWNTOWN], myShelters: [FAMILY, DOWNTOWN] };
      const chips = last(run(ctx, []).state).chips!;
      expect(chips.length).toBeGreaterThan(2);
      for (const chip of chips) {
        const { state, effects } = run(ctx, [tap(chip)]);
        expect(key(state), JSON.stringify(chip)).not.toBe('chat.notPermitted');
        for (const e of executes(effects)) expect((await runAction(e.intent, e.slots, state.ctx)).type, JSON.stringify(chip)).toBe('executed');
        expect(effects.length > 0 || 'slot' in state.phase || state.phase.kind === 'confirming' || Boolean(last(state).help), JSON.stringify(chip)).toBe(true);
      }
    });
  }
});

describe('U3: the current number is loaded before Confirm', () => {
  const ctx = { roles: ['COORDINATOR'], myShelters: [FAMILY, DOWNTOWN] };
  const pick: Event = tap({ kind: 'slot', slot: 'shelter', value: 's2', text: { key: 'x' } });
  const loading = () => run(ctx, [say('two more arrived, families'), pick]);
  it('asks for the counts of the chosen shelter and shows no Confirm yet', () => {
    const { state, effects } = loading();
    expect(effects).toContainEqual({ type: 'loadCounts', shelterId: 's2' });
    expect(last(state).card).toBeUndefined();
    expect(executes(effects)).toHaveLength(0);
  });
  it('then shows the resulting number, never above the beds the shelter has', () => {
    const { state } = run({}, [{ type: 'counts', shelterId: 's2', snapshots: SNAP }], loading().state);
    expect(last(state).card!.lines[1].values).toMatchObject({ n: 2, occupied: 7 });
    const full = run({}, [{ type: 'counts', shelterId: 's2', snapshots: { FAMILY_WITH_CHILDREN: { ...SNAP.FAMILY_WITH_CHILDREN, bedsOccupied: 7 } } }], loading().state);
    expect(last(full.state).card!.lines[1].values).toMatchObject({ occupied: 8 });
  });
  it('a failed load, or a group the shelter does not serve, offers no Confirm', () => {
    for (const e of [{ type: 'countsFailed', shelterId: 's2' }, { type: 'counts', shelterId: 's2', snapshots: {} }] as Event[]) {
      const { state } = run({}, [e], loading().state);
      expect(state.phase.kind).toBe('idle');
      expect(last(state).card).toBeUndefined();
      expect(last(state).chips!.some((c) => c.kind === 'confirm')).toBe(false);
      expect(last(state).role).toBe('alert');
    }
  });
  it('counts that arrive after Cancel, or for another shelter, are ignored', () => {
    expect(run({}, [{ type: 'cancel' }, { type: 'counts', shelterId: 's2', snapshots: SNAP }], loading().state).state.phase.kind).toBe('idle');
    expect(last(run({}, [{ type: 'counts', shelterId: 's1', snapshots: SNAP }], loading().state).state).card).toBeUndefined();
  });
});

describe('U4 and U8: CoC admins', () => {
  const admin = { roles: ['COC_ADMIN'], myHolds: [HOLD] };
  it('can place, list and release their own holds', () => {
    expect(run(admin, [tap({ kind: 'hold', shelter: DOWNTOWN, text: { key: 'x' } })]).state.phase).toMatchObject({ kind: 'confirming' });
    expect(executes(run(admin, [say('my holds')]).effects)).toMatchObject([{ intent: 'my_holds' }]);
    expect(run(admin, [say('release my hold')]).state.phase).toMatchObject({ kind: 'confirming', intent: 'release_hold' });
  });
  it('open Bed Maintenance by button or phrase; chat releases nothing', () => {
    for (const e of [intent('bed_maintenance'), ...['show all holds', 'bed maintenance', 'open bed maintenance', 'mantenimiento de camas', 'todas las reservas'].map(say)]) {
      const { effects } = run(admin, [e]);
      expect(effects.filter((x) => x.type !== 'metric'), JSON.stringify(e)).toEqual([{ type: 'openForm', url: '/bed-maintenance' }]);
    }
  });
  it('for other roles "show all holds" means their own, and there is no Bed Maintenance button', () => {
    const { state, effects } = run({}, [say('show all holds')]);
    expect(executes(effects)).toMatchObject([{ intent: 'my_holds' }]);
    expect(JSON.stringify(state.messages)).not.toContain('bed_maintenance');
    expect(run({}, [say('bed maintenance')]).effects.some((e) => e.type === 'openForm')).toBe(false);
  });
  it('is counted under a label the server already has', () => {
    expect(toTurnReport({ type: 'metric', intent: 'bed_maintenance', outcome: 'matched' })).toEqual({ intent: 'open_form', outcome: 'matched' });
  });
});

describe('U6: suggested phrases work in every CoC', () => {
  for (const lang of ['en', 'es'] as const) {
    it(lang, () => {
      const bare = buildGrammar({ ...messages, counties: [] });
      const shown = Object.entries(messages[lang]).filter(([k]) => k.startsWith('chat.example.') || k === 'chat.composer.placeholder');
      expect(shown.length).toBeGreaterThan(9);
      for (const [k, s] of shown) {
        expect(s, k).not.toMatch(/Wake|Hope House/);
        expect(intentOf(bare, s.replace(/^[^:]*:\s*/, ''), lang), s).toBe(k === 'chat.composer.placeholder' ? 'search_beds' : k.slice('chat.example.'.length));
      }
    });
  }
});

describe('U9: a second miss keeps the chat open', () => {
  it('offers the form and the actions, keeps the results and counts a fallback', () => {
    const { state, effects } = run({}, [say('find beds'), found(DOWNTOWN), say('zxq blorp'), say('wibble wobble')]);
    expect(effects.some((e) => e.type === 'openForm')).toBe(false);
    expect(effects).toContainEqual({ type: 'metric', intent: 'none', outcome: 'fallback' });
    expect(state.messages.some((m) => Array.isArray(m.results))).toBe(true);
    expect(last(state).chips!.map((c) => c.kind)).toContain('openForm');
    expect(last(state).chips!.some((c) => c.kind === 'intent' && c.intent === 'search_beds')).toBe(true);
  });
});

describe('U10: demand answers are plain', () => {
  it('the period is a message, not a code, and the answer says it counts searches', async () => {
    mocked.get.mockResolvedValue({ totalSearches: 694, zeroResultSearches: 2, zeroResultRate: 0.003 });
    const { effects } = run({ roles: ['COC_ADMIN'] }, [say('how many people were turned away last month')]);
    const ev = await runAction('unmet_demand', executes(effects)[0].slots, base);
    expect(ev).toMatchObject({ summary: { values: { zero: 2, total: 694, period: 'chat.period.lastMonth' } } });
    expect(messages.en['chat.result.demand']).toMatch(/searches, not people/);
    expect(messages.es['chat.result.demand']).toMatch(/búsquedas, no personas/);
  });
});

describe('U11 to U13: no dead ends', () => {
  it('U11: no matches offers the same search without each filter', () => {
    const { state } = run({}, [say('find beds for a woman in Pitt'), found()]);
    const offers = last(state).chips!.filter((c): c is Extract<Chip, { kind: 'search' }> => c.kind === 'search');
    expect(offers.map((c) => [c.slots.county, c.slots.population])).toEqual([[undefined, 'WOMEN_ONLY'], ['Pitt', undefined]]);
    expect(executes(run({}, [tap(offers[0])], state).effects)).toMatchObject([{ intent: 'search_beds', slots: { population: 'WOMEN_ONLY' } }]);
    expect(last(run({}, [say('find beds'), found()]).state).chips!.some((c) => c.kind === 'search')).toBe(false);
  });
  it('U12: releasing with no known holds looks them up instead of asking which', () => {
    for (const e of [intent('release_hold'), say('release my hold')]) {
      const { state, effects } = run({}, [e]);
      expect(executes(effects)).toMatchObject([{ intent: 'my_holds' }]);
      expect(state.phase.kind).toBe('executing');
    }
  });
  it('U13: greetings and thanks get a reply and are not a miss', () => {
    for (const [text, want] of [['hi', 'hello'], ['Good morning!', 'hello'], ['hola', 'hello'], ['thanks', 'thanks'], ['Thank you so much', 'thanks'], ['¡Gracias!', 'thanks']]) {
      const { state, effects } = run({}, [say('zxq blorp'), say(text), say('zxq blorp')]);
      expect(JSON.stringify(state.messages), text).toContain(`chat.small.${want}`);
      expect(effects.filter((e) => e.type === 'metric').map((e) => (e as { outcome: string }).outcome), text).toEqual(['miss', 'matched', 'miss']);
    }
    expect(key(run({}, [say('hi I need a bed please now ok')]).state)).not.toBe('chat.small.hello');
  });
  it('U13: thanks does not lose an open question or a pending confirmation', () => {
    const asking = run({ lastResults: [DOWNTOWN] }, [say('reserve a bed'), say('thanks')]).state;
    expect(asking.phase).toMatchObject({ kind: 'fillingSlot', slot: 'shelter' });
    expect(last(asking).chips!.some((c) => c.kind === 'slot')).toBe(true);
    const confirming = run({ lastResults: [DOWNTOWN] }, [say('hold number 1'), say('thanks')]).state;
    expect(confirming.phase.kind).toBe('confirming');
    expect(last(confirming).card).toBeDefined();
  });
});

describe('U14: no hold for a DV shelter leaves the chat', () => {
  const at = (id: string, patch: Partial<Context>) => runAction('place_hold', { shelterId: id, population: 'WOMEN_ONLY' }, run(patch, []).state.ctx);
  for (const roles of [['COORDINATOR'], ['COC_ADMIN']]) {
    const own = { roles, dvAccess: true, myShelters: [DV, DOWNTOWN] };
    it(`${roles[0]}: their own shelters are not offered for a hold; search comes first`, () => {
      const { state } = run(own, [intent('place_hold')]);
      expect(last(state).chips!.map((c) => c.kind)).toEqual(['searchFirst', 'cancel']);
      expect(JSON.stringify(state.messages)).not.toContain('Harbor');
    });
  }
  it('naming, numbering or tapping a DV result goes to screening with no group question or Confirm', () => {
    const ctx = { dvAccess: true, lastResults: [DV, DOWNTOWN] };
    for (const e of [say('hold a bed at Harbor House'), say('hold a bed at Harbor House for a woman'), say('hold number 1'), tap({ kind: 'hold', shelter: DV, text: { key: 'x' } })]) {
      const { state, effects } = run(ctx, [e]);
      expect(key(state)).toBe('chat.dv.referralRequired');
      expect(state.phase.kind).toBe('idle');
      expect(executes(effects)).toHaveLength(0);
    }
  });
  it('the action sends nothing for a DV shelter known only from the coordinator list, or one it does not know', async () => {
    await at('dv1', { roles: ['COORDINATOR'], myShelters: [DV] });
    await at('nobody', {});
    await at('s9', { lastResults: [{ id: 's9', name: 'No flag' }] });
    expect(mocked.post).not.toHaveBeenCalled();
  });
  it('remembers the flag across searches, and DV wins when lists disagree', async () => {
    const claims: ShelterOption = { ...DV, dvShelter: false };
    const { state } = run({ dvAccess: true }, [say('find beds'), found(DV), say('find beds'), found(claims)]);
    await runAction('place_hold', { shelterId: 'dv1', population: 'WOMEN_ONLY' }, state.ctx);
    await at('dv1', { roles: ['COORDINATOR'], myShelters: [DV], lastResults: [claims] });
    expect(mocked.post).not.toHaveBeenCalled();
    expect(key(run({}, [tap({ kind: 'hold', shelter: claims, text: { key: 'x' } })], state).state)).toBe('chat.dv.referralRequired');
  });
  it('a normal shelter from an earlier search can still be held', async () => {
    mocked.post.mockResolvedValue({}); mocked.get.mockResolvedValue([]);
    const { state } = run({}, [say('find beds'), found(DOWNTOWN), say('find beds'), found(FAMILY)]);
    await runAction('place_hold', { shelterId: 's1', population: 'SINGLE_ADULT' }, state.ctx);
    expect(mocked.post).toHaveBeenCalledTimes(1);
  });
  it('forgets everything it loaded when the user or their access changes', () => {
    const start = run({ userId: 'a', dvAccess: true }, [say('find beds'), found(DV)]).state;
    for (const patch of [{ userId: 'b' }, { dvAccess: false }, { roles: ['COORDINATOR'] }]) {
      expect(JSON.stringify(run({}, [{ type: 'context', patch }], start).state.ctx), JSON.stringify(patch)).not.toContain('dv1');
    }
    expect(JSON.stringify(run({}, [{ type: 'context', patch: { userId: 'a', dvAccess: true, roles: ['OUTREACH_WORKER'] } }], start).state.ctx)).toContain('dv1');
  });
});
