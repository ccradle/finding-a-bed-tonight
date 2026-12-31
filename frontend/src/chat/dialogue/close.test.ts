import { describe, expect, it } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from './reducer';
import type { Context, DialogueState, Effect, Event, ShelterOption } from './types';

/** #370: the conversation is cleared when the panel closes, not when it is next opened. */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
const OAK: ShelterOption = { id: 's1', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 4 } };
const HARBOR: ShelterOption = { id: 'dv1', name: 'Harbor House', dvShelter: true, open: { DV_SURVIVOR: 3 } };
const row = (o: ShelterOption) => ({ shelterId: o.id, shelterName: o.name, dvShelter: !!o.dvShelter, groups: Object.entries(o.open ?? {}).map(([populationType, open]) => ({ populationType, open, temporary: 0 })) });
const ctx = (patch: Partial<Context> = {}): Context => ({
  roles: ['OUTREACH_WORKER'], dvAccess: true, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'DV_SURVIVOR'], ...patch,
} as Context);
const found = (list: ShelterOption[]): Event => ({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: list.length } }, results: list.map(row), patch: { lastResults: list } });

function chat() {
  let state: DialogueState = initialState(ctx());
  let effects: Effect[] = [];
  const send = (e: Event) => { const r = reduce(state, e, { grammar: g }); state = r.state; effects = r.effects; return state; };
  return { send, get state() { return state; }, get effects() { return effects; } };
}

describe('closing the chat panel', () => {
  it('clears the conversation, the list and the step in progress at once', () => {
    const c = chat();
    c.send({ type: 'open' });
    c.send(found([OAK, HARBOR]));
    c.send({ type: 'utterance', text: 'hold number 1' });
    expect(c.state.messages.length).toBeGreaterThan(2);
    expect(c.state.phase.kind).toBe('confirming');

    c.send({ type: 'close' });
    expect(c.state.messages).toEqual([]);
    expect(c.state.phase).toEqual({ kind: 'idle' });
    expect(c.state.ctx.lastResults).toEqual([]);
    expect(c.effects).toEqual([]);
  });

  it('keeps what was learned about which shelters are DV shelters', () => {
    const c = chat();
    c.send({ type: 'open' });
    c.send(found([OAK, HARBOR]));
    c.send({ type: 'close' });
    expect(c.state.ctx.dvFlags?.dv1).toBe(true);
    expect(c.state.ctx.dvFlags?.s1).toBe(false);
  });

  it('an answer that arrives after closing is not kept as a message', () => {
    const c = chat();
    c.send({ type: 'open' });
    c.send({ type: 'utterance', text: 'find beds for a single adult' });
    expect(c.state.phase.kind).toBe('executing');
    c.send({ type: 'close' });

    c.send(found([OAK, HARBOR]));
    expect(c.state.messages).toEqual([]);
    expect(c.state.ctx.lastResults).toEqual([]);
    expect(c.state.phase).toEqual({ kind: 'idle' });
    // the DV flag it carried is still learned
    expect(c.state.ctx.dvFlags?.dv1).toBe(true);
  });

  it.each<Event>([
    { type: 'utterance', text: 'find beds' },
    { type: 'cancel' },
    { type: 'failed', status: 500 },
    { type: 'counts', shelterId: 's1', snapshots: {} },
    { type: 'countsFailed', shelterId: 's1' },
    { type: 'surge', active: null },
    { type: 'places', key: 'k', places: [] },
  ])('while closed, %o adds nothing and starts nothing', (event) => {
    const c = chat();
    c.send({ type: 'open' });
    c.send({ type: 'close' });
    c.send(event);
    expect(c.state.messages).toEqual([]);
    expect(c.effects).toEqual([]);
    expect(c.state.phase).toEqual({ kind: 'idle' });
  });

  it('opening again greets once, with nothing of the old conversation', () => {
    const c = chat();
    c.send({ type: 'open' });
    c.send(found([OAK]));
    c.send({ type: 'close' });
    c.send({ type: 'open' });
    expect(c.state.closed).toBeFalsy();
    expect(c.state.messages).toHaveLength(1);
    expect(c.state.messages[0].text).toEqual({ key: 'chat.welcome', values: undefined });
    // and it works again
    c.send({ type: 'utterance', text: 'find beds for a single adult' });
    expect(c.state.phase.kind).toBe('executing');
  });

  it('a change of user while closed is still taken in', () => {
    const c = chat();
    c.send({ type: 'open' });
    c.send({ type: 'close' });
    c.send({ type: 'context', patch: { online: false } });
    expect(c.state.ctx.online).toBe(false);
    expect(c.state.messages).toEqual([]);
  });
});
