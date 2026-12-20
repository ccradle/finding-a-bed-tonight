/**
 * Count arithmetic shared by the Confirm card and the action, so the card shows exactly what Confirm
 * would send. Held beds are never changed from chat: an open figure leaves them as they are.
 */
import type { CountChange } from '../parser/intents';
import type { Snapshot } from './types';

export interface CountResult { occupied: number; held: number; open: number; total: number }

/** Beds that can be open at most: the total less the held ones. */
export function openLimit(snap: Snapshot): number {
  return Math.max(0, snap.bedsTotal - snap.bedsOnHold);
}

/** Occupied beds the server accepts at most: held beds count against the total and the overflow beds. */
export function occupiedLimit(snap: Snapshot): number {
  return Math.max(0, Math.min(snap.bedsTotal, snap.bedsTotal + snap.overflowBeds - snap.bedsOnHold));
}

/**
 * Occupied beds after one change, between 0 and what fits beside the held beds. The card shows this
 * number, so a figure that was cut down is seen before Confirm (chat-command-interface, U3).
 */
export function applyCount(snap: Snapshot, change: CountChange): number {
  const target = 'delta' in change ? snap.bedsOccupied + change.delta : 'open' in change ? snap.bedsTotal - snap.bedsOnHold - change.open : change.occupied;
  return Math.max(0, Math.min(occupiedLimit(snap), target));
}

/** An open figure the shelter cannot have ("3 open" with 2 beds left after holds): refused, not cut down (D14). */
export function impossible(snap: Snapshot, change: CountChange): boolean {
  return 'open' in change && change.open > openLimit(snap);
}

/** The first open figure that cannot be, with its group's counts. */
export function problemIn(counts: readonly CountChange[], snapshots: Record<string, Snapshot>): { change: Extract<CountChange, { open: number }>; snap: Snapshot } | null {
  for (const c of counts) {
    const snap = snapshots[c.unit];
    if (snap && 'open' in c && impossible(snap, c)) return { change: c, snap };
  }
  return null;
}

/** Where each group ends after every change in order; null when a group is not listed at the shelter. */
export function resultOf(counts: readonly CountChange[], snapshots: Record<string, Snapshot>): Record<string, CountResult> | null {
  const out: Record<string, CountResult> = {};
  for (const c of counts) {
    const snap = snapshots[c.unit];
    if (!snap) return null;
    const occupied = applyCount(out[c.unit] ? { ...snap, bedsOccupied: out[c.unit].occupied } : snap, c);
    out[c.unit] = { occupied, held: snap.bedsOnHold, total: snap.bedsTotal, open: Math.max(0, snap.bedsTotal - snap.bedsOnHold - occupied) };
  }
  return out;
}
