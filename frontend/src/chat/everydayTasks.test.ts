import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError: class extends Error {} }));

import { IntlMessageFormat } from 'intl-messageformat';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { api } from '../services/api';
import { runAction, toShelterOption, type BedSearchRow } from './actions/actions';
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
