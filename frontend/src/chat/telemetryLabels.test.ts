import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INTENTS, type IntentName } from './parser/intents';
import { toTurnReport } from './telemetry';

/**
 * The server accepts a fixed list of intent names for the chat counter and answers 400 to any other,
 * which the chat swallows: a new intent missing from that list would simply never be counted.
 * This reads the server's list from its source, so adding an intent on one side only fails here.
 */
describe('chat counter labels', () => {
  const java = readFileSync(resolve(__dirname, '../../../backend/src/main/java/org/fabt/chat/api/ChatMetricsController.java'), 'utf8');
  const accepted = new Set((/INTENT_PATTERN = "([^"]+)"/.exec(java)?.[1] ?? '').split('|'));

  it('the server list was found', () => {
    expect(accepted.has('search_beds')).toBe(true);
    expect(accepted.has('none')).toBe(true);
  });
  it('every chat intent is reported under a name the server accepts', () => {
    for (const intent of Object.keys(INTENTS) as IntentName[]) {
      for (const outcome of ['matched', 'partial', 'miss', 'fallback'] as const) {
        expect(accepted.has(toTurnReport({ type: 'metric', intent, outcome }).intent), intent).toBe(true);
      }
    }
    expect(accepted.has(toTurnReport({ type: 'metric', intent: 'none', outcome: 'miss' }).intent)).toBe(true);
  });
});
