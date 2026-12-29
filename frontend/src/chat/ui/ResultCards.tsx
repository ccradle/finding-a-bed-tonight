import { Link } from 'react-router-dom';
import { screeningStatusLabel } from '../../components/screeningRequest';
import { useEffect, useId, useRef, useState } from 'react';
import { useIntl } from 'react-intl';
import type { Chip, Message, HoldOption } from '../dialogue/types';
import { DataAge } from '../../components/DataAge';
import { RuleTags } from '../../components/RuleTags';
import { clockTime } from '../../utils/clock';
import { OldCountAdvice } from '../../components/OldCountAdvice';
import { isOldCount } from '../../utils/countAge';
import { listOf } from '../dialogue/lists';
import type { ScreeningTarget } from '../dialogue/context';
import { toShelterOption, type BedSearchRow, type ReferralToken, type DemandData, type CountRow, type OldCountRow } from '../actions/actions';
import type { Period } from '../parser/recognizers';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

/**
 * Result cards (task 6.3, design D13 §9). Person-first labels, one sentence per
 * line, no exclamation marks. The DV flag is never rendered as text: a safety
 * shelter's card simply offers the screening request the search page already
 * offers, in place of a hold button, and leaves out the county. Buttons carry the shelter or hold they
 * belong to. The age of each count uses the same component as the search page.
 */
const FIRST = 8;

/** Router state, not the address bar: it names the shelter whose request form the search page opens. */
export interface ScreeningState { requestScreening: { shelterId: string; shelterName: string; populationType: string } }

/**
 * The way to the screening request. It opens the form for that shelter; with several groups open, one button
 * each. With no bed open, or no counts, there is no request to make, so it says which and shows no button.
 */
function ScreeningButtons({ shelterId, target, onNavigate, onChip }: { shelterId: string; target?: ScreeningTarget; onNavigate: (url: string, state?: ScreeningState) => void; onChip?: (chip: Chip) => void }) {
  const intl = useIntl();
  const here = intl.formatMessage({ id: 'chat.card.answerHere' });
  const label = intl.formatMessage({ id: 'chat.card.requestScreening' });
  if (target?.groups.length === 0) return <p data-testid="chat-result-screening-none" style={{ margin: '8px 0 0', fontSize: text.sm, color: color.textSecondary }}>{intl.formatMessage({ id: target.counted ? 'chat.card.screeningNoBeds' : 'chat.card.screeningNoCounts' })}</p>;
  return (
    <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {target
        ? target.groups.map((g) => (
          <button key={g} type="button" style={secondaryBtn} data-testid="chat-result-screening" onClick={() => onNavigate('/outreach', { requestScreening: { shelterId, shelterName: target.name, populationType: g } })}>
            {target.groups.length > 1 ? `${label}: ${intl.formatMessage({ id: `chat.population.${g}` })}` : label}
          </button>
        ))
        : null}
      {target && onChip
        ? target.groups.map((g) => (
          <button key={`here-${g}`} type="button" style={secondaryBtn} data-testid="chat-result-screening-here" onClick={() => onChip({ kind: 'referralHere', shelterId, shelterName: target.name, population: g, text: { key: 'chat.card.answerHere' } })}>
            {target.groups.length > 1 ? `${here}: ${intl.formatMessage({ id: `chat.population.${g}` })}` : here}
          </button>
        ))
        : null}
      {target ? null
        : <button type="button" style={secondaryBtn} data-testid="chat-result-screening" onClick={() => onNavigate('/outreach')}>{label}</button>}
    </div>
  );
}

/** A shelter's number, to tap or to read out. Never rendered for a DV shelter. */
function CallLink({ phone }: { phone: string }) {
  const intl = useIntl();
  return <a href={`tel:${phone}`} data-testid="chat-result-phone" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, color: color.primaryText, fontWeight: weight.semibold }}>{intl.formatMessage({ id: 'search.call' })} {phone}</a>;
}

/** Everything stored about a listed shelter, from the results already loaded. Never rendered for a DV shelter. */
function Details({ row, id }: { row: BedSearchRow; id: string }) {
  const intl = useIntl();
  const say = (key: string) => intl.formatMessage({ id: key });
  const c = row.constraints;
  const papers = (c?.documentationRequired ?? []).map((d) => String(d).trim()).filter(Boolean);
  const lines = c ? [
    say(c.petsAllowed ? 'search.rule.pets.yes' : 'search.rule.pets.no'),
    say(c.wheelchairAccessible ? 'search.rule.wheelchair.yes' : 'search.rule.wheelchair.no'),
    say(c.idRequired ? 'search.rule.id.yes' : 'search.rule.id.no'),
    say(c.referralRequired ? 'search.rule.referral.yes' : 'search.rule.referral.no'),
    say(c.sobrietyRequired ? 'search.rule.sobriety.yes' : 'search.rule.sobriety.no'),
    c.intakeHours?.trim() ? intl.formatMessage({ id: 'chat.card.intake' }, { text: c.intakeHours.trim() }) : say('chat.card.noIntake'),
    papers.length > 0 ? intl.formatMessage({ id: 'chat.card.papers' }, { text: papers.join(', ') }) : say('chat.card.noPapers'),
  ] : [say('chat.card.noRules')];
  return (
    <div id={id} data-testid="chat-result-details" style={{ marginTop: 8, fontSize: text.sm, color: color.text, overflowWrap: 'anywhere' }}>
      <ul style={{ margin: 0, paddingLeft: 18 }}>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <p style={{ margin: '6px 0 0', color: color.textSecondary }}>{say('chat.rules.check')}</p>
      {row.phone ? <CallLink phone={row.phone} /> : null}
    </div>
  );
}

export function ResultCards({ message, onChip, onNavigate, screeningTarget }: {
  message: Message;
  onChip: (chip: Chip) => void;
  onNavigate: (url: string, state?: ScreeningState) => void;
  /** The screening target for a shelter on the newest list; undefined when it is not on it. */
  screeningTarget: (shelterId: string) => ScreeningTarget | undefined;
}) {
  const intl = useIntl();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setOpen((was) => { const now = new Set(was); if (!now.delete(id)) now.add(id); return now; });
  const used = message.before?.find((n) => n.kind === 'used');
  const filters = used?.kind === 'used' ? used.features : [];
  // the list is ordered from a starting point: each card says how far, or that it does not say
  const located = message.before?.some((n) => n.kind === 'near') ?? false;
  const uid = useId();
  const nextRef = useRef<HTMLLIElement>(null);
  // the button that was pressed is gone: continue at the first newly shown card
  useEffect(() => { if (all) nextRef.current?.focus(); }, [all]);
  const key = typeof message.text === 'string' ? '' : message.text.key;
  const r = message.results;
  if (r === undefined || r === null) return null;

  const kind = listOf(message);
  const first = message.first ?? 1;

  if (kind === 'search' && Array.isArray(r)) {
    const found = r as BedSearchRow[];
    // a card shown again is the whole of its message: the count in the text belongs to the list it came from
    const total = message.list ? found.length : Math.max(found.length, Number(typeof message.text === 'string' ? 0 : message.text.values?.n ?? 0));
    const rows = all ? found : found.slice(0, FIRST);
    if (rows.length === 0) return null;
    // said once above the list when every count on it is old, so it is not skipped card after card (D5)
    const allOld = found.length > 1 && found.every((s) => isOldCount(s.dataAgeSeconds));
    return (
      <>
      {allOld ? <OldCountAdvice forWholeList data-testid="chat-old-count-advice-all" /> : null}
      <ol data-testid="chat-results-beds" start={first} style={listStyle} aria-label={intl.formatMessage({ id: 'chat.intent.search_beds' })}>
        {rows.map((s, i) => {
          const holdable = s.groups.some((g) => g.open > 0);
          return (
            <li key={s.shelterId} ref={i === FIRST ? nextRef : undefined} tabIndex={i === FIRST ? -1 : undefined} style={cardStyle} data-testid="chat-result-bed">
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
                <span style={{ fontWeight: weight.semibold, color: color.text }}>{first + i}. {s.shelterName}</span>
                {s.county && s.dvShelter === false ? <span style={{ color: color.textTertiary, fontSize: text.xs }}>{s.county}</span> : null}
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: text.sm, color: color.textSecondary, marginTop: 4 }}>
                {s.groups.length === 0 ? <span data-testid="chat-result-no-counts">{intl.formatMessage({ id: 'chat.card.noCounts' })}</span> : null}
                {s.groups.map((g) => (
                  <span key={g.populationType} data-testid="chat-result-open">
                    {s.groups.length > 1 ? `${intl.formatMessage({ id: `chat.population.${g.populationType}` })}: ` : ''}
                    {intl.formatMessage({ id: 'chat.card.beds' }, { n: g.open })}
                    {g.temporary > 0 ? ` ${intl.formatMessage({ id: 'search.includesTemporary' }, { count: g.temporary })}` : ''}
                  </span>
                ))}
                <DataAge dataAgeSeconds={s.dataAgeSeconds} />
                {located ? (
                  <span data-testid="chat-result-distance">
                    {s.distanceMiles != null
                      ? intl.formatMessage({ id: 'search.near.miles' }, { miles: intl.formatNumber(s.distanceMiles, { maximumFractionDigits: 1 }) })
                      : intl.formatMessage({ id: 'search.near.noDistance' })}
                  </span>
                ) : null}
                {s.requiresVerificationCall ? <span>{intl.formatMessage({ id: 'chat.card.callFirst' })}</span> : null}
              </div>
              {/* rules are never shown for a DV-flagged shelter (D6) */}
              {s.dvShelter === false ? <RuleTags rules={s.constraints} filters={filters} data-testid="chat-result-tags" /> : null}
              {s.dvShelter === false && (s.constraints?.curfewTime || s.constraints?.maxStayDays) ? (
                <div data-testid="chat-result-facts" style={{ marginTop: 4, fontSize: text.sm, color: color.textSecondary }}>
                  {[s.constraints.curfewTime ? `${intl.formatMessage({ id: 'search.curfew' })}: ${clockTime(s.constraints.curfewTime, intl.locale)}` : '',
                    s.constraints.maxStayDays ? `${intl.formatMessage({ id: 'search.maxStay' })}: ${s.constraints.maxStayDays} ${intl.formatMessage({ id: 'search.days' })}` : ''].filter(Boolean).join(' · ')}
                </div>
              ) : null}
              {(!allOld || s.dvShelter !== false) && isOldCount(s.dataAgeSeconds) ? <OldCountAdvice ageSeconds={s.dataAgeSeconds} screening={s.dvShelter !== false} data-testid="chat-old-count-advice" /> : null}
              {s.dvShelter ? (
                <ScreeningButtons shelterId={s.shelterId} target={{ name: s.shelterName, groups: s.groups.filter((g) => g.open > 0).map((g) => g.populationType), counted: s.groups.length > 0 }} onNavigate={onNavigate} />
              ) : s.dvShelter === false ? (
                <>
                  <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {holdable ? (
                      <button type="button" style={secondaryBtn} data-testid="chat-result-hold" onClick={() => onChip({ kind: 'hold', shelter: toShelterOption(s), text: { key: 'chat.card.hold' } })}>
                        {intl.formatMessage({ id: 'chat.card.hold' })}
                      </button>
                    ) : null}
                    <button type="button" style={secondaryBtn} data-testid="chat-result-details-toggle" aria-expanded={open.has(s.shelterId)} aria-controls={`${uid}-${s.shelterId}`}
                      aria-label={intl.formatMessage({ id: 'chat.card.detailsFor' }, { shelter: s.shelterName })} onClick={() => toggle(s.shelterId)}>
                      {intl.formatMessage({ id: 'chat.card.details' })}
                    </button>
                  </div>
                  {open.has(s.shelterId) ? <Details row={s} id={`${uid}-${s.shelterId}`} /> : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ol>
      {rows.length < total ? (
        <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: text.sm, color: color.textSecondary }}>
          <span data-testid="chat-results-shown">{intl.formatMessage({ id: 'chat.results.showing' }, { shown: rows.length, total })}</span>
          {rows.length < found.length ? (
            <button type="button" style={secondaryBtn} data-testid="chat-results-show-all" onClick={() => setAll(true)}>
              {intl.formatMessage({ id: 'chat.results.showAll' })}
            </button>
          ) : null}
        </div>
      ) : null}
      </>
    );
  }

  // holds at the user's own shelter: the same rows, with "Client arrived" in place of Release
  const staffHolds = key === 'chat.result.shelterHolds';
  if ((kind === 'holds' || staffHolds) && Array.isArray(r)) {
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
              {staffHolds ? (
                <button type="button" style={secondaryBtn} data-testid="chat-result-arrived" onClick={() => onChip({ kind: 'arrive', hold: h, text: { key: 'chat.card.arrived' } })}>
                  {intl.formatMessage({ id: 'chat.card.arrived' })}
                </button>
              ) : (
                <button type="button" style={secondaryBtn} data-testid="chat-result-release" onClick={() => onChip({ kind: 'release', reservationId: h.id, text: { key: 'chat.card.release' } })}>
                  {intl.formatMessage({ id: 'chat.card.release' })}
                </button>
              )}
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
      <>
        <ul data-testid="chat-results-referrals" style={listStyle}>
          {rows.map((t) => (
            <li key={t.id} style={cardStyle}>
              <div style={{ fontWeight: weight.semibold, color: color.text }}>{t.shelterName ?? ''}</div>
              <div style={{ fontSize: text.sm, color: color.textSecondary, marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <span>{intl.formatMessage({ id: 'chat.card.status' }, { status: screeningStatusLabel(t.status, intl) })}</span>
                {t.expiresAt ? <span>{intl.formatMessage({ id: 'chat.card.expires' }, { time: intl.formatTime(new Date(t.expiresAt), { hour: 'numeric', minute: '2-digit' }) })}</span> : null}
              </div>
            </li>
          ))}
        </ul>
        <Link to="/outreach/my-holds" data-testid="chat-results-referrals-page"
          style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, color: color.primaryText, fontWeight: weight.semibold }}>
          {intl.formatMessage({ id: 'referral.seeAll' })}
        </Link>
      </>
    );
  }

  if (key === 'chat.rules.phone.set') {
    return <CallLink phone={(r as { phone: string }).phone} />;
  }

  if (key === 'chat.result.myCounts' && Array.isArray(r)) {
    const rows = r as CountRow[];
    return (
      <ul data-testid="chat-results-counts" style={listStyle}>
        {rows.map((c) => (
          <li key={c.populationType} style={cardStyle}>
            <div style={{ fontWeight: weight.semibold, color: color.text }}>{intl.formatMessage({ id: `chat.population.${c.populationType}` })}</div>
            <div style={{ fontSize: text.sm, color: color.text, marginTop: 4 }}>{intl.formatMessage({ id: 'chat.card.counts' }, { open: c.open, occupied: c.occupied, total: c.total, held: c.held })}</div>
            <div style={{ marginTop: 4 }}><DataAge dataAgeSeconds={c.ageSeconds} /></div>
          </li>
        ))}
      </ul>
    );
  }

  if (key === 'chat.result.waitingReferrals') {
    return <div style={{ marginTop: 8 }}><button type="button" style={secondaryBtn} data-testid="chat-open-dashboard" onClick={() => onNavigate('/coordinator')}>{intl.formatMessage({ id: 'chat.card.openDashboard' })}</button></div>;
  }

  if ((key === 'chat.result.notUpdated' || key === 'chat.result.howFull') && Array.isArray(r)) {
    const rows = r as OldCountRow[];
    return (
      <>
        {rows.length > 0 ? (
          <ul data-testid="chat-results-old-counts" style={listStyle}>
            {rows.slice(0, all ? rows.length : FIRST).map((o) => (
              <li key={o.id} style={cardStyle}>
                <div style={{ fontWeight: weight.semibold, color: color.text }}>{o.name}</div>
                <div style={{ marginTop: 4 }}><DataAge dataAgeSeconds={o.ageSeconds} /></div>
              </li>
            ))}
          </ul>
        ) : null}
        <div style={{ marginTop: 8, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {rows.length > FIRST && !all ? (
            <button type="button" style={secondaryBtn} data-testid="chat-results-show-all" onClick={() => setAll(true)}>{intl.formatMessage({ id: 'chat.results.showAll' })}</button>
          ) : null}
          <button type="button" style={secondaryBtn} data-testid="chat-open-shelters" onClick={() => onNavigate('/admin#shelters')}>{intl.formatMessage({ id: 'chat.card.openShelters' })}</button>
        </div>
      </>
    );
  }

  if (key === 'chat.result.updated' && Array.isArray(r)) {
    const rows = r as Array<{ unit: string; occupied: number; total?: number; overflow?: number; capacity?: boolean }>;
    return (
      <ul data-testid="chat-results-updated" style={listStyle}>
        {rows.map((u) => (
          <li key={u.unit} style={{ ...cardStyle, fontSize: text.sm, color: color.text }}>
            {u.capacity
              ? intl.formatMessage({ id: 'chat.card.capacityNow' }, { population: intl.formatMessage({ id: `chat.population.${u.unit}` }), total: u.total ?? 0, overflow: u.overflow ?? 0 })
              : intl.formatMessage({ id: 'chat.card.occupiedNow' }, { population: intl.formatMessage({ id: `chat.population.${u.unit}` }), n: u.occupied })}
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

  if (key === 'chat.dv.referralRequired' || key === 'chat.rules.dv') {
    const { referralShelterId } = r as { referralShelterId: string };
    return <ScreeningButtons shelterId={referralShelterId} target={screeningTarget(referralShelterId)} onNavigate={onNavigate} onChip={onChip} />;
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
