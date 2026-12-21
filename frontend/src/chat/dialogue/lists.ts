import type { Message } from './types';

/** Which list a bot message shows, if any. A card shown again by a follow-up says so itself (`list`). */
export function listOf(m: Message): 'search' | 'holds' | null {
  if (m.list) return m.list;
  const key = typeof m.text === 'string' ? '' : m.text.key;
  if (!Array.isArray(m.results)) return null;
  return key === 'chat.result.search' ? 'search' : key === 'chat.result.holds' ? 'holds' : null;
}
