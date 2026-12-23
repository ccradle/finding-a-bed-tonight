import { FormattedMessage } from 'react-intl';
import { text, weight } from '../theme/typography';
import { color } from '../theme/colors';
import { oldCountAdvice } from '../utils/countAge';

interface OldCountAdviceProps {
  /** Age of the count in seconds; null when the time of the last report is not known. */
  ageSeconds?: number | null;
  /** The shelter takes people only after a screening request is accepted: a phone call is not enough. */
  screening?: boolean;
  /** Said once for a whole list in which every count is old. */
  forWholeList?: boolean;
  'data-testid'?: string;
}

/**
 * The sentence shown beside an old count: words, not colour or a tooltip
 * (shelter-facts-in-answers D5). It gives no phone number and blocks nothing.
 */
export function OldCountAdvice({ ageSeconds, screening, forWholeList, 'data-testid': testId }: OldCountAdviceProps) {
  const message = forWholeList ? { id: 'data.age.advice.all' } : oldCountAdvice(ageSeconds, screening);
  return (
    <p
      data-testid={testId}
      style={{
        margin: '8px 0 0', padding: '8px 12px', borderRadius: 8,
        backgroundColor: color.warningBg, color: color.text,
        borderLeft: `4px solid ${color.warning}`,
        fontSize: text.sm, fontWeight: weight.medium,
      }}
    >
      <FormattedMessage id={message.id} values={message.values} />
    </p>
  );
}
