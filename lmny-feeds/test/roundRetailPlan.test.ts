import { describe, expect, it } from 'vitest';
import { isLooseDiamondFeedListing, planRetailRoundUp, type RetailProduct } from '../src/roundRetailPlan.js';

const product = (over: Partial<RetailProduct> & Pick<RetailProduct, 'handle'>): RetailProduct => ({
  id: over.id ?? `gid://shopify/Product/${over.handle}`,
  status: 'ACTIVE',
  productType: 'Rings',
  tags: [],
  variants: [{ id: 'v1', sku: 'SKU', price: '1912.50', compareAtPrice: null }],
  ...over,
});

describe('round retail plan', () => {
  it('treats loose diamonds as feed listings and leaves them for the next sync', () => {
    expect(isLooseDiamondFeedListing({ handle: 'nd-1', productType: 'Natural Diamond', tags: ['lmny-feed'] })).toBe(true);
    const plan = planRetailRoundUp([
      product({
        handle: 'nd-1',
        productType: 'Natural Diamond',
        tags: ['lmny-feed'],
        variants: [{ id: 'd1', sku: '1', price: '3652.00', compareAtPrice: null }],
      }),
    ]);
    expect(plan.feedListings).toBe(1);
    expect(plan.feedListingsToChange).toBe(1);
    expect(plan.changes).toEqual([]);
    expect(plan.feedChanges[0]).toMatchObject({ handle: 'nd-1', from: 3652, to: 3660 });
  });

  it('plans a one-off round-up for jewelry with cents or an odd ending, and skips a clean price', () => {
    const plan = planRetailRoundUp([
      product({ handle: 'eternity-band' }),
      product({
        handle: 'clean-band',
        variants: [{ id: 'v2', sku: 'SKU2', price: '900.00', compareAtPrice: null }],
      }),
      product({
        handle: 'estate-watch',
        productType: 'Watch',
        variants: [{ id: 'v3', sku: 'W', price: '14748.00', compareAtPrice: '16591.50' }],
      }),
    ]);
    expect(plan.productsToChange).toBe(2);
    expect(plan.changes).toEqual([
      expect.objectContaining({ handle: 'eternity-band', field: 'price', from: 1912.5, to: 1920 }),
      expect.objectContaining({ handle: 'estate-watch', field: 'price', from: 14748, to: 14750 }),
      expect.objectContaining({ handle: 'estate-watch', field: 'compareAtPrice', from: 16591.5, to: 16600 }),
    ]);
  });

  it('skips archived products', () => {
    const plan = planRetailRoundUp([product({ handle: 'old', status: 'ARCHIVED' })]);
    expect(plan.skippedArchived).toBe(1);
    expect(plan.changes).toEqual([]);
  });
});
