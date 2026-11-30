import { describe, expect, it } from 'vitest';
import { metafieldsFor } from '../src/product.js';
import { supplierBackfillWrites } from '../src/supplierBackfill.js';
import type { CatalogEntry } from '../src/types.js';
import { naturalStone, priced } from './fixtures.js';

const entry = (over: Partial<CatalogEntry>): CatalogEntry => ({
  id: 'gid://shopify/Product/1', handle: 'nd-1', status: 'ACTIVE', contentHash: 'h', tags: ['lmny-feed'],
  mediaCount: 1, imageCount: 1, videoCount: 0, ...over,
});

describe('admin-only supplier label', () => {
  it('every product the sync writes carries $app.supplier = Belgium Dia', () => {
    const fields = metafieldsFor(naturalStone(), priced(), 'hash', '2026-11-30T00:00:00Z');
    expect(fields).toContainEqual({ namespace: '$app', key: 'supplier', type: 'single_line_text_field', value: 'Belgium Dia' });
    expect(fields.filter((f) => f.namespace !== '$app').map((f) => f.value).join(' ')).not.toMatch(/belgium dia/i);
  });

  it('fills in only sync-owned products that lack it, a batch at a time', () => {
    const catalog = [
      entry({ id: 'a', handle: 'nd-a' }),
      entry({ id: 'b', handle: 'nd-b', supplier: 'Belgium Dia' }),
      entry({ id: 'c', handle: 'nd-c', tags: ['backvault-feed'] }),
      entry({ id: 'd', handle: 'nd-d' }),
      entry({ id: 'e', handle: 'nd-e' }),
      entry({ id: 'f', handle: 'nd-f' }),
    ];
    const { writes, remaining } = supplierBackfillWrites(catalog, new Set(['nd-d']), 2);
    expect(writes.map((w) => w.ownerId)).toEqual(['a', 'e']);
    expect(remaining).toBe(1);
    expect(writes[0]).toEqual({ ownerId: 'a', namespace: '$app', key: 'supplier', type: 'single_line_text_field', value: 'Belgium Dia' });
  });
});
