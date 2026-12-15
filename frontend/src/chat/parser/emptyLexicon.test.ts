import { describe, it, expect } from 'vitest';
import en from '../../i18n/en.json';
import es from '../../i18n/es.json';
import { buildGrammar, parseUtterance } from './parser';

/**
 * Regression for the first nginx run of chat-command.spec: `useActiveCounties`
 * returns [] until its request resolves, the grammar was built from that, and the
 * compiler threw "Slot {county} has an empty lexicon" inside render, blanking the
 * whole PWA. An empty lexicon must compile to a slot that cannot match.
 */
describe('grammar with an empty county lexicon', () => {
  const g = buildGrammar({ en, es, counties: [] });

  it('builds without throwing', () => {
    expect(g.templates.length).toBeGreaterThan(0);
  });

  it('still parses sentences that do not name a county', () => {
    const p = parseUtterance(g, 'find beds for a single adult', 'en');
    expect(p?.intent).toBe('search_beds');
    expect(p?.slots.population).toBe('SINGLE_ADULT');
    expect(p?.slots.county).toBeUndefined();
  });

  it('never binds a county when none exist', () => {
    const p = parseUtterance(g, 'beds in wake county', 'en');
    expect(p?.slots.county).toBeUndefined();
  });

  it('binds the county once the list is available', () => {
    const g2 = buildGrammar({ en, es, counties: ['Wake'] });
    expect(parseUtterance(g2, 'beds in wake county', 'en')?.slots.county).toBe('Wake');
  });
});
