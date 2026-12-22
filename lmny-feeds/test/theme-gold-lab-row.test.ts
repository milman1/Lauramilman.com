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

describe('homepage gold and lab-grown rows', () => {
  it('keeps each editorial jewelry group curated, available and distinct', () => {
    const home = themeJson('templates/index.json');
    const edit = home.sections.edit;
    expect(edit.type).toBe('lmn-edit');
    const products = (edit.block_order || []).map(id => edit.blocks?.[id]?.settings);
    expect(new Set(products.map(p => p?.product)).size).toBe(products.length);
    for (const group of ['high', 'left', 'right']) {
      const picks = products.filter(p => p?.group === group);
      expect(picks.length).toBeGreaterThanOrEqual(4);
      expect(picks.every(p => !!p?.product)).toBe(true);
    }
    expect(themeFile('sections/lmn-edit.liquid')).toContain('block.settings.product.available and shown < 4');
    const legacy = themeFile('sections/lmh-product-row.liquid');
    expect(legacy).toContain('assign feature_cap = 4');
    expect(legacy).toContain('data-lmh-row-scroll');
    expect(themeFile('assets/lmny-home.css')).toContain('.lmh-row__extra-track');
    expect(JSON.stringify(edit)).not.toMatch(/royal chain|midas|back vault/i);
  });

  it('links lab-grown jewelry separately from the loose diamond price tiers', () => {
    const home = themeJson('templates/index.json');
    expect(home.sections.edit.settings).toMatchObject({
      left_link: '/collections/lab-grown-diamond-jewelry',
      high_link: '/collections/lab-grown-diamond-jewelry?sort_by=price-descending',
      right_link: '/collections/gold-jewelry',
    });
    const prices = home.sections.prices;
    expect(prices.type).toBe('lmn-prices');
    expect(prices.settings?.title).toBe('Shop lab-grown diamonds by price');
    const tiers = (prices.block_order || []).map(id => prices.blocks?.[id]?.settings);
    expect(tiers.map(t => t?.link)).toEqual([
      '/collections/lab-grown-diamonds?max_price=500',
      '/collections/lab-grown-diamonds?max_price=1000',
      '/collections/lab-grown-diamonds?min_price=1000&max_price=2500',
      '/collections/lab-grown-diamonds?min_price=2500',
    ]);
    expect(JSON.stringify(home.sections.edit)).not.toMatch(/under \$1,000|peaceful/i);
  });
});
