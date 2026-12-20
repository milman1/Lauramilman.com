import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function themeJson(path: string): { sections: Record<string, { type?: string; disabled?: boolean; settings?: Record<string, unknown>; block_order?: string[]; blocks?: Record<string, { settings?: Record<string, string> }> }>; order: string[] } {
  const text = themeFile(path).replace(/\/\*[\s\S]*?\*\//g, '');
  return JSON.parse(text);
}

const BANDS = [
  'polished-chevron-band',
  'diamond-chevron-band',
  'diamond-chevron-polished-band-in-14k-yellow-gold',
  'diamond-chevron-ring-in-14k-yellow-gold',
  'chevron-wire-ring',
  'double-chevron-wire-ring-in-14k-yellow-gold',
];

describe('homepage chain carousel', () => {
  it('preserves the optional chain carousel while hiding its duplicate homepage section', () => {
    const home = themeJson('templates/index.json');
    const liquid = themeFile('sections/lmh-catalog-carousel.liquid');
    const css = themeFile('assets/lmny-home.css');

    expect(home.order).not.toContain('chains-carousel');
    expect(themeFile('sections/lmh-catalog-carousel.liquid')).toContain('data-lmh-carousel');
    expect(BANDS).toHaveLength(6);

    expect(liquid).toContain("'collection,collection_2' | split: ','");
    expect(liquid).toContain('section.settings[field].products');
    expect(liquid).toContain('data-lmh-carousel');
    expect(liquid).toContain("render 'lmh-card'");
    expect(css).toContain('.lmh-carousel { background: var(--lmh-ivory);');

    const publicCopy = liquid;
    expect(publicCopy.toLowerCase()).not.toContain('royal chain');
    expect(publicCopy.toLowerCase()).not.toContain('midas');
    expect(publicCopy.toLowerCase()).not.toContain('back vault');
  });
});
