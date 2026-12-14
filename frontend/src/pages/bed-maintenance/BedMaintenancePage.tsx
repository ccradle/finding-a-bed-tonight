import { useCallback, useEffect, useMemo, useState } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { api } from '../../services/api';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';
import { getPopulationTypeLabel } from '../../utils/populationTypeLabels';
import { tableStyle, thStyle, tdStyle } from '../admin/styles';
import { ErrorBox } from '../admin/components/ErrorBox';
import { Spinner } from '../admin/components/Spinner';
import { StateBadge } from './components/StateBadge';
import { ReleaseDialog, type ReleaseIntent } from './components/ReleaseDialog';
import {
  classifyReleaseError, groupHoldsByPair, pairKey, sortHolds, sourceLabelId, type HoldSortKey,
  type BedHoldsResponse, type HoldView, type PairView, type ReleaseAllResponse,
} from './bedMaintenanceHelpers';

/**
 * Bed Maintenance (OpenSpec `bed-maintenance`, #101). COC_ADMIN only — route and
 * nav are gated in App.tsx / Layout.tsx; the backend enforces hasRole('COC_ADMIN').
 *
 * Shows every live hold in the tenant plus the per-shelter beds_on_hold snapshot
 * with diagnostic states. Release cancels the backing hold(s) with a required
 * reason (design D1/D2); transient states are badges only (D5).
 */
export function BedMaintenancePage() {
  const intl = useIntl();
  const [data, setData] = useState<BedHoldsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [intent, setIntent] = useState<ReleaseIntent | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'ok' | 'warn' | 'error'; node: React.ReactNode } | null>(null);
  const [sortKey, setSortKey] = useState<HoldSortKey>('oldest');

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setData(await api.get<BedHoldsResponse>('/api/v1/admin/bed-holds'));
    } catch {
      setLoadError(intl.formatMessage({ id: 'bedMaintenance.loadFailed' }));
    } finally {
      setLoading(false);
    }
  }, [intl]);

  useEffect(() => { void load(); }, [load]);

  const groups = useMemo(() => groupHoldsByPair(data?.holds ?? []), [data]);
  const sortedHolds = useMemo(() => sortHolds(data?.holds ?? [], sortKey), [data, sortKey]);

  const confirmRelease = async (reason: string) => {
    if (!intent) return;
    setBusy(true);
    try {
      if (intent.kind === 'single') {
        await api.post(`/api/v1/admin/bed-holds/${intent.reservationId}/release`, { reason });
        setStatus({ tone: 'ok', node: <FormattedMessage id="bedMaintenance.result.released" /> });
      } else {
        const r = await api.post<ReleaseAllResponse>(
          `/api/v1/admin/bed-holds/shelters/${intent.shelterId}/${intent.populationType}/release-all`, { reason });
        setStatus({ tone: r.failed.length ? 'warn' : 'ok',
          node: <FormattedMessage id="bedMaintenance.result.releasedAll" values={{ released: r.released, failed: r.failed.length }} /> });
      }
      setIntent(null);
    } catch (err) {
      const outcome = classifyReleaseError(err);
      if (outcome === 'conflict') {
        setStatus({ tone: 'warn', node: <FormattedMessage id="bedMaintenance.result.conflict" /> });
        setIntent(null);
      } else if (outcome === 'demo_blocked') {
        setStatus({ tone: 'warn', node: <FormattedMessage id="bedMaintenance.demoBlocked" /> });
        setIntent(null);
      } else {
        setStatus({ tone: 'error', node: <FormattedMessage id="bedMaintenance.result.failed" /> });
      }
    } finally {
      setBusy(false);
      void load();
    }
  };

  const fmtTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

  return (
    <div data-testid="bed-maintenance-page" style={{ maxWidth: 1100, margin: '0 auto', padding: '0 0 40px' }}>
      <div style={{
        background: `linear-gradient(135deg, ${color.headerGradientStart} 0%, ${color.headerGradientMid} 50%, ${color.headerGradientEnd} 100%)`,
        borderRadius: 16, padding: '28px 24px', marginBottom: 20, color: color.textInverse,
        boxShadow: '0 4px 24px rgba(0,0,0,0.15)' }}>
        <h1 data-testid="bed-maintenance-heading"
          style={{ margin: 0, fontSize: text['2xl'], fontWeight: weight.extrabold, letterSpacing: '-0.03em' }}>
          <FormattedMessage id="bedMaintenance.title" />
        </h1>
        <p style={{ margin: '6px 0 0', fontSize: text.base, color: color.headerText }}>
          <FormattedMessage id="bedMaintenance.subtitle" />
        </p>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
        <span style={{ fontSize: text.xs, color: color.textTertiary }} data-testid="bed-maintenance-generated-at">
          {data && <FormattedMessage id="bedMaintenance.generatedAt" values={{ time: fmtTime(data.generatedAt) }} />}
        </span>
        <label style={{ fontSize: text.sm, color: color.text, display: 'inline-flex', gap: 8, alignItems: 'center' }}>
          <FormattedMessage id="bedMaintenance.sort.label" />
          <select value={sortKey} onChange={(e) => setSortKey(e.target.value as HoldSortKey)} data-testid="bed-maintenance-sort"
            style={{ minHeight: 44, padding: '6px 10px', borderRadius: 8, border: `2px solid ${color.border}`, backgroundColor: color.bg,
              color: color.text, fontSize: text.sm }}>
            <option value="oldest">{intl.formatMessage({ id: 'bedMaintenance.sort.oldest' })}</option>
            <option value="shelter">{intl.formatMessage({ id: 'bedMaintenance.sort.shelter' })}</option>
            <option value="population">{intl.formatMessage({ id: 'bedMaintenance.sort.population' })}</option>
          </select>
        </label>
        <button type="button" onClick={() => void load()} disabled={loading} data-testid="bed-maintenance-refresh"
          style={{ padding: '8px 16px', minHeight: 44, borderRadius: 8, border: `2px solid ${color.border}`,
            backgroundColor: color.bg, color: color.text, fontSize: text.sm, fontWeight: weight.semibold, cursor: 'pointer' }}>
          <FormattedMessage id="bedMaintenance.refresh" />
        </button>
      </div>

      {/* Outcome of the last release; polite live region so screen readers hear it without focus moving. */}
      <div role="status" aria-live="polite" data-testid="bed-maintenance-status" style={{ minHeight: status ? undefined : 0 }}>
        {status && (
          <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 12, fontSize: text.sm, fontWeight: weight.medium,
            backgroundColor: status.tone === 'ok' ? color.successBg : status.tone === 'warn' ? color.warningBg : color.errorBg,
            color: status.tone === 'ok' ? color.success : status.tone === 'warn' ? color.warningMidText : color.error,
            border: `1px solid ${status.tone === 'ok' ? color.successBorder : status.tone === 'warn' ? color.warningMid : color.errorBorder}` }}>
            {status.node}
          </div>
        )}
      </div>

      {loading && !data && <div data-testid="bed-maintenance-loading"><Spinner /> <FormattedMessage id="bedMaintenance.loading" /></div>}
      {loadError && <ErrorBox message={loadError} onRetry={() => void load()} testId="bed-maintenance-load-failed" />}

      {data && (
        <>
          <h2 style={{ fontSize: text.lg, fontWeight: weight.bold, color: color.text, margin: '16px 0 8px' }}>
            <FormattedMessage id="bedMaintenance.section.holds" values={{ count: data.holds.length }} />
          </h2>
          {data.holds.length === 0 ? (
            <p data-testid="bed-maintenance-empty" style={{ color: color.textSecondary, fontSize: text.base }}>
              <FormattedMessage id="bedMaintenance.empty" />
            </p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle} data-testid="bed-maintenance-holds-table">
                <thead>
                  <tr>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.shelter" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.population" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.placedBy" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.placed" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.expires" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.state" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.actions" /></th>
                  </tr>
                </thead>
                <tbody>
                  {sortedHolds.map((h: HoldView, i) => (
                    <tr key={h.reservationId} data-testid={`bed-maintenance-hold-${h.reservationId}`}>
                      <td style={tdStyle(i)}>{h.shelterName ?? '—'}</td>
                      <td style={tdStyle(i)}>{getPopulationTypeLabel(h.populationType, intl)}</td>
                      <td style={tdStyle(i)}>
                        {h.createdByDisplayName ?? intl.formatMessage({ id: 'bedMaintenance.unknownUser' })}
                        <span style={{ marginLeft: 6, fontSize: text['2xs'], color: color.textTertiary }}>
                          (<FormattedMessage id={sourceLabelId(h.source)} />)
                        </span>
                      </td>
                      <td style={tdStyle(i)}>{fmtTime(h.createdAt)}</td>
                      <td style={tdStyle(i)}>{fmtTime(h.expiresAt)}</td>
                      <td style={tdStyle(i)}><StateBadge state={h.state} id={h.reservationId} /></td>
                      <td style={tdStyle(i)}>
                        <button type="button" data-testid={`bed-maintenance-release-${h.reservationId}`}
                          onClick={() => setIntent({ kind: 'single', reservationId: h.reservationId, shelterName: h.shelterName ?? '' })}
                          style={{ padding: '6px 14px', minHeight: 40, borderRadius: 8, border: `1px solid ${color.errorMid}`,
                            backgroundColor: color.bg, color: color.errorMid, fontSize: text.xs, fontWeight: weight.bold, cursor: 'pointer' }}>
                          <FormattedMessage id="bedMaintenance.action.release" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h2 style={{ fontSize: text.lg, fontWeight: weight.bold, color: color.text, margin: '24px 0 8px' }}>
            <FormattedMessage id="bedMaintenance.section.pairs" values={{ count: data.pairs.length }} />
          </h2>
          {data.pairs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle} data-testid="bed-maintenance-pairs-table">
                <thead>
                  <tr>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.shelter" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.population" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.bedsOnHold" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.heldCount" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.state" /></th>
                    <th scope="col" style={thStyle}><FormattedMessage id="bedMaintenance.col.actions" /></th>
                  </tr>
                </thead>
                <tbody>
                  {data.pairs.map((p: PairView, i) => {
                    const key = pairKey(p.shelterId, p.populationType);
                    const live = groups.get(key)?.length ?? 0;
                    return (
                      <tr key={key} data-testid={`bed-maintenance-pair-${p.shelterId}-${p.populationType}`}>
                        <td style={tdStyle(i)}>{p.shelterName ?? '—'}</td>
                        <td style={tdStyle(i)}>{getPopulationTypeLabel(p.populationType, intl)}</td>
                        <td style={tdStyle(i)}>{p.bedsOnHold}</td>
                        <td style={tdStyle(i)}>{p.heldCount}</td>
                        <td style={tdStyle(i)}><StateBadge state={p.state} id={`${p.shelterId}-${p.populationType}`} /></td>
                        <td style={tdStyle(i)}>
                          {live > 0 && (
                            <button type="button" data-testid={`bed-maintenance-release-all-${p.shelterId}-${p.populationType}`}
                              onClick={() => setIntent({ kind: 'all', shelterId: p.shelterId, populationType: p.populationType,
                                shelterName: p.shelterName ?? '', count: live })}
                              style={{ padding: '6px 14px', minHeight: 40, borderRadius: 8, border: `1px solid ${color.errorMid}`,
                                backgroundColor: color.bg, color: color.errorMid, fontSize: text.xs, fontWeight: weight.bold, cursor: 'pointer' }}>
                              <FormattedMessage id="bedMaintenance.action.releaseAll" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {intent && (
        <ReleaseDialog intent={intent} busy={busy} onCancel={() => !busy && setIntent(null)} onConfirm={confirmRelease} />
      )}
    </div>
  );
}
