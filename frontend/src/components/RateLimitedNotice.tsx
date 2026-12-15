import { useEffect, useState } from 'react';
import { useIntl } from 'react-intl';
import { color } from '../theme/colors';
import { text, weight } from '../theme/typography';

/**
 * Shared "slowed down" state for a 429 (chat-command-interface task 6.13, from the
 * #224 leftovers). Reads the server's Retry-After hint, counts down, retries once
 * at zero when {@code onRetry} is given, and always offers a manual Retry. Uses
 * role="status" (polite) rather than alert: the user did nothing wrong and
 * nothing is broken, the edge is pacing them.
 */
export function RateLimitedNotice({ retryAfterSeconds, onRetry, testId = 'rate-limited-notice' }: {
  retryAfterSeconds: number;
  onRetry?: () => void;
  testId?: string;
}) {
  const intl = useIntl();
  const [seconds, setSeconds] = useState(Math.max(1, Math.round(retryAfterSeconds)));

  useEffect(() => {
    setSeconds(Math.max(1, Math.round(retryAfterSeconds)));
  }, [retryAfterSeconds]);

  useEffect(() => {
    if (seconds <= 0) return undefined;
    const id = setTimeout(() => setSeconds((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [seconds]);

  useEffect(() => {
    if (seconds === 0 && onRetry) onRetry();
    // onRetry identity changes must not re-fire the auto retry
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds]);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
        padding: '10px 14px', borderRadius: 10, backgroundColor: color.warningBg, color: color.warning,
        fontSize: text.sm, fontWeight: weight.medium,
      }}
    >
      <span>
        {seconds > 0
          ? intl.formatMessage({ id: 'ratelimit.notice' }, { seconds })
          : intl.formatMessage({ id: 'ratelimit.retrying' })}
      </span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          data-testid={`${testId}-retry`}
          style={{
            background: 'transparent', color: color.warning, border: `1px solid ${color.warning}`,
            borderRadius: 8, padding: '8px 14px', minHeight: 44, fontSize: text.sm, fontWeight: weight.semibold, cursor: 'pointer',
          }}
        >
          {intl.formatMessage({ id: 'ratelimit.retryNow' })}
        </button>
      )}
    </div>
  );
}
