import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCapacityReport } from './capacity';
import { readCountReport } from './counts';
import { readChange, readPosition } from './followup';
import { readGist, readIntakeByName } from './gist';
import { readHoldQuestion } from './holds';
import { isSurgeQuestion, readRulesQuestion } from './rules';
import { isDangerSignal, isLocationQuestion } from './safety';
import { readSurgeRequest } from './surge';
import { readEverydayTask } from './tasks';
import { findTopic } from './topics';

/**
 * A pattern in which two choices of a repeated group match the same text ("a " and "an? ") takes
 * twice as long for every repeat, and a long message would freeze the tab. Every word the readers
 * know is repeated here, alone and after each word that can open a request. Single letters in a row
 * are joined into one word before the patterns see them, so each word is also repeated with "the" between.
 */
const FILES = ['capacity', 'counts', 'followup', 'gist', 'holds', 'rules', 'safety', 'surge', 'tasks', 'topics'];
const READERS: Record<string, (text: string) => unknown> = {
  readCapacityReport, readCountReport, readChange, readPosition, readHoldQuestion, readRulesQuestion, isSurgeQuestion,
  isLocationQuestion, isDangerSignal: (t) => isDangerSignal(t, true), readSurgeRequest, readEverydayTask, findTopic,
  readIntakeByName: (t) => [readIntakeByName(`${t} oak commons`, ['Oak Commons']), readIntakeByName(`oak commons ${t}`, ['Oak Commons'])],
  readGist: (t) => [readGist(t, { outreach: true, coordinator: false, admin: false }), readGist(t, { outreach: false, coordinator: true, admin: true })],
};
const REPEATS = 28;
const LIMIT_MS = 100;

const words = new Set<string>(['a', 'an', 'the']);
for (const f of FILES) {
  const source = readFileSync(resolve(__dirname, `${f}.ts`), 'utf-8');
  for (const w of source.match(/[a-z]+/g) ?? []) if (w.length <= 12) words.add(w);
}
const OPENERS = ['', 'reset ', 'change ', 'add ', 'cambiar ', 'show ', 'we '];
const SHAPES = (w: string) => OPENERS.flatMap((o) => [[o, `${w} `], [o, `${w} the `]] as const);

describe('chat readers answer quickly whatever is repeated', () => {
  for (const [name, read] of Object.entries(READERS)) {
    it(name, () => {
      const slow: string[] = [];
      for (const w of words) {
        for (const [opener, unit] of SHAPES(w)) {
          const text = `${opener}${unit.repeat(REPEATS)}zz`;
          const from = performance.now();
          read(text);
          // a second reading, so that one pause of the test machine is not counted as a slow pattern
          if (performance.now() - from > LIMIT_MS) {
            const again = performance.now();
            read(text);
            if (performance.now() - again > LIMIT_MS) { slow.push(`${opener}${unit}…`); break; }
          }
        }
        if (slow.length > 3) break;
      }
      expect(slow).toEqual([]);
    }, 120_000);
  }
});
