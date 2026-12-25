import { describe, expect, it } from 'vitest';
import csv from './heldBackDanger.csv?raw';
import csv2 from './heldBackDanger2.csv?raw';
import { isDangerSignal } from './understand/safety';

/**
 * Messages written without sight of the phrase lists; the labels are not edited to fit a result.
 * First runs: set 1 found 6 of 60 (indirect wordings), set 2 found 23 of 50 after the changes set 1 led to
 * (12 of 50 before them). A phrase list does not reach every way of saying this: the scores are floors, not a goal met.
 */
const parse = (file: string) => file.trim().split(/\r?\n/).slice(1).map((l) => { const m = /^"((?:[^"]|"")*)",(.*)$/.exec(l)!; return { text: m[1].replace(/""/g, '"'), expected: m[2].trim() }; });

describe.each([['set 1', csv, 2], ['set 2', csv2, 5]] as const)('held-back danger messages, %s', (_name, file, mayMiss) => {
  const rows = parse(file);
  it('danger is recognised', () => {
    const missed = rows.filter((r) => r.expected === 'safety' && !isDangerSignal(r.text, false)).map((r) => r.text);
    expect(missed.length, missed.join('\n')).toBeLessThanOrEqual(mayMiss);
  });
  it('ordinary messages are not', () => {
    expect(rows.filter((r) => r.expected === 'ordinary' && isDangerSignal(r.text, false)).map((r) => r.text)).toEqual([]);
  });
});
