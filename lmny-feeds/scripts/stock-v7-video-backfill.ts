/**
 * Sets lmny_feed.video_url from the supplier Video_url on stones already
 * created by the launch. Does not create, activate, or archive products.
 * The feed sends many viewers as http. Those are upgraded to https before
 * the probe, because the product page only frames an https viewer.
 * Logs counts only. Never prints a URL, stock number, or credential.
 */
import { fetchStockV7Rows, stockV7VideoUrl } from '../src/feeds/stock-v7.js';
import { METAFIELD_NAMESPACE } from '../src/product.js';
import { ShopifyClient, exchangeClientCredentials } from '../src/shopify.js';

const required = (value: string | undefined) => {
  if (!value) throw new Error('Stock video backfill is missing configuration');
  return value;
};

type Probe = 'playable' | 'dead' | 'unreachable';

function shapeOf(url: string): string {
  const path = new URL(url).pathname.toLowerCase();
  if (path.endsWith('.mp4')) return 'mp4';
  if (path.endsWith('.webm')) return 'webm';
  if (path.endsWith('.mov')) return 'mov';
  if (path.endsWith('.html') || path.endsWith('.htm')) return 'html';
  return 'other';
}

async function probeVideo(url: string): Promise<Probe> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: { Range: 'bytes=0-15' },
      signal: AbortSignal.timeout(8000),
    });
    const status = response.status;
    const type = response.headers.get('content-type') ?? '';
    await response.body?.cancel().catch(() => undefined);
    if (status === 404 || status === 410 || (status >= 400 && status < 500 && status !== 416)) return 'dead';
    if (status !== 200 && status !== 206) return 'unreachable';
    if (/video\/|mpegurl|octet-stream|text\/html|application\/xhtml|application\/json/i.test(type) || type === '') {
      return 'playable';
    }
    return 'playable';
  } catch {
    return 'unreachable';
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
  const shapes: Record<string, number> = {};
  let feedWithVideoLink = 0;
  let feedWithoutVideoLink = 0;
  for (const row of rows) {
    const stock = typeof row.Stone_NO === 'string' || typeof row.Stone_NO === 'number' ? String(row.Stone_NO).trim() : '';
    const raw = typeof row.Video_url === 'string' || typeof row.Video_url === 'number' ? String(row.Video_url) : '';
    const url = stockV7VideoUrl(raw);
    if (!url || !/^[A-Z0-9][A-Z0-9_-]{0,49}$/i.test(stock)) {
      feedWithoutVideoLink += 1;
      continue;
    }
    feedWithVideoLink += 1;
    shapes[shapeOf(url)] = (shapes[shapeOf(url)] ?? 0) + 1;
    bySku.set(`VA7-${stock.toUpperCase()}`, url);
  }
  const probe = { playable: 0, dead: 0, unreachable: 0 };
  const usable = new Map<string, string>();
  await mapLimit([...bySku.entries()], 16, async ([sku, url]) => {
    const result = await probeVideo(url);
    probe[result] += 1;
    if (result !== 'dead') usable.set(sku, url);
  });
  console.log(JSON.stringify({
    feedRows: rows.length,
    feedWithVideoLink,
    feedWithoutVideoLink,
    shapes,
    probe,
  }));

  const domain = required(process.env.SHOPIFY_STORE_DOMAIN);
  const token = process.env.SHOPIFY_ADMIN_TOKEN || (await exchangeClientCredentials(
    domain,
    required(process.env.SHOPIFY_CLIENT_ID),
    required(process.env.SHOPIFY_CLIENT_SECRET),
  )).token;
  const shop = new ShopifyClient(domain, token);
  const deadline = Date.now() + 45 * 60 * 1000;
  let stable = 0;
  let lastSeen = -1;
  let metafieldsWritten = 0;
  let passes = 0;
  let productsWithVideo = 0;
  let productsWithoutVideo = 0;

  while (Date.now() < deadline && stable < 2) {
    passes += 1;
    let cursor: string | null = null;
    let seen = 0;
    let wrote = 0;
    productsWithVideo = 0;
    productsWithoutVideo = 0;
    const pending: Array<{ ownerId: string; namespace: string; key: string; type: string; value: string }> = [];
    do {
      const page: {
        products: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<{
            id: string;
            variants: { nodes: Array<{ sku: string | null }> };
            video: { value: string } | null;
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
            }
          }
        }`,
        { cursor },
      );
      for (const product of page.products.nodes) {
        seen += 1;
        const sku = product.variants.nodes[0]?.sku ?? '';
        const url = usable.get(sku);
        if (!url) {
          productsWithoutVideo += 1;
          continue;
        }
        productsWithVideo += 1;
        if (product.video?.value === url) continue;
        pending.push(
          { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_url', type: 'url', value: url },
          { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_urls', type: 'list.url', value: JSON.stringify([url]) },
        );
      }
      cursor = page.products.pageInfo.hasNextPage ? page.products.pageInfo.endCursor : null;
    } while (cursor);

    for (let i = 0; i < pending.length; i += 24) {
      const errors = await shop.setMetafields(pending.slice(i, i + 24));
      if (errors.length) throw new Error('Stock video metafield update failed');
      wrote += pending.slice(i, i + 24).filter(field => field.key === 'video_url').length;
    }
    metafieldsWritten += wrote;
    if (seen === lastSeen && wrote === 0 && seen > 0) stable += 1;
    else stable = 0;
    lastSeen = seen;
    console.log(JSON.stringify({ pass: passes, productsSeen: seen, productsWithVideo, productsWithoutVideo, wrote }));
    if (stable < 2) await new Promise(resolve => setTimeout(resolve, 20_000));
  }
  console.log(JSON.stringify({
    done: true,
    passes,
    productsSeen: lastSeen,
    productsWithVideo,
    productsWithoutVideo,
    metafieldsWritten,
  }));
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Stock |New lab |Supplier |Shopify )/.test(message)
    ? message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 200)
    : 'Stock video backfill stopped.';
  console.error(safe);
  process.exitCode = 1;
});
