/**
 * Task 2.3: counties for the {county} slot come from `GET /api/v1/active-counties`
 * when the sheet opens, through the existing `useActiveCounties` hook (one request
 * per mount; the hook already dedupes StrictMode's double run). The grammar is
 * rebuilt only when the county list changes.
 */
import { useMemo } from 'react';
import { useActiveCounties } from '../../hooks/useActiveCounties';
import { buildCountyLexicon, type Lexicon } from './lexicon';

export function useCountyLexicon(): { lexicon: Lexicon; counties: string[]; loading: boolean } {
  const { counties, loading } = useActiveCounties();
  const lexicon = useMemo(() => buildCountyLexicon(counties), [counties]);
  return { lexicon, counties, loading };
}
