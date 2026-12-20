import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

function themeJson(path: string): {
  sections: Record<string, { type?: string; settings?: Record<string, unknown>; block_order?: string[]; blocks?: Record<string, { type?: string; settings?: Record<string, string> }> }>;
  order: string[];
} {
  const text = themeFile(path).replace(/\/\*[\s\S]*?\*\//g, '');
  return JSON.parse(text);
}

const LAB = [
  "lab-grown-oval-studs-earring-prong-north-south",
  "lab-grown-round-solitaire-pendant-prong-not-applicable",
  "lab-grown-round-diamond-tennis-bracelet-054-ct-14k-white-gold-bc4494a",
  "lab-grown-round-eternity-band-eternity-band-prong-not-applicable"
];

describe('homepage gold and lab-grown rows', () => {
  it('keeps the product-row section able to scroll a longer edit', () => {
    const liquid = themeFile('sections/lmh-product-row.liquid');
    const css = themeFile('assets/lmny-home.css');
    expect(liquid).toContain('assign feature_cap = 4');
    expect(liquid).toContain('data-lmh-row-scroll');
    expect(css).toContain('.lmh-row__extra-track');
    expect(liquid.toLowerCase()).not.toContain('royal chain');
  });

  it('moves gifts under $1,000 into one homepage row', () => {
    const home = themeJson('templates/index.json');
    expect(home.order).not.toContain('gold');
    expect(home.order).not.toContain('lab-grown');
    expect(home.sections.gifts.type).toBe('lmh-gifts');
    expect(home.sections.gifts.settings?.link_url).toBe('/collections/under-2500?filter.v.price.lte=1000');
    expect(JSON.stringify(home.sections.gifts).toLowerCase()).not.toContain('peaceful');
  });
});
