/**
 * Which "What's new" entries a user has dismissed on this device (design D8).
 * Stored per user id in localStorage; nothing is sent to the server. A browser that
 * blocks storage simply shows the note again, which is the safe direction.
 */
import type { WhatsNewEntry } from './entries';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const keyFor = (userId: string) => `fabt.whatsNew.dismissed.${userId}`;

function defaultStore(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readDismissed(userId: string, store: Store | null = defaultStore()): Set<string> {
  if (!userId || !store) return new Set();
  try {
    const parsed: unknown = JSON.parse(store.getItem(keyFor(userId)) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function dismissEntries(userId: string, ids: readonly string[], store: Store | null = defaultStore()): void {
  if (!userId || !store) return;
  try {
    const all = readDismissed(userId, store);
    ids.forEach((id) => all.add(id));
    store.setItem(keyFor(userId), JSON.stringify([...all].sort()));
  } catch {
    // Storage full or blocked: the note shows again next time.
  }
}

/** Entries not yet dismissed, order kept. */
export function pendingEntries(entries: readonly WhatsNewEntry[], dismissed: ReadonlySet<string>): WhatsNewEntry[] {
  return entries.filter((e) => !dismissed.has(e.id));
}
