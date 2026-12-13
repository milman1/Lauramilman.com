import { describe, expect, it, vi } from 'vitest';
import { reconcileExactLabRedirects } from '../src/archiveRedirects.js';
import { exactLabAliases, labSourceHealthy, planLabListings } from '../src/labListingContinuity.js';
import { buildProductSetInput, contentHashFor, handleFor } from '../src/product.js';
import { stoneRowFor } from '../src/supabase-stones.js';
import type { CatalogEntry, Publishable, StoneItem } from '../src/types.js';

const specs = { shape: 'Round', carat: 2.5, color: 'E', clarity: 'VS1' };
const original: CatalogEntry = {
  id: 'gid://shopify/Product/100', handle: 'lg-a1', status: 'ACTIVE',
  tags: [], contentHash: null, mediaCount: 1, imageCount: 1, videoCount: 0,
  gradingLab: 'IGI', certNumber: 'LG123456789', ...specs, carat: String(specs.carat),
  variantSku: 'A1', variantId: 'gid://shopify/ProductVariant/200',
};
const alternate: CatalogEntry = {
  ...original, id: 'gid://shopify/Product/101', handle: 'lg-lu-b1',
  variantSku: 'LU-B1', variantId: 'gid://shopify/ProductVariant/201', status: 'ARCHIVED',
};

function offer(stockRef: string, cost: number, overrides: Partial<StoneItem> = {}): Publishable {
  return {
    item: {
      kind: 'lab', stockRef, lab: 'IGI', certNumber: '123456789', ...specs,
      costUsd: cost, imageUrls: ['https://example.com/stone.jpg'], videoUrls: [],
      supplier: stockRef.startsWith('LU-') ? 'LGD' : undefined,
      ...overrides,
    },
    priced: { retailUsd: cost * 2, marginPct: 0.5 },
  };
}

describe('lab supplier continuity', () => {
  it('retains the live offer even when LGD is substantially cheaper', () => {
    const primary = offer('A1', 1000);
    const plan = planLabListings([offer('LU-B1', 600), primary], [original], true, true);
    expect(plan.kept).toEqual([primary]);
    expect(plan.switches).toBe(0);
  });

  it('keeps the Shopify product, variant, and search reference on verified failover', () => {
    const backup = offer('LU-B1', 600);
    const { kept, switches } = planLabListings([backup], [original, alternate], true, true);
    const { item, priced } = kept[0]!;
    expect(switches).toBe(1);
    expect(handleFor(item)).toBe(original.handle);
    expect(item).toMatchObject({ stockRef: 'A1', sourceStockRef: 'LU-B1', supplier: 'LGD' });
    expect(buildProductSetInput(item, priced, '2026-12-12T00:00:00Z', original)).toMatchObject({
      id: original.id, handle: original.handle,
      variants: [{ id: original.variantId, sku: 'A1', price: '1200.00' }],
      metafields: expect.arrayContaining([expect.objectContaining({
        key: 'source_stock_ref', value: 'LU-B1',
      })]),
    });
    expect(stoneRowFor(item as StoneItem, priced.retailUsd, 'hash', 'now').stock_ref).toBe('A1');
    expect(contentHashFor(item, priced)).not.toBe(contentHashFor({ ...item, sourceStockRef: 'LU-B2' } as StoneItem, priced));
  });

  it('keeps the current supplier after a prior switch and respects that supplier’s feed failure', () => {
    const rebound = { ...original, sourceStockRef: 'LU-B1' };
    const lgd = offer('LU-B1', 750);
    expect(planLabListings([offer('A1', 500), lgd], [rebound], true, true).kept[0]?.item)
      .toMatchObject({ stockRef: 'A1', sourceStockRef: 'LU-B1' });
    expect(labSourceHealthy(rebound, true, false)).toBe(false);
    expect(planLabListings([offer('A1', 500)], [rebound], true, false).kept).toEqual([]);
  });

  it('withholds conflicting specs and requires a known single variant', () => {
    expect(planLabListings([offer('LU-B1', 600, { carat: 2.6 })], [original], true, true).kept).toEqual([]);
    expect(planLabListings([offer('LU-B1', 600)], [{ ...original, variantId: undefined }], true, true).kept).toEqual([]);
  });

  it('reactivates the original identity after the report returns', () => {
    const archived = { ...original, status: 'ARCHIVED', sourceStockRef: 'LU-B1' };
    const plan = planLabListings([offer('A1', 800)], [archived, alternate], true, true);
    expect(plan.kept[0]?.item).toMatchObject({ stockRef: 'A1', sourceStockRef: 'A1' });
  });
});

describe('exact report redirects', () => {
  it('plans verified matches without writes, upgrades managed redirects, and preserves custom destinations', async () => {
    const active = [original, alternate];
    const aliases = exactLabAliases(active, new Set([original.handle]));
    const client = {
      onlineDiamondHandles: vi.fn(async () => new Set([original.handle])),
      archivedDiamondRedirectSpecs: vi.fn(async () => new Map([[alternate.id, { shape: 'Round', carat: '2.5' }]])),
      redirectPaths: vi.fn(),
      redirectProductUrl: vi.fn(async () => []),
      updateProductRedirect: vi.fn(async () => []),
    };
    const path = '/products/lg-lu-b1';
    const oldTarget = '/collections/lab-grown-diamonds?lmny_redirect=lg-lu-b1';
    const target = '/products/lg-a1?lmny_exact_redirect=lg-lu-b1';
    const records = new Map([[path, { id: 'shopify-redirect-id', target: oldTarget }]]);
    expect((await reconcileExactLabRedirects(client, active, aliases, records, true)).plan)
      .toEqual([{ handle: alternate.handle, target }]);
    expect(client.updateProductRedirect).not.toHaveBeenCalled();
    expect((await reconcileExactLabRedirects(client, active, aliases, records, false)).updated).toBe(1);
    expect(client.updateProductRedirect).toHaveBeenCalledWith('shopify-redirect-id', path, target);

    const unavailable = [{ ...original, status: 'ARCHIVED' }, alternate];
    expect((await reconcileExactLabRedirects(client, unavailable, new Map(), records, false)).updated).toBe(1);
    expect(records.get(path)?.target).toContain('lmny_redirect=lg-lu-b1');

    records.set(path, { id: 'merchant-redirect', target: '/pages/diamond-request' });
    expect((await reconcileExactLabRedirects(client, active, aliases, records, false)).updated).toBe(0);
  });

  it('requires the same specs and a currently eligible destination', () => {
    expect(exactLabAliases([original, { ...alternate, color: 'D' }], new Set([original.handle])).size).toBe(0);
    expect(exactLabAliases([original, alternate], new Set()).size).toBe(0);
  });
});
