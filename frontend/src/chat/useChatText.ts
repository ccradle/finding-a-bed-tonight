import { useCallback } from 'react';
import { useIntl } from 'react-intl';
import type { Text } from './dialogue/types';
import { POPULATION_LABEL_KEYS } from './lexicon/lexicon';

/**
 * Renders a reducer `Text` through react-intl. The reducer never touches i18n,
 * so two kinds of value need a second lookup here:
 *  - a value that is itself a `chat.*` message key (e.g. the population in a recap line);
 *  - a value that is a population enum (counts lines carry the raw unit) → person-first label.
 * Everything else is passed through verbatim.
 */
export function useChatText(): (t: Text | string) => string {
  const intl = useIntl();
  return useCallback(
    (t: Text | string): string => {
      if (typeof t === 'string') return t;
      const values: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(t.values ?? {})) {
        if (typeof v === 'string' && v.startsWith('chat.') && intl.messages[v] !== undefined) {
          values[k] = intl.formatMessage({ id: v });
        } else if (typeof v === 'string' && POPULATION_LABEL_KEYS[v]) {
          values[k] = intl.formatMessage({ id: `chat.population.${v}` });
        } else {
          values[k] = v;
        }
      }
      return intl.formatMessage({ id: t.key }, values);
    },
    [intl],
  );
}
