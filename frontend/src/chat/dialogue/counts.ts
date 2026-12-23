/**
 * Count arithmetic shared by the Confirm card and the action, so the card shows exactly what Confirm
 * would send. Held beds are never changed from chat: an open figure leaves them as they are.
 */
import type { CountChange } from '../parser/intents';
import type { Snapshot } from './types';

export interface CountResult { occupied: number; held: number; open: number; total: number; overflow: number }

type OpenChange = Extract<CountChange, { open: number }>;
type CapacityChange = Extract<CountChange, { total: number } | { totalDelta: number } | { overflow: number }>;

/** A change to total or temporary beds, not to who is in them (chat-capacity-and-surge D1). */
export function isCapacity(change: CountChange): change is CapacityChange {
  return 'total' in change || 'totalDelta' in change || 'overflow' in change;
}

/** Beds that can be open at most: the total less the held ones. */
export function openLimit(snap: Snapshot): number {
  return Math.max(0, snap.bedsTotal - snap.bedsOnHold);
}

/** Occupied beds the server accepts at most: held beds count against the total and the overflow beds. */
export function occupiedLimit(snap: Snapshot): number {
  return Math.max(0, Math.min(snap.bedsTotal, snap.bedsTotal + snap.overflowBeds - snap.bedsOnHold));
}

/** Total beds the server accepts at least: every occupied bed, and the held ones that temporary beds do not cover. */
export function totalFloor(snap: Snapshot): number {
  return Math.max(snap.bedsOccupied, snap.bedsOccupied + snap.bedsOnHold - snap.overflowBeds, 0);
}

/** Temporary beds the server accepts at least: what occupied and held beds need beyond the total. */
export function overflowFloor(snap: Snapshot): number {
  return Math.max(0, snap.bedsOccupied + snap.bedsOnHold - snap.bedsTotal);
}

/**
 * Occupied beds after one change, between 0 and what fits beside the held beds. The card shows this
 * number, so a figure that was cut down is seen before Confirm (chat-command-interface, U3).
 * A capacity change leaves occupied beds as they are.
 */
export function applyCount(snap: Snapshot, change: CountChange): number {
  if (isCapacity(change) || 'same' in change || 'accepting' in change) return snap.bedsOccupied;
  const target = 'delta' in change ? snap.bedsOccupied + change.delta : 'open' in change ? snap.bedsTotal - snap.bedsOnHold - change.open : change.occupied;
  return Math.max(0, Math.min(occupiedLimit(snap), target));
}

/** The counts after one change. Only the field the change names is touched. */
export function applyChange(snap: Snapshot, change: CountChange): Snapshot {
  if ('total' in change) return { ...snap, bedsTotal: change.total };
  if ('totalDelta' in change) return { ...snap, bedsTotal: snap.bedsTotal + change.totalDelta };
  if ('overflow' in change) return { ...snap, overflowBeds: change.overflow };
  if ('accepting' in change) return { ...snap, acceptingNewGuests: change.accepting };
  return { ...snap, bedsOccupied: applyCount(snap, change) };
}

/** An open figure the shelter cannot have ("3 open" with 2 beds left after holds): refused, not cut down (D14). */
export function impossible(snap: Snapshot, change: CountChange): boolean {
  return 'open' in change && change.open > openLimit(snap);
}

export type Problem =
  | { kind: 'open'; change: OpenChange; snap: Snapshot }
  /** fewer total beds than are in use; `min` is the lowest total the counts allow */
  | { kind: 'totalLow'; change: CapacityChange; snap: Snapshot; min: number; target: number }
  | { kind: 'overflowLow'; change: CapacityChange; snap: Snapshot; min: number };

/** The first change that cannot be, with its group's counts. Never cut down to fit: it is refused (D4). */
export function problemIn(counts: readonly CountChange[], snapshots: Record<string, Snapshot>): Problem | null {
  for (const c of counts) {
    const snap = snapshots[c.unit];
    if (!snap) continue;
    if ('open' in c && impossible(snap, c)) return { kind: 'open', change: c, snap };
    if ('total' in c || 'totalDelta' in c) {
      const target = applyChange(snap, c).bedsTotal;
      if (target < totalFloor(snap)) return { kind: 'totalLow', change: c, snap, min: totalFloor(snap), target };
    }
    if ('overflow' in c && c.overflow < overflowFloor(snap)) return { kind: 'overflowLow', change: c, snap, min: overflowFloor(snap) };
  }
  return null;
}

/** Where each group ends after every change in order; null when a group is not listed at the shelter. */
export function resultOf(counts: readonly CountChange[], snapshots: Record<string, Snapshot>): Record<string, CountResult> | null {
  const now: Record<string, Snapshot> = {};
  for (const c of counts) {
    const snap = now[c.unit] ?? snapshots[c.unit];
    if (!snap) return null;
    now[c.unit] = applyChange(snap, c);
  }
  return Object.fromEntries(Object.entries(now).map(([unit, s]) => [unit, {
    occupied: s.bedsOccupied, held: s.bedsOnHold, total: s.bedsTotal, overflow: s.overflowBeds, open: Math.max(0, s.bedsTotal - s.bedsOnHold - s.bedsOccupied),
  }]));
}
