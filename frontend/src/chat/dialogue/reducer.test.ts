import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce, type Deps } from './reducer';
import type { Chip, Context, DialogueState, Effect, Event } from './types';

const counties = ['Wake', 'Durham', 'Durhan', 'Johnston'];
const deps: Deps = { grammar: buildGrammar({ en, es, counties }) };

const base: Context = {
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true,
  lastResults: [], myHolds: [], myShelters: [], snapshots: {}, counties,
  populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'DV_SURVIVOR'],
};
const RESULTS = [{ id: 's1', name: 'Hope House' }, { id: 's2', name: 'Helping Hand' }, { id: 's3', name: 'Hope Haven' }].map((s) => ({ ...s, dvShelter: false }));

function run(ctx: Partial<Context>, events: Event[]): { state: DialogueState; effects: Effect[] } {
  let state = initialState({ ...base, ...ctx });
  const effects: Effect[] = [];
  for (const e of [{ type: 'open' } as Event, ...events]) {
    const r = reduce(state, e, deps);
    state = r.state; effects.push(...r.effects);
  }
  return { state, effects };
}
const say = (text: string): Event => ({ type: 'utterance', text });
const last = (s: DialogueState) => s.messages[s.messages.length - 1];
const chipIntents = (chips?: Chip[]) => (chips ?? []).filter((c): c is Extract<Chip, { kind: 'intent' }> => c.kind === 'intent').map((c) => c.intent);
const key = (s: DialogueState) => (typeof last(s).text === 'string' ? last(s).text : (last(s).text as { key: string }).key);

describe('chips-first composer and role filtering (3.1, 3.5)', () => {
  it('outreach worker sees search, hold, release, my holds, help; no counts, no demand, no referrals without dvAccess', () => {
    const { state } = run({}, []);
    expect(state.phase.kind).toBe('idle');
    expect(chipIntents(last(state).chips)).toEqual(['search_beds', 'place_hold', 'release_hold', 'my_holds', 'help']);
  });
  it('coordinator additionally sees update counts; admin sees unmet demand; dvAccess reveals my referrals', () => {
    expect(chipIntents(last(run({ roles: ['COORDINATOR'] }, []).state).chips)).toContain('update_counts');
    expect(chipIntents(last(run({ roles: ['COC_ADMIN'] }, []).state).chips)).toContain('unmet_demand');
    expect(chipIntents(last(run({ roles: ['COC_ADMIN'] }, []).state).chips)).toEqual(['search_beds', 'place_hold', 'release_hold', 'my_holds', 'update_counts', 'unmet_demand', 'bed_maintenance', 'surge_start', 'surge_end', 'help']);
    expect(chipIntents(last(run({ dvAccess: true }, []).state).chips)).toContain('my_referrals');
    expect(chipIntents(last(run({ roles: ['ROLE_OUTREACH_WORKER'] }, []).state).chips)).toContain('search_beds');
  });
  it('an intent the role lacks is refused even when typed', () => {
    const { state, effects } = run({}, [say('3 families arrived')]);
    expect(key(state)).toBe('chat.notPermitted');
    expect(effects.some((e) => e.type === 'execute')).toBe(false);
  });
});

describe('search executes immediately; state-changing intents confirm (3.4)', () => {
  it('search sentence → execute effect, no confirmation', () => {
    const { state, effects } = run({}, [say('find beds for a family with pets in Wake')]);
    expect(state.phase.kind).toBe('executing');
    const ex = effects.find((e) => e.type === 'execute');
    expect(ex).toMatchObject({ intent: 'search_beds', slots: { population: 'FAMILY_WITH_CHILDREN', county: 'Wake', features: ['petsAllowed'] } });
    expect(effects).toContainEqual({ type: 'metric', intent: 'search_beds', outcome: 'matched' });
  });
  it('coordinator "3 families checked in" → recap card with Confirm; PATCH only after Confirm', () => {
    const ctx = { roles: ['COORDINATOR'], myShelters: [{ id: 'c1', name: 'Casa Esperanza' }] };
    const snapshots = { FAMILY_WITH_CHILDREN: { populationType: 'FAMILY_WITH_CHILDREN', bedsTotal: 20, bedsOccupied: 10, bedsOnHold: 2, overflowBeds: 0 } };
    const r1 = run(ctx, [say('3 families checked in'), { type: 'counts', shelterId: 'c1', snapshots }]);
    expect(r1.state.phase.kind).toBe('confirming');
    expect(r1.effects.some((e) => e.type === 'execute')).toBe(false);
    // the last line says where the group ends: occupied, held and open (chat-natural-questions D14)
    expect(last(r1.state).card?.lines.map((l) => l.key)).toEqual(['chat.recap.updateAt', 'chat.recap.arrived', 'chat.recap.countsNow']);
    expect(last(r1.state).card?.lines[2].values).toEqual({ population: 'FAMILY_WITH_CHILDREN', occupied: 13, held: 2, open: 5 });
    expect(last(r1.state).card?.lines[1].values).toMatchObject({ n: 3, occupied: 13 });
    const confirm = last(r1.state).chips!.find((c) => c.kind === 'confirm')!;
    const r2 = reduce(r1.state, { type: 'chip', chip: confirm }, deps);
    expect(r2.effects).toContainEqual({ type: 'execute', intent: 'update_counts', slots: expect.objectContaining({ shelterId: 'c1', counts: [{ unit: 'FAMILY_WITH_CHILDREN', delta: 3 }] }) });
  });
  it('"yes" typed on a recap card confirms', () => {
    const { state, effects } = run({ lastResults: RESULTS }, [say('hold a bed at Hope House for a veteran'), say('yes')]);
    expect(state.phase.kind).toBe('executing');
    expect(effects.filter((e) => e.type === 'execute')).toHaveLength(1);
  });
});

describe('one-question slot filling, any order, never re-asked (3.2)', () => {
  it('"hold a bed at Helping Hand for a single adult" goes straight to confirmation', () => {
    const { state } = run({ lastResults: RESULTS }, [say('hold a bed at Helping Hand for a single adult')]);
    expect(state.phase).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { shelterId: 's2', population: 'SINGLE_ADULT' } });
  });
  it('"place a hold" with no results asks for shelter with a Search-first chip', () => {
    const { state } = run({}, [say('reserve a bed')]);
    expect(state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'shelter' });
    expect(last(state).chips!.map((c) => c.kind)).toEqual(['searchFirst', 'cancel']);
  });
  it('shelter chosen by chip, then population asked once, then confirm', () => {
    const r1 = run({ lastResults: RESULTS }, [say('reserve a bed')]);
    expect(last(r1.state).chips!.filter((c) => c.kind === 'slot')).toHaveLength(3);
    const shelterChip = last(r1.state).chips!.find((c) => c.kind === 'slot' && c.value === 's1')!;
    const r2 = reduce(r1.state, { type: 'chip', chip: shelterChip }, deps);
    expect(r2.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'population' });
    expect(last(r2.state).chips!.filter((c) => c.kind === 'slot').map((c) => (c as { text: { key: string } }).text.key)).toContain('chat.population.FAMILY_WITH_CHILDREN');
    const r3 = reduce(r2.state, say('family'), deps);
    expect(r3.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1', population: 'FAMILY_WITH_CHILDREN' } });
  });
  it('ordinal refers to the last results ("hold the first one")', () => {
    const { state } = run({ lastResults: RESULTS }, [say('hold number 2')]);
    expect(state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'population', slots: { shelterId: 's2' } });
  });
  it('a single active hold is released without asking which', () => {
    const { state } = run({ myHolds: [{ id: 'r1', shelterId: 's1', shelterName: 'Hope House', populationType: 'VETERAN', expiresAt: '' }] }, [say('release my hold')]);
    expect(state.phase).toMatchObject({ kind: 'confirming', intent: 'release_hold', slots: { reservationId: 'r1' } });
  });
  it('coordinator "update counts" with one shelter asks only for counts, then free text fills them', () => {
    const r1 = run({ roles: ['COORDINATOR'], myShelters: [{ id: 'c1', name: 'Casa' }] }, [say('update counts')]);
    expect(r1.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'counts', slots: { shelterId: 'c1' } });
    const r2 = reduce(r1.state, say('two singles left'), deps);
    expect(r2.state.phase).toMatchObject({ kind: 'loadingCounts', slots: { counts: [{ unit: 'SINGLE_ADULT', delta: -2 }] } });
    expect(r2.effects).toContainEqual({ type: 'loadCounts', shelterId: 'c1' });
  });
  it('unmet demand defaults to last 7 nights and executes without confirmation', () => {
    const { effects } = run({ roles: ['COC_ADMIN'] }, [say('unmet demand')]);
    expect(effects.find((e) => e.type === 'execute')).toMatchObject({ intent: 'unmet_demand', slots: { period: { key: 'last7' } } });
  });
});

describe('cancel from every state with no side effects (3.3)', () => {
  const states: Array<[string, Partial<Context>, Event[]]> = [
    ['fillingSlot', { lastResults: RESULTS }, [say('reserve a bed')]],
    ['confirming', { lastResults: RESULTS }, [say('hold a bed at Hope House for a veteran')]],
    ['disambiguatingSlot', {}, [say('beds in Durhaa')]],
  ];
  for (const [name, ctx, events] of states) {
    it(`"cancelar" from ${name}`, () => {
      const before = run(ctx, events);
      const after = reduce(before.state, say('cancelar'), deps);
      expect(after.state.phase.kind).toBe('idle');
      expect(after.effects.filter((e) => e.type !== 'metric')).toEqual([]);
      expect(key(after.state)).toBe('chat.cancelled');
    });
  }
  it('Escape (cancel event) and the Cancel chip behave the same', () => {
    const before = run({ lastResults: RESULTS }, [say('hold a bed at Hope House for a veteran')]);
    expect(reduce(before.state, { type: 'cancel' }, deps).state.phase.kind).toBe('idle');
    const chip = last(before.state).chips!.find((c) => c.kind === 'cancel')!;
    expect(reduce(before.state, { type: 'chip', chip }, deps).effects).toEqual([]);
  });
});

describe('contextual help (3.6)', () => {
  it('coordinator help lists permitted intents with one example each and omits unmet demand', () => {
    const { state } = run({ roles: ['COORDINATOR'] }, [say('help')]);
    const items = last(state).help!;
    expect(items.map((i) => i.intent)).toEqual(['search_beds', 'place_hold', 'release_hold', 'my_holds', 'update_counts', 'my_counts', 'confirm_hold', 'shelter_holds', 'help']);
    expect(items[0].example.key).toBe('chat.example.search_beds');
  });
  it('help while a slot is open restates the question and its chips', () => {
    const r1 = run({ lastResults: RESULTS }, [say('reserve a bed')]);
    const r2 = reduce(r1.state, say('ayuda'), deps);
    expect(key(r2.state)).toBe('chat.ask.shelter');
    expect(r2.state.phase.kind).toBe('fillingSlot');
    expect(last(r2.state).chips!.some((c) => c.kind === 'slot')).toBe(true);
  });
});

describe('disambiguation instead of guessing (3.7)', () => {
  it('a tie between two intents offers both as chips and sends nothing until one is chosen', () => {
    const { state } = run({ lastResults: RESULTS }, []);
    const a = { intent: 'place_hold' as const, lang: 'en' as const, slots: { shelter: 'hope house' }, bound: 0, textSlots: 1, mode: 'strict' as const, template: 'a' };
    const b = { intent: 'release_hold' as const, lang: 'en' as const, slots: { reservation: 'hope house' }, bound: 0, textSlots: 1, mode: 'strict' as const, template: 'b' };
    const tied: DialogueState = { ...state, phase: { kind: 'disambiguating', candidates: [a, b] } };
    const chip: Chip = { kind: 'intent', intent: 'place_hold', text: { key: 'chat.intent.place_hold' } };
    const r = reduce(tied, { type: 'chip', chip }, deps);
    expect(r.effects.some((e) => e.type === 'execute')).toBe(false);
    expect(r.state.phase).toMatchObject({ kind: 'fillingSlot', intent: 'place_hold', slot: 'population', slots: { shelterId: 's1' } });
  });
  it('county within one edit of two active counties asks which', () => {
    const { state, effects } = run({}, [say('beds in Durhaa')]);
    expect(state.phase).toMatchObject({ kind: 'disambiguatingSlot', slot: 'county' });
    expect(last(state).chips!.filter((c) => c.kind === 'slot').map((c) => (c as { value: string }).value).sort()).toEqual(['Durham', 'Durhan']);
    expect(effects.some((e) => e.type === 'execute')).toBe(false);
    const pick = last(state).chips!.find((c) => c.kind === 'slot' && c.value === 'Durham')!;
    const r2 = reduce(state, { type: 'chip', chip: pick }, deps);
    expect(r2.effects.find((e) => e.type === 'execute')).toMatchObject({ intent: 'search_beds', slots: { county: 'Durham' } });
  });
  it('shelter name matching two results asks which', () => {
    const { state } = run({ lastResults: RESULTS }, [say('hold a bed at Hope for a veteran')]);
    expect(state.phase).toMatchObject({ kind: 'disambiguatingSlot', slot: 'shelter' });
    expect(last(state).chips!.filter((c) => c.kind === 'slot')).toHaveLength(2);
  });
});

describe('misses: suggestions, then the form is offered after two (3.8, D9)', () => {
  it('a near miss offers the nearest intents and Open in form; the utterance only reaches the metric as a counter', () => {
    // "anything for a vet tonight" was the near miss here until the question matcher understood it (chat-natural-questions D4).
    // A sentence about beds that is not a search stays a miss, with the search offered as a button.
    const { state, effects } = run({}, [say('which beds are broken')]);
    expect(key(state)).toBe('chat.miss.suggest');
    expect(chipIntents(last(state).chips)).toContain('search_beds');
    expect(last(state).chips!.some((c) => c.kind === 'openForm')).toBe(true);
    expect(effects).toContainEqual({ type: 'metric', intent: 'none', outcome: 'miss' });
    expect(JSON.stringify(effects)).not.toContain('broken');
  });
  it('two consecutive misses offer the form without opening it, and without the typed text', () => {
    const { state, effects } = run({}, [say('zxq blorp'), say('wibble wobble')]);
    expect(state.phase.kind).toBe('idle');
    expect(effects.some((e) => e.type === 'openForm')).toBe(false);
    expect(last(state).chips!.find((c) => c.kind === 'openForm')).toMatchObject({ url: '/outreach' });
    expect(effects.filter((e) => e.type === 'metric' && e.outcome === 'fallback')).toHaveLength(1);
  });
  it('typed text never reaches a link, chip or effect; recognised slots still do', () => {
    for (const said of [['zxq blorp'], ['zxq blorp', 'wibble wobble'], ['hold a bed', 'zxq blorp', 'wibble wobble'], ['find beds in Durhxm', 'open the form']]) {
      const { state, effects } = run({ lastResults: RESULTS }, said.map(say));
      const bot = JSON.stringify(state.messages.filter((m) => m.from === 'bot'));
      for (const word of ['zxq', 'blorp', 'wibble', 'wobble', 'Durhxm']) {
        expect(bot, `${said.join(' / ')} in a reply`).not.toContain(word);
        expect(JSON.stringify(effects), `${said.join(' / ')} in an effect`).not.toContain(word);
      }
    }
    const { effects } = run({ lastResults: RESULTS }, [say('hold a bed for a veteran'), say('open the form')]);
    expect(effects.find((e) => e.type === 'openForm')).toEqual({ type: 'openForm', url: '/outreach?pop=VETERAN' });
  });
  it('a match resets the miss streak', () => {
    const { effects } = run({}, [say('zxq blorp'), say('my holds'), say('zxq blorp')]);
    expect(effects.some((e) => e.type === 'openForm')).toBe(false);
  });
});

describe('offline and failures', () => {
  it('offline: a hold is refused with one line and no request', () => {
    const { state, effects } = run({ online: false, lastResults: RESULTS }, [say('hold a bed at Hope House for a veteran')]);
    expect(key(state)).toBe('chat.offline.noChanges');
    expect(effects.some((e) => e.type === 'execute')).toBe(false);
  });
  it('going offline on a recap card drops back to idle', () => {
    const r1 = run({ lastResults: RESULTS }, [say('hold a bed at Hope House for a veteran')]);
    const r2 = reduce(r1.state, { type: 'context', patch: { online: false } }, deps);
    expect(r2.state.phase.kind).toBe('idle');
  });
  it('429 shows the Retry-After hint with Retry, Open in form, Cancel; 403 is never retried', () => {
    const r1 = run({}, [say('find beds')]);
    const r2 = reduce(r1.state, { type: 'failed', status: 429, retryAfterSeconds: 12 }, deps);
    expect(last(r2.state).text).toEqual({ key: 'chat.error.rateLimited', values: { seconds: 12 } });
    expect(last(r2.state).chips!.map((c) => c.kind)).toEqual(['confirm', 'openForm', 'cancel']);
    const r3 = reduce(r1.state, { type: 'failed', status: 403 }, deps);
    expect(r3.state.phase.kind).toBe('idle');
    expect(last(r3.state).chips!.some((c) => c.kind === 'confirm')).toBe(false);
  });
  describe('a hold offers only groups the shelter takes', () => {
    const at = (open: Record<string, number> | undefined, dvShelter = false) => run({ lastResults: [{ id: 's1', name: 'Onslow', open, dvShelter }] }, [say('hold number 1')]).state;
    const offered = (s: DialogueState) => (last(s).chips ?? []).filter((c): c is Extract<Chip, { kind: 'slot' }> => c.kind === 'slot').map((c) => c.value);
    it('one group: goes straight to the recap, which names it', () => {
      const s = at({ WOMEN_ONLY: 5 });
      expect(s.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1', population: 'WOMEN_ONLY' } });
      expect(last(s).card!.lines).toContainEqual({ key: 'chat.recap.for', values: { population: 'chat.population.WOMEN_ONLY' } });
    });
    it('several groups: asks, offering only those with a bed open', () => {
      expect(offered(at({ WOMEN_ONLY: 5, VETERAN: 2, SINGLE_ADULT: 0 }))).toEqual(['WOMEN_ONLY', 'VETERAN']);
    });
    it('unknown groups: asks with the full list; a DV-flagged shelter goes to screening and says nothing about groups', () => {
      expect(offered(at(undefined))).toEqual([...base.populations]);
      const dv = at({ DV_SURVIVOR: 2 }, true);
      expect(offered(dv)).toEqual([]);
      expect(key(dv)).toBe('chat.dv.referralRequired');
    });
    it('a group named by the user is kept, even if the last search did not list it', () => {
      const s = run({ lastResults: [{ id: 's1', name: 'Onslow', dvShelter: false, open: { WOMEN_ONLY: 5 } }] }, [say('hold number 1 for a veteran')]).state;
      expect(s.phase).toMatchObject({ kind: 'confirming', slots: { population: 'VETERAN' } });
    });
  });
  describe('a hold the server refuses (409)', () => {
    const refuse = (lastResults: Context['lastResults']) => {
      const r = run({ lastResults: lastResults.map((s) => ({ dvShelter: false, ...s })) }, [say('hold number 1 for a single adult'), { type: 'chip', chip: { kind: 'confirm', text: { key: 'x' } } }]);
      expect(r.state.phase).toMatchObject({ kind: 'executing', intent: 'place_hold', slots: { shelterId: 's1' } });
      return reduce(r.state, { type: 'failed', status: 409 }, deps).state;
    };
    it('offers only non-DV shelters with beds for the same group, without Retry; picking one confirms', () => {
      const s = refuse([
        { id: 's1', name: 'Hope House', open: { SINGLE_ADULT: 1 } }, { id: 's2', name: 'Helping Hand', open: { SINGLE_ADULT: 2 } },
        { id: 's3', name: 'Full Place', open: { SINGLE_ADULT: 0, VETERAN: 5 } }, { id: 's4', name: 'Flagged', dvShelter: true, open: { SINGLE_ADULT: 3 } },
      ]);
      expect(last(s).text).toEqual({ key: 'chat.hold.refusedOthers', values: { shelter: 'Hope House', population: 'chat.population.SINGLE_ADULT' } });
      expect(last(s).chips!.map((c) => (c.kind === 'slot' ? c.value : c.kind))).toEqual(['s2', 'cancel']);
      const picked = reduce(s, { type: 'chip', chip: last(s).chips![0] }, deps).state;
      expect(picked.phase).toMatchObject({ kind: 'confirming', intent: 'place_hold', slots: { shelterId: 's2', population: 'SINGLE_ADULT' } });
    });
    it('with nothing else open, returns to idle and offers a new search, without Retry', () => {
      const s = refuse([{ id: 's1', name: 'Hope House', open: { SINGLE_ADULT: 0 } }]);
      expect(key(s)).toBe('chat.hold.refused');
      expect(s.phase.kind).toBe('idle');
      expect(chipIntents(last(s).chips)).toContain('search_beds');
      expect(last(s).chips!.some((c) => c.kind === 'confirm')).toBe(false);
    });
  });
  it('executed: result message carries results and the context patch (last results feed the next hold)', () => {
    const r1 = run({}, [say('find beds')]);
    const r2 = reduce(r1.state, { type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: 3 } }, results: RESULTS, patch: { lastResults: RESULTS } }, deps);
    expect(r2.state.phase).toEqual({ kind: 'result', intent: 'search_beds' });
    const r3 = reduce(r2.state, say('hold the first one for a veteran'), deps);
    expect(r3.state.phase).toMatchObject({ kind: 'confirming', slots: { shelterId: 's1' } });
  });
});
