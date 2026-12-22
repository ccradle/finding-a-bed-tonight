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
import { api, ApiError } from '../../services/api';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from './reducer';
import { runAction } from '../actions/actions';
import type { ActiveSurge, Chip, Context, DialogueState, Effect, Event, Slots, Snapshot } from './types';

/** chat-capacity-and-surge: specs chat-capacity-updates and chat-surge-control. */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
const mocked = api as unknown as { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn>; patch: ReturnType<typeof vi.fn> };
beforeEach(() => { mocked.get.mockReset(); mocked.post.mockReset(); mocked.patch.mockReset(); });

const NOW = new Date(2026, 11, 22, 21, 30, 0);
const snap = (populationType: string, bedsTotal: number, bedsOccupied: number, bedsOnHold: number, extra: Partial<Snapshot> = {}): Snapshot => ({ populationType, bedsTotal, bedsOccupied, bedsOnHold, overflowBeds: 0, ...extra });
const ONE = { SINGLE_ADULT: snap('SINGLE_ADULT', 50, 40, 3) };
const TWO = { SINGLE_ADULT: snap('SINGLE_ADULT', 50, 40, 3), FAMILY_WITH_CHILDREN: snap('FAMILY_WITH_CHILDREN', 12, 4, 0) };
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['COORDINATOR'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [{ id: 'c1', name: 'Harvest House' }], snapshots: {},
  counties: ['Wake'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'], ...patch,
} as Context);
const admin = (patch: Partial<Context> = {}) => ctx({ roles: ['COC_ADMIN'], myShelters: [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }], ...patch });

function chat(c: Context = ctx()) {
  const deps = { grammar: g, now: () => NOW };
  let state: DialogueState = reduce(initialState(c), { type: 'open' }, deps).state;
  let effects: Effect[] = [];
  const all: Effect[] = [];
  const send = (e: Event) => { const r = reduce(state, e, deps); state = r.state; effects = r.effects; all.push(...r.effects); return self; };
  const self = {
    say: (text: string) => send({ type: 'utterance', text }),
    counts: (snapshots: Record<string, Snapshot>, extra: { moved?: boolean; surge?: boolean } = {}) => send({ type: 'counts', shelterId: 'c1', snapshots, ...extra }),
    surge: (active: ActiveSurge | null, failed?: boolean) => send({ type: 'surge', active, ...(failed ? { failed } : {}) }),
    press: (pick: (c: Chip) => boolean) => { const chip = self.last.chips!.find(pick); if (!chip) throw new Error('no such chip'); return send({ type: 'chip', chip }); },
    slot: (value: string) => self.press((c) => c.kind === 'slot' && c.value === value),
    confirm: () => self.press((c) => c.kind === 'confirm'),
    send,
    get state() { return state; }, get effects() { return effects; }, get all() { return all; },
    get last() { const b = state.messages.filter((m) => m.from === 'bot'); return b[b.length - 1]; },
    get lines() { return (self.last.card?.lines ?? []).map((l) => [l.key, l.values]); },
    get slots() { return (state.phase as { slots?: Slots }).slots; },
    get key() { return (self.last.text as { key: string }).key; },
  };
  return self;
}
const executes = (all: Effect[]) => all.filter((e) => e.type === 'execute');

describe('total beds by chat', () => {
  it('an absolute total: counts are read first, the card shows before and after, and nothing is sent before Confirm', () => {
    const c = chat().say('we now have 60 beds');
    expect(c.effects).toEqual([{ type: 'metric', intent: 'update_counts', outcome: 'matched' }, { type: 'loadCounts', shelterId: 'c1' }]);
    c.counts(ONE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'update_counts', slots: { counts: [{ unit: 'SINGLE_ADULT', total: 60 }] } });
    expect(c.lines).toEqual([
      ['chat.recap.updateAt', { shelter: 'Harvest House' }],
      ['chat.recap.total', { population: 'SINGLE_ADULT', from: 50, to: 60 }],
      ['chat.recap.capacityNow', { population: 'SINGLE_ADULT', total: 60, occupied: 40, held: 3, open: 17, overflow: 0 }],
    ]);
    expect(executes(c.all)).toEqual([]);
    c.confirm();
    expect(executes(c.all)).toHaveLength(1);
  });

  it('more and fewer beds are counted from the total read at that moment', () => {
    expect(chat().say('add 10 beds').counts(ONE).lines[1]).toEqual(['chat.recap.total', { population: 'SINGLE_ADULT', from: 50, to: 60 }]);
    expect(chat().say('we lost 5 beds').counts(ONE).lines[1]).toEqual(['chat.recap.total', { population: 'SINGLE_ADULT', from: 50, to: 45 }]);
  });

  it('Spanish wording gives the same card', () => {
    const c = chat(ctx({ locale: 'es' })).say('ahora tenemos 60 camas').counts(ONE);
    expect(c.slots!.counts).toEqual([{ unit: 'SINGLE_ADULT', total: 60 }]);
    expect(chat(ctx({ locale: 'es' })).say('agrega 10 camas').counts(ONE).slots!.counts).toEqual([{ unit: 'SINGLE_ADULT', totalDelta: 10 }]);
  });

  it('a total below the beds in use gets a plain reply and no card', () => {
    const c = chat().say('set the total to 30').counts(ONE);
    expect(c.key).toBe('chat.counts.totalTooLow');
    expect((c.last.text as { values: unknown }).values).toEqual({ n: 30, population: 'SINGLE_ADULT', occupied: 40, held: 3, min: 43 });
    expect(c.state.phase.kind).toBe('idle');
    expect(c.last.chips!.some((x) => x.kind === 'confirm')).toBe(false);
    // temporary beds cover held beds first: with 3 of them the total may go down to the occupied beds
    expect(chat().say('set the total to 40').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 50, 40, 3, { overflowBeds: 3 }) }).state.phase.kind).toBe('confirming');
    // removing beds that are in use: 50 total, 43 in use, 10 removed leaves 40
    expect(chat().say('we lost 10 beds').counts(ONE).key).toBe('chat.counts.totalTooLow');
    // removing more beds than there are has its own sentence
    expect(chat().say('we lost 60 beds').counts(ONE).key).toBe('chat.counts.removeTooMany');
  });

  it('a total that is already the total: no card', () => {
    const c = chat().say('we now have 50 beds').counts(ONE);
    expect(c.key).toBe('chat.counts.sameCapacity');
    expect(c.state.phase.kind).toBe('idle');
  });

  it('the group is never assumed: asked when the shelter lists several, taken when the sentence names it', () => {
    const c = chat().say('add 10 beds').counts(TWO);
    expect(c.key).toBe('chat.ask.countGroup');
    c.slot('FAMILY_WITH_CHILDREN');
    expect(c.state.phase.kind).toBe('loadingCounts');
    c.counts(TWO);
    expect(c.slots!.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', totalDelta: 10 }]);
    const named = chat().say('add 10 beds for families').counts(TWO);
    expect(named.slots!.counts).toEqual([{ unit: 'FAMILY_WITH_CHILDREN', totalDelta: 10 }]);
  });

  it('a group the shelter does not list is refused', () => {
    const c = chat().say('add 10 beds for veterans').counts(TWO);
    expect(c.key).toBe('chat.counts.notServed');
    expect(c.state.phase.kind).toBe('idle');
  });

  it('a bare "we have 60 beds" is asked back: total, open or occupied', () => {
    const c = chat().say('we have 60 beds').counts(ONE);
    expect(c.key).toBe('chat.counts.bare');
    expect(c.last.chips!.filter((x) => x.kind === 'counts').map((x) => (x as Extract<Chip, { kind: 'counts' }>).counts)).toEqual([
      [{ unit: 'SINGLE_ADULT', total: 60 }], [{ unit: 'SINGLE_ADULT', open: 60 }], [{ unit: 'SINGLE_ADULT', occupied: 60 }],
    ]);
    c.press((x) => x.kind === 'counts' && 'total' in x.counts[0]);
    expect(c.state.phase.kind).toBe('loadingCounts');
    expect(c.counts(ONE).slots!.counts).toEqual([{ unit: 'SINGLE_ADULT', total: 60 }]);
  });

  it('the coordinator with several shelters is asked which one', () => {
    const c = chat(ctx({ myShelters: [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }] })).say('add 10 beds');
    expect(c.key).toBe('chat.ask.shelter');
    expect(c.all.some((e) => e.type === 'loadCounts')).toBe(false);
  });
});

describe('a count change typed before the shelter list has loaded', () => {
  it('is asked again once the shelters arrive, with the shelters to pick; a single shelter is used at once', () => {
    const two = [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }];
    const c = chat(ctx({ myShelters: [] })).say('add 10 beds');
    expect(c.key).toBe('chat.ask.shelter');
    expect(c.last.chips!.some((x) => x.kind === 'searchFirst')).toBe(false);
    c.send({ type: 'context', patch: { myShelters: two } });
    expect(c.key).toBe('chat.ask.shelter');
    expect(c.last.chips!.filter((x) => x.kind === 'slot').map((x) => (x as Extract<Chip, { kind: 'slot' }>).value)).toEqual(['c1', 'c2']);
    c.slot('c2');
    expect(c.effects).toEqual([{ type: 'loadCounts', shelterId: 'c2' }]);
    expect(c.slots!.report).toEqual({ kind: 'totalDelta', n: 10 });

    const one = chat(ctx({ myShelters: [] })).say('someone just left');
    one.send({ type: 'context', patch: { myShelters: [two[0]] } });
    expect(one.effects).toEqual([{ type: 'loadCounts', shelterId: 'c1' }]);
  });
  it('a later context update does not disturb a question that already has its shelters', () => {
    const c = chat(ctx({ myShelters: [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }] })).say('add 10 beds');
    const n = c.state.messages.length;
    c.send({ type: 'context', patch: { myShelters: [{ id: 'c1', name: 'Harvest House' }, { id: 'c2', name: 'Pine Lodge' }] } });
    expect(c.state.messages.length).toBe(n);
  });
});

describe('temporary beds by chat', () => {
  it('during a surge: a card with the temporary beds before and after', () => {
    const c = chat().say('set overflow to 15').counts(ONE, { surge: true });
    expect(c.state.phase.kind).toBe('confirming');
    expect(c.lines[1]).toEqual(['chat.recap.overflow', { population: 'SINGLE_ADULT', from: 0, to: 15 }]);
    expect(c.lines[2]).toEqual(['chat.recap.capacityNow', { population: 'SINGLE_ADULT', total: 50, occupied: 40, held: 3, open: 7, overflow: 15 }]);
  });
  it('with no surge: a plain reply, no card, nothing sent', () => {
    const c = chat().say('we put out 10 cots').counts(ONE, { surge: false });
    expect(c.key).toBe('chat.counts.noSurge');
    expect(c.state.phase.kind).toBe('idle');
    expect(executes(c.all)).toEqual([]);
  });
  it('fewer temporary beds than occupied and held beds need is refused', () => {
    const full = { SINGLE_ADULT: snap('SINGLE_ADULT', 50, 50, 4, { overflowBeds: 6 }) };
    const c = chat().say('set overflow to 2').counts(full, { surge: true });
    expect(c.key).toBe('chat.counts.overflowTooLow');
    expect((c.last.text as { values: unknown }).values).toEqual({ population: 'SINGLE_ADULT', min: 4 });
  });
});

describe('who may change counts in chat', () => {
  it('a CoC admin gets the same card, after choosing the shelter', () => {
    const c = chat(admin()).say('we now have 60 beds');
    expect(c.key).toBe('chat.ask.shelter');
    c.slot('c1');
    expect(c.effects).toEqual([{ type: 'loadCounts', shelterId: 'c1' }]);
    expect(c.counts(ONE).state.phase.kind).toBe('confirming');
    // and the occupied report coordinators already had
    const r = chat(admin({ myShelters: [{ id: 'c1', name: 'Harvest House' }] })).say('someone just left').counts(ONE);
    expect(r.slots!.counts).toEqual([{ unit: 'SINGLE_ADULT', delta: -1 }]);
  });
  it('an outreach worker: these sentences are not a capacity change', () => {
    for (const text of ['add 10 beds', 'we now have 60 beds', 'set overflow to 15']) {
      const c = chat(ctx({ roles: ['OUTREACH_WORKER'], myShelters: [] })).say(text);
      expect(c.all.some((e) => e.type === 'loadCounts' || e.type === 'execute' || (e.type === 'metric' && e.intent === 'update_counts' && e.outcome === 'matched')), text).toBe(false);
    }
  });
  it('a question is not a change', () => {
    const c = chat().say('do we have 60 beds?');
    expect(c.all.some((e) => e.type === 'loadCounts')).toBe(false);
  });
});

describe('Confirm for a capacity change', () => {
  const slots = (counts: Slots['counts'], expected: Slots['expected']): Slots => ({ shelterId: 'c1', shelterName: 'Harvest House', counts, expected });
  const detail = (rows: Snapshot[]) => ({ shelter: { id: 'c1', name: 'Harvest House' }, availability: rows.map((r) => ({ ...r, bedsAvailable: 0, acceptingNewGuests: false })) });

  it('sends only the changed field; occupied and held beds go as just read, also when they moved since the card', async () => {
    // the card showed 40 occupied and 3 held; one more arrived and a hold was placed since
    mocked.get.mockResolvedValueOnce(detail([snap('SINGLE_ADULT', 50, 41, 4)]));
    mocked.patch.mockResolvedValue({});
    const ev = await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', total: 60 }], { SINGLE_ADULT: { occupied: 40, held: 3, total: 60, overflow: 0 } }), ctx());
    expect(ev.type).toBe('executed');
    expect(mocked.patch).toHaveBeenCalledTimes(1);
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/shelters/c1/availability', { populationType: 'SINGLE_ADULT', bedsTotal: 60, bedsOccupied: 41, bedsOnHold: 4, acceptingNewGuests: false, overflowBeds: 0 });
  });

  it('"add 10" on a total that moved since the card sends nothing and shows a new card', async () => {
    mocked.get.mockResolvedValueOnce(detail([snap('SINGLE_ADULT', 55, 40, 3)]));
    const ev = await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', totalDelta: 10 }], { SINGLE_ADULT: { occupied: 40, held: 3, total: 60, overflow: 0 } }), ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('a total that no longer fits the beds in use sends nothing', async () => {
    mocked.get.mockResolvedValueOnce(detail([snap('SINGLE_ADULT', 50, 47, 3)]));
    const ev = await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', total: 45 }], { SINGLE_ADULT: { occupied: 40, held: 3, total: 45, overflow: 0 } }), ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
    // and the dialogue then says why, with no card
    const c = chat().say('set the total to 45').counts(ONE);
    c.confirm();
    c.counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 50, 47, 3) }, { moved: true });
    expect(c.key).toBe('chat.counts.totalTooLow');
  });

  it('temporary beds: the surge is checked again at Confirm, and nothing is sent when it has ended', async () => {
    mocked.get.mockImplementation((url: string) => Promise.resolve(url === '/api/v1/surge-events' ? [{ id: 's1', status: 'DEACTIVATED' }] : detail([snap('SINGLE_ADULT', 50, 40, 3)])));
    const ev = await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', overflow: 15 }], { SINGLE_ADULT: { occupied: 40, held: 3, total: 50, overflow: 15 } }), ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true, surge: false });
    expect(mocked.patch).not.toHaveBeenCalled();
    mocked.get.mockImplementation((url: string) => Promise.resolve(url === '/api/v1/surge-events' ? [{ id: 's1', status: 'ACTIVE' }] : detail([snap('SINGLE_ADULT', 50, 40, 3)])));
    mocked.patch.mockResolvedValue({});
    await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', overflow: 15 }], { SINGLE_ADULT: { occupied: 40, held: 3, total: 50, overflow: 15 } }), ctx());
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/shelters/c1/availability', { populationType: 'SINGLE_ADULT', bedsTotal: 50, bedsOccupied: 40, bedsOnHold: 3, acceptingNewGuests: false, overflowBeds: 15 });
  });

  it('an occupied report still stops when occupied or held beds moved', async () => {
    mocked.get.mockResolvedValueOnce(detail([snap('SINGLE_ADULT', 50, 41, 3)]));
    const ev = await runAction('update_counts', slots([{ unit: 'SINGLE_ADULT', delta: -1 }], { SINGLE_ADULT: { occupied: 39, held: 3, total: 50, overflow: 0 } }), ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect(mocked.patch).not.toHaveBeenCalled();
  });

  it('refused by the server: 422 and 403 get a plain reply, and chat does not send again', async () => {
    for (const [status, key] of [[422, 'chat.counts.refused'], [403, 'chat.error.notAllowed']] as const) {
      const c = chat().say('we now have 60 beds').counts(ONE);
      c.confirm();
      c.send({ type: 'failed', status });
      expect(c.key).toBe(key);
      expect(c.state.phase.kind).toBe('idle');
      expect(executes(c.all)).toHaveLength(1);
      expect(c.last.chips!.some((x) => x.kind === 'confirm')).toBe(false);
    }
  });

  it('Cancel, in a button or in words, sends nothing', () => {
    const a = chat().say('we now have 60 beds').counts(ONE);
    a.press((x) => x.kind === 'cancel');
    const b = chat().say('we now have 60 beds').counts(ONE).say('cancel');
    for (const c of [a, b]) { expect(executes(c.all)).toEqual([]); expect(c.state.phase.kind).toBe('idle'); }
  });
});

describe('starting a surge', () => {
  const ACTIVE: ActiveSurge = { id: 's1', reason: 'Extreme cold', activatedAt: '2026-12-22T20:00:00Z' };

  it('a CoC admin: lookup, reason, end time, then a card that states the effect; one request at Confirm', () => {
    const c = chat(admin()).say('start a surge');
    expect(c.effects).toEqual([{ type: 'metric', intent: 'surge_start', outcome: 'matched' }, { type: 'loadSurge' }]);
    c.surge(null);
    expect(c.key).toBe('chat.ask.reason');
    expect(c.last.chips!.filter((x) => x.kind === 'slot').map((x) => (x as Extract<Chip, { kind: 'slot' }>).value)).toEqual(['cold', 'heat', 'storm', 'other']);
    c.slot('cold');
    expect(c.key).toBe('chat.ask.until');
    c.slot('none');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'surge_start', slots: { reason: 'Extreme cold', untilNone: true } });
    expect(c.lines.map((l) => l[0])).toEqual(['chat.recap.surgeStart', 'chat.recap.surgeReason', 'chat.recap.surgeNoEnd', 'chat.recap.surgeStartEffect']);
    expect(c.lines[1][1]).toEqual({ reason: '\u201cExtreme cold\u201d' });
    expect(executes(c.all)).toEqual([]);
    c.confirm();
    expect(executes(c.all)).toEqual([{ type: 'execute', intent: 'surge_start', slots: expect.objectContaining({ reason: 'Extreme cold' }) }]);
  });

  it('the reason buttons are in the admin\'s language', () => {
    const c = chat(admin({ locale: 'es' })).say('activar emergencia');
    c.surge(null).slot('storm');
    expect(c.slots!.reason).toBe('Tormenta severa');
  });

  it('a reason and an end time in the sentence are used, and the card shows the end as a date and time', () => {
    const c = chat(admin()).say('start a surge for extreme cold until 8am tomorrow').surge(null);
    expect(c.state.phase.kind).toBe('confirming');
    expect(c.slots).toMatchObject({ reason: 'Extreme cold', until: new Date(2026, 11, 23, 8, 0, 0).toISOString() });
    const until = c.lines.find((l) => l[0] === 'chat.recap.surgeUntil')![1] as { until: string };
    expect(until.until).toMatch(/Dec 23/);
    expect(until.until).toMatch(/8:00/);
  });

  it('the end-time buttons count from now', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('heat');
    c.slot('12h');
    expect(c.slots!.until).toBe(new Date(2026, 11, 23, 9, 30, 0).toISOString());
    const d = chat(admin()).say('start a surge').surge(null).slot('heat');
    d.slot('tomorrow8');
    expect(d.slots!.until).toBe(new Date(2026, 11, 23, 8, 0, 0).toISOString());
  });

  it('an end time can be typed; one that has passed is asked again', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('cold');
    c.say('8am today');
    expect(c.key).toBe('chat.surge.untilPast');
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'until' });
    c.say('until noon tomorrow');
    expect(c.slots!.until).toBe(new Date(2026, 11, 23, 12, 0, 0).toISOString());
    const d = chat(admin()).say('start a surge').surge(null).slot('cold').say('no end');
    expect(d.slots).toMatchObject({ untilNone: true });
  });

  it('"Other": the next message is the reason, word for word, and only intent and outcome are counted', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('other');
    expect(c.key).toBe('chat.ask.reasonTyped');
    const before = c.all.length;
    c.say('Water main break at the day center, where is everyone going?');
    expect(c.slots!.reason).toBe('Water main break at the day center, where is everyone going?');
    expect(c.key).toBe('chat.ask.until');
    expect(c.all.slice(before)).toEqual([]);
    expect(JSON.stringify(c.all)).not.toMatch(/Water main/);
  });

  it('a typed reason that is too long is asked again and nothing is sent', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('other').say('x'.repeat(501));
    expect(c.key).toBe('chat.surge.reasonLength');
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'reason', slots: { reasonTyped: true } });
    c.say('x'.repeat(500));
    expect(c.key).toBe('chat.ask.until');
  });

  it('a danger signal typed as the reason still gets the safety reply, and no surge follows', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('other').say('he is going to kill me');
    expect(c.last.reply).toBe('safety');
    expect(c.state.phase.kind).toBe('idle');
    expect(executes(c.all)).toEqual([]);
  });

  it('one surge at a time: an active one is named, and ending it is offered', () => {
    const c = chat(admin()).say('start a surge').surge(ACTIVE);
    expect(c.key).toBe('chat.surge.alreadyActive');
    expect(c.state.phase.kind).toBe('idle');
    expect(c.last.chips![0]).toMatchObject({ kind: 'intent', intent: 'surge_end' });
    expect(executes(c.all)).toEqual([]);
  });

  it('a surge for one area goes to the form', () => {
    const c = chat(admin()).say('start a surge for the north side');
    expect(c.key).toBe('chat.surge.areaForm');
    expect(c.last.chips![0]).toEqual({ kind: 'openForm', url: '/admin#surge', text: { key: 'chat.chip.openForm', values: undefined } });
    expect(c.all.some((e) => e.type === 'loadSurge')).toBe(false);
  });

  it('other roles get one sentence and no lookup', () => {
    for (const roles of [['COORDINATOR'], ['OUTREACH_WORKER']]) {
      for (const text of ['start a surge', 'end the surge', 'activar emergencia']) {
        const c = chat(ctx({ roles })).say(text);
        expect(c.key, text).toBe('chat.surge.adminOnly');
        expect(c.all.some((e) => e.type === 'loadSurge' || e.type === 'execute')).toBe(false);
      }
    }
  });

  it('the lookup failed: nothing is started', () => {
    const c = chat(admin()).say('start a surge').surge(null, true);
    expect(c.key).toBe('chat.surge.loadFailed');
    expect(c.state.phase.kind).toBe('idle');
  });

  it('offline: nothing is looked up', () => {
    const c = chat(admin({ online: false })).say('start a surge');
    expect(c.key).toBe('chat.offline.noChanges');
    expect(c.all.some((e) => e.type === 'loadSurge')).toBe(false);
  });

  it('Cancel at the card sends nothing', () => {
    const c = chat(admin()).say('start a surge for extreme cold for 12 hours').surge(null);
    c.press((x) => x.kind === 'cancel');
    expect(executes(c.all)).toEqual([]);
  });

  it('the request is the form\'s: reason and, when set, the end', async () => {
    mocked.post.mockResolvedValue({});
    const a = await runAction('surge_start', { reason: 'Extreme cold', untilNone: true, surgeChecked: true }, admin());
    expect(mocked.post).toHaveBeenCalledWith('/api/v1/surge-events', { reason: 'Extreme cold' });
    expect(a).toMatchObject({ type: 'executed', summary: { key: 'chat.result.surgeStarted' } });
    await runAction('surge_start', { reason: 'Severe storm', until: '2026-12-23T13:00:00.000Z', surgeChecked: true }, admin());
    expect(mocked.post).toHaveBeenLastCalledWith('/api/v1/surge-events', { reason: 'Severe storm', scheduledEnd: '2026-12-23T13:00:00.000Z' });
  });

  it('on the demo site the server\'s sentence is shown, with "nothing was changed", and chat does not retry', async () => {
    mocked.post.mockRejectedValue(new ApiError({ status: 403, error: 'demo_restricted', message: 'Surge management is disabled in the demo environment.' } as never));
    const ev = await runAction('surge_start', { reason: 'Extreme cold', untilNone: true, surgeChecked: true }, admin());
    expect(ev).toEqual({ type: 'failed', status: 403, demo: 'Surge management is disabled in the demo environment.' });
    const c = chat(admin()).say('start a surge for extreme cold for 12 hours').surge(null);
    c.confirm();
    c.send(ev as Event);
    expect(c.last.text).toEqual({ key: 'chat.error.demo', values: { message: 'Surge management is disabled in the demo environment.' } });
    expect(c.state.phase.kind).toBe('idle');
    expect(executes(c.all)).toHaveLength(1);
    expect(en['chat.error.demo']).toMatch(/Nothing was changed/);
  });

  it('another admin started one in the meantime: said plainly', () => {
    const c = chat(admin()).say('start a surge for extreme cold for 12 hours').surge(null);
    c.confirm();
    c.send({ type: 'failed', status: 409 });
    expect(c.key).toBe('chat.surge.alreadyActiveNow');
  });
});

describe('ending a surge', () => {
  const ACTIVE: ActiveSurge = { id: 's1', reason: 'Extreme cold', activatedAt: '2026-12-22T20:00:00Z' };
  it('the active one is named on a card, and Confirm sends one request for it', async () => {
    const c = chat(admin()).say('end the surge');
    expect(c.effects).toEqual([{ type: 'metric', intent: 'surge_end', outcome: 'matched' }, { type: 'loadSurge' }]);
    c.surge(ACTIVE);
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'surge_end', slots: { surgeId: 's1' } });
    expect(c.lines.map((l) => l[0])).toEqual(['chat.recap.surgeEnd', 'chat.recap.surgeReason', 'chat.recap.surgeEndEffect']);
    expect(executes(c.all)).toEqual([]);
    c.confirm();
    mocked.patch.mockResolvedValue({});
    const ev = await runAction('surge_end', c.slots!, admin());
    expect(mocked.patch).toHaveBeenCalledTimes(1);
    expect(mocked.patch).toHaveBeenCalledWith('/api/v1/surge-events/s1/deactivate', {});
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.result.surgeEnded' } });
  });
  it('none active: said plainly, nothing sent', () => {
    const c = chat(admin()).say('terminar la emergencia').surge(null);
    expect(c.key).toBe('chat.surge.noneActive');
    expect(executes(c.all)).toEqual([]);
  });
  it('the chip from "already active" goes through the same lookup and card', () => {
    const c = chat(admin()).say('start a surge').surge(ACTIVE);
    c.press((x) => x.kind === 'intent' && x.intent === 'surge_end');
    expect(c.effects).toEqual([{ type: 'loadSurge' }]);
    expect(c.surge(ACTIVE).state.phase.kind).toBe('confirming');
  });
});

describe('Confirm cannot be skipped', () => {
  it('typed text at a capacity or surge card never sends a write, except a plain yes', () => {
    for (const text of ['we now have 70 beds', 'do it', 'go', 'add 10 beds', 'start a surge', 'find beds', 'confirm it now please']) {
      const a = chat().say('we now have 60 beds').counts(ONE).say(text);
      expect(executes(a.all).filter((e) => e.type === 'execute' && e.intent !== 'search_beds'), text).toEqual([]);
      const b = chat(admin()).say('start a surge for extreme cold for 12 hours').surge(null).say(text);
      expect(executes(b.all).filter((e) => e.type === 'execute' && e.intent !== 'search_beds'), text).toEqual([]);
    }
    const yes = chat().say('we now have 60 beds').counts(ONE).say('yes');
    expect(executes(yes.all)).toHaveLength(1);
  });
});

describe('review 2026-12-22', () => {
  it('a minus sign never becomes a card', () => {
    for (const text of ['set total to -5', 'add -5 beds', 'set overflow to -3']) {
      const c = chat().say(text);
      expect(c.all.some((e) => e.type === 'loadCounts'), text).toBe(false);
      expect(c.state.phase.kind, text).not.toBe('confirming');
    }
  });
  it('"we now have no beds" is not a total of zero', () => {
    const c = chat().say('we now have no beds');
    expect(c.slots?.counts?.some((x) => 'total' in x) ?? false).toBe(false);
    expect((c.slots?.report as { kind?: string } | undefined)?.kind).not.toBe('total');
  });
  it('removing more beds than there are gets its own sentence', () => {
    const c = chat().say('we lost 50 beds').counts({ SINGLE_ADULT: snap('SINGLE_ADULT', 40, 0, 0) });
    expect(c.last.text).toEqual({ key: 'chat.counts.removeTooMany', values: { n: 50, population: 'SINGLE_ADULT', total: 40 } });
  });
  it('"no" at "Until when?" means no end time, and the reason is kept', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('cold').say('no');
    expect(c.state.phase).toMatchObject({ kind: 'confirming', intent: 'surge_start', slots: { reason: 'Extreme cold', untilNone: true } });
    // anywhere else "no" still cancels
    const d = chat(admin()).say('start a surge').surge(null).say('no');
    expect(d.state.phase.kind).toBe('idle');
  });
  it('a length typed at "Until when?" is counted from now', () => {
    const c = chat(admin()).say('start a surge').surge(null).slot('cold').say('6 hours');
    expect(c.slots!.until).toBe(new Date(NOW.getTime() + 6 * 3_600_000).toISOString());
  });
  it('an end time in the request that has passed is said, not dropped in silence', () => {
    const c = chat(admin()).say('start a surge for extreme cold until 8am today').surge(null);
    expect(c.key).toBe('chat.surge.untilPast');
    expect(c.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'until' });
    c.slot('12h');
    expect(c.state.phase.kind).toBe('confirming');
    expect(c.slots!.untilPast).toBeUndefined();
  });
  it('a time chat did not understand is asked, never guessed', () => {
    const c = chat(admin()).say('start a surge until 8am friday').surge(null).slot('cold');
    expect(c.key).toBe('chat.ask.until');
    expect(c.slots!.until).toBeUndefined();
  });
  it('temporary beds: when the surge lookup fails nothing is offered, at the card and at Confirm', async () => {
    const c = chat().say('set overflow to 15').counts(ONE);
    expect(c.key).toBe('chat.surge.loadFailed');
    expect(c.state.phase.kind).toBe('idle');
    mocked.get.mockImplementation((url: string) => (url === '/api/v1/surge-events' ? Promise.reject(new Error('down')) : Promise.resolve({ shelter: { id: 'c1', name: 'Harvest House' }, availability: [{ ...snap('SINGLE_ADULT', 50, 40, 3), bedsAvailable: 7, acceptingNewGuests: true }] })));
    const ev = await runAction('update_counts', { shelterId: 'c1', shelterName: 'Harvest House', counts: [{ unit: 'SINGLE_ADULT', overflow: 15 }], expected: { SINGLE_ADULT: { occupied: 40, held: 3, total: 50, overflow: 15 } } }, ctx());
    expect(ev).toMatchObject({ type: 'counts', moved: true });
    expect((ev as { surge?: boolean }).surge).toBeUndefined();
    expect(mocked.patch).not.toHaveBeenCalled();
  });
  it('a made-up button for an intent the role lacks is refused like typed text', () => {
    for (const intent of ['surge_start', 'surge_end'] as const) {
      const c = chat(ctx({ roles: ['COORDINATOR'] })).send({ type: 'chip', chip: { kind: 'intent', intent, text: { key: `chat.intent.${intent}` } } });
      expect(c.key).toBe('chat.notPermitted');
      expect(c.all.some((e) => e.type === 'loadSurge' || e.type === 'execute')).toBe(false);
    }
    const o = chat(ctx({ roles: ['OUTREACH_WORKER'], myShelters: [] })).send({ type: 'chip', chip: { kind: 'intent', intent: 'update_counts', text: { key: 'chat.intent.update_counts' } } });
    expect(o.key).toBe('chat.notPermitted');
  });
  it('refused by the server at Confirm: the counts are read once more and shown, and nothing is sent again', async () => {
    const detail = { shelter: { id: 'c1', name: 'Harvest House' }, availability: [{ ...snap('SINGLE_ADULT', 50, 40, 3), bedsAvailable: 7, acceptingNewGuests: true }] };
    const after = { shelter: detail.shelter, availability: [{ ...snap('SINGLE_ADULT', 50, 49, 3), bedsAvailable: 0, acceptingNewGuests: true }] };
    mocked.get.mockResolvedValueOnce(detail).mockResolvedValueOnce(after);
    mocked.patch.mockRejectedValue(new ApiError({ status: 422, error: 'unprocessable', message: 'beds_occupied + beds_on_hold exceeds capacity' } as never));
    const ev = await runAction('update_counts', { shelterId: 'c1', shelterName: 'Harvest House', counts: [{ unit: 'SINGLE_ADULT', total: 45 }], expected: { SINGLE_ADULT: { occupied: 40, held: 3, total: 45, overflow: 0 } } }, ctx());
    expect(ev).toMatchObject({ type: 'failed', status: 422, current: { SINGLE_ADULT: { bedsOccupied: 49 } } });
    expect((ev as { partial?: boolean }).partial).toBeUndefined();
    expect(mocked.patch).toHaveBeenCalledTimes(1);
    const c = chat().say('set the total to 45').counts(ONE);
    c.confirm();
    c.send(ev as Event);
    expect(c.last.text).toEqual({ key: 'chat.counts.refusedNow', values: { population: 'SINGLE_ADULT', total: 50, occupied: 49, held: 3, overflow: 0 } });
    expect(c.state.phase.kind).toBe('idle');
    expect(executes(c.all)).toHaveLength(1);
  });
});

describe('messages', () => {
  it('every key the new replies use exists in both languages', () => {
    const keys = ['chat.counts.totalTooLow', 'chat.counts.overflowTooLow', 'chat.counts.noSurge', 'chat.counts.sameCapacity', 'chat.counts.refused', 'chat.counts.bare', 'chat.counts.pickTotal',
      'chat.counts.pickOccupied', 'chat.recap.total', 'chat.recap.overflow', 'chat.recap.capacityNow', 'chat.card.capacityNow', 'chat.error.demo', 'chat.ask.reason', 'chat.ask.reasonTyped', 'chat.ask.until',
      'chat.surge.reason.other', 'chat.surge.until.none', 'chat.surge.until.12h', 'chat.surge.until.24h', 'chat.surge.until.tomorrow8', 'chat.surge.reasonLength', 'chat.surge.untilPast', 'chat.surge.adminOnly',
      'chat.surge.areaForm', 'chat.surge.alreadyActive', 'chat.surge.alreadyActiveNow', 'chat.surge.noneActive', 'chat.surge.loadFailed', 'chat.recap.surgeStart', 'chat.recap.surgeReason', 'chat.recap.surgeUntil',
      'chat.recap.surgeNoEnd', 'chat.recap.surgeStartEffect', 'chat.recap.surgeEnd', 'chat.recap.surgeEndEffect', 'chat.result.surgeStarted', 'chat.result.surgeEnded', 'chat.working.loadSurge',
      'chat.working.surge_start', 'chat.working.surge_end', 'chat.intent.surge_start', 'chat.intent.surge_end'];
    for (const k of keys) { expect((en as Record<string, string>)[k], k).toBeTruthy(); expect((es as Record<string, string>)[k], k).toBeTruthy(); }
  });
});
