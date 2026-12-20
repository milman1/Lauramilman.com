import { describe, expect, it, vi } from 'vitest';
import { reconcileStoneRedirects } from '../src/archiveRedirects.js';
import { exactStoneAliases, sourceHealthy, planStoneListings } from '../src/labListingContinuity.js';
import { buildProductSetInput, contentHashFor, handleFor } from '../src/product.js';
import { stoneRowFor } from '../src/supabase-stones.js';
import type { CatalogEntry, Publishable, StoneItem } from '../src/types.js';

const healthy = { lab: true, natural: true, lgd: true, srd: true };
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
    const plan = planStoneListings([offer('LU-B1', 600), primary], [original], healthy);
    expect(plan.kept).toEqual([primary]);
    expect(plan.switches).toBe(0);
  });

  it('keeps the Shopify product, variant, and search reference on verified failover', () => {
    const backup = offer('LU-B1', 600);
    const { kept, switches } = planStoneListings([backup], [original, alternate], healthy);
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
    expect(planStoneListings([offer('A1', 500), lgd], [rebound], healthy).kept[0]?.item)
      .toMatchObject({ stockRef: 'A1', sourceStockRef: 'LU-B1' });
    expect(sourceHealthy(rebound, { ...healthy, lgd: false })).toBe(false);
    expect(planStoneListings([offer('A1', 500)], [rebound], { ...healthy, lgd: false }).kept).toEqual([]);
  });

  it('withholds conflicting specs and requires a known single variant', () => {
    expect(planStoneListings([offer('LU-B1', 600, { carat: 2.6 })], [original], healthy).kept).toEqual([]);
    expect(planStoneListings([offer('LU-B1', 600)], [{ ...original, variantId: undefined }], healthy).kept).toEqual([]);
  });

  it('reactivates the original identity after the report returns', () => {
    const archived = { ...original, status: 'ARCHIVED', sourceStockRef: 'LU-B1' };
    const plan = planStoneListings([offer('A1', 800)], [archived, alternate], healthy);
    expect(plan.kept[0]?.item).toMatchObject({ stockRef: 'A1', sourceStockRef: 'A1' });
    const { item, priced } = plan.kept[0]!;
    expect(buildProductSetInput(item, priced, 'now', archived, 'gid://shopify/Location/1')).toMatchObject({
      id: archived.id, handle: archived.handle, status: 'ACTIVE',
      variants: [{ id: archived.variantId, inventoryPolicy: 'CONTINUE' }],
    });
  });
});

describe('exact report redirects', () => {
  it('upgrades bare archive destinations only for the correct diamond origin and only once', async () => {
    const client = {
      onlineDiamondHandles: vi.fn(async () => new Set<string>()),
      archivedDiamondRedirectSpecs: vi.fn(async () => new Map([[alternate.id, { ...specs, carat: '2.5', retail: '500' }]])),
      redirectPaths: vi.fn(), redirectProductUrl: vi.fn(async () => []), updateProductRedirect: vi.fn(async () => []),
    };
    const path = '/products/' + alternate.handle;
    const base = '/collections/lab-grown-diamonds';
    const records = new Map([[path, { id: 'old', target: base }]]);
    const run = (dry: boolean) => reconcileStoneRedirects(client, [alternate], new Map(), records, dry);
    expect((await run(true)).plan[0]?.target).toContain('original_price=500');
    expect(client.updateProductRedirect).not.toHaveBeenCalled();
    expect((await run(false)).updated).toBe(1);
    expect(records.get(path)?.target).toContain('lmny_redirect=lg-lu-b1');
    expect((await run(false)).updated).toBe(0);
    for (const target of [base + '?shape=Radiant', '/collections/natural-diamonds', base + '-custom']) {
      records.set(path, { id: 'old', target });
      expect((await run(false)).updated).toBe(0);
    }
    expect(client.updateProductRedirect).toHaveBeenCalledTimes(1);
  });

  it('encodes existing managed multiword shapes without changing any filters or merchant redirects', async () => {
    const current = '/collections/lab-grown-diamonds?shape=Cushion+Modified&min_carat=2&max_carat=3&lmny_redirect=lg-lu-b1&original_color=F';
    const path = '/products/' + alternate.handle;
    const records = new Map([[path, { id: 'existing', target: current }]]);
    const client = {
      onlineDiamondHandles: vi.fn(async () => new Set<string>()),
      archivedDiamondRedirectSpecs: vi.fn(async () => new Map([[alternate.id, { shape: 'Cushion Modified', carat: '2.5', color: 'F', clarity: 'VS1', retail: '750' }]])),
      redirectPaths: vi.fn(), redirectProductUrl: vi.fn(async () => []), updateProductRedirect: vi.fn(async () => []),
    };
    const run = (dryRun: boolean) => reconcileStoneRedirects(client, [alternate], new Map(), records, dryRun);
    const plan = (await run(true)).plan;
    expect(plan).toEqual([{
      handle: alternate.handle,
      target: '/collections/lab-grown-diamonds?min_carat=2&max_carat=3&lmny_redirect=lg-lu-b1&original_color=F&shape_key=Cushion_Modified',
    }]);
    expect(client.updateProductRedirect).not.toHaveBeenCalled();
    expect((await run(false)).updated).toBe(1);
    expect((await run(false)).updated).toBe(0);
    records.set(path, { id: 'merchant', target: current + '&max_price=500' });
    expect((await run(false)).plan).toEqual([]);
    expect(client.updateProductRedirect).toHaveBeenCalledTimes(1);
    const bare = current.replace('&original_color=F', '');
    records.set(path, { id: 'legacy', target: bare });
    client.archivedDiamondRedirectSpecs.mockResolvedValue(new Map([[alternate.id, {
      shape: 'Cushion Modified', carat: '2.51', color: 'F', clarity: 'VS1', retail: '750',
    }]]));
    expect((await run(false)).updated).toBe(1);
    expect(records.get(path)?.target).toContain('shape_key=Cushion_Modified');
    expect((await run(false)).updated).toBe(1);
    expect(records.get(path)?.target).toContain('min_carat=2&max_carat=3');
    expect(records.get(path)?.target).toContain('original_carat=2.51');
    expect(records.get(path)?.target).toContain('original_price=750');
    expect((await run(false)).updated).toBe(0);
  });

  it('plans verified matches without writes, upgrades managed redirects, and preserves custom destinations', async () => {
    const active = [original, alternate];
    const aliases = exactStoneAliases(active, new Set([original.handle]));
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
    expect((await reconcileStoneRedirects(client, active, aliases, records, true)).plan)
      .toEqual([{ handle: alternate.handle, target }]);
    expect(client.updateProductRedirect).not.toHaveBeenCalled();
    expect((await reconcileStoneRedirects(client, active, aliases, records, false)).updated).toBe(1);
    expect(client.updateProductRedirect).toHaveBeenCalledWith('shopify-redirect-id', path, target);

    const unavailable = [{ ...original, status: 'ARCHIVED' }, alternate];
    expect((await reconcileStoneRedirects(client, unavailable, new Map(), records, false)).updated).toBe(1);
    expect(records.get(path)?.target).toContain('lmny_redirect=lg-lu-b1');

    records.set(path, { id: 'merchant-redirect', target: '/pages/diamond-request' });
    expect((await reconcileStoneRedirects(client, active, aliases, records, false)).updated).toBe(0);
  });

  it('requires the same specs and a currently eligible destination', () => {
    expect(exactStoneAliases([original, { ...alternate, color: 'D' }], new Set([original.handle])).size).toBe(0);
    expect(exactStoneAliases([original, alternate], new Set()).size).toBe(0);
  });
});

describe('natural and lab identity boundaries', () => {
  const natural = { ...original, handle: 'nd-a1', gradingLab: 'GIA', certNumber: '123456789' };
  const other = { ...alternate, handle: 'nd-sx-b1', gradingLab: 'GIA', certNumber: '123456789', variantSku: 'SX-B1' };
  const backup = offer('SX-B1', 800, { kind: 'natural', lab: 'GIA', supplier: 'SRD' });

  it('reactivates a natural diamond in place and keeps the correct source after backfill', async () => {
    const { supplierBackfillWrites } = await import('../src/supplierBackfill.js');
    const plan = planStoneListings([backup], [{ ...natural, status: 'ARCHIVED' }, other], healthy);
    const { item, priced } = plan.kept[0]!;
    expect(item).toMatchObject({ stockRef: 'A1', sourceStockRef: 'SX-B1', supplier: 'SRD' });
    expect(buildProductSetInput(item, priced, 'now', natural)).toMatchObject({
      id: natural.id, handle: 'nd-a1', status: 'ACTIVE',
      variants: [{ id: natural.variantId, sku: 'A1', inventoryPolicy: 'CONTINUE' }],
      metafields: expect.arrayContaining([expect.objectContaining({ key: 'stone_availability', value: 'confirmed' })]),
    });
    const rebound = { ...natural, tags: ['lmny-feed'], sourceStockRef: 'SX-B1' };
    expect(sourceHealthy(rebound, { ...healthy, srd: false })).toBe(false);
    expect(supplierBackfillWrites([rebound], new Set()).writes[0]?.value).toBe('SRD');
    expect(supplierBackfillWrites([{ ...rebound, supplier: 'SRD' }], new Set()).writes).toEqual([]);
    expect(planStoneListings([backup], [natural], { ...healthy, natural: false }).kept).toEqual([]);
  });

  it('separates a matching lab report number and blocks recycled supplier handles', () => {
    const lab = offer('A1', 200, { lab: 'GIA' });
    expect(planStoneListings([backup, lab], [natural], healthy).kept).toHaveLength(2);
    const recycled = offer('A1', 800, { kind: 'natural', lab: 'GIA', certNumber: '987654321' });
    expect(planStoneListings([recycled], [natural], healthy).kept).toHaveLength(0);
    expect(exactStoneAliases([other, { ...original, gradingLab: 'GIA' }], new Set(['lg-a1'])).size).toBe(0);
  });

  it('upgrades a managed natural link once and prefers an exact match on return', async () => {
    const client = {
      onlineDiamondHandles: vi.fn(async () => new Set([natural.handle])),
      archivedDiamondRedirectSpecs: vi.fn(async () => new Map([[other.id, { ...specs, carat: '2.5', retail: '5000' }]])),
      redirectPaths: vi.fn(), redirectProductUrl: vi.fn(async () => []), updateProductRedirect: vi.fn(async () => []),
    };
    const path = '/products/nd-sx-b1';
    const records = new Map([[path, { id: '1', target: '/collections/natural-diamonds?lmny_redirect=nd-sx-b1' }]]);
    await reconcileStoneRedirects(client, [other], new Map(), records, false);
    expect(records.get(path)?.target).toContain('original_price=5000');
    expect((await reconcileStoneRedirects(client, [other], new Map(), records, false)).updated).toBe(0);
    const aliases = exactStoneAliases([natural, other], new Set(['nd-a1']));
    await reconcileStoneRedirects(client, [natural, other], aliases, records, false);
    expect(records.get(path)?.target).toBe('/products/nd-a1?lmny_exact_redirect=nd-sx-b1');
    await reconcileStoneRedirects(client, [other], new Map(), records, false);
    expect(records.get(path)?.target).toContain('/collections/natural-diamonds?');
  });
});
