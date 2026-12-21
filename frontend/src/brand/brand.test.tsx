import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MARK_PATH, MARK_VIEWBOX, Mark } from './Mark';
import { Wordmark } from './Wordmark';

const at = (p: string) => resolve(__dirname, p);
const read = (p: string) => readFileSync(at(p), 'utf8');

describe('brand mark (OpenSpec brand-refresh)', () => {
  it('the component draws exactly the path in mark.svg, the single source', () => {
    const svg = read('./mark.svg');
    expect(svg).toContain(`d="${MARK_PATH}"`);
    expect(svg).toContain(`viewBox="${MARK_VIEWBOX}"`);
  });

  it('is one colour that follows the text colour, and is hidden from assistive technology', () => {
    const html = renderToStaticMarkup(<Mark size={16} />);
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('width="16"');
    expect(html).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(read('./mark.svg')).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('the wordmark keeps the name as live text beside the mark', () => {
    const html = renderToStaticMarkup(<Wordmark>Finding A Bed Tonight</Wordmark>);
    expect(html).toContain('>Finding A Bed Tonight</span>');
    expect(html.indexOf('<svg')).toBeLessThan(html.indexOf('Finding A Bed Tonight'));
    expect(html).toContain('white-space:nowrap');
  });
});

describe('icon set matches the manifest (the gate that two missing icons got past)', () => {
  const viteConfig = read('../../vite.config.ts');
  const indexHtml = read('../../index.html');
  const manifestIcons = [...viteConfig.matchAll(/src:\s*'(\/[^']+\.(?:png|svg))'/g)].map((m) => m[1]);
  const linkIcons = [...indexHtml.matchAll(/<link[^>]+rel="(?:icon|apple-touch-icon|mask-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);

  it('the manifest names 192 and 512 icons and a maskable one; the page names a tab icon and an Apple touch icon', () => {
    expect(manifestIcons).toEqual(expect.arrayContaining(['/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']));
    expect(viteConfig).toMatch(/icon-maskable-512\.png'[^}]*purpose:\s*'maskable'/);
    expect(linkIcons).toEqual(expect.arrayContaining(['/favicon.svg', '/apple-touch-icon.png']));
  });

  it('every icon the manifest or the page names exists in public/', () => {
    const missing = [...manifestIcons, ...linkIcons].filter((p) => !existsSync(at(`../../public${p}`)));
    expect(missing, `missing from frontend/public: ${missing.join(', ')}`).toEqual([]);
  });

  it('PNG icons are real PNGs of the stated size', () => {
    const sizes: Record<string, number> = { '/icon-192.png': 192, '/icon-512.png': 512, '/icon-maskable-512.png': 512, '/apple-touch-icon.png': 180 };
    for (const [p, size] of Object.entries(sizes)) {
      const buf = readFileSync(at(`../../public${p}`));
      expect(buf.subarray(1, 4).toString('latin1'), p).toBe('PNG');
      expect(buf.readUInt32BE(16), `${p} width`).toBe(size);
      expect(buf.readUInt32BE(20), `${p} height`).toBe(size);
    }
  });

  it('the tab icon is the product mark, not the build tool default', () => {
    const favicon = read('../../public/favicon.svg');
    expect(favicon).toContain(MARK_PATH);
    expect(favicon).not.toContain('#863bff');
  });

  it('the product name is unchanged in the manifest', () => {
    expect(viteConfig).toMatch(/name:\s*'Finding A Bed Tonight'/);
    expect(viteConfig).toMatch(/short_name:\s*'FABT'/);
  });
});
