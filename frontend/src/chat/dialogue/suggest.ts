/**
 * Nearest intents for a miss (fallback spec: "Miss replies suggest nearest
 * intents"). Pure word overlap between the utterance and each template's literal
 * words, computed on the device. The utterance never leaves the browser.
 */
import { CATALOGUE } from '../parser/catalogue';
import type { IntentName } from '../parser/intents';
import { fold } from '../parser/text';

const literalWords = (template: string): Set<string> =>
  new Set(fold(template.replace(/\{[^}]*\}/g, ' ').replace(/[()[\]|]/g, ' ')).split(' ').filter((w) => w.length > 2));

const INTENT_WORDS: Map<IntentName, Set<string>> = (() => {
  const m = new Map<IntentName, Set<string>>();
  for (const def of CATALOGUE) {
    const set = m.get(def.intent) ?? new Set<string>();
    for (const w of literalWords(def.template)) set.add(w);
    m.set(def.intent, set);
  }
  return m;
})();

/** Up to `n` intents (from `allowed`) sharing at least one word with the utterance, best first. */
export function nearestIntents(utterance: string, allowed: readonly IntentName[], n = 2): IntentName[] {
  const words = new Set(fold(utterance).split(' ').filter((w) => w.length > 2));
  const scored = allowed
    .filter((i) => i !== 'help' && i !== 'cancel' && i !== 'open_form')
    .map((intent) => {
      const vocab = INTENT_WORDS.get(intent) ?? new Set<string>();
      let hits = 0;
      for (const w of words) if (vocab.has(w)) hits++;
      return { intent, hits };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.hits - a.hits);
  return scored.slice(0, n).map((s) => s.intent);
}
