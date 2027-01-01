import { useMemo, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { useNavigate } from 'react-router-dom';
import { chatEnabled } from '../chat/flag';
import { color } from '../theme/colors';
import { text, weight } from '../theme/typography';
import { dismissEntries, pendingEntries, readDismissed } from './dismissal';
import { entriesForRoles } from './entries';

/** How many entries the strip shows when it appears by itself. The "What's new" link lists them all. */
const UNPROMPTED_LIMIT = 3;

/**
 * "What's new" strip under the header (OpenSpec brand-refresh, design D8).
 *
 * Shows the newest three entries for the user's roles that they have not dismissed on this
 * device, so the strip stays short on a phone. Dismissing it dismisses every entry.
 * `showAll` (set from the "What's new" link) lists every entry for their roles again.
 * It is not a dialog: it never takes focus and never blocks the page. The text is a polite
 * live region so it is announced once; the buttons sit outside that region.
 */
export function WhatsNewStrip({ userId, roles, showAll, onClose }: {
  userId: string;
  roles: readonly string[];
  showAll: boolean;
  onClose: () => void;
}) {
  const intl = useIntl();
  const navigate = useNavigate();
  const [dismissedTick, setDismissedTick] = useState(0);
  const all = useMemo(() => entriesForRoles(roles, { chatEnabled }), [roles]);
  const pending = useMemo(
    () => pendingEntries(all, readDismissed(userId)),
    // dismissedTick: re-read the stored set after a dismissal
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, userId, dismissedTick],
  );
  const shown = showAll ? all : pending.slice(0, UNPROMPTED_LIMIT);
  if (!userId || (!showAll && shown.length === 0)) return null;

  const dismiss = () => {
    dismissEntries(userId, all.map((e) => e.id));
    setDismissedTick((n) => n + 1);
    onClose();
  };

  return (
    <aside
      data-testid="whats-new-strip"
      aria-label={intl.formatMessage({ id: 'whatsNew.heading' })}
      style={{
        display: 'flex', alignItems: 'flex-start', gap: 12,
        padding: '8px 8px 8px 16px',
        backgroundColor: color.primaryLight, color: color.text,
        borderBottom: `1px solid ${color.border}`,
      }}
    >
      <div style={{ flex: 1, minWidth: 0, padding: '6px 0' }}>
        <div role="status">
          <div style={{ fontSize: text.xs, fontWeight: weight.bold, color: color.primaryText, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            <FormattedMessage id="whatsNew.heading" />
          </div>
          {shown.length === 0 && (
            <p data-testid="whats-new-empty" style={{ margin: '4px 0 0', fontSize: text.base }}>
              <FormattedMessage id="whatsNew.empty" />
            </p>
          )}
          {shown.map((e) => (
            <p key={e.id} data-testid={`whats-new-entry-${e.id}`} style={{ margin: '4px 0 0', fontSize: text.base, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
              <strong style={{ fontWeight: weight.semibold }}><FormattedMessage id={e.titleKey} /></strong>
              {' — '}
              <FormattedMessage id={e.bodyKey} />
            </p>
          ))}
        </div>
        {shown.filter((e) => e.to && e.linkKey).map((e) => (
          <button
            key={e.id}
            type="button"
            data-testid={`whats-new-link-${e.id}`}
            onClick={() => navigate(e.to!)}
            style={{
              marginTop: 4, minHeight: 44, padding: '0 4px 0 0',
              background: 'none', border: 'none', cursor: 'pointer',
              color: color.primaryText, fontSize: text.base, fontWeight: weight.semibold, textDecoration: 'underline',
            }}
          >
            <FormattedMessage id={e.linkKey!} />
          </button>
        ))}
      </div>
      <button
        type="button"
        data-testid="whats-new-dismiss"
        aria-label={intl.formatMessage({ id: 'whatsNew.dismiss' })}
        onClick={dismiss}
        style={{
          flexShrink: 0, width: 44, height: 44,
          background: 'none', border: 'none', borderRadius: 8, cursor: 'pointer',
          color: color.text, fontSize: text.xl, lineHeight: 1,
        }}
      >
        <span aria-hidden="true">×</span>
      </button>
    </aside>
  );
}
