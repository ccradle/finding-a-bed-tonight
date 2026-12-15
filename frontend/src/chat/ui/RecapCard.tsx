import type { Ref } from 'react';
import { useIntl } from 'react-intl';
import type { RecapCard } from '../dialogue/types';
import { useChatText } from '../useChatText';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

/**
 * Confirmation card (task 6.2 / D13 three-tap target). Confirm is the primary
 * button and receives focus when the card appears; Cancel is secondary. While
 * offline the Confirm button is disabled and the reducer has already said why.
 */
export function RecapCardView({ card, onConfirm, onCancel, confirmRef, disabled, settled }: {
  card: RecapCard;
  onConfirm: () => void;
  onCancel: () => void;
  confirmRef?: Ref<HTMLButtonElement>;
  disabled?: boolean;
  /** The decision has been made (confirmed or cancelled): keep the lines as a record, drop the buttons. */
  settled?: boolean;
}) {
  const tx = useChatText();
  const intl = useIntl();
  return (
    <div data-testid="chat-recap" data-settled={settled ? 'true' : undefined} style={{ border: `1px solid ${color.border}`, borderRadius: 12, padding: 12, backgroundColor: color.bg, marginTop: 8, opacity: settled ? 0.75 : 1 }}>
      <ul style={{ margin: 0, padding: '0 0 0 18px', color: color.text, fontSize: text.sm, lineHeight: 1.5 }}>
        {card.lines.map((l, i) => <li key={i}>{tx(l)}</li>)}
      </ul>
      {settled ? null : (
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <button
          ref={confirmRef}
          type="button"
          disabled={disabled}
          onClick={onConfirm}
          data-testid="chat-confirm"
          style={{
            minHeight: 44, padding: '10px 18px', borderRadius: 8, border: 'none', fontFamily: 'inherit',
            backgroundColor: color.primary, color: color.textInverse, fontSize: text.base, fontWeight: weight.semibold,
            cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
          }}
        >
          {intl.formatMessage({ id: 'chat.chip.confirm' })}
        </button>
        <button
          type="button"
          onClick={onCancel}
          data-testid="chat-recap-cancel"
          style={{
            minHeight: 44, padding: '10px 18px', borderRadius: 8, fontFamily: 'inherit',
            border: `1.5px solid ${color.border}`, backgroundColor: 'transparent', color: color.text,
            fontSize: text.base, fontWeight: weight.medium, cursor: 'pointer',
          }}
        >
          {intl.formatMessage({ id: 'chat.chip.cancel' })}
        </button>
      </div>
      )}
    </div>
  );
}
