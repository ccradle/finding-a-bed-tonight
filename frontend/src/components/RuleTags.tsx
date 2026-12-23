import { useIntl } from 'react-intl';
import { ruleTags, type StoredRules } from '../utils/ruleTags';
import { color } from '../theme/colors';
import { text, weight } from '../theme/typography';

/**
 * Why a result matched, and what could stop someone at the door. Never pass a DV shelter, or one whose
 * kind is not known: callers check `dvShelter === false` first (shelter-facts-in-answers D6).
 */
export function RuleTags({ rules, filters, 'data-testid': testId }: { rules?: StoredRules | null; filters: readonly string[]; 'data-testid': string }) {
  const intl = useIntl();
  const tags = ruleTags(rules, filters);
  if (tags.length === 0) return null;
  return (
    <ul data-testid={testId} style={{ listStyle: 'none', margin: '6px 0 0', padding: 0, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {tags.map((tag) => (
        <li key={tag.id} style={{
          padding: '2px 8px', borderRadius: 6, fontSize: text.sm, fontWeight: weight.semibold,
          backgroundColor: tag.matched ? color.successBg : color.warningBg, color: tag.matched ? color.success : color.warning,
          border: `1px solid ${tag.matched ? color.successBorder : color.warning}`,
        }}>
          {tag.matched ? <span aria-hidden="true">✓ </span> : null}{intl.formatMessage({ id: tag.id })}
        </li>
      ))}
    </ul>
  );
}
