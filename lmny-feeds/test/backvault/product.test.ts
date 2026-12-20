import { describe, expect, it } from 'vitest';
import { buildProductSetInput, contentHashFor, handleFor, tagsFor } from '../../src/backvault/product.js';
import type { BackVaultItem } from '../../src/backvault/types.js';

function item(overrides: Partial<BackVaultItem> = {}): BackVaultItem {
  return {
    sourceHandle: 'cartier-love-bracelet-yg',
    title: 'Cartier Love Bracelet',
    vendorRaw: 'Cartier',
    vendor: 'Cartier',
    productType: 'Bracelet',
    descriptionHtml: '<p>18K Yellow Gold, 32.5g.</p>',
    listedPriceUsd: 4300,
    costUsd: 4300,
    priceUsd: 4500,
    available: true,
    sku: 'CLV-001',
    imageUrls: ['https://cdn.shopify.com/s/files/1/backvault/cartier.jpg'],
    specs: { metalType: '18K Yellow Gold', metalWeight: '32.5g' },
    ...overrides,
  };
}

describe('handleFor', () => {
  it('prefixes with bv- and sanitizes', () => {
    expect(handleFor(item())).toBe('bv-cartier-love-bracelet-yg');
    expect(handleFor(item({ sourceHandle: 'Weird_Handle!!123' }))).toBe('bv-weird-handle-123');
  });
});

describe('tagsFor', () => {
  it('always includes the feed tag and vendor', () => {
    const tags = tagsFor(item());
    expect(tags).toContain('estate-feed');
    expect(tags).not.toContain('backvault-feed');
    expect(tags).toContain('ebay');
    expect(tags).toContain('Cartier');
    expect(tags).toContain('antique-estate');
    expect(tags).toContain('Bracelets');
  });
});

describe('Google Shopping attributes', () => {
  it('keeps the no-GTIN flag and apparel attributes on the productSet payload', () => {
    const input = buildProductSetInput(item(), '2026-09-27T00:00:00.000Z');
    const fields = input.metafields as Array<{ namespace: string; key: string; value: string }>;
    const google = Object.fromEntries(
      fields.filter((field) => field.namespace === 'mm-google-shopping').map((field) => [field.key, field.value]),
    );
    expect(google.condition).toBe('used');
    expect(google.custom_product).toBe('true');
    expect(google.age_group).toBe('adult');
    expect(google.gender).toBe('female');
    expect(google.color).toBe('Yellow Gold');
    expect(google.material).toBe('Gold');
  });
});

describe('contentHashFor', () => {
  it('is stable for identical items and changes with price', () => {
    const a = contentHashFor(item());
    const b = contentHashFor(item());
    expect(a).toBe(b);
    const c = contentHashFor(item({ priceUsd: 5000 }));
    expect(c).not.toBe(a);
    const d = contentHashFor(item({ costUsd: 4000 }));
    expect(d).not.toBe(a);
  });
});

describe('buildProductSetInput', () => {
  it('imports documentation from full supplier prose and detects a documentation-only change', () => {
    const original = item({ descriptionHtml: '<p>Accompanied by its original Cartier box and papers.</p>' });
    const revised = item({ descriptionHtml: '<p>Original box not included. Includes official service papers.</p>' });
    const input = buildProductSetInput(original, '2026-12-19T00:00:00.000Z');
    expect(input.metafields).toEqual(expect.arrayContaining([
      { namespace: 'custom', key: 'box', type: 'single_line_text_field', value: 'Original Cartier box included' },
      { namespace: 'custom', key: 'papers', type: 'single_line_text_field', value: 'Original Cartier papers included' },
    ]));
    expect(input.descriptionHtml).toContain('Original Cartier box included. Original Cartier papers included.');
    expect(contentHashFor(original)).not.toBe(contentHashFor(revised));
    const update = buildProductSetInput(revised, '2026-12-19T00:00:00.000Z', {id:'1', imageCount:1, documentation:{box:{type:'single_line_text_field',value:'Original box included'}}});
    expect(update.descriptionHtml).toContain('Original box not included');
    expect(update.descriptionHtml).toContain('Official service papers included');
  });

  it('carries verified estate documentation through a supplier refresh', () => {
    const type = 'single_line_text_field';
    const input = buildProductSetInput(item(), '2026-12-04T00:00:00.000Z', {
      id: 'gid://shopify/Product/1',
      imageCount: 1,
      documentation: {
        box: { type, value: 'Original box included' },
        authentication_document: { type, value: 'Certificate included' },
      },
    });
    expect(input.metafields).toEqual(expect.arrayContaining([
      { namespace: 'custom', key: 'box', type, value: 'Original box included' },
      { namespace: 'custom', key: 'authentication_document', type, value: 'Certificate included' },
    ]));
    expect(input.descriptionHtml).toContain('Original box included. Certificate included.');
    expect(input.descriptionHtml).not.toContain('Original packaging and accompanying documents are not specified');
    expect(input.metafields).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'papers' }),
    ]));
  });
  it('builds a valid ProductSetInput for a new product', () => {
    const input = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z');
    expect(input.handle).toBe('bv-cartier-love-bracelet-yg');
    expect(input.vendor).toBe('Cartier');
    expect(input.status).toBe('ACTIVE');
    expect((input.variants as Array<{ price: string; sku: string }>)[0]!.price).toBe('4500.00');
    expect((input.variants as Array<{ price: string; sku: string }>)[0]!.sku).toBe('CLV-001');
    expect((input.variants as Array<{ inventoryItem: { tracked: boolean } }>)[0]!.inventoryItem.tracked).toBe(false);
    expect(input.id).toBeUndefined();
  });

  it('writes the supplier price to Shopify Cost per item', () => {
    const input = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z');
    const variant = (input.variants as Array<{ price: string; inventoryItem: { cost: string } }>)[0]!;
    expect(variant.inventoryItem.cost).toBe('4300.00');
    expect(variant.price).toBe('4500.00');
  });

  it('tracks qty 1 at a location so marketplace apps keep the listing', () => {
    const input = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z', undefined, 'gid://shopify/Location/1');
    const variant = (input.variants as Array<{
      inventoryItem: { tracked: boolean };
      inventoryQuantities: Array<{ quantity: number; locationId: string }>;
    }>)[0]!;
    expect(variant.inventoryItem.tracked).toBe(true);
    expect(variant.inventoryQuantities).toEqual([
      { locationId: 'gid://shopify/Location/1', name: 'available', quantity: 1 },
    ]);
  });

  it('rewrites title, description, and SEO to the LMNY estate schema', () => {
    const input = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z');
    expect(input.title).toBe('Pre-Owned Cartier Love Bracelet');
    expect(String(input.descriptionHtml)).toContain('is offered by Laura Milman New York');
    expect(String(input.descriptionHtml)).toMatch(/^<p><strong>Authenticity<\/strong>/);
    expect(String(input.descriptionHtml)).toContain('Original packaging and accompanying documents are not specified');
    expect(String(input.descriptionHtml)).not.toContain('independently authenticated');
    expect(String(input.descriptionHtml)).not.toContain('<h3>Specifications</h3>');
    expect(input.seo).toEqual({
      title: 'Pre-Owned Cartier Love Bracelet | Estate Jewelry',
      description: expect.stringContaining('Authenticated by Laura Milman New York.'),
    });
    expect((input.seo as { title: string }).title.length).toBeLessThanOrEqual(60);
    expect((input.seo as { description: string }).description.length).toBeLessThanOrEqual(160);
    expect(input.productType).toBe('Bracelets');
    expect(input.category).toBe('gid://shopify/TaxonomyCategory/aa-6-3');
  });

  it('sets id and conditionally re-sends files when updating an existing product', () => {
    const withEnoughImages = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z', { id: 'gid://shopify/Product/1', imageCount: 1 });
    expect(withEnoughImages.id).toBe('gid://shopify/Product/1');
    expect(withEnoughImages.files).toBeUndefined();

    const withFewerImages = buildProductSetInput(item(), '2026-08-17T00:00:00.000Z', { id: 'gid://shopify/Product/1', imageCount: 0 });
    expect(withFewerImages.files).toBeDefined();
  });

  it('marks an imageless product DRAFT with a media-missing tag', () => {
    const input = buildProductSetInput(item({ imageUrls: [] }), '2026-08-17T00:00:00.000Z');
    expect(input.status).toBe('DRAFT');
    expect(input.tags).toContain('media-missing');
    expect(input.tags).not.toContain('ebay');
  });

  it('throws instead of publishing if a Back Vault reference survives into any audited field', () => {
    expect(() =>
      buildProductSetInput(item({ title: 'From The Back Vault: Cartier Love Bracelet' }), '2026-08-17T00:00:00.000Z'),
    ).toThrow(/Back Vault reference survived/);
  });

  it('writes eBay custom.* specifics on watches from title + original copy', () => {
    const input = buildProductSetInput(
      item({
        sourceHandle: 'chopard-platinum-deco-watch-rr9688',
        title: 'Chopard Platinum Deco Diamond And Green Emerald Women Watch',
        vendor: 'Chopard',
        productType: 'WATCH',
        sku: 'RR9688',
        descriptionHtml:
          '<p>The watch features a sleek satin black band and a sturdy steel buckle. The case, including lugs, measures 14mm x 75mm.</p>',
      }),
      '2026-08-17T00:00:00.000Z',
    );
    const fields = (input.metafields as Array<{ namespace: string; key: string; value: string }>).filter(
      (m) => m.namespace === 'custom',
    );
    const byKey = Object.fromEntries(fields.map((m) => [m.key, m.value]));
    expect(input.productType).toBe('Watch');
    expect(byKey.type).toBe('Wristwatch');
    expect(byKey.handedness).toBe('Right');
    expect(byKey.department).toBe("Women's");
    expect(byKey.case_size).toBe('14mm x 75mm');
    expect(byKey.band_material).toBe('Satin');
    expect(byKey.ebay_condition).toBe('3000');
  });
});

/**
 * The competitor comparison is remembered ON THE PRODUCT, because a run that
 * cannot read the whole competitor catalogue has nowhere else to learn it
 * from. Written only when there is one to remember, and never cleared: the
 * read date is what expires it (src/backvault/diff.ts).
 */
describe('the remembered competitor comparison', () => {
  function metafields(one: BackVaultItem) {
    const input = buildProductSetInput(one, '2026-09-11T00:00:00.000Z');
    const fields = input.metafields as Array<{ namespace: string; key: string; type: string; value: string }>;
    return fields.filter((m) => m.namespace === 'backvault_feed');
  }

  it('writes the price and the date it was read', () => {
    const fields = metafields(
      item({ competitorPriceUsd: 72000, competitorPriceReadAt: '2026-09-04T12:00:00.000Z' }),
    );
    expect(fields).toContainEqual({
      namespace: 'backvault_feed',
      key: 'competitor_price',
      type: 'number_decimal',
      value: '72000.00',
    });
    expect(fields).toContainEqual({
      namespace: 'backvault_feed',
      key: 'competitor_price_at',
      type: 'date_time',
      value: '2026-09-04T12:00:00.000Z',
    });
  });

  it('falls back to this run for the date when the item carries none', () => {
    const at = metafields(item({ competitorPriceUsd: 72000 })).find((m) => m.key === 'competitor_price_at');
    expect(at!.value).toBe('2026-09-11T00:00:00.000Z');
  });

  it('writes nothing for a piece with no comparison, rather than a zero', () => {
    const keys = metafields(item()).map((m) => m.key);
    expect(keys).not.toContain('competitor_price');
    expect(keys).not.toContain('competitor_price_at');
    expect(keys).toContain('content_hash');
  });

  it('keeps the read date out of the content hash', () => {
    // A date that moved every week would rewrite every matched piece weekly.
    const monday = item({ competitorPriceUsd: 72000, competitorPriceReadAt: '2026-09-07T00:00:00.000Z' });
    const friday = item({ competitorPriceUsd: 72000, competitorPriceReadAt: '2026-09-11T00:00:00.000Z' });
    expect(contentHashFor(monday)).toBe(contentHashFor(friday));
    // The price itself IS in the hash, so a new comparison does reprice.
    expect(contentHashFor(item({ competitorPriceUsd: 70000 }))).not.toBe(contentHashFor(monday));
  });
});

describe('supplier privacy rename', () => {
  it('keeps the legacy tag only on products that still carry it, and labels the supplier admin-only', () => {
    const fresh = buildProductSetInput(item(), '2026-11-30T00:00:00Z');
    expect(fresh.tags as string[]).toContain('estate-feed');
    expect(fresh.tags as string[]).not.toContain('backvault-feed');
    const kept = buildProductSetInput(item(), '2026-11-30T00:00:00Z', { id: 'gid://shopify/Product/1', imageCount: 9, hasLegacyTag: true });
    expect(kept.tags as string[]).toEqual(expect.arrayContaining(['estate-feed', 'backvault-feed']));
    const supplier = (fresh.metafields as Array<{ namespace: string; key: string; value: string }>).find((m) => m.namespace === '$app' && m.key === 'supplier');
    expect(supplier?.value).toBe('The Back Vault');
  });
});
