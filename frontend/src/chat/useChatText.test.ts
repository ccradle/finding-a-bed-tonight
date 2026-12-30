import { describe, expect, it } from 'vitest';
import { createIntl } from 'react-intl';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { LOOKED_UP_VALUES, renderChatText } from './useChatText';
import { buildGrammar } from './parser/parser';
import { initialState, reduce } from './dialogue/reducer';
import type { Context, DialogueState, Event, ShelterOption, Text } from './dialogue/types';

const intl = createIntl({ locale: 'en', messages: en as Record<string, string> });
const say = (t: Text | string) => renderChatText(intl, t);
const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
const CTX = {
  roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [], myHolds: [], myShelters: [], snapshots: {},
  counties: ['Wake'], populations: ['SINGLE_ADULT', 'FAMILY_WITH_CHILDREN', 'WOMEN_ONLY', 'VETERAN', 'DV_SURVIVOR'],
} as Context;

describe('chat text: codes are put into words', () => {
  it('a population code becomes its label', () => {
    expect(say({ key: 'chat.recap.for', values: { population: 'VETERAN' } })).toContain(en['chat.population.VETERAN']);
    expect(say({ key: 'chat.recap.for', values: { population: 'chat.population.VETERAN' } })).toContain(en['chat.population.VETERAN']);
  });

  it('urgency and period keys become their labels', () => {
    const urgency = Object.keys(en).find((k) => k.startsWith('chat.urgency.'))!;
    const period = Object.keys(en).find((k) => k.startsWith('chat.period.'))!;
    expect(say({ key: 'chat.recap.urgency', values: { urgency } })).toContain((en as Record<string, string>)[urgency]);
    expect(say({ key: 'chat.result.demand', values: { zero: 1, total: 2, period } })).toContain((en as Record<string, string>)[period]);
  });

  it('an unknown code is shown as given, not as an error', () => {
    expect(say({ key: 'chat.recap.for', values: { population: 'NOT_A_GROUP' } })).toContain('NOT_A_GROUP');
  });
});

describe('chat text: names are shown as they were entered (#325)', () => {
  // names an admin could give a shelter or a county: a population code, and message keys
  const NAMES = ['VETERAN', 'SINGLE_ADULT', 'chat.title', 'chat.population.VETERAN', 'chat.urgency.URGENT', 'chat.send'];

  it.each(NAMES)('a shelter named %s', (name) => {
    expect(say({ key: 'chat.result.hold', values: { shelter: name } })).toContain(name);
    expect(say({ key: 'chat.recap.hold', values: { shelter: name } })).toContain(name);
    expect(say({ key: 'chat.literal', values: { text: name } })).toBe(name);
  });

  it.each(NAMES)('a county named %s', (name) => {
    expect(say({ key: 'chat.literal', values: { text: name } })).toBe(name);
  });

  it('a shelter named VETERAN beside a real population code in one line', () => {
    const line = say({ key: 'chat.hold.refused', values: { shelter: 'VETERAN', population: 'chat.population.SINGLE_ADULT' } });
    expect(line).toContain('VETERAN');
    expect(line).toContain(en['chat.population.SINGLE_ADULT']);
    expect(line).not.toContain(en['chat.population.VETERAN']);
  });

  it('through the dialogue: a hold at a shelter named VETERAN, then one named like a message key', () => {
    for (const name of ['VETERAN', 'chat.title']) {
      const shelter: ShelterOption = { id: 's1', name, dvShelter: false, open: { SINGLE_ADULT: 4 } };
      let state: DialogueState = reduce(initialState(CTX), { type: 'open' }, { grammar: g }).state;
      const send = (e: Event) => { state = reduce(state, e, { grammar: g }).state; };
      send({ type: 'executed', intent: 'search_beds', summary: { key: 'chat.result.search', values: { n: 1 } },
        results: [{ shelterId: 's1', shelterName: name, dvShelter: false, groups: [{ populationType: 'SINGLE_ADULT', open: 4, temporary: 0 }] }], patch: { lastResults: [shelter] } });
      send({ type: 'utterance', text: 'hold number 1' });
      expect(state.phase.kind).toBe('confirming');
      const card = state.messages.filter((m) => m.card).pop()!.card!;
      const lines = card.lines.map(say);
      // the shelter line shows the name as entered; the group line shows the group in words
      expect(lines[0]).toBe(intl.formatMessage({ id: 'chat.recap.hold' }, { shelter: name }));
      expect(lines[0]).toContain(name);
      expect(lines.join(' | ')).toContain(en['chat.population.SINGLE_ADULT']);
      if (name === 'VETERAN') expect(lines.join(' | ')).not.toContain(en['chat.population.VETERAN']);
      if (name === 'chat.title') expect(lines.join(' | ')).not.toContain(en['chat.title']);
    }
  });
});

describe('chat text: the looked-up placeholders match the messages', () => {
  const catalogues: Array<[string, Record<string, string>]> = [['en', en as Record<string, string>], ['es', es as Record<string, string>]];

  it.each(catalogues)('%s: every prefix has messages', (_name, messages) => {
    for (const prefix of Object.values(LOOKED_UP_VALUES)) {
      expect(Object.keys(messages).some((k) => k.startsWith(prefix))).toBe(true);
    }
  });

  it.each(catalogues)('%s: every code under a looked-up prefix is put into words', (_name, messages) => {
    const local = createIntl({ locale: 'en', messages });
    for (const [ph, prefix] of Object.entries(LOOKED_UP_VALUES)) {
      for (const id of Object.keys(messages).filter((k) => k.startsWith(prefix))) {
        expect(renderChatText(local, { key: 'chat.literal', values: { text: 'x', [ph]: id } })).toBe('x');
        expect(local.messages[id]).toBeTruthy();
      }
    }
  });
});
