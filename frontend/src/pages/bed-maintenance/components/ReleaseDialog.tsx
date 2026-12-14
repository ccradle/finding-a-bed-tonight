import { useEffect, useRef, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { color } from '../../../theme/colors';
import { text, weight } from '../../../theme/typography';
import { isReasonValid, REASON_MAX } from '../bedMaintenanceHelpers';

export type ReleaseIntent =
  | { kind: 'single'; reservationId: string; shelterName: string }
  | { kind: 'all'; shelterId: string; populationType: string; shelterName: string; count: number };

/**
 * Confirm-with-reason modal for admin hold release (bed-maintenance #101, design D6).
 * Mirrors DvPolicySettings: role="dialog", aria-modal, labelled title, Escape closes,
 * initial focus on the reason field, buttons ≥44px. The reason is required (1–500),
 * is shared with the hold's creator, and must not contain client details.
 */
export function ReleaseDialog({ intent, busy, onCancel, onConfirm }: {
  intent: ReleaseIntent;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const intl = useIntl();
  const [reason, setReason] = useState('');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { reasonRef.current?.focus(); }, []);

  const valid = isReasonValid(reason);
  const remaining = REASON_MAX - reason.length;
  const isAll = intent.kind === 'all';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bed-maintenance-release-title"
      aria-describedby="bed-maintenance-release-body"
      data-testid="bed-maintenance-release-dialog"
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onCancel(); }}
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000,
      }}
    >
      <div style={{ backgroundColor: color.bg, borderRadius: 12, padding: 24, maxWidth: 560, width: '90%',
        boxShadow: '0 8px 32px rgba(0,0,0,0.25)' }}>
        <h2 id="bed-maintenance-release-title"
          style={{ margin: 0, fontSize: text.lg, fontWeight: weight.bold, color: color.text }}>
          {isAll
            ? <FormattedMessage id="bedMaintenance.dialog.releaseAllTitle"
                values={{ count: intent.count, shelterName: intent.shelterName }} />
            : <FormattedMessage id="bedMaintenance.dialog.releaseTitle" values={{ shelterName: intent.shelterName }} />}
        </h2>
        <p id="bed-maintenance-release-body"
          style={{ margin: '12px 0 0', fontSize: text.base, color: color.text, lineHeight: 1.5 }}>
          <FormattedMessage id={isAll ? 'bedMaintenance.dialog.bodyAll' : 'bedMaintenance.dialog.body'} />
        </p>
        <label htmlFor="bed-maintenance-release-reason"
          style={{ display: 'block', marginTop: 16, fontSize: text.sm, fontWeight: weight.semibold, color: color.text }}>
          <FormattedMessage id="bedMaintenance.dialog.reasonLabel" />
        </label>
        <textarea
          id="bed-maintenance-release-reason"
          ref={reasonRef}
          data-testid="bed-maintenance-release-reason"
          value={reason}
          maxLength={REASON_MAX}
          rows={3}
          disabled={busy}
          required
          aria-describedby="bed-maintenance-release-hint"
          placeholder={intl.formatMessage({ id: 'bedMaintenance.dialog.reasonPlaceholder' })}
          onChange={(e) => setReason(e.target.value)}
          style={{ width: '100%', boxSizing: 'border-box', marginTop: 6, padding: '10px 12px', borderRadius: 8,
            border: `2px solid ${color.border}`, fontSize: text.base, color: color.text, backgroundColor: color.bg,
            resize: 'vertical' }}
        />
        <div id="bed-maintenance-release-hint" style={{ marginTop: 4, fontSize: text.xs, color: color.textTertiary }}>
          <FormattedMessage id="bedMaintenance.dialog.reasonHint" values={{ remaining }} />
        </div>
        <div style={{ marginTop: 20, display: 'flex', gap: 12, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" onClick={onCancel} disabled={busy} data-testid="bed-maintenance-release-cancel"
            style={{ padding: '8px 16px', backgroundColor: color.bg, color: color.text, border: `2px solid ${color.border}`,
              borderRadius: 8, fontSize: text.sm, fontWeight: weight.semibold, cursor: busy ? 'not-allowed' : 'pointer',
              minHeight: 44 }}>
            <FormattedMessage id="common.cancel" />
          </button>
          <button type="button" onClick={() => valid && onConfirm(reason.trim())} disabled={busy || !valid}
            data-testid="bed-maintenance-release-confirm"
            style={{ padding: '8px 16px', backgroundColor: busy || !valid ? color.borderMedium : color.errorMid,
              color: color.textInverse, border: 'none', borderRadius: 8, fontSize: text.sm, fontWeight: weight.bold,
              cursor: busy || !valid ? 'not-allowed' : 'pointer', minHeight: 44 }}>
            <FormattedMessage id={busy ? 'bedMaintenance.dialog.working'
              : isAll ? 'bedMaintenance.dialog.confirmAll' : 'bedMaintenance.dialog.confirm'} />
          </button>
        </div>
      </div>
    </div>
  );
}
