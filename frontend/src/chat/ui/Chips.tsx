import type { Ref } from 'react';
import type { Chip } from '../dialogue/types';
import { useChatText } from '../useChatText';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

/** Intents whose confirmation changes server state; disabled while offline (D13). */
const STATE_CHANGING = new Set<string>(['place_hold', 'release_hold', 'update_counts']);

export function isStateChanging(chip: Chip, currentIntent?: string): boolean {
  if (chip.kind === 'intent') return STATE_CHANGING.has(chip.intent);
  if (chip.kind === 'confirm') return currentIntent ? STATE_CHANGING.has(currentIntent) : true;
  return false;
}

export function chipTestId(chip: Chip): string {
  switch (chip.kind) {
    case 'intent': return `chat-chip-intent-${chip.intent}`;
    case 'slot': return `chat-chip-slot-${chip.slot}-${chip.value}`;
    case 'search': return `chat-chip-search-without-${chip.drop}`;
    default: return `chat-chip-${chip.kind}`;
  }
}

/**
 * Chip row (task 6.2): keyboard operable buttons, at least 44 CSS px tall with
 * 8 px gaps, focus ring from the global :focus-visible rule. Confirm is the only
 * primary chip; everything else is an outlined secondary.
 */
export function Chips({ chips, onPick, disabledWhen, confirmRef, label }: {
  chips: Chip[];
  onPick: (chip: Chip) => void;
  disabledWhen?: (chip: Chip) => boolean;
  confirmRef?: Ref<HTMLButtonElement>;
  label?: string;
}) {
  const tx = useChatText();
  if (chips.length === 0) return null;
  return (
    <div role="group" aria-label={label} data-testid="chat-chips" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      {chips.map((c, i) => {
        const primary = c.kind === 'confirm';
        const disabled = disabledWhen?.(c) ?? false;
        return (
          <button
            key={`${chipTestId(c)}-${i}`}
            type="button"
            ref={primary ? confirmRef : undefined}
            disabled={disabled}
            onClick={() => onPick(c)}
            data-testid={chipTestId(c)}
            style={{
              minHeight: 44, padding: '10px 14px', borderRadius: 22,
              fontSize: text.sm, fontWeight: weight.semibold, fontFamily: 'inherit',
              cursor: disabled ? 'not-allowed' : 'pointer',
              border: `1.5px solid ${primary ? color.primary : color.primaryText}`,
              backgroundColor: primary ? color.primary : 'transparent',
              color: primary ? color.textInverse : color.primaryText,
              opacity: disabled ? 0.5 : 1,
              transition: `background-color var(--motion-duration) ease-out`,
            }}
          >
            {tx(c.text)}
            {c.kind === 'slot' && c.secondary ? (
              <span style={{ fontWeight: weight.normal, marginLeft: 6, color: color.textSecondary }}>{tx({ key: c.secondary })}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
