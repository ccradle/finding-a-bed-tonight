/**
 * Builds brand-tokens.css from global.css: the custom properties the public site needs
 * so it reads the same colours and type as the app (OpenSpec brand-refresh, design D6).
 *
 * Plain .mjs so the same code runs from the build script and from the unit test that
 * fails when the committed file is out of date.
 */

const PREFIXES = ['--color-', '--font-', '--text-', '--leading-'];

/** Custom-property declarations of one block's body, in source order, comments removed. */
function declarations(body) {
  const out = [];
  const clean = body.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of clean.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    if (PREFIXES.some((p) => m[1].startsWith(p))) out.push([m[1], m[2].trim()]);
  }
  return out;
}

/** Body of the block that opens at `open` (index of its `{`). */
function blockBody(css, open) {
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') { depth -= 1; if (depth === 0) return css.slice(open + 1, i); }
  }
  throw new Error('brandTokens: unbalanced braces in global.css');
}

export function extractTokens(css) {
  const darkAt = css.search(/@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/);
  if (darkAt < 0) throw new Error('brandTokens: no prefers-color-scheme: dark block in global.css');
  const darkMedia = blockBody(css, css.indexOf('{', darkAt));
  const darkRoot = darkMedia.indexOf(':root');
  if (darkRoot < 0) throw new Error('brandTokens: dark block has no :root rule');
  const dark = declarations(blockBody(darkMedia, darkMedia.indexOf('{', darkRoot)));

  // Light values: every top-level :root rule outside media queries, later rules winning.
  const withoutMedia = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
  const light = new Map();
  for (const m of withoutMedia.matchAll(/:root\s*\{/g)) {
    for (const [k, v] of declarations(blockBody(withoutMedia, m.index + m[0].length - 1))) light.set(k, v);
  }
  if (light.size === 0) throw new Error('brandTokens: no tokens found in :root');
  for (const [k] of dark) {
    if (!light.has(k)) throw new Error(`brandTokens: ${k} has a dark value but no light value`);
  }
  return { light: [...light.entries()], dark };
}

export function buildBrandTokensCss(css) {
  const { light, dark } = extractTokens(css);
  const lines = (pairs, indent) => pairs.map(([k, v]) => `${indent}${k}: ${v};`).join('\n');
  return [
    '/* Generated from frontend/src/global.css by scripts/build-brand-tokens.mjs. Do not edit. */',
    ':root {',
    lines(light, '  '),
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    lines(dark, '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
