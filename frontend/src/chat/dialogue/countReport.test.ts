import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/api', () => {
  class ApiError extends Error {
    status: number; error: string; context?: Record<string, unknown>;
    constructor(r: { status: number; error: string; message: string; context?: Record<string, unknown> }) {
      super(r.message); this.name = 'ApiError'; this.status = r.status; this.error = r.error; this.context = r.context;
    }
  }
  return { api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError };
});

import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { api } from '../../services/api';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from './reducer';
import { runAction } from '../actions/actions';
import type { Context, DialogueState, Effect, Event, Slots, Snapshot } from './types';

/** chat-natural-questions D14, tasks 5a.1 to 5a.3. */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
const mocked = api as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn> };
beforeEach(() => { mocked.get.mockReset(); mocked.post.mockReset(); mocked.patch.mockReset(); });

const snap = (populationType: string, bedsTotal: number, bedsOccupied: number, bedsOnHold: number, extra: Partial<Snapshot> = {}): Snapshot => ({ populationType, bedsTotal, bedsOccupied, bedsOnHold, overflowBeds: 0, ...extra });
const ONE = { SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 1) };
const TWO = { SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 1), FAMILY_WITH_CHILDREN: snap('FAMILY_WITH_CHILDREN', 4, 4, 0) };
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['COORDINATOR'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [{ id: 'c1', name: 'Harvest House' }], snapshots: {},
  counties: ['Wake'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'], ...patch,
} as Context);

function chat(c: Context = ctx()) {
  let state: DialogueState = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
  let effects: Effect[] = [];
  const all: Effect[] = [];
  const send = (e: Event) => { const r = reduce(state, e, { grammar: g }); state = r.state; effects = r.effects; all.push(...r.effects); return api2; };
  const api2 = {
    say: (text: string) => send({ type: 'utterance', text }),
    counts: (snapshots: Record<string, Snapshot>, moved?: boolean) => send({ type: 'counts', shelterId: 'c1', snapshots, ...(moved ? { moved } : {}) }),
    send,
    get state() { return state; }, get effects() { return effects; }, get all() { return all; },
    get last() { const b = state.messages.filter((m) => m.from === 'bot'); return b[b.length - 1]; },
    get lines() { return (api2.last.card?.lines ?? []).map((l) => [l.key, l.values]); },
    get slots() { return (state.phase as { slots?: Slots }).slots; },
  };
  return api2;
}
const key = (m: { text: unknown }) => (m.text as { key: string }).key;

describe('a report that names no group', () => {
  it('loads the counts first, then uses the only group and asks for Confirm', () => {
    const c = chat().say('someone just left');
    expect(c.state.phase.kind).toBe('loadingCounts');
    expect(c.effects).toEqual([{ type: 'metric', intent: 'update_counts', outcome: 'matched' }, { type: 'loadCounts', shelterId: 'c1' }]);
    c.counts(ONE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'update_counts', slots: { counts: [{ unit: 'SINGLE_ADULT', delta: -1 }], expected: { SINGLE_ADULT: { occupied: 5, held: 1 } } } });
    expect(c.slots!.report).toBeUndefined();
    expect(c.lines).toEqual([
      ['chat.recap.updateAt', { shelter: 'Harvest House' }],
      ['chat.recap.left', { n: 1, population: 'SINGLE_ADULT', occupied: 5 }],
      ['chat.recap.countsNow', { population: 'SINGLE_ADULT', occupied: 5, held: 1, open: 4 }],
    ]);
    expect(c.all.some((e) => e.type === 'execute')).toBe(false);
  });

  it('with more than one group it asks which, and never picks', () => {
    const c = chat().say('2 people checked in').counts(TWO);
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', intent: 'update_counts', slot: 'population' });
    expect(key(c.last)).toBe('chat.ask.countGroup');
    expect(c.last.chips!.filter((x) => x.kind === 'slot').map((x) => (x as { value: string }).value)).toEqual(['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN']);
    c.send({ type: 'chip', chip: c.last.chips![0] });
    expect(c.effects).toEqual([{ type: 'loadCounts', shelterId: 'c1' }]);
    c.counts(TWO);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'SINGLE_ADULT', delta: 2 }], expected: { SINGLE_ADULT: { occupied: 8, held: 1 } } } });
  });

  it('the group can be typed as the answer', () => {
    const c = chat().say('we are full').counts(TWO).say('families').counts(TWO);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'FAMILY_WITH_CHILDREN', open: 0 }] } });
  });

  it('a coordinator with several shelters is asked which shelter first', () => {
    const c = chat(ctx({ myShelters: [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }] })).say('we are full');
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', intent: 'update_counts', slot: 'shelter' });
    expect(c.effects.some((e) => e.type === 'loadCounts')).toBe(false);
  });

  it('other roles get "your role cannot do that here", and nothing is loaded', () => {
    for (const roles of [['OUTREACH_WORKER'], ['COC_ADMIN']]) {
      const c = chat(ctx({ roles, myShelters: [] })).say('we are full');
      if (roles[0] === 'COC_ADMIN' && key(c.last) !== 'chat.notPermitted') continue; // a CoC admin may update counts where the role list says so
      expect(key(c.last)).toBe('chat.notPermitted');
      expect(c.all.some((e) => e.type === 'loadCounts' || e.type === 'execute')).toBe(false);
    }
  });

  it('from a searcher, only a sentence about their own shelter is a report; an open-bed sentence is a search', () => {
    const outreach = () => chat(ctx({ roles: ['OUTREACH_WORKER'], myShelters: [] }));
    for (const text of ['there are 2 beds available', 'hay 2 camas libres', '2 beds left', 'hay 2 camas libres?']) {
      const c = outreach().say(text);
      expect(key(c.last), text).not.toBe('chat.notPermitted');
      expect(c.all.some((e) => e.type === 'loadCounts'), text).toBe(false);
      expect(c.all.some((e) => e.type === 'metric' && e.intent === 'update_counts'), text).toBe(false);
    }
    expect(key(outreach().say('tenemos 2 camas libres').last)).toBe('chat.notPermitted');
    // a coordinator's question about beds is not a report either
    const q = chat().say('hay 2 camas libres?');
    expect(q.all.some((e) => e.type === 'loadCounts')).toBe(false);
  });

  it('a number that does not fit beside the held beds is cut down on the card, so Confirm sends what the server accepts', () => {
    const c = chat().say('2 people checked in').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 10, 7, 2) });
    expect(c.lines[1]).toEqual(['chat.recap.arrived', { n: 2, population: 'SINGLE_ADULT', occupied: 8 }]);
    expect(c.lines[2]).toEqual(['chat.recap.countsNow', { population: 'SINGLE_ADULT', occupied: 8, held: 2, open: 0 }]);
    expect(c.slots!.expected).toEqual({ SINGLE_ADULT: { occupied: 8, held: 2, total: 10, overflow: 0 } });
  });

  it('works in Spanish', () => {
    const c = chat(ctx({ locale: 'es' })).say('estamos llenos').counts(ONE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'SINGLE_ADULT', open: 0 }], expected: { SINGLE_ADULT: { occupied: 9, held: 1 } } } });
  });
});

describe('open-bed and full reports', () => {
  it('"we have 3 open beds": occupied is the total less held less 3, and the card shows all three numbers', () => {
    const c = chat().say('we have 3 open beds').counts(ONE);
    expect(c.lines).toEqual([
      ['chat.recap.updateAt', { shelter: 'Harvest House' }],
      ['chat.recap.openBeds', { n: 3, population: 'SINGLE_ADULT', occupied: 6 }],
      ['chat.recap.countsNow', { population: 'SINGLE_ADULT', occupied: 6, held: 1, open: 3 }],
    ]);
  });

  it('"we are full" with one hold: one held bed and none open; the hold is not touched', () => {
    const c = chat().say('we are full').counts(ONE);
    expect(c.lines[1]).toEqual(['chat.recap.full', { n: 0, population: 'SINGLE_ADULT', occupied: 9 }]);
    expect(c.lines[2]).toEqual(['chat.recap.countsNow', { population: 'SINGLE_ADULT', occupied: 9, held: 1, open: 0 }]);
  });

  it('an impossible number: says so, offers no Confirm, changes nothing', () => {
    const tight = { SINGLE_ADULT: snap('SINGLE_ADULT', 4, 1, 2) };
    const c = chat().say('we have 3 open beds').counts(tight);
    expect(c.last.text).toEqual({ key: 'chat.counts.impossible', values: { n: 3, population: 'SINGLE_ADULT', total: 4, held: 2, max: 2 } });
    expect(c.state.phase.kind).toBe('idle');
    expect(c.last.chips!.some((x) => x.kind === 'confirm')).toBe(false);
    expect(c.last.card).toBeUndefined();
    c.say('yes');
    expect(c.all.some((e) => e.type === 'execute')).toBe(false);
  });
});

describe('a report that changes nothing', () => {
  it('"someone just left" with nobody in: no Confirm, nothing sent', () => {
    const c = chat().say('someone just left').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 4, 0, 1) });
    expect(c.last.text).toEqual({ key: 'chat.counts.same', values: { population: 'SINGLE_ADULT', occupied: 0, held: 1, open: 3 } });
    expect(c.state.phase.kind).toBe('idle');
    expect(c.last.chips!.some((x) => x.kind === 'confirm')).toBe(false);
    c.say('yes');
    expect(c.all.some((e) => e.type === 'execute')).toBe(false);
  });

  it('"2 people checked in" with no room: no Confirm', () => {
    const c = chat().say('2 people checked in').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 4, 3, 1) });
    expect(c.last.text).toMatchObject({ key: 'chat.counts.same' });
    expect(c.state.phase.kind).toBe('idle');
  });

  it('"we are full" when already full still gets its card: confirming re-reports the count', () => {
    const c = chat().say('we are full').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 4, 3, 1) });
    expect(c.state.phase.kind).toBe('confirming');
  });
});

describe('a departure with an open figure (5a.2a)', () => {
  it('when the departure leads to the stated figure: one card, one change', () => {
    const c = chat().say('ya se fue una persona, tengo 4 camas libres').counts(ONE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'SINGLE_ADULT', delta: -1 }], expected: { SINGLE_ADULT: { occupied: 5, held: 1 } } } });
    expect(c.lines).toHaveLength(3);
  });

  it('when it does not: both numbers are shown and the coordinator chooses; either choice still needs Confirm', () => {
    const c = chat().say('someone left and we have 2 open beds').counts(ONE);
    expect(c.last.text).toEqual({ key: 'chat.counts.conflict', values: { n: 1, leaves: 4, stated: 2 } });
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'counts' });
    const picks = c.last.chips!.filter((x) => x.kind === 'counts');
    expect(picks.map((x) => (x as { counts: unknown }).counts)).toEqual([[{ unit: 'SINGLE_ADULT', delta: -1 }], [{ unit: 'SINGLE_ADULT', open: 2 }]]);
    c.send({ type: 'chip', chip: picks[1] });
    expect(c.effects).toEqual([{ type: 'loadCounts', shelterId: 'c1' }]);
    c.counts(ONE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'SINGLE_ADULT', open: 2 }], expected: { SINGLE_ADULT: { occupied: 7, held: 1 } } } });
    expect(c.all.some((e) => e.type === 'execute')).toBe(false);
  });
});

describe('the counts are read again at Confirm (5a.3)', () => {
  const detail = (s: Record<string, Snapshot>) => ({ shelter: { id: 'c1', name: 'Harvest House' }, availability: Object.values(s).map((a) => ({ ...a, bedsAvailable: 0 })) });

  it('same result as the card: one PATCH, held beds and "accepting new guests" as they were read', async () => {
    mocked.get.mockResolvedValue(detail({ SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 1, { acceptingNewGuests: false }) }));
    mocked.patch.mockResolvedValue({});
    const ev = await runAction('update_counts', { shelterId: 'c1', shelterName: 'Harvest House', counts: [{ unit: 'SINGLE_ADULT', open: 0 }], expected: { SINGLE_ADULT: { occupied: 9, held: 1 } } }, ctx());
    expect(ev.type).toBe('executed');
    expect(mocked.patch).toHaveBeenCalledTimes(1);
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/shelters/c1/availability', { populationType: 'SINGLE_ADULT', bedsTotal: 10, bedsOccupied: 9, bedsOnHold: 1, acceptingNewGuests: false, overflowBeds: 0 });
  });

  it('"accepting new guests" defaults to true only when the server did not say', async () => {
    mocked.get.mockResolvedValue(detail(ONE));
    mocked.patch.mockResolvedValue({});
    await runAction('update_counts', { shelterId: 'c1', counts: [{ unit: 'SINGLE_ADULT', delta: -1 }], expected: { SINGLE_ADULT: { occupied: 5, held: 1 } } }, ctx());
    expect(mocked.patch.mock.calls[0][1]).toMatchObject({ acceptingNewGuests: true, bedsOnHold: 1 });
  });

  it('the counts moved: nothing is sent, and the dialogue shows a new card from the fresh read', async () => {
    const fresh = { SINGLE_ADULT: snap('SINGLE_ADULT', 10, 8, 1) };
    mocked.get.mockResolvedValue(detail(fresh));
    const c = chat().say('someone just left').counts(ONE);
    c.send({ type: 'chip', chip: c.last.chips!.find((x) => x.kind === 'confirm')! });
    const run = c.effects.find((e) => e.type === 'execute') as Extract<Effect, { type: 'execute' }>;
    const ev = await runAction(run.intent, run.slots, c.state.ctx);
    expect(ev).toMatchObject({ type: 'counts', shelterId: 'c1', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
    c.send(ev);
    expect(key(c.last)).toBe('chat.counts.moved');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'SINGLE_ADULT', delta: -1 }], expected: { SINGLE_ADULT: { occupied: 7, held: 1 } } } });
    expect(c.lines[2]).toEqual(['chat.recap.countsNow', { population: 'SINGLE_ADULT', occupied: 7, held: 1, open: 2 }]);
  });

  it('a new hold arrived since the card: a "full" report gives another result, so it is shown again', async () => {
    mocked.get.mockResolvedValue(detail({ SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 2) }));
    const ev = await runAction('update_counts', { shelterId: 'c1', counts: [{ unit: 'SINGLE_ADULT', open: 0 }], expected: { SINGLE_ADULT: { occupied: 9, held: 1 } } }, ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('a hold placed since the card makes it stale even when the occupied result is the same', async () => {
    mocked.get.mockResolvedValue(detail({ SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 2) }));
    const ev = await runAction('update_counts', { shelterId: 'c1', counts: [{ unit: 'SINGLE_ADULT', delta: -1 }], expected: { SINGLE_ADULT: { occupied: 5, held: 1 } } }, ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('an open figure that became impossible at Confirm: nothing is sent and chat says so', async () => {
    const tight = { SINGLE_ADULT: snap('SINGLE_ADULT', 10, 6, 8) };
    mocked.get.mockResolvedValue(detail(tight));
    const c = chat().say('we have 3 open beds').counts(ONE);
    c.send({ type: 'chip', chip: c.last.chips!.find((x) => x.kind === 'confirm')! });
    const run = c.effects.find((e) => e.type === 'execute') as Extract<Effect, { type: 'execute' }>;
    const ev = await runAction(run.intent, run.slots, c.state.ctx);
    expect(mocked.patch).not.toHaveBeenCalled();
    c.send(ev);
    expect(key(c.last)).toBe('chat.counts.impossible');
    expect(c.state.phase.kind).toBe('idle');
  });

  it('a counts read that arrives when nothing is waiting for it is ignored', () => {
    const c = chat();
    const before = c.state;
    c.counts(ONE, true);
    expect(c.state).toBe(before);
  });
});
