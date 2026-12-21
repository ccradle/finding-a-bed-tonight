// Renders the icon set from frontend/src/brand/mark.svg into frontend/public/ (OpenSpec
// brand-refresh, D4). Uses the Chromium that Playwright already installs, so there is no
// extra dependency. Outputs are committed; rerun only when the mark changes:
//   cd e2e/playwright && node scripts/build-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const markSvg = readFileSync(`${repo}frontend/src/brand/mark.svg`, 'utf8');
const d = /\sd="([^"]+)"/.exec(markSvg)?.[1];
if (!d) throw new Error('build-icons: no path in mark.svg');

// Brand blue and white: the light values of --color-primary and --color-header-text.
const BG = '#1a56db';
const FG = '#ffffff';

/** A tile: background (rounded by `radius` percent, 0 = full bleed) with the mark at `scale`. */
function tile(radius, scale) {
  const s = 64 * scale; const o = (64 - s) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${(radius * 64) / 100}" fill="${BG}"/><path transform="translate(${o} ${o}) scale(${scale})" fill="${FG}" fill-rule="evenodd" d="${d}"/></svg>\n`;
}

const pub = `${repo}frontend/public/`;
writeFileSync(`${pub}favicon.svg`, tile(20, 0.72), 'utf8');

const pngs = [
  ['icon-192.png', 192, tile(22, 0.62)],
  ['icon-512.png', 512, tile(22, 0.62)],
  // Maskable: full bleed, mark inside the central 80% safe zone.
  ['icon-maskable-512.png', 512, tile(0, 0.5)],
  // iOS rounds the corners itself and does not want transparency.
  ['apple-touch-icon.png', 180, tile(0, 0.62)],
];
const browser = await chromium.launch();
for (const [name, size, svg] of pngs) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `)}</body>`);
  await page.screenshot({ path: `${pub}${name}`, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  await page.close();
  console.log(`wrote frontend/public/${name}`);
}
await browser.close();
console.log('wrote frontend/public/favicon.svg');
