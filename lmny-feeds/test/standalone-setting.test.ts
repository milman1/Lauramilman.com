import { it, expect } from 'vitest';
import { settingDraft, type SettingSource } from '../src/standaloneSetting.js';
import { validateDraftInput, type Snapshot } from '../src/jewelryGate.js';
const ring = {
  currencyCode: 'USD', product: {
    id: 'gid://shopify/Product/123', status: 'ACTIVE', category: { id: 'gid://shopify/TaxonomyCategory/aa-6-8', fullName: 'Jewelry > Rings' },
    title: 'Oval Ring', tags: ['engagement rings'],
    variants: { pageInfo: { hasNextPage: false }, nodes: [{ sku: 'RG1234', price: '2700', inventoryItem: { unitCost: { amount: '1200', currencyCode: 'USD' } } }] },
    metafields: { pageInfo: { hasNextPage: false }, nodes: Object.entries({ diamond_shape: 'Oval', metal: '14K White Gold', setting_style: 'Solitaire' }).map(([key,value]) => ({ namespace: 'custom', key, value })) },
  },
} as unknown as Snapshot;
const source: SettingSource = { source: 'skylab', sku: 'RG1234', centerCostCents: 40000, confirmedCenterCost: true, madeToOrderConfirmed: true, singleCenter: true, evidence: 'private invoice' };
it('prices only the mount and preserves a reverse product reference', () => {
  const draft = settingDraft(ring, source);
  expect(validateDraftInput(draft)).toEqual([]);
  expect(draft.variants.length).toBe(41);
  expect(draft.variants[0]?.price).toBe('1800.00');
  expect(draft.metafields[0]?.value).toBe(ring.product.id);
  expect(draft.status).toBe('DRAFT');
});
it('rejects ambiguous or unverified pricing', () => {
  for (const change of [{ sku: 'wrong' }, { centerCostCents: 0 }, { centerCostCents: 120000 }, { confirmedCenterCost: false }, { singleCenter: false }, { madeToOrderConfirmed: false }]) {
    expect(() => settingDraft(ring, { ...source, ...change })).toThrow();
  }
});
