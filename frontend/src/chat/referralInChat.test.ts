import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../services/api', () => ({ api: { get: vi.fn(), post: vi.fn(), patch: vi.fn() }, ApiError: class extends Error {} }));

import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { api } from '../services/api';
import { runAction } from './actions/actions';
import { buildGrammar } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import type { Chip, Context, DialogueState, Effect, Event, Message, ShelterOption } from './dialogue/types';

/**
 * chat-task-coverage 4.4 (D6): a DV screening request answered in chat. Who may start it, what is asked,
 * what is sent, and that the answers are in no message, effect or state once it ends.
 */
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
const SAFE: ShelterOption = { id: 'd1', name: 'Harbor House', dvShelter: true, open: { DV_SURVIVOR: 2 }, ageSeconds: 600 };
const SAFE2: ShelterOption = { id: 'd2', name: 'Willow Place', dvShelter: true, open: { DV_SURVIVOR: 1, FAMILY_WITH_CHILDREN: 1 }, ageSeconds: 600 };
const FULL: ShelterOption = { id: 'd3', name: 'Cedar Home', dvShelter: true, open: { DV_SURVIVOR: 0 }, ageSeconds: 600 };
const OAK: ShelterOption = { id: 's1', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 4 }, ageSeconds: 600 };
const ctx = (patch: Partial<Context> = {}): Context => ({
  userId: 'u1', roles: ['OUTREACH_WORKER'], dvAccess: true, locale: 'en', online: true, lastResults: [SAFE, OAK], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'DV_SURVIVOR'], ...patch,
});
const NUMBER = '919-555-0142';
const NEEDS = 'wheelchair and a service dog';

class Talk {
  state: DialogueState;
  effects: Effect[] = [];
  constructor(c: Context) { this.state = reduce(initialState(c), { type: 'open' }, { grammar: g }).state; }
  send(event: Event) { const step = reduce(this.state, event, { grammar: g }); this.state = step.state; this.effects.push(...step.effects); return this; }
  say(text: string) { return this.send({ type: 'utterance', text }); }
  chip(match: (c: Chip) => boolean) {
    const chip = this.last.chips?.find(match);
    if (!chip) throw new Error(`no such button on: ${this.key}`);
    return this.send({ type: 'chip', chip });
  }
  slot(value: string) { return this.chip((c) => c.kind === 'slot' && c.value === value); }
  get last(): Message { return [...this.state.messages].reverse().find((m) => m.from === 'bot')!; }
  get key(): string { return typeof this.last.text === 'string' ? this.last.text : this.last.text.key; }
  get run() { return this.effects.find((e): e is Extract<Effect, { type: 'execute' }> => e.type === 'execute'); }
}
const here = (s: ShelterOption, population = 'DV_SURVIVOR'): Event => ({ type: 'chip', chip: { kind: 'referralHere', shelterId: s.id, shelterName: s.name, population, text: { key: 'chat.card.answerHere' } } });
/** Up to the card, with every answer given. */
function filled(c: Context = ctx()): Talk {
  const talk = new Talk(c).send(here(SAFE));
  talk.slot('3').slot('URGENT').say(NUMBER);
  return talk;
}
const everything = (talk: Talk) => JSON.stringify(talk.state);

describe('starting a screening request', () => {
  it('asked in words with one DV shelter listed: the two routes for that shelter', () => {
    for (const q of ['request a DV referral', 'I need to send a referral', 'how do I request a screening', 'start a screening request']) {
      const talk = new Talk(ctx()).say(q);
      expect(talk.key, q).toBe('chat.dv.referralRequired');
      expect(talk.last.results, q).toEqual({ referralShelterId: 'd1' });
      expect(talk.run, q).toBeUndefined();
    }
    const spanish = new Talk(ctx({ locale: 'es' })).say('necesito enviar una referencia');
    expect(spanish.key).toBe('chat.dv.referralRequired');
  });
  it('asks which shelter when more than one has an open bed, and never lists a full or open shelter', () => {
    const talk = new Talk(ctx({ lastResults: [SAFE, SAFE2, FULL, OAK] })).say('request a DV referral');
    expect(talk.key).toBe('chat.referral.which');
    expect(talk.last.chips?.filter((c) => c.kind === 'screening').map((c) => (c as { shelterId: string }).shelterId)).toEqual(['d1', 'd2']);
    talk.chip((c) => c.kind === 'screening' && c.shelterId === 'd2');
    expect(talk.last.results).toEqual({ referralShelterId: 'd2' });
  });
  it('says to search first when no DV shelter is listed, and that none is open when all are full', () => {
    expect(new Talk(ctx({ lastResults: [OAK] })).say('request a DV referral').key).toBe('chat.referral.searchFirst');
    expect(new Talk(ctx({ lastResults: [FULL, OAK] })).say('request a DV referral').key).toBe('chat.referral.noBeds');
  });
  it('status questions and rule questions are not requests', () => {
    expect(new Talk(ctx()).say('what is the status of my referral').run?.intent).toBe('my_referrals');
    expect(new Talk(ctx()).say('does Oak Commons need a referral').key).toMatch(/^chat\.rules\./);
  });
  it('without DV access the sentence is answered as before, and the buttons do nothing', () => {
    const none = ctx({ dvAccess: false, lastResults: [OAK] });
    expect(new Talk(none).say('request a DV referral').key).toBe('chat.safety.reply');
    const typed = new Talk(none).say('I need to send a referral');
    expect(typed.key).not.toMatch(/^chat\.(referral|dv)\./);
    expect(typed.run).toBeUndefined();
    // a button event made by hand, with a DV shelter somehow in the list
    for (const event of [here(SAFE), { type: 'chip', chip: { kind: 'screening', shelterId: 'd1', shelterName: 'Harbor House', text: { key: 'chat.literal' } } } as Event]) {
      const forced = new Talk(ctx({ dvAccess: false })).send(event);
      expect(forced.key).toBe('chat.notPermitted');
      expect(forced.state.phase.kind).toBe('idle');
    }
  });
  it('is refused for a shelter that is not a DV shelter, not on the list, or has no open bed for the group', () => {
    for (const event of [here(OAK, 'SINGLE_ADULT'), here({ ...SAFE, id: 'zz' }), here(SAFE, 'FAMILY_WITH_CHILDREN'), here(FULL)]) {
      const talk = new Talk(ctx({ lastResults: [SAFE, FULL, OAK] })).send(event);
      expect(talk.key).toBe('chat.referral.searchFirst');
      expect(talk.state.phase.kind).toBe('idle');
      expect(talk.run).toBeUndefined();
    }
  });
});

describe('the questions and the card', () => {
  it('asks household, urgency and callback number, one at a time, then shows a card and sends nothing', () => {
    const talk = new Talk(ctx()).send(here(SAFE));
    expect(talk.key).toBe('chat.ask.household');
    expect(talk.last.chips?.filter((c) => c.kind === 'slot').map((c) => (c as { value: string }).value)).toEqual(['1', '2', '3', '4', '5', '6']);
    talk.say('8 people');
    expect(talk.key).toBe('chat.ask.urgency');
    expect(talk.last.chips?.filter((c) => c.kind === 'slot').map((c) => (c as { value: string }).value)).toEqual(['STANDARD', 'URGENT', 'EMERGENCY']);
    talk.say('urgent');
    expect(talk.key).toBe('chat.ask.callback');
    expect(talk.last.chips?.map((c) => c.kind)).toEqual(['cancel']);
    talk.say(NUMBER);
    expect(talk.state.phase).toMatchObject({ kind: 'confirming', intent: 'request_referral', slots: { shelterId: 'd1', population: 'DV_SURVIVOR', household: 8, urgency: 'URGENT', callback: NUMBER } });
    expect(talk.last.card?.lines.map((l) => l.key)).toEqual(['chat.recap.referral', 'chat.recap.for', 'chat.recap.household', 'chat.recap.urgency', 'chat.recap.callback', 'chat.recap.referralPrivacy']);
    expect(talk.run).toBeUndefined();
    expect(talk.effects.every((e) => e.type === 'metric')).toBe(true);
  });
  it('reads urgency in Spanish, and a household size outside 1 to 20 is asked again', () => {
    const talk = new Talk(ctx({ locale: 'es' })).send(here(SAFE));
    talk.say('0');
    expect(talk.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'household' });
    talk.say('25');
    expect(talk.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'household' });
    talk.say('2').say('emergencia');
    expect(talk.state.phase).toMatchObject({ kind: 'fillingSlot', slot: 'callback', slots: { household: 2, urgency: 'EMERGENCY' } });
  });
  it('a callback number is only ever a phone number', () => {
    for (const bad of ['call Maria Lopez at the clinic', '555', '1'.repeat(16), `${'9'.repeat(15)} ${'x'.repeat(40)}`, 'maria@example.org', 'her number is 919-555-0142']) {
      const talk = new Talk(ctx()).send(here(SAFE));
      talk.slot('1').slot('STANDARD').say(bad);
      expect(talk.key, bad).toBe('chat.referral.callbackInvalid');
      expect(talk.state.phase, bad).toMatchObject({ kind: 'fillingSlot', slot: 'callback' });
      expect((talk.state.phase as { slots: { callback?: string } }).slots.callback, bad).toBeUndefined();
    }
    for (const good of ['919-555-0142', '(919) 555-0142 x12', '+1 919 555 0142', '9195550142']) {
      const talk = new Talk(ctx()).send(here(SAFE));
      talk.slot('1').slot('STANDARD').say(good);
      expect(talk.state.phase.kind, good).toBe('confirming');
    }
  });
  it('special needs are optional, up to 500 characters, and shown on the card', () => {
    const talk = filled();
    talk.chip((c) => c.kind === 'note');
    expect(talk.key).toBe('chat.ask.needs');
    talk.say('x'.repeat(501));
    expect(talk.key).toBe('chat.note.length');
    talk.say(NEEDS);
    expect(talk.state.phase).toMatchObject({ kind: 'confirming', slots: { note: NEEDS } });
    expect(talk.last.card?.lines.map((l) => l.key)).toContain('chat.recap.needs');
  });
  it('"urgent" alone answers the urgency question; in a sentence it is read as always', () => {
    const talk = new Talk(ctx()).send(here(SAFE));
    talk.slot('2').say('this is an emergency');
    expect(talk.key).toBe('chat.urgent.reply');
    expect(new Talk(ctx()).say('urgent').key).toBe('chat.urgent.reply');
  });
  it('a danger signal typed at any question gets the safety reply, and ends the request', () => {
    const talk = new Talk(ctx()).send(here(SAFE));
    talk.slot('2').slot('URGENT').say('he said he is going to kill her tonight');
    expect(talk.key).toBe('chat.safety.reply');
    expect(talk.state.phase.kind).toBe('idle');
  });
});

describe('sending', () => {
  const post = (api as unknown as { post: ReturnType<typeof vi.fn> }).post;
  beforeEach(() => { post.mockReset(); });

  it('Confirm sends one request with the answers, as the form does', async () => {
    const talk = filled();
    talk.chip((c) => c.kind === 'note').say(NEEDS).chip((c) => c.kind === 'confirm');
    expect(talk.run).toMatchObject({ intent: 'request_referral' });
    post.mockResolvedValue({});
    const done = await runAction('request_referral', talk.run!.slots, ctx());
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/v1/dv-referrals', { shelterId: 'd1', householdSize: 3, populationType: 'DV_SURVIVOR', urgency: 'URGENT', specialNeeds: NEEDS, callbackNumber: NUMBER });
    expect(done).toMatchObject({ type: 'executed', summary: { key: 'chat.result.referralSent' } });
    expect(JSON.stringify(done)).not.toContain(NUMBER);
  });
  it('"yes" confirms; nothing is sent by any other word', () => {
    expect(filled().say('yes').run?.intent).toBe('request_referral');
    for (const word of ['maybe', 'send it later', 'what']) expect(filled().say(word).run, word).toBeUndefined();
  });
  it('a refusal says the request was not sent and keeps nothing', () => {
    const talk = filled().chip((c) => c.kind === 'confirm').send({ type: 'failed', status: 409 });
    expect(talk.key).toBe('chat.referral.refused');
    expect(talk.state.phase.kind).toBe('idle');
    expect(everything(talk)).not.toContain(NUMBER);
  });
});

describe('the answers are kept nowhere once the request ends', () => {
  const withNeeds = () => { const talk = filled(); talk.chip((c) => c.kind === 'note').say(NEEDS); return talk; };
  const endings: Array<[string, (talk: Talk) => Talk]> = [
    ['sent', (talk) => talk.chip((c) => c.kind === 'confirm').send({ type: 'executed', intent: 'request_referral', summary: { key: 'chat.result.referralSent', values: { shelter: 'Harbor House' } } })],
    ['Cancel button', (talk) => talk.chip((c) => c.kind === 'cancel')],
    ['the word cancel', (talk) => talk.say('cancel')],
    ['another request typed', (talk) => talk.say('find beds for single adults')],
    ['another button', (talk) => talk.send({ type: 'chip', chip: { kind: 'intent', intent: 'my_holds', text: { key: 'chat.intent.my_holds' } } })],
    ['the panel opened again', (talk) => talk.send({ type: 'open' })],
    ['going offline', (talk) => talk.send({ type: 'context', patch: { online: false } })],
    ['DV access removed', (talk) => talk.send({ type: 'context', patch: { dvAccess: false } })],
    ['another user', (talk) => talk.send({ type: 'context', patch: { userId: 'u2' } })],
    ['a danger signal', (talk) => talk.say('he is going to kill her')],
  ];
  for (const [name, end] of endings) {
    it(`after: ${name}`, () => {
      const talk = withNeeds();
      expect(everything(talk)).toContain(NUMBER);
      end(talk);
      expect(talk.state.phase.kind === 'fillingSlot' || talk.state.phase.kind === 'confirming').toBe(false);
      const left = everything(talk);
      expect(left).not.toContain(NUMBER);
      expect(left).not.toContain(NEEDS);
      expect(left).not.toContain('"household"');
      expect(talk.state.messages.some((m) => m.sensitive)).toBe(false);
    });
  }
  it('ended half way, the answers given so far go too', () => {
    const talk = new Talk(ctx()).send(here(SAFE));
    talk.slot('4').slot('EMERGENCY').chip((c) => c.kind === 'cancel');
    expect(everything(talk)).not.toMatch(/"household"|EMERGENCY|chat\.ask\.(household|urgency|callback)/);
  });
  it('what was on screen before the request stays', () => {
    const talk = new Talk(ctx()).say('request a DV referral');
    const before = talk.state.messages.length;
    talk.send(here(SAFE)).slot('1').slot('STANDARD').say(NUMBER).chip((c) => c.kind === 'cancel');
    expect(talk.state.messages.slice(0, before).map((m) => m.id)).toEqual(Array.from({ length: before }, (_, i) => talk.state.messages[i].id));
    expect(talk.key).toBe('chat.cancelled');
  });
  it('only the send itself ever carries an answer: no metric or other effect does', () => {
    const talk = withNeeds().chip((c) => c.kind === 'confirm');
    const others = talk.effects.filter((e) => e.type !== 'execute');
    expect(JSON.stringify(others)).not.toContain(NUMBER);
    expect(JSON.stringify(others)).not.toContain(NEEDS);
    expect(others.every((e) => e.type === 'metric')).toBe(true);
  });
  it('what is typed in the turn that ends it goes too, while the reply to it stays', () => {
    const typed = 'he said he will kill her, she needs a ground-floor room';
    const talk = filled().chip((c) => c.kind === 'note').say(typed);
    expect(talk.state.phase.kind).toBe('idle');
    expect(everything(talk)).not.toContain('ground-floor');
    expect(everything(talk)).not.toContain(NUMBER);
    expect(talk.state.messages.length).toBeGreaterThan(0);
    expect(talk.last.from).toBe('bot');
    // a search typed in place of an answer still runs, and its sentence is not kept either
    const other = filled().say('find beds for a family of 4 in Wake');
    expect(everything(other)).not.toContain('family of 4');
    expect(other.run?.intent).toBe('search_beds');
  });
  it('starting again from an earlier button removes the first request\'s answers at once', () => {
    const talk = filled();
    talk.chip((c) => c.kind === 'note').say(NEEDS);
    talk.send(here(SAFE));
    expect(talk.state.phase).toMatchObject({ kind: 'fillingSlot', intent: 'request_referral', slot: 'household' });
    expect(everything(talk)).not.toContain(NUMBER);
    expect(everything(talk)).not.toContain(NEEDS);
  });
  it('a connection lost while sending does not bring the answers back', () => {
    const talk = filled().chip((c) => c.kind === 'confirm').send({ type: 'context', patch: { online: false } }).send({ type: 'failed' });
    expect(talk.state.phase.kind).toBe('idle');
    expect(talk.key).toBe('chat.referral.unsure');
    expect(everything(talk)).not.toContain(NUMBER);
    expect(everything(talk)).not.toContain('"household"');
  });
  it('a failed send keeps the card so Retry works, and still clears when it ends', () => {
    const talk = filled().chip((c) => c.kind === 'confirm').send({ type: 'failed', status: 500 });
    expect(talk.state.phase).toMatchObject({ kind: 'confirming', intent: 'request_referral', slots: { callback: NUMBER } });
    talk.chip((c) => c.kind === 'cancel');
    expect(everything(talk)).not.toContain(NUMBER);
  });
});
