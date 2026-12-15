import { useIntl } from 'react-intl';
import type { Message, HoldOption } from '../dialogue/types';
import type { BedSearchRow, ReferralToken, DemandData } from '../actions/actions';
import type { Period } from '../parser/recognizers';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

/**
 * Result cards (task 6.3, design D13 §9). Person-first labels, one sentence per
 * line, no exclamation marks. The DV flag is never rendered as text: a safety
 * shelter's card simply offers the screening request the search page already
 * offers, in place of a hold button, and leaves out the county. Freshness is encoded by shape AND text.
 */
export function ResultCards({ message, onUtterance, onIntent, onNavigate }: {
  message: Message;
  onUtterance: (text: string) => void;
  onIntent: (intent: 'release_hold') => void;
  onNavigate: (url: string) => void;
}) {
  const intl = useIntl();
  const key = typeof message.text === 'string' ? '' : message.text.key;
  const r = message.results;
  if (r === undefined || r === null) return null;

  if (key === 'chat.result.search' && Array.isArray(r)) {
    const rows = (r as BedSearchRow[]).slice(0, 8);
    if (rows.length === 0) return null;
    return (
      <ol data-testid="chat-results-beds" style={listStyle} aria-label={intl.formatMessage({ id: 'chat.intent.search_beds' })}>
        {rows.map((s, i) => {
          const holdable = s.groups.some((g) => g.open > 0);
          const fresh = /fresh/i.test(s.dataFreshness) || (s.dataAgeSeconds !== null && s.dataAgeSeconds < 3600);
          return (
            <li key={s.shelterId} style={cardStyle} data-testid="chat-result-bed">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                <span style={{ fontWeight: weight.semibold, color: color.text }}>{i + 1}. {s.shelterName}</span>
                {s.county && !s.dvShelter ? <span style={{ color: color.textTertiary, fontSize: text.xs }}>{s.county}</span> : null}
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: text.sm, color: color.textSecondary, marginTop: 4 }}>
                {s.groups.length === 0 ? <span>{intl.formatMessage({ id: 'chat.card.beds' }, { n: 0 })}</span> : null}
                {s.groups.map((g) => (
                  <span key={g.populationType} data-testid="chat-result-open">
                    {s.groups.length > 1 ? `${intl.formatMessage({ id: `chat.population.${g.populationType}` })}: ` : ''}
                    {intl.formatMessage({ id: 'chat.card.beds' }, { n: g.open })}
                    {g.temporary > 0 ? ` ${intl.formatMessage({ id: 'search.includesTemporary' }, { count: g.temporary })}` : ''}
                  </span>
                ))}
                <span>
                  <span aria-hidden="true">{fresh ? '●' : '◐'} </span>
                  {intl.formatMessage({ id: fresh ? 'chat.card.freshness.fresh' : 'chat.card.freshness.stale' })}
                </span>
                {s.requiresVerificationCall ? <span>{intl.formatMessage({ id: 'chat.card.callFirst' })}</span> : null}
              </div>
              {s.dvShelter ? (
                <div style={{ marginTop: 8 }}>
                  <button type="button" style={secondaryBtn} data-testid="chat-result-screening" onClick={() => onNavigate('/outreach')}>
                    {intl.formatMessage({ id: 'chat.card.requestScreening' })}
                  </button>
                </div>
              ) : holdable ? (
                <div style={{ marginTop: 8 }}>
                  <button type="button" style={secondaryBtn} data-testid="chat-result-hold" onClick={() => onUtterance(`hold number ${i + 1}`)}>
                    {intl.formatMessage({ id: 'chat.card.hold' })}
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    );
  }

  if (key === 'chat.result.holds' && Array.isArray(r)) {
    const rows = r as HoldOption[];
    if (rows.length === 0) return null;
    return (
      <ul data-testid="chat-results-holds" style={listStyle}>
        {rows.map((h) => (
          <li key={h.id} style={cardStyle} data-testid="chat-result-hold-row">
            <div style={{ fontWeight: weight.semibold, color: color.text }}>{h.shelterName}</div>
            <div style={{ fontSize: text.sm, color: color.textSecondary, marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span>{intl.formatMessage({ id: `chat.population.${h.populationType}` })}</span>
              {h.expiresAt ? <span>{intl.formatMessage({ id: 'chat.card.expires' }, { time: intl.formatTime(new Date(h.expiresAt), { hour: 'numeric', minute: '2-digit' }) })}</span> : null}
            </div>
            <div style={{ marginTop: 8 }}>
              <button type="button" style={secondaryBtn} data-testid="chat-result-release" onClick={() => onIntent('release_hold')}>
                {intl.formatMessage({ id: 'chat.card.release' })}
              </button>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  if (key === 'chat.result.referrals' && Array.isArray(r)) {
    const rows = r as ReferralToken[];
    if (rows.length === 0) return null;
    return (
      <ul data-testid="chat-results-referrals" style={listStyle}>
        {rows.map((t) => (
          <li key={t.id} style={cardStyle}>
            <div style={{ fontWeight: weight.semibold, color: color.text }}>{t.shelterName ?? ''}</div>
            <div style={{ fontSize: text.sm, color: color.textSecondary, marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <span>{intl.formatMessage({ id: 'chat.card.status' }, { status: t.status })}</span>
              {t.expiresAt ? <span>{intl.formatMessage({ id: 'chat.card.expires' }, { time: intl.formatTime(new Date(t.expiresAt), { hour: 'numeric', minute: '2-digit' }) })}</span> : null}
            </div>
          </li>
        ))}
      </ul>
    );
  }

  if (key === 'chat.result.updated' && Array.isArray(r)) {
    const rows = r as Array<{ unit: string; occupied: number }>;
    return (
      <ul data-testid="chat-results-updated" style={listStyle}>
        {rows.map((u) => (
          <li key={u.unit} style={{ ...cardStyle, fontSize: text.sm, color: color.text }}>
            {intl.formatMessage({ id: 'chat.card.occupiedNow' }, { population: intl.formatMessage({ id: `chat.population.${u.unit}` }), n: u.occupied })}
          </li>
        ))}
      </ul>
    );
  }

  if (key === 'chat.result.demand') {
    const d = r as DemandData & { period: Period };
    return (
      <div data-testid="chat-results-demand" style={{ ...cardStyle, marginTop: 8 }}>
        <div style={{ display: 'flex', gap: 16, fontSize: text.sm, color: color.textSecondary }}>
          <span><strong style={{ color: color.text, fontSize: text.lg }}>{d.zeroResultSearches}</strong> / {d.totalSearches}</span>
          <span>{Math.round((d.zeroResultRate ?? 0) * 100)}%</span>
        </div>
        <div style={{ marginTop: 8 }}>
          <button type="button" style={secondaryBtn} onClick={() => onNavigate('/admin#analytics')}>
            {intl.formatMessage({ id: 'chat.card.openAnalytics' })}
          </button>
        </div>
      </div>
    );
  }

  if (key === 'chat.dv.referralRequired') {
    return (
      <div style={{ marginTop: 8 }}>
        <button type="button" style={secondaryBtn} data-testid="chat-result-screening" onClick={() => onNavigate('/outreach')}>
          {intl.formatMessage({ id: 'chat.card.requestScreening' })}
        </button>
      </div>
    );
  }

  return null;
}

const listStyle: React.CSSProperties = { listStyle: 'none', margin: '8px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 };
const cardStyle: React.CSSProperties = { border: `1px solid ${color.border}`, borderRadius: 10, padding: 10, backgroundColor: color.bg };
const secondaryBtn: React.CSSProperties = {
  minHeight: 44, padding: '8px 14px', borderRadius: 8, fontFamily: 'inherit',
  border: `1.5px solid ${color.primaryText}`, backgroundColor: 'transparent', color: color.primaryText,
  fontSize: text.sm, fontWeight: weight.semibold, cursor: 'pointer',
};
