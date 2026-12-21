/**
 * Turn telemetry (design D8, task 5.3). Reports `{intent, outcome}` and nothing
 * else: no utterance text, no slot values, no identifiers. Fire-and-forget; a
 * failure (offline, 403 on the demo, rate-limited) is swallowed so it can never
 * surface in the dialogue. Mirrors notificationDeepLinkMetrics.reportDeepLinkClick.
 */
import { api } from '../services/api';
import type { Effect } from './dialogue/types';

export const CHAT_METRICS_PATH = '/api/v1/metrics/chat-turn';

export type TurnReport = { intent: string; outcome: 'matched' | 'partial' | 'miss' | 'fallback' };

export function toTurnReport(effect: Extract<Effect, { type: 'metric' }>): TurnReport {
  // the server pre-registers a fixed list of labels; opening a page is already one of them
  return { intent: effect.intent === 'bed_maintenance' ? 'open_form' : effect.intent, outcome: effect.outcome };
}

export async function reportTurn(report: TurnReport): Promise<void> {
  try {
    await api.post<void>(CHAT_METRICS_PATH, { intent: report.intent, outcome: report.outcome });
  } catch {
    // never let telemetry affect the conversation
  }
}
