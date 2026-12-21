// Writes public/brand-tokens.css from src/global.css. Run: npm run build:brand-tokens
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildBrandTokensCss } from '../src/brand/brandTokens.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const css = readFileSync(`${root}src/global.css`, 'utf8').replace(/\r\n/g, '\n');
writeFileSync(`${root}public/brand-tokens.css`, buildBrandTokensCss(css), 'utf8');
console.log('wrote public/brand-tokens.css');
