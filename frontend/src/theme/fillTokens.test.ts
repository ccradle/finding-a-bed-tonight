import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * #229: in dark mode --color-error, --color-warning and --color-success are
 * light tints meant for text on dark surfaces. Used as a button or badge fill
 * under white text they fail WCAG 1.4.3 (e.g. 2.37:1). Fills should use the
 * *-mid tokens, and amber fills take --color-warning-mid-text.
 *
 * Two checks, since there's no jsdom here to render the components:
 * 1. every fill/text token pair passes 4.5:1 in both themes, read straight
 *    from global.css so a token change can't quietly break it
 * 2. no component uses a text-only status token as a backgroundColor
 */

const SRC = join(__dirname, '..');
const css = readFileSync(join(SRC, 'global.css'), 'utf8');

function readTokens(block: string): Record<string, string> {
  const tokens: Record<string, string> = {};
  for (const m of block.matchAll(/(--color-[\w-]+)\s*:\s*(#[0-9a-fA-F]{6})\b/g)) {
    tokens[m[1]] = m[2];
  }
  return tokens;
}

const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
const lightTokens = readTokens(css.slice(0, darkStart));
// Dark mode only overrides some tokens, so fall back to the light value.
const darkTokens = { ...lightTokens, ...readTokens(css.slice(darkStart)) };

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const FILL_PAIRS: Array<[fill: string, text: string]> = [
  ['--color-primary', '--color-text-inverse'],
  ['--color-success-mid', '--color-text-inverse'],
  ['--color-error-mid', '--color-text-inverse'],
  ['--color-warning-mid', '--color-warning-mid-text'],
];

describe('fill tokens', () => {
  for (const [theme, tokens] of [['light', lightTokens], ['dark', darkTokens]] as const) {
    for (const [fill, textToken] of FILL_PAIRS) {
      it(`${textToken} on ${fill} passes AA in ${theme} mode`, () => {
        expect(tokens[fill], `${fill} missing in ${theme}`).toBeDefined();
        expect(tokens[textToken], `${textToken} missing in ${theme}`).toBeDefined();
        expect(contrast(tokens[fill], tokens[textToken])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith('.tsx') && !entry.endsWith('.test.tsx')) out.push(full);
  }
  return out;
}

describe('status colours as fills', () => {
  it('no component uses color.error / warning / success as a backgroundColor', () => {
    // Matches the bare tokens only; errorBg, successMid, warningMid etc. are fine.
    const pattern = /backgroundColor:[^,}\n]*\bcolor\.(error|warning|success)\b(?![A-Za-z])/;
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (pattern.test(line)) offenders.push(`${file.slice(SRC.length + 1)}:${i + 1}`);
      });
    }
    expect(offenders, 'use the *-mid fill tokens instead (see #229)').toEqual([]);
  });
});
