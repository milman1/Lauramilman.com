/**
 * Points loose-lab stones at the direct mp4 when that file exists, so the
 * diamond gallery uses the native video element. Stones with no file keep
 * their https viewer. Does not create, activate, or archive products.
 * Logs counts only. Never prints a URL, stock number, or credential.
 */
import { fetchStockV7Rows, stockV7CertificateUrl, stockV7DirectMp4, stockV7VideoUrl } from '../src/feeds/stock-v7.js';
import { METAFIELD_NAMESPACE } from '../src/product.js';
import { ShopifyClient, exchangeClientCredentials } from '../src/shopify.js';

const required = (value: string | undefined) => {
  if (!value) throw new Error('Stock video backfill is missing configuration');
  return value;
};

function shapeOf(url: string): string {
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith('.mp4')) return 'mp4';
  if (path.endsWith('.webm')) return 'webm';
  if (path.endsWith('.mov')) return 'mov';
  if (path.endsWith('.html') || path.endsWith('.htm')) return 'html';
  return 'other';
}

async function mp4Exists(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(12000) });
    const type = response.headers.get('content-type') ?? '';
    return response.ok && /video\/|octet-stream/i.test(type);
  } catch {
    return false;
  }
}

async function mapLimit<T>(items: readonly T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      if (current !== undefined) await run(current);
    }
  });
  await Promise.all(workers);
}
async function main(): Promise<void> {
  const rows = await fetchStockV7Rows();
  if (rows.length < 4700) throw new Error('Supplier snapshot falls below completeness floor; no writes');
  const bySku = new Map<string, string>();
  const certBySku = new Map<string, string>();
  const shapes: Record<string, number> = {};
  const certShapes: Record<string, number> = {};
  let feedWithVideoLink = 0;
  let feedWithoutVideoLink = 0;
  for (const row of rows) {
    const stock = typeof row.Stone_NO === 'string' || typeof row.Stone_NO === 'number' ? String(row.Stone_NO).trim() : '';
    if (!/^[A-Z0-9][A-Z0-9_-]{0,49}$/i.test(stock)) continue;
    const sku = `VA7-${stock.toUpperCase()}`;
    const raw = typeof row.Video_url === 'string' || typeof row.Video_url === 'number' ? String(row.Video_url) : '';
    const url = stockV7VideoUrl(raw);
    if (!url) feedWithoutVideoLink += 1;
    else {
      feedWithVideoLink += 1;
      shapes[shapeOf(url)] = (shapes[shapeOf(url)] ?? 0) + 1;
      bySku.set(sku, url);
    }
    const certRaw = ['Certificate_file_url', 'LabLink']
      .map(key => typeof row[key] === 'string' || typeof row[key] === 'number' ? String(row[key]) : '')
      .map(stockV7CertificateUrl)
      .find(Boolean);
    if (certRaw) {
      certBySku.set(sku, certRaw);
      const certShape = new URL(certRaw).pathname.toLowerCase().endsWith('.pdf') ? 'pdf' : 'lab-page';
      certShapes[certShape] = (certShapes[certShape] ?? 0) + 1;
    }
  }
  console.log(JSON.stringify({
    feedRows: rows.length,
    feedWithVideoLink,
    feedWithoutVideoLink,
    shapes,
    feedCertificates: certBySku.size,
    certShapes,
  }));

  const domain = required(process.env.SHOPIFY_STORE_DOMAIN);
  const token = process.env.SHOPIFY_ADMIN_TOKEN || (await exchangeClientCredentials(
    domain,
    required(process.env.SHOPIFY_CLIENT_ID),
    required(process.env.SHOPIFY_CLIENT_SECRET),
  )).token;
  const shop = new ShopifyClient(domain, token);
  let cursor: string | null = null;
  const products: Array<{ id: string; sku: string; video: string; cert: string }> = [];
  do {
    const page: {
      products: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{
          id: string;
          variants: { nodes: Array<{ sku: string | null }> };
          video: { value: string } | null;
          cert: { value: string } | null;
        }>;
      };
    } = await shop.gql(
      `query($cursor: String) {
        products(first: 50, after: $cursor, query: "tag:stock-v7-pilot") {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            variants(first: 1) { nodes { sku } }
            video: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "video_url") { value }
            cert: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "cert_url") { value }
          }
        }
      }`,
      { cursor },
    );
    for (const product of page.products.nodes) {
      products.push({
        id: product.id,
        sku: product.variants.nodes[0]?.sku ?? '',
        video: product.video?.value ?? '',
        cert: product.cert?.value ?? '',
      });
    }
    cursor = page.products.pageInfo.hasNextPage ? page.products.pageInfo.endCursor : null;
  } while (cursor);

  const pending: Array<{ ownerId: string; namespace: string; key: string; type: string; value: string }> = [];
  const counts = { mp4: 0, already: 0, noFile: 0 };
  await mapLimit(products, 20, async product => {
    const stock = product.sku.replace(/^VA7-/i, '');
    const direct = stockV7DirectMp4(stock);
    if (!direct) { counts.noFile += 1; return; }
    if (product.video === direct) { counts.already += 1; return; }
    if (!await mp4Exists(direct)) { counts.noFile += 1; return; }
    pending.push(
      { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_url', type: 'url', value: direct },
      { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_urls', type: 'list.url', value: JSON.stringify([direct]) },
    );
    counts.mp4 += 1;
  });
  console.log(JSON.stringify({ products: products.length, ...counts, writes: pending.length }));
  for (let i = 0; i < pending.length; i += 24) {
    const errors = await shop.setMetafields(pending.slice(i, i + 24));
    if (errors.length) throw new Error('Stock video metafield update failed');
  }
  console.log(JSON.stringify({ done: true, products: products.length, ...counts }));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Stock |New lab |Supplier |Shopify )/.test(message)
    ? message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 200)
    : 'Stock video backfill stopped.';
  console.error(safe);
  process.exitCode = 1;
});
