/**
 * Sets lmny_feed.video_url from the supplier Video_url on stones already
 * created by the launch. Does not create, activate, or archive products.
 * The feed's viewer page is not the gallery. Belgium Dia stones play an mp4
 * in the video element, and the certificate is its own tab. This copies an
 * mp4 out of the viewer page and stores the certificate link.
 * Logs counts only. Never prints a URL, stock number, or credential.
 */
import { fetchStockV7Rows, stockV7CertificateUrl, stockV7VideoUrl, stockV7ViewerMedia } from '../src/feeds/stock-v7.js';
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

async function viewerFile(pageUrl: string): Promise<{ videoMp4?: string; certificate?: string }> {
  if (/\.mp4(?:\?|#|$)/i.test(pageUrl)) return { videoMp4: pageUrl };
  try {
    const response = await fetch(pageUrl, { redirect: 'follow', signal: AbortSignal.timeout(12000) });
    if (!response.ok) return {};
    const html = await response.text();
    return stockV7ViewerMedia(html.slice(0, 200_000));
  } catch {
    return {};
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
  const counts = { mp4: 0, certificate: 0, viewerKept: 0, alreadyVideo: 0 };
  await mapLimit(products, 16, async product => {
    const source = product.video || bySku.get(product.sku) || '';
    const alreadyFile = /\.mp4(?:\?|#|$)/i.test(source);
    const resolved = source ? await viewerFile(source) : {};
    const mp4 = resolved.videoMp4 && await probeVideo(resolved.videoMp4) !== 'dead' ? resolved.videoMp4 : '';
    const certificate = certBySku.get(product.sku) || resolved.certificate || '';
    if (mp4 && mp4 !== product.video) {
      pending.push(
        { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_url', type: 'url', value: mp4 },
        { ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'video_urls', type: 'list.url', value: JSON.stringify([mp4]) },
      );
      counts.mp4 += 1;
    } else if (alreadyFile) counts.alreadyVideo += 1;
    else counts.viewerKept += 1;
    if (certificate && certificate !== product.cert) {
      pending.push({ ownerId: product.id, namespace: METAFIELD_NAMESPACE, key: 'cert_url', type: 'url', value: certificate });
      counts.certificate += 1;
    }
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
