/**
 * Read-only full-catalog preflight for the new loose lab feed.
 * Prints aggregate counts only. No Shopify writes, no supplier identity,
 * no credentials, stock numbers, certificate numbers, costs, or image URLs.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { certKey } from '../src/certDedup.js';
import { fetchStockV7Rows, planStockV7, stockV7AvailabilityCounts, stockV7ImageHostnames } from '../src/feeds/stock-v7.js';
import { ShopifyClient, downloadJsonl, exchangeClientCredentials } from '../src/shopify.js';

type Report = { lab: string; certNumber: string };
type Ref = { handle?: string; sku?: string; lab?: { value: string }; report?: { value: string }; product?: Ref };

function hostsFrom(raw: string | undefined): Set<string> {
  return new Set((raw ?? '').split(',').map((part) => part.trim().toLowerCase()).filter(Boolean));
}

function protectedReports(raw: string | undefined): { state: 'missing' | 'none' | 'list' | 'invalid'; reports: Report[] } {
  if (raw == null || raw.trim() === '') return { state: 'missing', reports: [] };
  if (raw.trim() === 'NONE') return { state: 'none', reports: [] };
  const reports: Report[] = [];
  for (const entry of raw.split(/[,\n]/).map((part) => part.trim()).filter(Boolean)) {
    const match = /^(IGI|GIA):(\d{7,12})$/.exec(entry);
    if (!match) return { state: 'invalid', reports: [] };
    reports.push({ lab: match[1]!, certNumber: match[2]! });
  }
  return { state: 'list', reports };
}

function holdCounts(holds: { reason: string }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const hold of holds) counts[hold.reason] = (counts[hold.reason] ?? 0) + 1;
  return counts;
}

async function bulk(shop: ShopifyClient, query: string): Promise<Ref[]> {
  let id = '';
  for (let attempt = 0; attempt < 40 && !id; attempt++) {
    if (attempt) await sleep(15000);
    const request = await shop.gql<{ bulkOperationRunQuery: { bulkOperation: { id: string } | null; userErrors: unknown[] } }>(
      'mutation($query:String!){bulkOperationRunQuery(query:$query,groupObjects:false){bulkOperation{id}userErrors{message}}}',
      { query },
    );
    id = request.bulkOperationRunQuery.bulkOperation?.id ?? '';
    if (!id && attempt === 39) throw new Error('Catalog bulk read could not start');
  }
  for (let i = 0; i < 90; i++) {
    if (i) await sleep(5000);
    const { bulkOperation: op } = await shop.gql<{ bulkOperation: { status: string; url: string | null; objectCount: string } | null }>(
      'query($id:ID!){bulkOperation(id:$id){status url objectCount}}',
      { id },
    );
    if (!op) throw new Error('Catalog bulk read status missing');
    if (op.status === 'COMPLETED') {
      if (!op.url) return Number(op.objectCount) === 0 ? [] : Promise.reject(new Error('Completed catalog snapshot has no data'));
      const rows = await downloadJsonl(op.url) as Ref[];
      if (rows.length !== Number(op.objectCount)) throw new Error('Incomplete catalog snapshot');
      return rows;
    }
    if (!['CREATED', 'RUNNING'].includes(op.status)) throw new Error('Catalog bulk read did not complete');
  }
  throw new Error('Catalog bulk read timed out');
}

async function readableImage(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      headers: { Range: 'bytes=0-63' },
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok || !response.body || !/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      return false;
    }
    const reader = response.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    if (!value || value.length < 12) return false;
    return (value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff)
      || (value[0] === 0x89 && value[1] === 0x50 && value[2] === 0x4e && value[3] === 0x47)
      || (String.fromCharCode(...value.slice(0, 4)) === 'RIFF' && String.fromCharCode(...value.slice(8, 12)) === 'WEBP');
  } catch {
    return false;
  }
}

async function shopifyToken(): Promise<string> {
  if (process.env.SHOPIFY_ADMIN_TOKEN) return process.env.SHOPIFY_ADMIN_TOKEN;
  const domain = process.env.SHOPIFY_STORE_DOMAIN ?? '';
  const id = process.env.SHOPIFY_CLIENT_ID ?? '';
  const secret = process.env.SHOPIFY_CLIENT_SECRET ?? '';
  if (!domain || !id || !secret) throw new Error('Shopify feed credentials are not configured');
  return (await exchangeClientCredentials(domain, id, secret)).token;
}

async function probe(shop: ShopifyClient, field: 'orders' | 'draftOrders'): Promise<boolean> {
  try {
    await shop.gql(`{ ${field}(first: 1) { nodes { id } } }`);
    return true;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  if (process.argv.some((arg) => arg.startsWith('--') && arg !== '--preflight')) {
    throw new Error('This preflight accepts no write mode');
  }
  const rows = await fetchStockV7Rows();
  const availability = stockV7AvailabilityCounts(rows);
  const discoveredHosts = stockV7ImageHostnames(rows);
  const configuredHosts = hostsFrom(process.env.STOCK_V7_MEDIA_HOSTS);
  const protectedConfig = protectedReports(process.env.STOCK_V7_PROTECTED_REPORTS);
  const supplierConfigured = Boolean(process.env.STOCK_V7_SUPPLIER_LABEL?.trim());
  const planningHosts = configuredHosts.size ? configuredHosts : new Set(discoveredHosts);

  const summary: Record<string, unknown> = {
    ok: false,
    writes: 0,
    supplierRows: rows.length,
    availability,
    distinctImageHosts: discoveredHosts.length,
    mediaHostsConfigured: configuredHosts.size > 0,
    mediaHostsCoverDiscovered: discoveredHosts.length > 0 && discoveredHosts.every((host) => configuredHosts.has(host)),
    planningUsedConfiguredHosts: configuredHosts.size > 0,
    supplierLabelConfigured: supplierConfigured,
    protectedReports: protectedConfig.state,
    protectedReportCount: protectedConfig.reports.length,
  };
  try {
  const domain = process.env.SHOPIFY_STORE_DOMAIN ?? '';
  const token = await shopifyToken();
  const shop = new ShopifyClient(domain, token);
  const scopes = await shop.grantedScopes();
  const orderRead = scopes.includes('read_orders') || scopes.includes('write_orders');
  const draftRead = scopes.includes('read_draft_orders') || scopes.includes('write_draft_orders');
  const orderProbe = orderRead ? await probe(shop, 'orders') : false;
  const draftProbe = draftRead ? await probe(shop, 'draftOrders') : false;

  let ownedProducts = 0;
  let cursor: string | null = null;
  for (;;) {
    const page: { products: { nodes: unknown[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await shop.gql(
      'query($cursor:String){ products(first:50,after:$cursor,query:"tag:\'stock-v7-pilot\'"){ nodes { id } pageInfo { hasNextPage endCursor } } }',
      { cursor },
    );
    ownedProducts += page.products.nodes.length;
    if (!page.products.pageInfo.hasNextPage) break;
    const next = page.products.pageInfo.endCursor;
    if (!next || next === cursor) throw new Error('Owned catalog pagination stopped');
    cursor = next;
  }

  const snapshot = await bulk(
    shop,
    '{products(query:"product_type:\'Lab-Grown Diamond\' OR tag:\'colored-stone-feed\'"){edges{node{handle lab:metafield(namespace:"lmny_feed",key:"lab"){value} report:metafield(namespace:"lmny_feed",key:"cert_number"){value}}}}}',
  );
  const catalog: Report[] = [];
  for (const row of snapshot) {
    const lab = row.lab?.value ?? '';
    const certNumber = row.report?.value ?? '';
    if (certKey({ lab, certNumber })) catalog.push({ lab, certNumber });
  }

  let soldReports = 0;
  let soldSkus = 0;
  if (orderProbe || draftProbe) {
    const queries = [
      orderProbe ? '{orders(query:"financial_status:paid OR financial_status:partially_paid OR financial_status:authorized OR financial_status:partially_refunded OR financial_status:refunded"){edges{node{lineItems{edges{node{sku product{lab:metafield(namespace:"lmny_feed",key:"lab"){value} report:metafield(namespace:"lmny_feed",key:"cert_number"){value}}}}}}}}}' : '',
      draftProbe ? '{draftOrders(query:"status:open OR status:invoice_sent"){edges{node{lineItems{edges{node{sku product{lab:metafield(namespace:"lmny_feed",key:"lab"){value} report:metafield(namespace:"lmny_feed",key:"cert_number"){value}}}}}}}}}' : '',
    ].filter(Boolean);
    const refs = new Set<string>();
    const reports = new Set<string>();
    for (const query of queries) {
      for (const row of await bulk(shop, query)) {
        if (row.sku) refs.add(row.sku.toUpperCase());
        const key = row.product && certKey({ lab: row.product.lab?.value ?? '', certNumber: row.product.report?.value ?? '' });
        if (key) reports.add(key);
      }
    }
    soldSkus = refs.size;
    soldReports = reports.size;
  }

  const planned = planStockV7(rows, catalog, protectedConfig.reports, planningHosts);
  let unreadableImages = 0;
  const mediaPlan = planned.candidates;
  for (let i = 0; i < mediaPlan.length; i += 12) {
    const slice = mediaPlan.slice(i, i + 12);
    const results = await Promise.all(slice.map((row) => readableImage(row.item.imageUrls[0] ?? '')));
    unreadableImages += results.filter((ok) => !ok).length;
  }

  Object.assign(summary, {
    ok: true,
    feedAppOrderRead: orderRead,
    feedAppDraftOrderRead: draftRead,
    orderProbe,
    draftProbe,
    orderConflictCheckComplete: orderProbe && draftProbe && protectedConfig.state !== 'missing' && protectedConfig.state !== 'invalid',
    soldSkuCount: soldSkus,
    soldReportCount: soldReports,
    ownedProducts,
    catalogRows: snapshot.length,
    catalogReportRows: catalog.length,
    catalogBelowFloor: snapshot.length < 50_000,
    whiteCandidates: planned.candidates.filter((row) => row.collection === 'white').length,
    fancyCandidates: planned.candidates.filter((row) => row.collection === 'fancy').length,
    memoCandidates: planned.candidates.filter((row) => row.memo).length,
    eligibleBeforeImageBytes: planned.candidates.length,
    unreadableImages,
    eligibleAfterImageBytes: planned.candidates.length - unreadableImages,
    holds: holdCounts(planned.holds),
    note: 'Counts are not clearance to publish. Drafts and activation stay off until the feed app can read orders and draft orders, media hosts are approved, and protected reports are confirmed.',
  });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    summary.shopifyError = /^(Catalog bulk|Owned catalog|Shopify feed|Incomplete catalog|Completed catalog)/.test(message)
      ? message.slice(0, 180)
      : 'Shopify read failed';
  }
  console.log(JSON.stringify(summary));
  if (summary.ok !== true) process.exitCode = 1;
}

main().catch(() => {
  console.error(JSON.stringify({ ok: false, writes: 0, error: 'Read-only preflight failed before a safe summary was ready.' }));
  process.exitCode = 1;
});
