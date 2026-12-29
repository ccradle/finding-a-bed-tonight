import { FormattedMessage, useIntl, type IntlShape } from 'react-intl';
import { screeningShelterName, screeningStatusLabel, type ScreeningRequest } from './screeningRequest';
import { Link } from 'react-router-dom';
import { text, weight } from '../theme/typography';
import { color } from '../theme/colors';
import { getPopulationTypeLabel } from '../utils/populationTypeLabels';

function sentTime(iso: string, intl: IntlShape): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return intl.formatMessage({ id: 'referral.timeUnknown' });
  return intl.formatTime(d, { hour: 'numeric', minute: '2-digit' });
}

/**
 * The row shown on the search page's panel and on the My Requests page.
 * One component, so the two never disagree about what a request may show.
 */
export function ScreeningRequestRow({ request, highlighted = false }: { request: ScreeningRequest; highlighted?: boolean }) {
  const intl = useIntl();
  const populationLabel = getPopulationTypeLabel(request.populationType, intl);
  const timeStr = sentTime(request.createdAt, intl);
  const statusHuman = screeningStatusLabel(request.status, intl);
  const shelterDisp = screeningShelterName(request, intl);
  const values = { status: statusHuman, shelter: shelterDisp, population: populationLabel, time: timeStr };
  const headline = intl.formatMessage({ id: 'referral.myReferralHeadline' }, values);
  const aria = intl.formatMessage({ id: 'referral.listItemAriaLabel' }, values);
  const ended = request.status === 'REJECTED' || request.status === 'EXPIRED' || request.status === 'SHELTER_CLOSED';
  const badgeBg = request.status === 'ACCEPTED' ? color.successBg : ended ? color.errorBg : color.warningBg;
  const badgeFg = request.status === 'ACCEPTED' ? color.success : ended ? color.error : color.warning;
  const minutesLeft = request.remainingSeconds != null && request.remainingSeconds > 0
    ? Math.ceil(request.remainingSeconds / 60) : 0;
  // Sent time identifies the request; when it lapses is on hover (the DataAge title= pattern).
  const expiryTooltip = request.expiresAt
    ? intl.formatMessage({ id: 'referral.expiryTooltip' }, {
        expiresAt: new Date(request.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
        remaining: minutesLeft.toString(),
      })
    : undefined;

  return (
    <div
      data-testid={`referral-${request.id}`}
      role="listitem"
      aria-label={aria}
      tabIndex={highlighted ? -1 : undefined}
      style={{
        padding: '10px 8px', borderBottom: `1px solid ${color.borderLight}`,
        borderLeft: highlighted ? `4px solid ${color.primaryText}` : '4px solid transparent',
        backgroundColor: highlighted ? color.bgHighlight : 'transparent',
        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <span
          data-testid={`referral-primary-line-${request.id}`}
          title={expiryTooltip}
          style={{ fontSize: text.sm, fontWeight: weight.semibold, color: color.text, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: expiryTooltip ? 'help' : undefined }}
        >
          {headline}
        </span>
        {/* textTertiary fails contrast on the highlight colour in dark mode; same rule as the holds rows. */}
        <span style={{ fontSize: text['2xs'], color: highlighted ? color.textSecondary : color.textTertiary, marginTop: 2, display: 'block' }}>
          {populationLabel} — <FormattedMessage id="referral.householdCount" values={{ count: request.householdSize }} />
        </span>
        <div style={{ fontSize: text['2xs'], color: highlighted ? color.textSecondary : color.textTertiary, marginTop: 4 }}>
          {request.status === 'SHELTER_CLOSED' && (
            <span data-testid={`referral-shelter-closed-${request.id}`} style={{ color: color.error, display: 'block' }}>
              <FormattedMessage id="referral.shelterClosedGuidance" />
            </span>
          )}
          {request.status === 'ACCEPTED' && request.shelterPhone && (
            <span data-testid={`referral-phone-${request.id}`} style={{ color: color.success, fontWeight: weight.bold }}>
              <FormattedMessage id="referral.callShelter" />{' '}
              <a
                href={`tel:${request.shelterPhone}`}
                data-testid={`referral-call-${request.id}`}
                style={{ color: color.success, display: 'inline-flex', alignItems: 'center', minHeight: 44, padding: '0 4px' }}
              >
                {request.shelterPhone}
              </a>
            </span>
          )}
          {request.status === 'REJECTED' && request.rejectionReason && (
            <span style={{ color: color.error }}>
              <FormattedMessage id="referral.declined" />: {request.rejectionReason}
            </span>
          )}
          {request.status === 'PENDING' && request.remainingSeconds != null && (
            <span style={{ color: color.warning }}>
              <FormattedMessage id="referral.waiting" /> — <FormattedMessage id="referral.minutesRemaining" values={{ minutes: Math.floor(request.remainingSeconds / 60) }} />
            </span>
          )}
          {request.status === 'EXPIRED' && (
            <span style={{ color: color.error }}><FormattedMessage id="referral.expired" /></span>
          )}
          {ended && (
            <Link
              to="/outreach"
              data-testid={`referral-search-again-${request.id}`}
              style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginLeft: 8, color: color.primaryText, fontWeight: weight.semibold }}
            >
              <FormattedMessage id="myHolds.action.findAnother" />
            </Link>
          )}
        </div>
      </div>
      <span style={{
        padding: '3px 8px', borderRadius: 6, fontSize: text['2xs'], fontWeight: weight.bold, flexShrink: 0,
        backgroundColor: badgeBg, color: badgeFg,
      }}>{statusHuman}</span>
    </div>
  );
}
