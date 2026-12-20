import { afterEach, expect, it, vi } from 'vitest';
import { ShopifyClient } from '../src/shopify.js';

afterEach(() => vi.unstubAllGlobals());

it('archives by ID without deleting or changing prices', async () => {
  const requests: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    requests.push(JSON.parse(init.body));
    return Response.json({ data: { productUpdate: { userErrors: [] } } });
  }));
  const client = new ShopifyClient('example.myshopify.com', 'test-token');
  expect(await client.archiveProduct('gid://shopify/Product/123')).toEqual([]);
  expect(requests[0].variables).toEqual({ product: { id: 'gid://shopify/Product/123', status: 'ARCHIVED' } });
  expect(requests[0].query).not.toContain('productDelete');
});

it('polls its exact archived-only bulk read and rejects incomplete snapshots', async () => {
  const requests: any[] = [];
  const product = {id:'gid://shopify/Product/123',handle:'lg-old',status:'ARCHIVED',productType:'Lab-Grown Diamond'};
  const variant = {id:'gid://shopify/ProductVariant/456',__parentId:product.id,inventoryPolicy:'CONTINUE',
    inventoryQuantity:0,availableForSale:true,inventoryItem:{tracked:true}};
  let completeCount = '2';
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (url==='https://example.com/snapshot.jsonl') return new Response([product,variant].map(row=>JSON.stringify(row)).join('\n'));
    const request = JSON.parse(init.body); requests.push(request);
    if (request.query.includes('bulkOperationRunQuery')) return Response.json({data:{bulkOperationRunQuery:{bulkOperation:{id:'gid://shopify/BulkOperation/99'},userErrors:[]}}});
    return Response.json({data:{bulkOperation:{status:'COMPLETED',url:'https://example.com/snapshot.jsonl',objectCount:completeCount}}});
  }));
  const client = new ShopifyClient('example.myshopify.com','test-token');
  expect(await client.fetchArchivedLooseDiamonds()).toMatchObject([{...product,variants:[{id:variant.id,inventoryPolicy:'CONTINUE'}]}]);
  expect(requests[0].variables.query).toContain('status:archived');
  expect(requests[1].variables).toEqual({id:'gid://shopify/BulkOperation/99'});
  completeCount = '3';
  await expect(client.fetchArchivedLooseDiamonds()).rejects.toThrow('snapshot incomplete');
});

it('reads all redirect pages so later-page redirects are not recreated', async () => {
  const requests: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    requests.push(JSON.parse(init.body));
    const first = requests.length === 1;
    return Response.json({ data: { urlRedirects: {
      nodes: [{ path: first ? '/products/nd-one' : '/products/nd-two' }],
      pageInfo: { hasNextPage: first, endCursor: first ? 'next' : 'last' },
    } } });
  }));
  const client = new ShopifyClient('example.myshopify.com', 'test-token');
  expect(await client.redirectPaths()).toEqual(new Set(['/products/nd-one', '/products/nd-two']));
  expect(requests.map(r => r.variables)).toEqual([{ after: null }, { after: 'next' }]);
});

it('reads archived diamond specs in bounded batches and skips active products', async () => {
  const requests: any[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push(request);
    return Response.json({ data: { nodes: request.variables.ids.map((id: string) => ({
      id,
      status: id.endsWith('/99') ? 'ACTIVE' : 'ARCHIVED',
      shape: { value: 'Oval' },
      carat: { value: '2.35' },
    })) } });
  }));
  const client = new ShopifyClient('example.myshopify.com', 'test-token');
  const ids = Array.from({ length: 101 }, (_, i) => `gid://shopify/Product/${i}`);
  const specs = await client.archivedDiamondRedirectSpecs(ids);
  expect(requests.map(request => request.variables.ids.length)).toEqual([100, 1]);
  expect(specs.size).toBe(100);
  expect(specs.get('gid://shopify/Product/100')).toEqual({ shape: 'Oval', carat: '2.35' });
  expect(specs.has('gid://shopify/Product/99')).toBe(false);
});

it('uses the Shopify urlRedirect argument for managed redirects', async () => {
  let body: any;
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    body = JSON.parse(init.body);
    return Response.json({ data: { urlRedirectUpdate: { userErrors: [] } } });
  }));
  const client = new ShopifyClient('example.myshopify.com', 'test-token');
  const path = '/products/lg-old', target = '/products/lg-active?lmny_exact_redirect=lg-old';
  await client.updateProductRedirect('1', path, target);
  expect(body.query).toContain('urlRedirectUpdate(id: $id, urlRedirect: $redirect)');
  expect(body.variables).toEqual({ id: '1', redirect: { path, target } });
});

it('takes missing stones off sale without deleting the original identity', async () => {
  let product: any;
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    product = JSON.parse(init.body).variables.product;
    return Response.json({ data: { productUpdate: { userErrors: [] } } });
  }));
  const client = new ShopifyClient('example.myshopify.com', 'test-token');
  await client.archiveProduct('1', 'temporarily_unavailable');
  expect(product).toMatchObject({ id: '1', status: 'ARCHIVED', metafields: [
    { namespace: '$app', key: 'stone_availability', value: 'temporarily_unavailable' },
  ] });
});
