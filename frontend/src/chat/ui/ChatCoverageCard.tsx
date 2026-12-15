import { useCallback, useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { api } from '../../services/api';
import { color } from '../../theme/colors';
import { text, weight } from '../../theme/typography';

interface TurnCount { intent: string; outcome: 'matched' | 'miss' | 'fallback'; count: number }

/**
 * Admin "Chat coverage" card (task 6.5, design D8). Reads the backend counters
 * through GET /api/v1/metrics/chat-summary: turns, misses, miss ratio and matched
 * turns by intent. Counts only; there is no text to show. Cumulative since the
 * last backend start and platform-wide, which the note says plainly.
 */
export function ChatCoverageCard() {
  const intl = useIntl();
  const [rows, setRows] = useState<TurnCount[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const data = await api.get<{ turns: TurnCount[] }>('/api/v1/metrics/chat-summary');
      setRows(data?.turns ?? []);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const total = rows?.reduce((n, r) => n + r.count, 0) ?? 0;
  const misses = rows?.filter((r) => r.outcome !== 'matched').reduce((n, r) => n + r.count, 0) ?? 0;
  const ratio = total > 0 ? misses / total : 0;
  const byIntent = (rows ?? [])
    .filter((r) => r.outcome === 'matched' && r.intent !== 'none' && r.count > 0)
    .sort((a, b) => b.count - a.count);

  return (
    <section data-testid="chat-coverage-card" aria-labelledby="chat-coverage-title" style={{ marginTop: 24, padding: 16, border: `1px solid ${color.border}`, borderRadius: 12, backgroundColor: color.bg }}>
      <h3 id="chat-coverage-title" style={{ margin: '0 0 4px', fontSize: text.base, fontWeight: weight.semibold }}>
        {intl.formatMessage({ id: 'chat.coverage.title' })}
      </h3>
      <p style={{ margin: '0 0 12px', fontSize: text.xs, color: color.textTertiary }}>{intl.formatMessage({ id: 'chat.coverage.note' })}</p>
      {error ? (
        <div role="alert" style={{ color: color.error, fontSize: text.sm }}>{intl.formatMessage({ id: 'chat.coverage.error' })}</div>
      ) : rows === null ? null : total === 0 ? (
        <div style={{ color: color.textSecondary, fontSize: text.sm }}>{intl.formatMessage({ id: 'chat.coverage.empty' })}</div>
      ) : (
        <>
          <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12, margin: 0 }}>
            <Stat label={intl.formatMessage({ id: 'chat.coverage.turns' })} value={String(total)} />
            <Stat label={intl.formatMessage({ id: 'chat.coverage.misses' })} value={String(misses)} />
            <Stat label={intl.formatMessage({ id: 'chat.coverage.missRatio' })} value={`${Math.round(ratio * 100)}%`} warn={ratio > 0.3 && total >= 50} />
          </dl>
          {byIntent.length > 0 ? (
            <div style={{ marginTop: 12 }}>
              <div style={{ fontSize: text.sm, fontWeight: weight.semibold, marginBottom: 6 }}>{intl.formatMessage({ id: 'chat.coverage.byIntent' })}</div>
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 4 }}>
                {byIntent.map((r) => (
                  <li key={r.intent} style={{ display: 'flex', justifyContent: 'space-between', fontSize: text.sm, color: color.textSecondary }}>
                    <span>{intl.formatMessage({ id: `chat.intent.${r.intent}` })}</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums', color: color.text }}>{r.count}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function Stat({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div>
      <dt style={{ fontSize: text.xs, color: color.textTertiary }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: text.lg, fontWeight: weight.bold, color: warn ? color.warning : color.text, fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
    </div>
  );
}
