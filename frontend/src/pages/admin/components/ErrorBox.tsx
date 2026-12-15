import { useIntl } from 'react-intl';
import { color } from '../../../theme/colors';
import { text, weight } from '../../../theme/typography';
import { RateLimitedNotice } from '../../../components/RateLimitedNotice';

/**
 * Admin error banner. Announced to screen readers (role="alert"); when
 * {@code onRetry} is given it renders a Retry button so a 429/5xx during a
 * crisis reads as "could not load, try again" instead of an empty table (#224).
 */
export function ErrorBox({ message, onRetry, testId, retryAfterSeconds }: {
  message: string; onRetry?: () => void; testId?: string;
  /** when the failure was a 429 with a Retry-After hint, render the shared countdown instead (#224 leftover, chat task 6.13) */
  retryAfterSeconds?: number;
}) {
  const intl = useIntl();
  if (retryAfterSeconds !== undefined && onRetry) {
    return <RateLimitedNotice retryAfterSeconds={retryAfterSeconds} onRetry={onRetry} testId={testId ? `${testId}-rate-limited` : undefined} />;
  }
  return (
    <div
      role="alert"
      data-testid={testId}
      style={{
        backgroundColor: color.errorBg, color: color.error, padding: '14px 18px',
        borderRadius: 12, marginBottom: 16, fontSize: text.base, fontWeight: weight.medium,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
      }}
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          data-testid={testId ? `${testId}-retry` : undefined}
          style={{
            background: 'transparent', color: color.error, border: `1px solid ${color.error}`,
            borderRadius: 8, padding: '6px 14px', fontSize: text.base, fontWeight: weight.semibold, cursor: 'pointer',
          }}
        >
          {intl.formatMessage({ id: 'admin.retry' })}
        </button>
      )}
    </div>
  );
}
