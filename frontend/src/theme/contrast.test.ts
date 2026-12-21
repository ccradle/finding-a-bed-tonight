import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * WCAG 1.4.3 contrast pin for the colour-token pairs the components use (#229).
 *
 * Parses global.css (light `:root` block + `@media (prefers-color-scheme: dark)`
 * override) and asserts every declared (foreground, background) pair meets its
 * AA threshold in BOTH schemes. Pins the dark-mode bug class where a text tint
 * (`--color-error`, `--color-warning`, `--color-success`, `--color-primary`
 * as *text*) was used as a fill, or a fill token (`--color-*-mid`) was used
 * as text on a page surface.
 *
 * Token roles (see colors.ts header):
 *  - `--color-{error,warning,success}`      TEXT on surfaces   (light tints in dark mode)
 *  - `--color-{error,warning,success}-mid`  FILLS under text-inverse (amber needs warning-mid-text)
 *  - `--color-primary` fill / `--color-primary-text` text
 *
 * If this fails after a token edit, fix the token or the component pairing —
 * do not lower the threshold.
 */

const AA_NORMAL = 4.5;

type Scheme = Record<string, string>;

function parseSchemes(css: string): { light: Scheme; dark: Scheme } {
  const rootStart = css.indexOf(':root {');
  const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');
  expect(rootStart).toBeGreaterThanOrEqual(0);
  expect(darkStart).toBeGreaterThan(rootStart);
  const darkEnd = css.indexOf('\n}\n', darkStart);
  const parse = (block: string): Scheme => {
    const out: Scheme = {};
    for (const m of block.matchAll(/--(color-[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\b/g)) {
      out[m[1]] = m[2].toLowerCase();
    }
    return out;
  };
  const light = parse(css.slice(rootStart, darkStart));
  const dark = { ...light, ...parse(css.slice(darkStart, darkEnd)) };
  return { light, dark };
}

function luminance(hex: string): number {
  const ch = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(1) + 0.7152 * ch(3) + 0.0722 * ch(5);
}

export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// [foreground token, background token, minimum ratio]
const PAIRS: ReadonlyArray<[string, string, number]> = [
  // Solid fills under white text (buttons, badges, banners)
  ['color-text-inverse', 'color-primary', AA_NORMAL],
  ['color-text-inverse', 'color-success-mid', AA_NORMAL],
  ['color-text-inverse', 'color-error-mid', AA_NORMAL],
  ['color-text-inverse', 'color-dv', AA_NORMAL],
  ['color-text-inverse', 'color-platform', AA_NORMAL],
  // Countdown text on the platform banner (brand-refresh D5)
  ['color-platform-countdown-warn', 'color-platform', AA_NORMAL],
  ['color-platform-countdown-urgent', 'color-platform', AA_NORMAL],
  // Amber fill takes dark text (#226)
  ['color-warning-mid-text', 'color-warning-mid', AA_NORMAL],
  // Tinted boxes: status text on its own *-bg surface
  ['color-error', 'color-error-bg', AA_NORMAL],
  ['color-warning', 'color-warning-bg', AA_NORMAL],
  ['color-success', 'color-success-bg', AA_NORMAL],
  ['color-primary-text', 'color-primary-light', AA_NORMAL],
  // What's-new strip: body text on the light primary surface (brand-refresh D8)
  ['color-text', 'color-primary-light', AA_NORMAL],
  ['color-primary-text', 'color-bg-highlight', AA_NORMAL],
  // Status + brand text on page surfaces
  ['color-error', 'color-bg', AA_NORMAL],
  ['color-error', 'color-bg-secondary', AA_NORMAL],
  ['color-warning', 'color-bg', AA_NORMAL],
  ['color-warning', 'color-bg-secondary', AA_NORMAL],
  ['color-success', 'color-bg', AA_NORMAL],
  ['color-success', 'color-bg-secondary', AA_NORMAL],
  ['color-primary-text', 'color-bg', AA_NORMAL],
  ['color-primary-text', 'color-bg-secondary', AA_NORMAL],
  ['color-dv-text', 'color-bg', AA_NORMAL],
  // Body text on surfaces
  ['color-text', 'color-bg', AA_NORMAL],
  ['color-text', 'color-bg-secondary', AA_NORMAL],
  // Chat bubbles (chat-command-interface D13): bot = text on bg-secondary (above),
  // user = text on primary-light; secondary text inside either bubble
  ['color-text', 'color-primary-light', AA_NORMAL],
  ['color-text-secondary', 'color-primary-light', AA_NORMAL],
  ['color-text-secondary', 'color-bg-secondary', AA_NORMAL],
  ['color-text-tertiary', 'color-bg-secondary', AA_NORMAL],
  ['color-text', 'color-bg-tertiary', AA_NORMAL],
  ['color-text-secondary', 'color-bg', AA_NORMAL],
  ['color-text-tertiary', 'color-bg', AA_NORMAL],
  ['color-text-muted', 'color-bg', AA_NORMAL],
  ['color-header-text', 'color-header-bg', AA_NORMAL],
  // CriticalNotificationBanner: error-mid text on a white (text-inverse) button
  ['color-error-mid', 'color-text-inverse', AA_NORMAL],
];

// Pairs that are KNOWN to fail in dark mode — the bug class #229 pins. If one
// of these starts passing, the token moved; re-check the role split is intact.
const KNOWN_BAD_DARK: ReadonlyArray<[string, string]> = [
  ['color-text-inverse', 'color-error'],
  ['color-text-inverse', 'color-success'],
  ['color-text-inverse', 'color-warning'],
  ['color-error-mid', 'color-bg'],
  ['color-success-mid', 'color-bg'],
  ['color-primary', 'color-bg'],
];

const css = readFileSync(join(__dirname, '..', 'global.css'), 'utf-8');
const { light, dark } = parseSchemes(css);

describe('colour token contrast (WCAG 2.1 AA, both schemes)', () => {
  it('parses both scheme blocks', () => {
    expect(Object.keys(light).length).toBeGreaterThan(30);
    expect(dark['color-bg']).not.toBe(light['color-bg']);
  });

  for (const [fg, bg, min] of PAIRS) {
    for (const [name, scheme] of [['light', light], ['dark', dark]] as const) {
      it(`${fg} on ${bg} >= ${min}:1 (${name})`, () => {
        expect(scheme[fg], `missing token ${fg}`).toBeDefined();
        expect(scheme[bg], `missing token ${bg}`).toBeDefined();
        const ratio = contrastRatio(scheme[fg], scheme[bg]);
        expect(ratio, `${fg} ${scheme[fg]} on ${bg} ${scheme[bg]} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
      });
    }
  }

  for (const [fg, bg] of KNOWN_BAD_DARK) {
    it(`${fg} on ${bg} is a text/fill role mismatch in dark mode (never pair these)`, () => {
      expect(contrastRatio(dark[fg], dark[bg])).toBeLessThan(AA_NORMAL);
    });
  }
});

describe('contrastRatio', () => {
  it('matches WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
  });
});
