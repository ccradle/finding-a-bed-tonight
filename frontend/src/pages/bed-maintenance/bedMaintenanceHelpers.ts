/**
 * Pure helpers for the Bed Maintenance view (OpenSpec `bed-maintenance`, #101).
 * Kept free of React so they can be unit-tested directly.
 */
import { ApiError } from '../../services/api';

export type HoldState = 'ACTIVE' | 'OVERDUE';
export type PairState = 'CONSISTENT' | 'UNBACKED';

export interface HoldView {
  reservationId: string;
  shelterId: string;
  shelterName: string | null;
  populationType: string;
  createdByUserId: string | null;
  createdByDisplayName: string | null;
  createdAt: string;
  expiresAt: string;
  ageSeconds: number;
  source: 'manual' | 'navigator' | 'api';
  state: HoldState;
}

export interface PairView {
  shelterId: string;
  shelterName: string | null;
  populationType: string;
  bedsOnHold: number;
  heldCount: number;
  snapshotTs: string | null;
  updatedBy: string | null;
  state: PairState;
}

export interface BedHoldsResponse {
  generatedAt: string;
  holds: HoldView[];
  pairs: PairView[];
}

export interface ReleaseAllResponse {
  released: number;
  failed: { reservationId: string; error: string }[];
}

export const REASON_MAX = 500;

export function stateLabelId(state: HoldState | PairState): string {
  switch (state) {
    case 'ACTIVE': return 'bedMaintenance.state.active';
    case 'OVERDUE': return 'bedMaintenance.state.overdue';
    case 'CONSISTENT': return 'bedMaintenance.state.consistent';
    case 'UNBACKED': return 'bedMaintenance.state.unbacked';
  }
}

/** Hint shown next to transient states; null for steady states. */
export function stateHintId(state: HoldState | PairState): string | null {
  if (state === 'OVERDUE') return 'bedMaintenance.state.overdue.hint';
  if (state === 'UNBACKED') return 'bedMaintenance.state.unbacked.hint';
  return null;
}

export function sourceLabelId(source: HoldView['source']): string {
  return `bedMaintenance.source.${source}`;
}

/** Reason is required, trimmed, and capped at REASON_MAX characters. */
export function isReasonValid(reason: string): boolean {
  const t = reason.trim();
  return t.length >= 1 && t.length <= REASON_MAX;
}

/**
 * Group live holds by shelter+population so "Release all" can show the count it
 * would act on. Preserves first-seen order (holds arrive oldest first).
 */
export function groupHoldsByPair(holds: HoldView[]): Map<string, HoldView[]> {
  const out = new Map<string, HoldView[]>();
  for (const h of holds) {
    const key = pairKey(h.shelterId, h.populationType);
    const list = out.get(key);
    if (list) list.push(h); else out.set(key, [h]);
  }
  return out;
}

export function pairKey(shelterId: string, populationType: string): string {
  return `${shelterId}|${populationType}`;
}

export type ReleaseOutcome = 'ok' | 'conflict' | 'demo_blocked' | 'failed';

/** Map a release call's error into the message the page shows. */
export function classifyReleaseError(err: unknown): ReleaseOutcome {
  if (err instanceof ApiError) {
    if (err.status === 409) return 'conflict';
    if (err.status === 403 && /demo/i.test(String(err.message))) return 'demo_blocked';
  }
  return 'failed';
}

export type HoldSortKey = 'oldest' | 'shelter' | 'population';

/** Stable sort for the holds table (design D4). 'oldest' = createdAt ascending (the server order). */
export function sortHolds(holds: HoldView[], key: HoldSortKey): HoldView[] {
  const out = [...holds];
  const byCreated = (a: HoldView, b: HoldView) => a.createdAt.localeCompare(b.createdAt);
  switch (key) {
    case 'shelter':
      out.sort((a, b) => (a.shelterName ?? '').localeCompare(b.shelterName ?? '') || byCreated(a, b));
      break;
    case 'population':
      out.sort((a, b) => a.populationType.localeCompare(b.populationType) || byCreated(a, b));
      break;
    default:
      out.sort(byCreated);
  }
  return out;
}
