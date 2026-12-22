/**
 * "Counts are still right" (shelter-facts-in-answers, design D3).
 *
 * A coordinator confirms that the counts on screen are unchanged, so the
 * report time moves to now without retyping anything. The counts are read
 * again first: if they differ from the screen, nothing is sent and the caller
 * shows the new numbers. It is never queued for later, because "still right"
 * said hours ago is not a report.
 */

export interface CountRow {
  populationType: string;
  bedsTotal: number;
  bedsOccupied: number;
  bedsOnHold: number;
  overflowBeds: number;
}

/** A row as the server returned it just now, with its intake setting. */
export interface ServerCountRow extends CountRow {
  acceptingNewGuests: boolean;
}

export type ConfirmOutcome =
  | { kind: 'offline' }
  | { kind: 'readFailed' }
  | { kind: 'changed'; fresh: ServerCountRow[] }
  | { kind: 'done'; confirmed: string[]; failed: string[] };

export interface ConfirmDeps {
  online: () => boolean;
  /** Reads the shelter's current rows from the server. */
  read: () => Promise<ServerCountRow[]>;
  /** Sends one group's unchanged numbers as a report. */
  send: (row: ServerCountRow) => Promise<void>;
}

const FIELDS = ['bedsTotal', 'bedsOccupied', 'bedsOnHold', 'overflowBeds'] as const;

function isEmpty(row: CountRow): boolean {
  return FIELDS.every((f) => row[f] === 0);
}

/** True when the server's rows are the ones on screen. A group with no row counts as all zeros. */
export function sameCounts(onScreen: CountRow[], fresh: CountRow[]): boolean {
  const screen = new Map(onScreen.map((r) => [r.populationType, r]));
  const server = new Map(fresh.map((r) => [r.populationType, r]));
  for (const row of fresh) {
    const shown = screen.get(row.populationType);
    if (!shown) {
      if (!isEmpty(row)) return false;
      continue;
    }
    if (FIELDS.some((f) => shown[f] !== row[f])) return false;
  }
  for (const row of onScreen) {
    if (!server.has(row.populationType) && !isEmpty(row)) return false;
  }
  return true;
}

export async function confirmCounts(deps: ConfirmDeps, onScreen: CountRow[]): Promise<ConfirmOutcome> {
  if (!deps.online()) return { kind: 'offline' };

  let fresh: ServerCountRow[];
  try {
    fresh = await deps.read();
  } catch {
    return { kind: 'readFailed' };
  }
  if (!sameCounts(onScreen, fresh)) return { kind: 'changed', fresh };

  const confirmed: string[] = [];
  const failed: string[] = [];
  // One group at a time, and every group is tried: the message names both lists.
  for (const row of fresh) {
    try {
      await deps.send(row);
      confirmed.push(row.populationType);
    } catch {
      failed.push(row.populationType);
    }
  }
  return { kind: 'done', confirmed, failed };
}
