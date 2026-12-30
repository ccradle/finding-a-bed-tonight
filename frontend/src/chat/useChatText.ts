import { useCallback } from 'react';
import { useIntl, type IntlShape } from 'react-intl';
import type { Text } from './dialogue/types';

/**
 * The values the reducer hands over as a code for this layer to put into words, by the
 * name of the placeholder they fill. The reducer never touches i18n, so these need a
 * second lookup here. Each entry is the prefix of the message keys that hold the words.
 *
 * Every other value is shown exactly as given. That matters for names: a shelter or a
 * county is named by a CoC admin, and a name such as "VETERAN" or "chat.title" must be
 * shown as that name. So the lookup is decided by the placeholder, never by what the
 * value looks like.
 */
export const LOOKED_UP_VALUES: Record<string, string> = {
  population: 'chat.population.',
  urgency: 'chat.urgency.',
  period: 'chat.period.',
};

/** A reducer `Text` in words. Pure, so it can be tested without a component. */
export function renderChatText(intl: IntlShape, t: Text | string): string {
  if (typeof t === 'string') return t;
  const values: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(t.values ?? {})) {
    const prefix = LOOKED_UP_VALUES[k];
    if (prefix && typeof v === 'string' && v !== '') {
      // the reducer gives either the bare code (SINGLE_ADULT) or the whole key
      const id = v.startsWith(prefix) ? v : `${prefix}${v}`;
      values[k] = intl.messages[id] !== undefined ? intl.formatMessage({ id }) : v;
    } else {
      values[k] = v;
    }
  }
  return intl.formatMessage({ id: t.key }, values);
}

/** Renders a reducer `Text` through react-intl. */
export function useChatText(): (t: Text | string) => string {
  const intl = useIntl();
  return useCallback((t: Text | string): string => renderChatText(intl, t), [intl]);
}
