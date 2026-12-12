import { describe, expect, it, vi } from 'vitest';
import { catchUpLooseDiamondChannels, missingChannelQuery } from '../src/channelCatchUp.js';
import type { ShopifyClient } from '../src/shopify.js';

const PUBS = new Map([
  ['Online Store', 'gid://shopify/Publication/1'],
  ['Shop', 'gid://shopify/Publication/2'],
  ['Google & YouTube', 'gid://shopify/Publication/3'],
  ['Microsoft Channel', 'gid://shopify/Publication/4'],
  ['TikTok', 'gid://shopify/Publication/5'],
]);

/** Fake store: each product id maps to the set of publication numbers it is on. */
function fakeStore(products: Record<string, number[]>, opts: { installed?: Map<string, string> } = {}) {
  const state = new Map(Object.entries(products).map(([id, pubs]) => [id, new Set(pubs)]));
  const missing = (q: string) => {
    const pub = Number(/-publication_ids:(\d+)/.exec(q)![1]);
    return [...state].filter(([, pubs]) => !pubs.has(pub)).map(([id]) => id);
  };
  const published: string[] = [];
  const client = {
    publicationIdsByName: vi.fn(async () => ({ ids: opts.installed ?? PUBS, installedNames: [] })),
    gql: vi.fn(async (query: string, vars: { query: string }) => {
      if (query.includes('productsCount')) return { productsCount: { count: missing(vars.query).length } };
      return { products: { nodes: missing(vars.query).map((id) => ({ id })), pageInfo: { hasNextPage: false, endCursor: null } } };
    }),
    publishToChannels: vi.fn(async (id: string, ids: string[]) => {
      published.push(id);
      for (const gid of ids) state.get(id)!.add(Number(gid.split('/').pop()));
      return [];
    }),
  };
  return { client: client as unknown as ShopifyClient, published, state };
}

describe('missingChannelQuery', () => {
  it('finds ACTIVE loose diamonds of both kinds not on one publication', () => {
    const q = missingChannelQuery('gid://shopify/Publication/41592946759');
    expect(q).toContain('status:active');
    expect(q).toContain("product_type:'Lab-Grown Diamond'");
    expect(q).toContain("product_type:'Natural Diamond'");
    expect(q).toContain('-publication_ids:41592946759');
  });
  it('refuses a malformed publication id', () => {
    expect(() => missingChannelQuery('gid://shopify/Publication/abc')).toThrow();
  });
});

describe('catchUpLooseDiamondChannels', () => {
  it('publishes stones missing Google, Microsoft or TikTok to every loose-diamond channel, then re-reads', async () => {
    const { client, published, state } = fakeStore({ a: [1, 2], b: [1, 2, 3], c: [1, 2, 3, 4, 5] });
    const result = await catchUpLooseDiamondChannels(client, { dryRun: false });
    expect(published.sort()).toEqual(['a', 'b']);
    expect(result.published).toBe(2);
    expect(result.remaining).toEqual({ 'Online Store': 0, Shop: 0, 'Google & YouTube': 0, 'Microsoft Channel': 0, TikTok: 0 });
    expect([...state.get('a')!].sort()).toEqual([1, 2, 3, 4, 5]);
  });
  it('writes nothing on a dry run', async () => {
    const { client, published } = fakeStore({ a: [1, 2] });
    const result = await catchUpLooseDiamondChannels(client, { dryRun: true });
    expect(published).toEqual([]);
    expect(result.note).toContain('dry run');
  });
  it('stops at the per-run limit', async () => {
    const { client, published } = fakeStore({ a: [1], b: [1], c: [1] });
    const result = await catchUpLooseDiamondChannels(client, { dryRun: false, limit: 2 });
    expect(published).toHaveLength(2);
    expect(result.remaining['Google & YouTube']).toBe(1);
  });
  it('skips with an error when a channel is not installed', async () => {
    const installed = new Map([...PUBS].filter(([name]) => name !== 'Microsoft Channel'));
    const { client, published } = fakeStore({ a: [1] }, { installed });
    const result = await catchUpLooseDiamondChannels(client, { dryRun: false });
    expect(published).toEqual([]);
    expect(result.errors[0]).toContain('Microsoft Channel');
  });
});
