import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs module shared with the build script
import { buildBrandTokensCss, extractTokens } from './brandTokens.mjs';

const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8').replace(/\r\n/g, '\n');

describe('brand-tokens.css (OpenSpec brand-refresh: one token source for app and site)', () => {
  const globalCss = read('../global.css');

  it('the committed file equals a fresh generation', () => {
    const fresh: string = buildBrandTokensCss(globalCss);
    const committed = read('../../public/brand-tokens.css');
    if (committed !== fresh) {
      const pairs = (s: string) => new Set(s.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('--')));
      const a = pairs(committed); const b = pairs(fresh);
      const differing = [...b].filter((l) => !a.has(l)).concat([...a].filter((l) => !b.has(l)))
        .map((l) => l.split(':')[0]);
      throw new Error(
        `public/brand-tokens.css is out of date. Run "npm run build:brand-tokens". Tokens that differ: ${[...new Set(differing)].join(', ') || '(layout only)'}`,
      );
    }
  });

  it('exports light and dark values, and every dark token has a light one', () => {
    const { light, dark } = extractTokens(globalCss) as { light: [string, string][]; dark: [string, string][] };
    const lightMap = new Map(light);
    expect(lightMap.get('--color-primary')).toBeDefined();
    expect(lightMap.get('--font-sans')).toBeDefined();
    expect(dark.length).toBeGreaterThan(20);
    for (const [k] of dark) expect(lightMap.has(k), k).toBe(true);
    expect(buildBrandTokensCss(globalCss)).toContain('@media (prefers-color-scheme: dark)');
  });

  it('carries no comments or non-token rules from the app stylesheet', () => {
    const out: string = buildBrandTokensCss(globalCss);
    expect(out.split('\n').slice(1).join('\n')).not.toMatch(/\/\*/);
    expect(out).not.toMatch(/focus-visible|fabt-|body|html/);
  });

  it('fails loudly on a stylesheet with no dark block', () => {
    expect(() => buildBrandTokensCss(':root { --color-bg: #fff; }')).toThrow(/dark/);
  });
});
