import { describe, expect, it } from 'vitest';
import en from '../i18n/en.json';
import es from '../i18n/es.json';
import { WHATS_NEW_ENTRIES, compareVersions, entriesForRoles } from './entries';
import { dismissEntries, pendingEntries, readDismissed } from './dismissal';

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v); },
    data,
  };
}
const ids = (roles: string[], chatEnabled = true) => entriesForRoles(roles, { chatEnabled }).map((e) => e.id);

describe("what's new: who sees which entry", () => {
  it('a CoC admin sees the address lookup and the chat entries for counts and surges, and nothing meant for outreach', () => {
    expect(ids(['COC_ADMIN'])).toEqual(['find-coordinates', 'accepting-new-guests', 'chat-capacity', 'chat-surge']);
  });
  it('an outreach worker sees the map, My Requests and the place search first, and never the address lookup', () => {
    expect(ids(['OUTREACH_WORKER'])).toEqual(['results-on-a-map', 'my-requests', 'search-near-a-place', 'result-rules-on-cards', 'chat-everyday-tasks', 'chat-shelter-rules']);
  });
  it('a coordinator sees the chat entries, and never the surge one', () => {
    expect(ids(['COORDINATOR'])).toEqual(['accepting-new-guests', 'chat-everyday-tasks', 'counts-still-right', 'chat-capacity']);
  });
  it('a platform operator, and a user with no roles, see nothing', () => {
    expect(ids(['PLATFORM_ADMIN'])).toEqual([]);
    expect(ids(['PLATFORM_OPERATOR'])).toEqual([]);
    expect(ids([])).toEqual([]);
  });
  it('a user with two roles sees both, newest first', () => {
    expect(ids(['COC_ADMIN', 'COORDINATOR'])).toEqual(['find-coordinates', 'accepting-new-guests', 'chat-everyday-tasks', 'counts-still-right', 'chat-capacity', 'chat-surge']);
  });
  it('the chat entry is hidden when the build has chat off', () => {
    expect(ids(['OUTREACH_WORKER'], false)).toEqual(['results-on-a-map', 'my-requests', 'search-near-a-place', 'result-rules-on-cards']);
    expect(ids(['COC_ADMIN', 'COORDINATOR'], false)).toEqual(['find-coordinates', 'accepting-new-guests', 'counts-still-right']);
  });
  it('orders versions as numbers, not text', () => {
    expect(compareVersions('0.9.0', '0.10.0')).toBeLessThan(0);
    expect(compareVersions('0.66.0', '0.66.0')).toBe(0);
    expect(compareVersions('1.0', '0.99.9')).toBeGreaterThan(0);
  });
});

describe("what's new: entries are well formed", () => {
  it('ids are unique and every text key exists in English and Spanish', () => {
    const seen = new Set<string>();
    for (const e of WHATS_NEW_ENTRIES) {
      expect(seen.has(e.id), e.id).toBe(false);
      seen.add(e.id);
      for (const k of [e.titleKey, e.bodyKey, ...(e.linkKey ? [e.linkKey] : [])]) {
        expect((en as Record<string, string>)[k], `en ${k}`).toBeTruthy();
        expect((es as Record<string, string>)[k], `es ${k}`).toBeTruthy();
      }
      expect(Boolean(e.to)).toBe(Boolean(e.linkKey));
      expect(e.version).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
  it('the map entry says the list works without it and does not oversell', () => {
    for (const messages of [en, es] as Record<string, string>[]) {
      const body = messages['whatsNew.map.body'];
      expect(body).toMatch(/list works the same without it|lista funciona igual sin el mapa/i);
      expect(body).not.toMatch(/\b(any|every|all|always|cualquier|siempre|todas?|todos)\b/i);
    }
  });
  it('no retired entry leaves text behind', () => {
    for (const messages of [en, es] as Record<string, string>[]) {
      expect(Object.keys(messages).filter((k) => /^whatsNew\.(bedMaintenance|chat)\./.test(k))).toEqual([]);
    }
  });
  it('no entry text mentions DV or a safety shelter', () => {
    for (const messages of [en, es] as Record<string, string>[]) {
      for (const [k, v] of Object.entries(messages)) {
        if (k.startsWith('whatsNew.')) expect(v, k).not.toMatch(/\bDV\b|domestic|safety shelter|violencia|refugio seguro/i);
      }
    }
  });
});

describe("what's new: dismissal on this device", () => {
  const entries = entriesForRoles(['COC_ADMIN', 'COORDINATOR'], { chatEnabled: true });

  it('nothing is dismissed at first', () => {
    expect(pendingEntries(entries, readDismissed('u1', memoryStore()))).toHaveLength(6);
  });
  it('a dismissed entry stays dismissed after a reload, and the list still holds it', () => {
    const store = memoryStore();
    dismissEntries('u1', entries.map((e) => e.id), store);
    expect(pendingEntries(entries, readDismissed('u1', store))).toEqual([]);
    expect(entries).toHaveLength(6);
  });
  it('dismissal is per user', () => {
    const store = memoryStore();
    dismissEntries('u1', ['chat-surge'], store);
    expect(readDismissed('u2', store).size).toBe(0);
  });
  it('an entry added later shows even after earlier ones were dismissed', () => {
    const store = memoryStore();
    dismissEntries('u1', ['chat-surge', 'bed-maintenance'], store);
    expect(pendingEntries(entries, readDismissed('u1', store)).map((e) => e.id)).toEqual(['find-coordinates', 'accepting-new-guests', 'chat-everyday-tasks', 'counts-still-right', 'chat-capacity']);
  });
  it('bad stored data, a missing store and a throwing store are all treated as nothing dismissed', () => {
    expect(readDismissed('u1', memoryStore({ 'fabt.whatsNew.dismissed.u1': '{not json' })).size).toBe(0);
    expect(readDismissed('u1', memoryStore({ 'fabt.whatsNew.dismissed.u1': '{"a":1}' })).size).toBe(0);
    expect(readDismissed('u1', null).size).toBe(0);
    const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(readDismissed('u1', throwing).size).toBe(0);
    expect(() => dismissEntries('u1', ['x'], throwing)).not.toThrow();
    expect(() => dismissEntries('u1', ['x'], null)).not.toThrow();
  });
  it('no user id means nothing is read or written', () => {
    const store = memoryStore();
    dismissEntries('', ['chat-surge'], store);
    expect(store.data.size).toBe(0);
  });
});
