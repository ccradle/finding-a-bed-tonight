/**
 * Turns what the dialogue did with one typed turn into an Outcome the corpus can compare.
 * Fixed replies are recognised by the `reply` mark the reducer puts on its message, never by wording.
 */
import type { DialogueState, Effect } from '../dialogue/types';
import type { Ask, Group, Need, Outcome } from './outcome';

const NEED_OF: Record<string, Need> = {
  petsAllowed: 'pets', wheelchairAccessible: 'wheelchair', acceptsFelonies: 'felonies',
  idNotRequired: 'noId', sobrietyNotRequired: 'noSobriety', referralNotRequired: 'noReferral',
};

interface Marked { reply?: string }
interface SearchSlots { population?: string; alsoPopulations?: string[]; county?: string; features?: string[]; unused?: string[]; howMany?: boolean; topicNote?: string }

export function observe(state: DialogueState, effects: readonly Effect[]): Outcome {
  const exec = effects.find((e): e is Extract<Effect, { type: 'execute' }> => e.type === 'execute');
  if (exec?.intent === 'search_beds') {
    const s = exec.slots as SearchSlots;
    return {
      k: 'search', group: s.population as Group | undefined, also: (s.alsoPopulations ?? []) as Group[], county: s.county ?? null,
      needs: (s.features ?? []).map((f) => NEED_OF[f]).filter(Boolean), unused: (s.unused ?? []).length > 0, total: !!s.howMany, topic: !!s.topicNote,
    };
  }
  const last = [...state.messages].reverse().find((m) => m.from === 'bot') as (Marked & { text: unknown }) | undefined;
  const mark = last?.reply;
  if (mark) {
    if (mark.startsWith('ask:')) return { k: 'ask', about: mark.slice(4) as Ask };
    switch (mark) {
      case 'location': return { k: 'location' };
      case 'safety': return { k: 'safety' };
      case 'urgent': return { k: 'urgent' };
      case 'topicStop': return { k: 'topic', stop: true };
      case 'topic': return { k: 'topic', stop: false };
      case 'info': return { k: 'info' };
      case 'follow': return { k: 'command', intent: 'FOLLOW' };
      case 'change': return { k: 'command', intent: 'CHANGE' };
      case 'open': return { k: 'command', intent: 'OPEN' };
    }
  }
  const metric = effects.find((e): e is Extract<Effect, { type: 'metric' }> => e.type === 'metric');
  if (metric && metric.outcome !== 'matched') return { k: 'miss' };
  const key = typeof last?.text === 'object' && last.text ? (last.text as { key?: string }).key ?? '' : '';
  if (key.startsWith('chat.small.')) return { k: 'info' };
  if (exec) return { k: 'command', intent: exec.intent };
  const ph = state.phase;
  if ('intent' in ph) return { k: 'command', intent: ph.intent };
  if (effects.some((e) => e.type === 'openForm') && metric) return { k: 'command', intent: metric.intent };
  if (metric && metric.intent !== 'none') return { k: 'command', intent: metric.intent };
  return { k: 'miss' };
}
