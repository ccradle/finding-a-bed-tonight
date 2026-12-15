import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar, parseUtterance } from './parser';
import type { Lang } from './intents';

/**
 * Every example sentence the UI shows a user (contextual help `chat.example.*`
 * and the composer placeholder) MUST parse to the intent it illustrates. A help
 * entry that the grammar itself rejects is the one miss we can never excuse.
 */
const g = buildGrammar({ en, es, counties: ['Wake', 'Durham', 'Johnston'] });
const catalogues: Array<[Lang, Record<string, string>]> = [['en', en], ['es', es]];

describe('UI example sentences parse to their intent', () => {
  for (const [lang, messages] of catalogues) {
    for (const [key, sentence] of Object.entries(messages)) {
      const m = /^chat\.example\.([a-z_]+)$/.exec(key);
      if (!m) continue;
      it(`${lang} ${m[1]}: "${sentence}"`, () => {
        const p = parseUtterance(g, sentence, lang);
        expect(p, `"${sentence}" did not parse`).not.toBeNull();
        expect(p!.intent).toBe(m[1]);
      });
    }
    it(`${lang} composer placeholder example is a search`, () => {
      const text = messages['chat.composer.placeholder'].replace(/^[^:]*:\s*/, '');
      const p = parseUtterance(g, text, lang);
      expect(p?.intent, `"${text}"`).toBe('search_beds');
    });
  }
});
