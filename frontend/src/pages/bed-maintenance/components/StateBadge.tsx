import { FormattedMessage, useIntl } from 'react-intl';
import { color } from '../../../theme/colors';
import { text, weight } from '../../../theme/typography';
import { stateHintId, stateLabelId, type HoldState, type PairState } from '../bedMaintenanceHelpers';

/**
 * Diagnostic state badge (bed-maintenance #101, design D5). Transient states
 * (OVERDUE, UNBACKED) are informational: they carry a "self-corrects" hint via
 * title + aria-describedby text and never an action button.
 */
export function StateBadge({ state, id }: { state: HoldState | PairState; id: string }) {
  const intl = useIntl();
  const steady = state === 'ACTIVE' || state === 'CONSISTENT';
  const hintId = stateHintId(state);
  const hint = hintId ? intl.formatMessage({ id: hintId }) : undefined;
  return (
    <span data-testid={`bed-maintenance-state-${id}`} data-state={state} title={hint}
      aria-describedby={hintId ? `bed-maintenance-hint-${id}` : undefined}
      style={{ display: 'inline-block', padding: '3px 10px', borderRadius: 6, fontSize: text['2xs'], fontWeight: weight.bold,
        whiteSpace: 'nowrap',
        backgroundColor: steady ? color.successBg : color.warningBg,
        color: steady ? color.success : color.warningMidText,
        border: `1px solid ${steady ? color.successBorder : color.warningMid}` }}>
      <FormattedMessage id={stateLabelId(state)} />
      {hintId && <span id={`bed-maintenance-hint-${id}`} style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden',
        clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>{hint}</span>}
    </span>
  );
}
