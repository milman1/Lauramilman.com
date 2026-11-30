import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const themeFile = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('suppliers never appear in public page HTML', () => {
  it('product cards drop supplier, import and review tags from data-tags', () => {
    const card = themeFile('snippets/product-card.liquid');
    expect(card).not.toMatch(/product\.tags \| join/);
    for (const marker of ['alyce', 'backvault', 'belgium', 'lgd', 'namdar', 'eric-originals', 'royal-chain', 'supplier', 'source-product', '-import', '-feed', '-review']) {
      expect(card).toContain(`pc_t contains '${marker}'`);
    }
  });

  it('the colored diamond page data drops supplier-named tags', () => {
    const colored = themeFile('sections/colored-diamond-filter.liquid');
    expect(colored).not.toContain('"tags":{{ product.tags | json }}');
    expect(colored).toMatch(/unless tl contains 'belgium' or tl contains 'lgd'/);
  });

  it('no script shipped to the browser names the estate supplier', () => {
    // Liquid comments are stripped server-side; this line sits inside <script>.
    expect(themeFile('sections/main-product.liquid')).not.toContain('(backvault_feed.video) can disappear');
  });
});
