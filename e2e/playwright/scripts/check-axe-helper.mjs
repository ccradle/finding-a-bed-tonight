// Every accessibility scan in tests/ starts from helpers/axe.ts (#370): a scan built directly opens
// a second page, after which the test's own page sometimes stopped drawing in CI.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = new URL('../tests/', import.meta.url);
const bad = readdirSync(dir)
  .filter((name) => name.endsWith('.ts'))
  .filter((name) => /new AxeBuilder|from '@axe-core\/playwright'/.test(readFileSync(join(dir.pathname.replace(/^\/([A-Za-z]:)/, '$1'), name), 'utf8')));
if (bad.length) {
  console.error(`These tests build an accessibility scan directly. Use axeScan(page) from helpers/axe.ts:\n  ${bad.join('\n  ')}`);
  process.exit(1);
}
