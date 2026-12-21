import type { ReactNode } from 'react';
import { Mark } from './Mark';

/**
 * Mark plus the product name as live text (OpenSpec brand-refresh, D7). The name is passed in
 * so the caller keeps choosing the full or short form and its translation; the mark itself is
 * decorative and hidden from assistive technology, so the accessible name stays the text.
 */
export function Wordmark({ children, markSize = 24, gap = 8 }: { children: ReactNode; markSize?: number; gap?: number }) {
  return (
    <span data-testid="brand-wordmark" style={{ display: 'inline-flex', alignItems: 'center', gap, whiteSpace: 'nowrap' }}>
      <Mark size={markSize} />
      <span>{children}</span>
    </span>
  );
}
