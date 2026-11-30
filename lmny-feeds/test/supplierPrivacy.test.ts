import { describe, expect, it } from 'vitest';
import { RENAMES, SUPPLIER_NAME_PATTERN, planCollection, planProduct, tagRenames } from '../src/supplierPrivacy.js';
import { main } from '../scripts/supplier-privacy-migrate.js';

const backVault = RENAMES.find((r) => r.oldTag === 'backvault-feed')!;
const alyce = RENAMES.find((r) => r.oldTag === 'alyce-import')!;

describe('supplier privacy rename', () => {
  it('new names never mention a supplier', () => {
    for (const r of RENAMES) {
      expect(r.newTag).not.toMatch(SUPPLIER_NAME_PATTERN);
      if (r.newSkuPrefix) expect(r.newSkuPrefix).not.toMatch(SUPPLIER_NAME_PATTERN);
      expect(r.oldTag).toMatch(SUPPLIER_NAME_PATTERN);
    }
    expect(typeof main).toBe('function');
  });

  it('renames the import tag, its dated twin, every SKU, and records the supplier', () => {
    const change = planProduct(
      {
        id: 'p1', handle: 'ring', status: 'ACTIVE', supplier: null,
        tags: ['alyce-import', 'alyce-import-20261103', 'photo-review', 'source-product-1'],
        variants: [{ id: 'v1', sku: 'ALYCE-51570104697154' }, { id: 'v2', sku: 'ALYCE-51570104729922' }],
      },
      alyce,
    )!;
    expect(change.addTags).toEqual(['vendor-a-import', 'vendor-a-import-20261103']);
    expect(change.removeTags).toEqual(['alyce-import', 'alyce-import-20261103']);
    expect(change.skus).toEqual([
      { variantId: 'v1', from: 'ALYCE-51570104697154', to: 'VA-51570104697154' },
      { variantId: 'v2', from: 'ALYCE-51570104729922', to: 'VA-51570104729922' },
    ]);
    expect(change).toMatchObject({ supplier: 'Alyce Jewels', setSupplier: true });
  });

  it('is a no-op on a product already moved over, and resumes a half-done one', () => {
    const done = { id: 'p', handle: 'bv-x', status: 'ACTIVE', supplier: 'The Back Vault', tags: ['estate-feed', 'Cartier'], variants: [{ id: 'v', sku: 'J1' }] };
    expect(planProduct(done, backVault)).toBeNull();
    const half = planProduct({ ...done, tags: ['estate-feed', 'backvault-feed'] }, backVault)!;
    expect(half.addTags).toEqual([]);
    expect(half.removeTags).toEqual(['backvault-feed']);
    expect(tagRenames(['backvault-feed-x'], backVault)).toEqual([]);
  });

  it('switches smart-collection tag rules, keeping relation and other rules', () => {
    const after = planCollection({
      id: 'c', handle: 'diamond-rings', appliedDisjunctively: false,
      rules: [
        { column: 'TAG', relation: 'EQUALS', condition: 'Diamond Rings' },
        { column: 'TAG', relation: 'NOT_EQUALS', condition: 'backvault-feed' },
        { column: 'TYPE', relation: 'EQUALS', condition: 'backvault-feed' },
      ],
    });
    expect(after).toEqual([
      { column: 'TAG', relation: 'EQUALS', condition: 'Diamond Rings' },
      { column: 'TAG', relation: 'NOT_EQUALS', condition: 'estate-feed' },
      { column: 'TYPE', relation: 'EQUALS', condition: 'backvault-feed' },
    ]);
    expect(planCollection({ id: 'c', handle: 'gold', appliedDisjunctively: false, rules: [{ column: 'TAG', relation: 'EQUALS', condition: 'gold-jewelry' }] })).toBeNull();
  });
});
