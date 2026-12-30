import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError: class extends Error {} }));

import { IntlMessageFormat } from 'intl-messageformat';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { api } from '../services/api';
import { fetchMyShelters, runAction, toShelterOption, type BedSearchRow } from './actions/actions';
import { buildGrammar } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import type { Context, Effect, Message, ShelterOption } from './dialogue/types';

/** chat-task-coverage 2.1 to 2.11: everyday questions, near misses, and what each one reads. */
const msgs = { en: en as Record<string, string>, es: es as Record<string, string> };
const g = buildGrammar({ ...msgs, counties: ['Wake', 'Person'] });
const OAK: ShelterOption = { id: 's1', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 4 }, ageSeconds: 600, rules: { petsAllowed: true, curfewTime: '21:00' }, phone: '919-555-0100' };
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [OAK], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake', 'Person'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'], ...patch,
});
const ES = { locale: 'es' as const };
const COORD = { roles: ['COORDINATOR'], myShelters: [{ id: 'm1', name: 'Oak Commons' }] };
const ADMIN = { ...COORD, roles: ['COC_ADMIN'] };

function say(c: Context, text: string): { last: Message; key: string; effects: Effect[]; run?: Extract<Effect, { type: 'execute' }> } {
  const opened = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
  const { state, effects } = reduce(opened, { type: 'utterance', text }, { grammar: g });
  const last = [...state.messages].reverse().find((m) => m.from === 'bot')!;
  return { last, key: typeof last.text === 'string' ? last.text : last.text.key, effects, run: effects.find((e): e is Extract<Effect, { type: 'execute' }> => e.type === 'execute') };
}
const mocked = api as unknown as { get: ReturnType<typeof vi.fn> };
beforeEach(() => { mocked.get.mockReset(); });

describe('phone numbers (2.1)', () => {
  it('answers from the listed shelter with a number to tap', () => {
    for (const q of ['what is the phone number for Oak Commons', 'Oak Commons phone number', 'call Oak Commons', 'can I call the shelter', 'number for the first one']) {
      const r = say(ctx(), q);
      expect(r.key, q).toBe('chat.rules.phone.set');
      expect(r.last.results, q).toEqual({ phone: '919-555-0100' });
      expect(r.effects.every((e) => e.type === 'metric'), q).toBe(true);
    }
    expect(say(ctx(ES), 'teléfono de Oak Commons').key).toBe('chat.rules.phone.set');
  });
  it('says so when no number is listed', () => {
    const r = say(ctx({ lastResults: [{ ...OAK, phone: undefined }] }), 'call Oak Commons');
    expect(r.key).toBe('chat.rules.phone.none');
    expect(r.last.results).toBeUndefined();
  });
  it('is not triggered by calling a person, a client phone, or a count of beds', () => {
    for (const q of ['call me back', 'call 911', 'can he charge his phone', 'his phone number is dead', 'what is the number of beds open in Wake', 'can they call him']) {
      expect(say(ctx(), q).key, q).not.toMatch(/^chat\.rules\./);
    }
  });
  it('is kept only for a shelter the server marked as not DV', () => {
    const row = (dvShelter?: boolean) => ({ shelterId: 'a', shelterName: 'A', dvShelter, phone: '919-555-0147', groups: [] }) as unknown as BedSearchRow;
    expect(toShelterOption(row(false)).phone).toBe('919-555-0147');
    expect(JSON.stringify([toShelterOption(row(true)), toShelterOption(row(undefined))])).not.toContain('0147');
  });
});

describe('short forms (2.3) and one\'s own referral (2.6)', () => {
  it('a rule and a shelter need no question word', () => {
    expect(say(ctx(), 'curfew at Oak Commons').key).toBe('chat.rules.curfew.set');
    expect(say(ctx(), 'pet policy at Oak Commons').key).toMatch(/^chat\.rules\.pets\./);
    expect(say(ctx(ES), 'toque de queda en Oak Commons').key).toBe('chat.rules.curfew.set');
  });
  it('"my referral" is never read as the referral rule', () => {
    for (const [l, q] of [['en', 'was my referral accepted'], ['en', 'what is the status of my referral'], ['en', 'did they accept my referral'], ['es', '¿aceptaron mi referencia?'], ['es', '¿cómo va mi referencia?']] as const) {
      expect(say(ctx({ locale: l, dvAccess: true }), q).run?.intent, q).toBe('my_referrals');
      // without access there are no referrals to show, and still no answer about a shelter's rule
      expect(say(ctx({ locale: l }), q).key, q).toBe('chat.notPermitted');
    }
    expect(say(ctx(), 'do I need a referral').key).toMatch(/^chat\.rules\.referral\./);
  });
  it('past holds open the page that lists them', () => {
    for (const [l, q] of [['en', 'show my past holds'], ['es', 'mis reservas anteriores']] as const) {
      expect(say(ctx({ locale: l }), q).effects, q).toContainEqual({ type: 'openForm', url: '/outreach/my-holds' });
    }
    expect(say(ctx(), 'my holds').run?.intent).toBe('my_holds');
  });
});

describe('counts and fullness (2.7, 2.8)', () => {
  it('a coordinator with one shelter gets its counts at once', () => {
    for (const [l, q] of [['en', 'what are my current counts'], ['en', 'when did we last update our counts'], ['en', 'how many beds do we have open'], ['es', 'cuáles son mis conteos actuales']] as const) {
      expect(say(ctx({ ...COORD, locale: l }), q).run, q).toMatchObject({ intent: 'my_counts', slots: { shelterId: 'm1' } });
    }
  });
  it('with several shelters it asks which one', () => {
    const r = say(ctx({ ...COORD, myShelters: [...COORD.myShelters, { id: 'm2', name: 'Birch Hall' }] }), 'show my counts');
    expect(r.run).toBeUndefined();
    expect(r.last.chips?.filter((c) => c.kind === 'slot').map((c) => c.kind === 'slot' && c.value)).toEqual(['m1', 'm2']);
  });
  it('an admin gets the whole CoC', () => {
    expect(say(ctx(ADMIN), 'how full are we tonight').run?.intent).toBe('how_full');
    expect(say(ctx(ADMIN), 'how many beds do we have open').run?.intent).toBe('how_full');
    expect(say(ctx(ADMIN), 'which shelters have not updated').run?.intent).toBe('not_updated');
    expect(say(ctx({ ...ADMIN, locale: 'es' }), '¿qué refugios no han actualizado?').run?.intent).toBe('not_updated');
  });
  it('is not offered to a role that cannot use it, and a bed question stays a search', () => {
    expect(say(ctx(), 'how many beds do we have open').run?.intent).toBe('search_beds');
    for (const q of ['which shelters have not updated', 'how full are we tonight', 'what are my current counts']) {
      const i = say(ctx(), q).run?.intent;
      expect(['my_counts', 'not_updated', 'how_full'], q).not.toContain(i);
    }
    expect(say(ctx(COORD), 'which shelters have not updated').run?.intent).not.toBe('not_updated');
    expect(say(ctx(COORD), 'do we have 2 beds for a family').run?.intent).toBe('search_beds');
    expect(say(ctx(ADMIN), 'how many beds do we have for a man').run?.intent).toBe('search_beds');
  });
  it('typed for a shelter that is not the user\'s, no counts are read', () => {
    const r = say(ctx(COORD), 'current counts at Harbor House');
    expect(r.run).toBeUndefined();
    expect(r.key).toBe('chat.ask.shelter');
  });
  it('they have no button of their own', () => {
    const chips = say(ctx(ADMIN), 'help').last.chips ?? [];
    expect(chips.some((c) => c.kind === 'intent' && ['my_counts', 'not_updated', 'how_full'].includes(c.intent))).toBe(false);
  });
});

describe('plain replies and hand-offs (group 3)', () => {
  it('an unmet search is acknowledged, claims nothing more, and never searches', () => {
    for (const [l, q] of [['en', 'no beds anywhere, log it'], ['en', 'I could not find a bed for a family'], ['es', 'no hay camas en ningún lado, anótalo'], ['es', 'no pude encontrar cama para una familia']] as const) {
      const r = say(ctx({ locale: l }), q);
      expect(r.key, q).toBe('chat.unmet.counted');
      expect(r.effects.every((e) => e.type === 'metric'), q).toBe(true);
    }
    // these may be a request for a bed
    for (const q of ["I can't find a bed for a family", 'are there no beds in Wake', 'no beds?']) expect(say(ctx(), q).key, q).not.toBe('chat.unmet.counted');
    // danger is answered first
    expect(say(ctx(), 'I could not find a bed and he is going to kill me').key).not.toBe('chat.unmet.counted');
  });
  it('admin tasks get a link and nothing is done', () => {
    for (const [l, q, tab] of [
      ['en', 'add a user', 'users'], ['es', 'agregar un usuario', 'users'], ['en', 'reset a password', 'users'], ['es', 'restablecer una contraseña', 'users'],
      ['en', 'deactivate Oak Commons', 'shelters'], ['es', 'desactivar Oak Commons', 'shelters'], ['en', 'add a new shelter', 'shelters'],
      ['en', 'export the HIC report', 'analytics'], ['en', 'utilization last week', 'analytics'], ['en', 'show escalations', 'dvEscalations'], ['en', 'HMIS export', 'hmisExport'],
    ] as const) {
      const r = say(ctx({ ...ADMIN, locale: l }), q);
      expect(r.key, q).toBe('chat.adminTab.reply');
      expect(r.last.chips?.[0], q).toMatchObject({ kind: 'openForm', url: `/admin#${tab}` });
      expect(r.effects.every((e) => e.type === 'metric'), q).toBe(true);
      expect(JSON.stringify(r.last), q).not.toContain('Oak');
      for (const role of ['OUTREACH_WORKER', 'COORDINATOR']) expect(say(ctx({ roles: [role], locale: l }), q).key, `${role}: ${q}`).not.toBe('chat.adminTab.reply');
    }
  });
  it('a surge command and one\'s own password are not admin page requests', () => {
    for (const q of ['deactivate the surge', 'activate a surge', 'end the white flag', 'reset my password']) expect(say(ctx(ADMIN), q).key, q).not.toBe('chat.adminTab.reply');
  });
  it('stuck holds open Bed maintenance for an admin', () => {
    expect(say(ctx(ADMIN), 'show stuck holds').effects).toContainEqual({ type: 'openForm', url: '/bed-maintenance' });
  });
  it('waiting requests: the number only, for a coordinator with DV access', async () => {
    for (const [l, q] of [['en', 'any referrals waiting'], ['en', 'accept the referral'], ['es', '¿hay referencias pendientes?'], ['es', 'aceptar la referencia']] as const) {
      expect(say(ctx({ ...COORD, dvAccess: true, locale: l }), q).run?.intent, q).toBe('waiting_referrals');
      expect(say(ctx({ ...COORD, locale: l }), q).run, q).toBeUndefined();
      expect(say(ctx({ locale: l, dvAccess: true }), q).run?.intent, q).not.toBe('waiting_referrals');
    }
    mocked.get.mockResolvedValue({ count: 2, firstPending: { referralId: 'secret-ref', shelterId: 'secret-shelter' } });
    const ev = await runAction('waiting_referrals', {}, ctx({ ...COORD, dvAccess: true }));
    expect(ev).toMatchObject({ summary: { key: 'chat.result.waitingReferrals', values: { n: 2 } } });
    expect(JSON.stringify(ev)).not.toContain('secret');
  });
});

const HOLD = { id: 'h1', shelterId: 's1', shelterName: 'Oak Commons', populationType: 'VETERAN', expiresAt: '' };
/** Several messages or button presses in one conversation. */
function talk(c: Context, steps: Array<string | Parameters<typeof reduce>[1]>) {
  let state = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
  const effects: Effect[] = [];
  for (const s of steps) { const r = reduce(state, typeof s === 'string' ? { type: 'utterance', text: s } : s, { grammar: g }); state = r.state; effects.push(...r.effects); }
  const last = [...state.messages].reverse().find((m) => m.from === 'bot')!;
  return { state, effects, last, key: typeof last.text === 'string' ? last.text : last.text.key, sent: effects.filter((e): e is Extract<Effect, { type: 'execute' }> => e.type === 'execute') };
}
const confirm = { type: 'chip', chip: { kind: 'confirm', text: { key: 'x' } } } as const;

describe('confirming an arrival (4.1)', () => {
  it('one hold: a card names it, and only Confirm sends', () => {
    for (const [l, q] of [['en', 'the client arrived'], ['en', 'confirm my hold'], ['en', 'he checked in'], ['es', 'ya llegó el cliente'], ['es', 'confirmar mi reserva']] as const) {
      const r = talk(ctx({ locale: l, myHolds: [HOLD] }), [q]);
      expect(r.state.phase, q).toMatchObject({ kind: 'confirming', intent: 'confirm_hold', slots: { reservationId: 'h1' } });
      expect(r.sent, q).toEqual([]);
      expect(talk(ctx({ locale: l, myHolds: [HOLD] }), [q, confirm]).sent, q).toMatchObject([{ intent: 'confirm_hold', slots: { reservationId: 'h1' } }]);
    }
  });
  it('several holds: asks which; none: looks them up', () => {
    const two = talk(ctx({ myHolds: [HOLD, { ...HOLD, id: 'h2', shelterName: 'Cedar Lodge' }] }), ['the client arrived']);
    expect(two.key).toBe('chat.ask.reservation');
    expect(talk(ctx(), ['the client arrived']).sent).toMatchObject([{ intent: 'my_holds' }]);
  });
  it('arrivals counted at a desk are never taken for a hold', () => {
    for (const q of ['3 people arrived', 'a family arrived', 'he arrived']) expect(JSON.stringify(talk(ctx({ ...COORD, myHolds: [HOLD] }), [q]).state.phase), q).not.toContain('confirm_hold');
  });
  it('with another card open, "confirm my hold" confirms nothing', () => {
    const r = talk(ctx({ myHolds: [HOLD] }), ['reserve a bed at Oak Commons', 'confirm my hold']);
    expect(r.sent).toEqual([]);
    expect(JSON.stringify(r.state.phase)).not.toContain('confirm_hold');
  });
  it('a hold that has ended says so', () => {
    const r = talk(ctx({ myHolds: [HOLD] }), ['the client arrived', confirm, { type: 'failed', status: 409 }]);
    expect(r.key).toBe('chat.confirmHold.ended');
  });
});

describe('a note on a new hold (4.2)', () => {
  const card = { type: 'chip', chip: { kind: 'hold', shelter: OAK, text: { key: 'x' } } } as const;
  const note = { type: 'chip', chip: { kind: 'note', text: { key: 'x' } } } as const;
  it('is typed after the button, shown on the card, and sent only with the hold', () => {
    const r = talk(ctx(), [card, note, 'Arriving by bus at 8, open beds please']);
    expect(r.state.phase).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { note: 'Arriving by bus at 8, open beds please' } });
    expect(JSON.stringify(r.last.card)).toContain('Arriving by bus at 8');
    expect(r.sent).toEqual([]);
    const sent = talk(ctx(), [card, note, 'Arriving by bus', confirm]);
    expect(sent.sent).toMatchObject([{ intent: 'place_hold', slots: { note: 'Arriving by bus' } }]);
    expect(JSON.stringify(sent.effects.filter((e) => e.type !== 'execute'))).not.toContain('bus');
  });
  it('can be asked for in words while the card is open', () => {
    expect(talk(ctx(), [card, 'add a note']).key).toBe('chat.ask.note');
  });
  it('a danger signal in a note gets the safety reply and drops the hold', () => {
    const r = talk(ctx(), [card, note, 'he is going to kill me']);
    expect(r.state.phase.kind).not.toBe('confirming');
    expect(r.sent).toEqual([]);
  });
  it('too long is refused, and an existing hold cannot get one', () => {
    expect(talk(ctx(), [card, note, 'x'.repeat(501)]).key).toBe('chat.note.length');
    for (const [l, q] of [['en', 'add a note to my hold'], ['es', 'agregar una nota a mi reserva']] as const) expect(say(ctx({ locale: l, myHolds: [HOLD] }), q).key, q).toBe('chat.holdInfo.note');
  });
});

describe('counts are still right (4.3)', () => {
  const snap = (occupied: number, held = 1) => ({ populationType: 'VETERAN', bedsTotal: 10, bedsOccupied: occupied, bedsOnHold: held, overflowBeds: 0, acceptingNewGuests: true });
  const loaded = (s: Record<string, ReturnType<typeof snap>>) => ({ type: 'counts', shelterId: 'm1', snapshots: s }) as const;
  it('reads first, shows every group, and Confirm reports the same numbers', () => {
    for (const [l, q] of [['en', 'counts are still right'], ['en', 'nothing changed tonight'], ['es', 'los conteos siguen igual'], ['es', 'no ha cambiado nada']] as const) {
      const r = talk(ctx({ ...COORD, locale: l }), [q, loaded({ VETERAN: snap(7), SINGLE_ADULT: { ...snap(3), populationType: 'SINGLE_ADULT' } })]);
      expect(r.state.phase, q).toMatchObject({ kind: 'confirming', intent: 'update_counts', slots: { counts: [{ unit: 'VETERAN', same: true }, { unit: 'SINGLE_ADULT', same: true }], expected: { VETERAN: { occupied: 7, held: 1 } } } });
      expect(r.last.card?.lines.map((x) => x.key), q).toEqual(['chat.recap.same', 'chat.recap.sameCounts', 'chat.recap.sameCounts']);
    }
    expect(say(ctx(), 'counts are still right').effects.some((e) => e.type === 'loadCounts')).toBe(false);
  });
  it('sends exactly what was read', async () => {
    const api2 = api as unknown as { patch: ReturnType<typeof vi.fn> };
    api2.patch.mockReset(); api2.patch.mockResolvedValue({});
    mocked.get.mockResolvedValue({ shelter: { id: 'm1', name: 'Oak Commons' }, availability: [{ ...snap(7), acceptingNewGuests: false }] });
    const slots = { shelterId: 'm1', same: true, counts: [{ unit: 'VETERAN', same: true as const }], expected: { VETERAN: { occupied: 7, held: 1, total: 10, overflow: 0 } } };
    expect(await runAction('update_counts', slots, ctx(COORD))).toMatchObject({ type: 'executed' });
    expect(api2.patch.mock.calls).toEqual([['/api/v1/shelters/m1/availability', { populationType: 'VETERAN', bedsTotal: 10, bedsOccupied: 7, bedsOnHold: 1, acceptingNewGuests: false, overflowBeds: 0 }]]);
    // someone changed the counts after the card: nothing is sent
    api2.patch.mockClear();
    mocked.get.mockResolvedValue({ shelter: { id: 'm1', name: 'Oak Commons' }, availability: [snap(8)] });
    expect(await runAction('update_counts', slots, ctx(COORD))).toMatchObject({ type: 'counts', moved: true });
    expect(api2.patch).not.toHaveBeenCalled();
  });
});

describe('stop and start accepting new guests (D7a)', () => {
  const snap = (unit: string, accepting: boolean) => ({ populationType: unit, bedsTotal: 10, bedsOccupied: 7, bedsOnHold: 1, overflowBeds: 0, acceptingNewGuests: accepting });
  const loaded = (accepting: boolean, second = accepting) => ({ type: 'counts', shelterId: 'm1', snapshots: { VETERAN: snap('VETERAN', accepting), FAMILY_WITH_CHILDREN: snap('FAMILY_WITH_CHILDREN', second) } }) as const;
  const STOP = [['en', 'stop accepting new guests'], ['en', 'we are closed tonight'], ['en', "we're not taking anyone tonight"], ['en', 'close intake'], ['es', 'dejar de aceptar huéspedes'], ['es', 'estamos cerrados esta noche'], ['es', 'ya no aceptamos más personas']] as const;
  const START = [['en', 'we are accepting guests again'], ['en', 'we are open again'], ['en', 'resume intake'], ['es', 'ya estamos aceptando huéspedes otra vez'], ['es', 'estamos abiertos de nuevo'], ['es', 'volver a aceptar huéspedes']] as const;
  it('reads the counts, then a card for every group; nothing is sent before Confirm', () => {
    for (const [list, accepting] of [[STOP, false], [START, true]] as const) for (const [l, q] of list) {
      const first = talk(ctx({ ...COORD, locale: l }), [q]);
      expect(first.effects.some((e) => e.type === 'loadCounts'), q).toBe(true);
      const r = talk(ctx({ ...COORD, locale: l }), [q, loaded(!accepting)]);
      expect(r.state.phase, q).toMatchObject({ kind: 'confirming', intent: 'update_counts', slots: { counts: [{ unit: 'VETERAN', accepting }, { unit: 'FAMILY_WITH_CHILDREN', accepting }] } });
      expect(r.last.card?.lines[0].key, q).toBe(accepting ? 'chat.recap.acceptingOn' : 'chat.recap.acceptingOff');
      expect(r.sent, q).toEqual([]);
    }
  });
  it('already so: says it and offers no Confirm; half so: a card', () => {
    expect(talk(ctx(COORD), ['we are closed tonight', loaded(false)]).key).toBe('chat.intake.alreadyOff');
    expect(talk(ctx(COORD), ['we are open again', loaded(true)]).key).toBe('chat.intake.alreadyOn');
    expect(talk(ctx(COORD), ['open Oak Commons for the night', loaded(true)]).key).toBe('chat.intake.alreadyOn');
    expect(talk(ctx(COORD), ['close Oak Commons', loaded(false)]).key).toBe('chat.intake.alreadyOff');
    // only the group that changes is written, so the other group's count does not look newly reported
    expect(talk(ctx(COORD), ['we are closed tonight', loaded(false, true)]).state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'FAMILY_WITH_CHILDREN', accepting: false }] } });
    expect(talk(ctx(COORD), ['we are open again', loaded(false, true)]).state.phase).toMatchObject({ kind: 'confirming', slots: { counts: [{ unit: 'VETERAN', accepting: true }] } });
  });
  it('closes or reopens one of the user\'s own shelters by name, through the same card', () => {
    const two = { ...ADMIN, myShelters: [{ id: 'm1', name: 'Oak Commons (demo)' }, { id: 'm2', name: 'Birch Hall' }] };
    for (const [q, accepting] of [['Close Oak Commons (demo) for the night.', false], ['close oak commons demo', false], ['please close Oak Commons (demo) tonight', false], ['Oak Commons (demo) is closed for the night', false],
      ['cerrar Oak Commons (demo) por esta noche', false], ['reopen Oak Commons (demo)', true], ['open Oak Commons (demo) again', true], ['Open Oak Commons (demo) for the night', true], ['open Oak Commons (demo)', true], ['please open up Oak Commons (demo) tonight', true], ['abrir Oak Commons (demo) esta noche', true], ['reabrir Oak Commons (demo)', true]] as const) {
      const first = talk(ctx(two), [q]);
      expect(first.effects.filter((e) => e.type === 'loadCounts'), q).toMatchObject([{ shelterId: 'm1' }]);
      const r = talk(ctx(two), [q, loaded(!accepting)]);
      expect(r.state.phase, q).toMatchObject({ kind: 'confirming', intent: 'update_counts', slots: { shelterId: 'm1' } });
      expect(r.last.card?.lines[0].key, q).toBe(accepting ? 'chat.recap.acceptingOn' : 'chat.recap.acceptingOff');
      expect(first.effects.some((e) => e.type === 'execute'), q).toBe(false);
    }
    // another shelter's name, two names, more than closing, or an outreach worker: not this
    for (const q of ['close Harbor House for the night', 'close Oak Commons (demo) and Birch Hall', 'close Oak Commons (demo) for good and delete it', 'open the Oak Commons (demo) page', 'open a hold at Oak Commons (demo)', 'when does Oak Commons (demo) open', 'is Oak Commons (demo) open',
      'close the hold at Oak Commons (demo)', 'when does Oak Commons (demo) close', 'Oak Commons (demo) closed 3 beds']) {
      expect(JSON.stringify(talk(ctx(two), [q, loaded(true)]).state.phase), q).not.toContain('"accepting"');
    }
    expect(say(ctx({ myShelters: two.myShelters }), 'Close Oak Commons (demo) for the night.').effects.some((e) => e.type === 'loadCounts')).toBe(false);
  });
  it('is not for outreach workers, and count sentences stay counts', () => {
    for (const [, q] of [...STOP, ...START]) expect(say(ctx(), q).effects.some((e) => e.type === 'loadCounts'), q).toBe(false);
    for (const q of ['we are full', 'we are open', '3 open', 'we have 3 beds open tonight', 'estamos llenos']) {
      expect(JSON.stringify(talk(ctx(COORD), [q, loaded(true)]).state.phase), q).not.toContain('accepting');
    }
  });
  it('sends each group with only the switch changed, and nothing when a count moved', async () => {
    const api2 = api as unknown as { patch: ReturnType<typeof vi.fn> };
    api2.patch.mockReset(); api2.patch.mockResolvedValue({});
    mocked.get.mockResolvedValue({ shelter: { id: 'm1', name: 'Oak Commons' }, availability: [snap('VETERAN', true)] });
    const slots = { shelterId: 'm1', shelterName: 'Oak Commons', accepting: false, counts: [{ unit: 'VETERAN', accepting: false }], expected: { VETERAN: { occupied: 7, held: 1, total: 10, overflow: 0 } } };
    expect(await runAction('update_counts', slots, ctx(COORD))).toMatchObject({ type: 'executed', summary: { key: 'chat.result.acceptingOff' } });
    expect(api2.patch.mock.calls).toEqual([['/api/v1/shelters/m1/availability', { populationType: 'VETERAN', bedsTotal: 10, bedsOccupied: 7, bedsOnHold: 1, acceptingNewGuests: false, overflowBeds: 0 }]]);
    api2.patch.mockClear();
    mocked.get.mockResolvedValue({ shelter: { id: 'm1', name: 'Oak Commons' }, availability: [{ ...snap('VETERAN', true), bedsOnHold: 2 }] });
    expect(await runAction('update_counts', slots, ctx(COORD))).toMatchObject({ type: 'counts', moved: true });
    expect(api2.patch).not.toHaveBeenCalled();
  });
});

describe('criminal-record searches say policies are self-reported (3.2)', () => {
  it('with results, and in other words when there are none', () => {
    const done = (results: unknown[]) => ({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: results.length } }, results }) as const;
    for (const q of ['shelters that accept people with a felony record', 'felony friendly beds in Wake']) {
      expect(JSON.stringify(talk(ctx(), [q, done([{ groups: [] }])]).last.before), q).toContain('chat.reply.record"');
      expect(JSON.stringify(talk(ctx(), [q, done([])]).last.before), q).toContain('chat.reply.recordEmpty');
    }
    expect(JSON.stringify(talk(ctx(), ['beds for a veteran', done([{ groups: [] }])]).last.before)).not.toContain('chat.reply.record');
  });
});

describe('the shelters a person may update (#357)', () => {
  it('asks the server for only those, as the dashboard does, and leaves closed shelters out', async () => {
    mocked.get.mockResolvedValue([
      { shelter: { id: 'a', name: 'A', dvShelter: false } },
      { shelter: { id: 'd', name: 'D', dvShelter: false, active: false } },
    ]);
    const mine = await fetchMyShelters();
    expect(mocked.get.mock.calls).toEqual([['/api/v1/shelters?mine=true']]);
    expect(mine).toEqual([{ id: 'a', name: 'A', dvShelter: false }]);
  });
});

describe('what the reads report', () => {
  const list = [
    { shelter: { id: 'a', name: 'A' }, availabilitySummary: { totalBedsAvailable: 5, dataAgeSeconds: 600 } },
    { shelter: { id: 'b', name: 'B' }, availabilitySummary: { totalBedsAvailable: 0, dataAgeSeconds: 40000 } },
    { shelter: { id: 'c', name: 'C' }, availabilitySummary: null },
    { shelter: { id: 'd', name: 'D', active: false }, availabilitySummary: { totalBedsAvailable: 9, dataAgeSeconds: 99999 } },
  ];
  it('not updated: unknown first, then oldest; closed shelters left out', async () => {
    mocked.get.mockResolvedValue(list);
    const ev = await runAction('not_updated', {}, ctx(ADMIN));
    expect(mocked.get.mock.calls).toEqual([['/api/v1/shelters']]);
    expect(ev).toMatchObject({ summary: { key: 'chat.result.notUpdated', values: { n: 2, hours: 8 } }, results: [{ id: 'c', ageSeconds: null }, { id: 'b', ageSeconds: 40000 }] });
  });
  it('how full: a shelter that never reported is not counted as full or as open', async () => {
    mocked.get.mockResolvedValue(list);
    expect(await runAction('how_full', {}, ctx(ADMIN))).toMatchObject({ summary: { key: 'chat.result.howFull', values: { open: 5, shelters: 2, full: 1, unreported: 1, old: 2 } } });
  });
  it('no active shelter is said plainly, never as "all up to date"', async () => {
    mocked.get.mockResolvedValue([]);
    for (const i of ['not_updated', 'how_full'] as const) expect(await runAction(i, {}, ctx(ADMIN))).toMatchObject({ summary: { key: 'chat.result.noShelters' } });
  });
  it('my counts: each group as reported', async () => {
    mocked.get.mockResolvedValue({ shelter: { id: 'm1', name: 'Oak Commons' }, availability: [{ populationType: 'VETERAN', bedsAvailable: 2, bedsOccupied: 7, bedsTotal: 10, bedsOnHold: 1, dataAgeSeconds: 60 }] });
    expect(await runAction('my_counts', { shelterId: 'm1' }, ctx(COORD))).toMatchObject({ summary: { key: 'chat.result.myCounts' }, results: [{ populationType: 'VETERAN', open: 2, occupied: 7, total: 10, held: 1, ageSeconds: 60 }] });
  });
  it('the sentences read correctly in both languages', () => {
    const f = (l: 'en' | 'es', k: string, v: Record<string, unknown>) => String(new IntlMessageFormat(msgs[l][k], l).format(v)).trim();
    const v = { open: 1, shelters: 2, full: 1, unreported: 0, old: 3, hours: 8 };
    expect(f('en', 'chat.result.howFull', v)).toBe('One bed is open across 2 shelters with counts. One of them has none open. 3 counts are old or of unknown age.');
    expect(f('es', 'chat.result.howFull', v)).toBe('Hay una cama libre en 2 refugios con conteos. Uno de ellos no tiene camas libres. 3 conteos son antiguos o de antigüedad desconocida.');
    expect(f('en', 'chat.result.notUpdated', { n: 0, hours: 8 })).toBe('Every active shelter has reported in the last 8 hours.');
    expect(f('en', 'chat.result.howFull', { ...v, open: 0, shelters: 0, full: 0, unreported: 2, old: 2 })).toBe('No beds are open across 0 shelters with counts. 2 shelters have never reported. 2 counts are old or of unknown age.');
  });
});

describe('kinds of shelter (2.10) and unused words (2.11)', () => {
  it.each([
    ['en', 'What transitional housing is available?', ['TRANSITIONAL']], ['en', 'transitional housing in Wake', ['TRANSITIONAL']],
    ['en', 'is there any rapid rehousing', ['RAPID_REHOUSING']], ['en', 'do you have permanent supportive housing for a veteran', ['PERMANENT_SUPPORTIVE']],
    ['es', '¿Qué vivienda de transición hay disponible?', ['TRANSITIONAL']], ['es', '¿hay refugios transitorios?', ['TRANSITIONAL']],
  ] as const)('%s: %s', (locale, q, types) => {
    const { run } = say(ctx({ locale }), q);
    expect(run?.intent).toBe('search_beds');
    expect(run?.slots.shelterTypes).toEqual(types);
    expect(run?.slots.unused ?? []).toEqual([]);
  });
  it('a word about the person or the night is not a kind of shelter', () => {
    for (const q of ['this is an emergency, is there a bed for a man', 'is there a bed for a man with mental health issues', 'bed for a man in recovery']) expect(say(ctx(), q).run?.slots.shelterTypes, q).toBeUndefined();
  });
  it('the note says the list is not limited, and says something else when the list is empty', () => {
    for (const l of ['en', 'es'] as const) {
      expect(msgs[l]['chat.reply.unused']).toContain('{words}');
      expect(msgs[l]['chat.reply.unusedEmpty']).not.toBe(msgs[l]['chat.reply.unused']);
    }
  });
});

describe('a coordinator confirms an arrival for a hold at their shelter (D8)', () => {
  const HOLD = { id: 'r9', shelterId: 'm1', shelterName: 'Oak Commons', populationType: 'SINGLE_ADULT', expiresAt: '2026-12-23T20:00:00Z' };
  const arrive = { type: 'chip', chip: { kind: 'arrive', hold: HOLD, text: { key: 'chat.card.arrived' } } } as const;
  const opened = (c: Context) => reduce(initialState(c), { type: 'open' }, { grammar: g }).state;

  it('"the person with the hold arrived" lists the holds at the shelter, for a coordinator', () => {
    for (const [c, q] of [[ctx(COORD), 'the person with the hold arrived'], [ctx(COORD), 'the client with the reservation is here'], [ctx({ ...COORD, ...ES }), 'llegó la persona de la reserva']] as const) {
      const r = say(c, q);
      expect(r.run, q).toMatchObject({ intent: 'shelter_holds', slots: { shelterId: 'm1' } });
    }
  });
  it('with more than one shelter it asks which, among the user\'s own only', () => {
    const r = say(ctx({ ...COORD, myShelters: [{ id: 'm1', name: 'Oak Commons' }, { id: 'm2', name: 'Elm House' }] }), 'the person with the hold arrived');
    expect(r.key).toBe('chat.ask.shelter');
    expect(r.last.chips?.filter((c) => c.kind === 'slot').map((c) => (c as { value: string }).value)).toEqual(['m1', 'm2']);
    expect(r.run).toBeUndefined();
  });
  it('a CoC admin, who may not confirm another user\'s hold, is not shown the list', () => {
    const r = say(ctx(ADMIN), 'the person with the hold arrived');
    expect(r.run?.intent).not.toBe('shelter_holds');
  });
  it('a made-up "Client arrived" button gets no card from anyone but a coordinator of that shelter', () => {
    const elsewhere = { type: 'chip', chip: { kind: 'arrive', hold: { ...HOLD, shelterId: 'zz' }, text: { key: 'chat.card.arrived' } } } as const;
    for (const [c, e] of [[ctx(ADMIN), arrive], [ctx(), arrive], [ctx(COORD), elsewhere]] as const) {
      const step = reduce(opened(c), e, { grammar: g });
      expect(step.state.phase.kind).toBe('idle');
      expect(step.effects.some((x) => x.type === 'execute')).toBe(false);
      const last = step.state.messages[step.state.messages.length - 1];
      expect(typeof last.text === 'string' ? last.text : last.text.key).toBe('chat.notPermitted');
    }
    expect(reduce(opened(ctx(COORD)), arrive, { grammar: g }).state.phase.kind).toBe('confirming');
  });
  it('for an outreach worker the same sentence is about their own hold', () => {
    expect(say(ctx({ myHolds: [{ ...HOLD, id: 'mine' }] }), 'the person with the hold arrived').last.card).toBeDefined();
    expect(say(ctx(), 'the person with the hold arrived').run?.intent).toBe('my_holds');
  });
  it('"he arrived" at a shelter desk is still not a hold', () => {
    expect(say(ctx(COORD), 'he arrived').run?.intent).not.toBe('shelter_holds');
  });
  it('the list read carries no client detail, and each row is one hold', async () => {
    mocked.get.mockResolvedValue([{ id: 'r9', populationType: 'SINGLE_ADULT', createdAt: '2026-12-23T18:30:00Z', expiresAt: '2026-12-23T20:00:00Z' }]);
    const ev = await runAction('shelter_holds', { shelterId: 'm1', shelterName: 'Oak Commons' }, ctx(COORD));
    expect(mocked.get).toHaveBeenCalledWith('/api/v1/shelters/m1/reservations/summary');
    expect(ev).toMatchObject({ type: 'executed', summary: { key: 'chat.result.shelterHolds', values: { n: 1, shelter: 'Oak Commons' } }, results: [HOLD] });
  });
  it('"Client arrived" shows a card naming the shelter and group; Confirm sends the confirm for that hold', () => {
    const card = reduce(opened(ctx(COORD)), arrive, { grammar: g });
    expect(card.state.phase).toMatchObject({ kind: 'confirming', intent: 'confirm_hold', slots: { reservationId: 'r9', staff: true } });
    const last = card.state.messages.at(-1)!;
    expect(last.card?.lines.map((l) => l.key)).toEqual(['chat.recap.confirmHold', 'chat.recap.for', 'chat.recap.confirmHoldEffect']);
    expect(card.effects.some((e) => e.type === 'execute')).toBe(false);
    const sent = reduce(card.state, { type: 'chip', chip: last.chips!.find((c) => c.kind === 'confirm')! }, { grammar: g });
    expect(sent.effects.find((e) => e.type === 'execute')).toMatchObject({ intent: 'confirm_hold', slots: { reservationId: 'r9' } });
  });
  it('a hold that ended in the meantime says so, without pointing at "my holds"', () => {
    const card = reduce(opened(ctx(COORD)), arrive, { grammar: g });
    const sent = reduce(card.state, { type: 'chip', chip: card.state.messages.at(-1)!.chips!.find((c) => c.kind === 'confirm')! }, { grammar: g });
    const ended = reduce(sent.state, { type: 'failed', status: 409 }, { grammar: g });
    const last = ended.state.messages.at(-1)!;
    expect(typeof last.text === 'string' ? last.text : last.text.key).toBe('chat.confirmHold.endedStaff');
  });
});

