import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar } from '../parser/parser';
import { CATALOGUE } from '../parser/catalogue';
import { expandTemplate } from '../parser/corpus';
import { initialState, reduce } from '../dialogue/reducer';
import type { Context, Effect } from '../dialogue/types';
import { readHoldQuestion } from './holds';

/** chat-natural-questions D15, task 5a.6. */
describe('questions about holds', () => {
  it.each([
    ['extend my hold', 'extend'], ['can you extend the hold', 'extend'], ['can you hold a bed for 3 hours', 'extend'], ["can you keep it another hour, we're stuck in traffic", 'extend'],
    ['hold it a little longer', 'extend'], ['I need more time on my hold', 'extend'], ['can the reservation be renewed', 'extend'],
    ['¿pueden extender la reserva?', 'extend'], ['guarden la cama otra hora por favor', 'extend'], ['necesito más tiempo con la reserva', 'extend'],
    ['how long do I have on my hold', 'mine'], ['when does my hold expire', 'mine'], ['how much time is left on my hold', 'mine'],
    ['¿cuánto tiempo me guardan la cama?', 'mine'], ['¿cuándo vence mi reserva?', 'mine'], ['¿cuánto tiempo le queda a mi reserva?', 'mine'],
    ['how long does a hold last', 'length'], ['what happens when the hold expires', 'length'], ['how do holds work', 'length'],
    ['¿cuánto dura una reserva?', 'length'], ['¿qué pasa cuando vence la reserva?', 'length'],
    ['what holds do I have at my shelter', 'shelter'], ['show me the holds at our shelter', 'shelter'], ['who is holding beds here', 'shelter'], ['reservas en mi refugio', 'shelter'],
  ])('%s', (text, kind) => {
    expect(readHoldQuestion(text)).toBe(kind);
  });

  it('commands and searches are not hold questions', () => {
    for (const text of ['hold a bed', 'hold a bed at Oak Commons for a woman', 'release my hold', 'my holds', 'show my holds', 'hold number 2', 'cancel my hold at Oak Commons',
      'reserva una cama', 'libera mi reserva', 'mis reservas', 'any beds for a man tonight', 'how long can I stay in a shelter program', 'how many beds are open', 'beds for a family for 3 nights']) {
      expect(readHoldQuestion(text), text).toBeNull();
    }
  });

  it('no sample of any template is read as a hold question', () => {
    const g = buildGrammar({ en, es, counties: ['Wake'] });
    const wrong: string[] = [];
    for (const def of CATALOGUE) for (const s of expandTemplate(g, def, 150, 11)) if (readHoldQuestion(s.sentence)) wrong.push(`${def.intent}: ${s.sentence}`);
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 30_000); // a sweep over every template: seconds of CPU, more on a busy runner
});

describe('what the dialogue does with them', () => {
  const g = buildGrammar({ en: en as Record<string, string>, es: es as Record<string, string>, counties: ['Wake'] });
  const ctx = (patch: Partial<Context> = {}): Context => ({
    roles: ['OUTREACH_WORKER'], dvAccess: false, locale: 'en', online: true, lastResults: [{ id: 's1', name: 'Oak Commons', dvShelter: false, open: { SINGLE_ADULT: 2 } }],
    myHolds: [], myShelters: [], snapshots: {}, counties: ['Wake'], populations: ['SINGLE_ADULT'], ...patch,
  } as Context);
  const say = (c: Context, ...lines: string[]) => {
    let state = reduce(initialState(c), { type: 'open' }, { grammar: g }).state;
    let effects: Effect[] = [];
    for (const text of lines) { const r = reduce(state, { type: 'utterance', text }, { grammar: g }); state = r.state; effects = r.effects; }
    return { state, effects, last: state.messages[state.messages.length - 1] };
  };

  it('"extend" and "how long does a hold last" get fixed text, state no length, and start nothing', () => {
    for (const text of ['extend my hold', 'can you hold a bed for 3 hours', 'how long does a hold last', 'what happens when the hold expires']) {
      const { last, effects, state } = say(ctx(), text);
      expect(last.reply, text).toBe('info');
      expect(effects, text).toEqual([{ type: 'metric', intent: 'help', outcome: 'matched' }]);
      expect(state.phase.kind, text).toBe('idle');
    }
    for (const key of ['chat.holdInfo.extend', 'chat.holdInfo.length']) {
      expect((en as Record<string, string>)[key]).not.toMatch(/\d/);
      expect((es as Record<string, string>)[key]).not.toMatch(/\d/);
    }
  });

  it('asked at a Confirm card, the card and its buttons stay', () => {
    const { last, state } = say(ctx(), 'hold number 1', 'can you hold it for 3 hours');
    expect(state.phase.kind).toBe('confirming');
    expect(last.card).toBeDefined();
    expect(last.chips!.some((c) => c.kind === 'confirm')).toBe(true);
  });

  it("the user's own hold: the holds list, which shows when each ends", () => {
    const { effects } = say(ctx(), 'how long do I have on my hold');
    expect(effects).toEqual([{ type: 'metric', intent: 'my_holds', outcome: 'matched' }, { type: 'execute', intent: 'my_holds', slots: {} }]);
  });

  it('holds at "my shelter": a page by role, and never a request for a shelter\'s holds', () => {
    const coord = say(ctx({ roles: ['COORDINATOR'], myShelters: [{ id: 's9', name: 'Harvest House' }] }), 'what holds do I have at my shelter');
    expect(coord.effects).toEqual([{ type: 'metric', intent: 'open_form', outcome: 'matched' }, { type: 'openForm', url: '/coordinator' }]);
    expect(coord.last.reply).toBe('open');
    const admin = say(ctx({ roles: ['COC_ADMIN'] }), 'what holds do I have at my shelter');
    expect(admin.effects).toContainEqual({ type: 'openForm', url: '/bed-maintenance' });
    const outreach = say(ctx(), 'what holds do I have at my shelter');
    expect(outreach.effects).toContainEqual({ type: 'execute', intent: 'my_holds', slots: {} });
    for (const r of [coord, admin, outreach]) for (const e of r.effects) if (e.type === 'execute') expect(e.intent).toBe('my_holds');
  });

  it('"unmet demand yesterday" asks for yesterday only', () => {
    const { effects } = say(ctx({ roles: ['COC_ADMIN'] }), 'unmet demand yesterday');
    const run = effects.find((e) => e.type === 'execute');
    expect(run).toMatchObject({ intent: 'unmet_demand', slots: { period: { key: 'yesterday' } } });
    const p = (run as { slots: { period: { from: string; to: string } } }).slots.period;
    expect(p.from).toBe(p.to);
  });
});
