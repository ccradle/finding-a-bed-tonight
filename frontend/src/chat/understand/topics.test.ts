import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { initialState, reduce } from '../dialogue/reducer';
import type { Chip, Context, DialogueState, Message, ShelterOption } from '../dialogue/types';
import { findTopic } from './topics';

/** chat-natural-questions D16, tasks 3.9 to 3.11. */
const g = buildGrammar({ en, es, counties: ['Wake', 'Durham'] });
const OPEN: ShelterOption = { id: 's1', name: 'Downtown Station', dvShelter: false, open: { SINGLE_ADULT: 4 } };
const base: Context = {
  userId: 'u1', roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake', 'Durham'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN'],
};
const start = (ctx: Partial<Context> = {}): DialogueState => reduce(initialState({ ...base, ...ctx }), { type: 'open' }, { grammar: g }).state;
function say(state: DialogueState, text: string) {
  const r = reduce(state, { type: 'utterance', text }, { grammar: g });
  return { state: r.state, effects: r.effects, bot: [...r.state.messages].reverse().find((m) => m.from === 'bot') as Message };
}
const HELP = [{ type: 'metric', intent: 'help', outcome: 'matched' }];
const key = (m: Message) => (m.text as { key: string }).key;

describe('topic table', () => {
  it.each([
    ["he's on the registry, who will take him", 'registry'], ['sex offender', 'registry'], ['beds for a registered sex offender in Wake', 'registry'], ['es un delincuente sexual, ¿quién lo recibe?', 'registry'],
    ["she can't bathe or dress on her own, where can she go", 'selfCare'], ['he needs help using the toilet', 'selfCare'], ['no puede bañarse sola', 'selfCare'],
    ['will the shelter accept oxygen', 'medical'], ['does it take oxygen', 'medical'], ['he is on dialysis and needs a bed', 'medical'], ['usa oxígeno, ¿hay camas?', 'medical'],
    ['is he on the ban list and does it expire', 'banned'], ['she was banned from the last shelter', 'banned'], ['está vetado del refugio', 'banned'],
    ['¿piden papeles? tiene miedo de la migra', 'immigration'], ['he is undocumented, will they take him', 'immigration'], ['do they ask for papers', 'immigration'], ['she is scared of ICE', 'immigration'],
  ])('decides whether a shelter takes the person: %s', (text, topic) => {
    expect(findTopic(text)).toEqual({ kind: 'stop', topic });
  });

  it.each([
    ["my client can't climb to a top bunk, what's open", 'bunk'], ['needs a ground floor bed', 'bunk'], ['¿Se proporcionarán comidas/alimentos?', 'meals'], ['do they serve breakfast', 'meals'],
    ['can night shift workers sleep there in the day', 'daytime'], ['is there storage for his things', 'storage'], ['is there a waiting list', 'waitlist'],
    ["Is there a bed reservation list we can access to check client's spot on the list", 'waitlist'], ['how many people did we turn away and why', 'turnAway'], ['is this a safe shelter to stay in?', 'quality'],
    ['do they have bed bugs', 'quality'], ['where can I get food stamps', 'otherService'], ['food pantry', 'meals'],
  ])('holds nothing on it: %s', (text, topic) => {
    expect(findTopic(text)).toMatchObject({ kind: 'plain', topic, only: false });
  });

  it('"can X help me" is about another service whatever X is, and "can you help me" is not', () => {
    for (const name of ['Entry Point', 'Zebra Lodge', 'Safe Haven', 'the Salvation Army']) {
      expect(findTopic(`I need to go to an emergency shelter in Durham. Can ${name} help me?`)).toEqual({ kind: 'plain', topic: 'otherService', only: true });
    }
    for (const text of ['can you help me find a bed', 'can anyone help me', 'could you help us', 'puede ayudarme a encontrar una cama']) expect(findTopic(text), text).toBeNull();
  });

  it.each(["It's cold and I need help. Who do I call?", "it's an emergency, who do I call", 'es una emergencia', '¿a quién llamo?'])('urgent help: %s', (text) => {
    expect(findTopic(text)).toEqual({ kind: 'urgent' });
  });

  it.each([
    'emergency shelter for women in Pitt', 'find beds for a family', 'beds for a man with a dog', 'wheelchair accessible beds', 'single male, no id', 'he has been drinking, who will take him',
    'ice storm tonight, any beds', 'shelters that accept felonies', 'we are full', 'hold the first one', 'she needs somewhere safe', 'how many people were turned away last month',
    'refugio de emergencia para una familia', 'no tengo identificación', 'a clean bed for a veteran', 'what papers should he bring', 'mom with 2 kids needs somewhere tonight',
  ])('not a topic: %s', (text) => {
    expect(findTopic(text)).toBeNull();
  });

  it('every topic has fixed words in both languages, and none calls a stored fact "not recorded"', () => {
    const keys = Object.keys(en).filter((k) => k.startsWith('chat.topic.') || k === 'chat.urgent.reply');
    expect(keys.length).toBe(14);
    for (const k of keys) {
      expect((es as Record<string, string>)[k], k).toBeTruthy();
      for (const m of [en, es] as Array<Record<string, string>>) expect(m[k], k).not.toMatch(/\{/);
    }
    // stored on the shelter record or form (ShelterConstraints, eligibility criteria): never "not recorded"
    const notRecorded = keys.filter((k) => /not recorded|no se registra/i.test((en as Record<string, string>)[k] + (es as Record<string, string>)[k])).map((k) => k.replace('chat.topic.', ''));
    expect(notRecorded.sort()).toEqual(['bunk', 'daytime', 'meals', 'storage']);
    expect(en['chat.urgent.reply']).toMatch(/911.*211/);
    expect(en['chat.urgent.reply']).not.toMatch(/799|hotline/i);
  });
});

describe('topic replies in the dialogue', () => {
  it('a deciding fact stops the search: only the help counter is sent, and nothing typed is echoed', () => {
    const r = say(start(), "he's on the registry, who will take him in Wake");
    expect(r.bot.reply).toBe('topicStop');
    expect(key(r.bot)).toBe('chat.topic.stop.registry');
    expect(r.effects).toEqual(HELP);
    expect((r.bot.text as { values?: unknown }).values).toBeUndefined();
    expect(en['chat.topic.stop.registry']).toMatch(/Ask the shelter before sending anyone/);
    expect(en['chat.topic.stop.registry']).toMatch(/offenses they exclude/);
  });

  it('"Search anyway" runs the search that the sentence asked for', () => {
    const r = say(start(), 'find beds for a veteran in Wake, he is on the registry');
    const anyway = r.bot.chips?.find((c) => c.kind === 'searchAnyway') as Extract<Chip, { kind: 'searchAnyway' }>;
    expect(anyway).toBeTruthy();
    const next = reduce(r.state, { type: 'chip', chip: anyway }, { grammar: g });
    expect(next.effects).toContainEqual({ type: 'execute', intent: 'search_beds', slots: anyway.slots });
  });

  it('immigration: no promise, and no safety reply', () => {
    const r = say(start({ locale: 'es' }), '¿piden papeles? tiene miedo de la migra');
    expect(r.bot.reply).toBe('topicStop');
    expect(es['chat.topic.stop.immigration']).toMatch(/No puedo prometer/);
    expect(en['chat.topic.stop.immigration']).toMatch(/cannot promise/);
  });

  it('the reply about another service is the same for a real name and a made-up one', () => {
    const seen = (name: string) => { const r = say(start(), `I need a shelter in Durham. Can ${name} help me?`); return JSON.stringify([r.bot.text, r.bot.chips, r.effects, r.state.phase]); };
    expect(seen('Entry Point')).toBe(seen('Zebra Lodge'));
    expect(say(start(), 'I need a shelter in Durham. Can Entry Point help me?').effects).toEqual(HELP);
  });

  it('quality gets no rating, no safety reply and no search; urgent help has no DV hotline', () => {
    const q = say(start(), 'is this a safe shelter to stay in?');
    expect(q.bot.reply).toBe('topic');
    expect(q.effects).toEqual(HELP);
    const u = say(start(), "It's cold and I need help. Who do I call?");
    expect(u.bot.reply).toBe('urgent');
    expect(u.effects).toEqual(HELP);
  });

  it('an open Confirm card stays, with its buttons, and nothing is sent', () => {
    const card = say(start({ lastResults: [OPEN] }), 'hold number 1');
    expect(card.state.phase.kind).toBe('confirming');
    const r = say(card.state, 'does it take oxygen');
    expect(r.bot.reply).toBe('topicStop');
    expect(r.state.phase).toEqual(card.state.phase);
    expect(r.bot.card).toEqual(card.bot.card);
    expect(r.bot.chips).toEqual(card.bot.chips);
    expect(r.effects).toEqual(HELP);
  });

  it('a danger signal and a location question are answered before a topic', () => {
    expect(say(start(), 'she is fleeing her husband and is undocumented').bot.reply).toBe('safety');
    expect(say(start(), 'where is the shelter that takes oxygen').bot.reply).toBe('location');
  });
});
