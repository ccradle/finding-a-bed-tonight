import type { Chip } from '../dialogue/types';

export const STATE_CHANGING = new Set<string>(['place_hold', 'release_hold', 'update_counts', 'surge_start', 'surge_end']);

export function isStateChanging(chip: Chip, currentIntent?: string): boolean {
  if (chip.kind === 'intent') return STATE_CHANGING.has(chip.intent);
  if (chip.kind === 'confirm') return currentIntent ? STATE_CHANGING.has(currentIntent) : true;
  return false;
}

export function chipTestId(chip: Chip): string {
  switch (chip.kind) {
    case 'intent': return `chat-chip-intent-${chip.intent}`;
    case 'slot': return `chat-chip-slot-${chip.slot}-${chip.value}`;
    case 'rule': return `chat-chip-rule-${chip.shelterId}`;
    case 'search': return `chat-chip-search-without-${chip.drop}`;
    default: return `chat-chip-${chip.kind}`;
  }
}
