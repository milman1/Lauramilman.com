/**
 * One-off: round non-feed customer-facing prices up to the next $10.
 *
 * Loose-diamond feed listings are counted and left for the next feed sync.
 * Already-clean prices are left alone. Archived products are skipped.
 *
 *   npx tsx scripts/round-retail-up-to-ten.ts            # dry run
 *   npx tsx scripts/round-retail-up-to-ten.ts --apply    # write
 *
 * Writes out/round-retail-up-to-ten.csv (handle, old price, new price).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { exchangeClientCredentials, ShopifyClient } from '../src/shopify.js';
import { planRetailRoundUp, type RetailProduct, type RetailVariant } from '../src/roundRetailPlan.js';

const OUT_CSV = 'out/round-retail-up-to-ten.csv';

async function resolveToken(): Promise<{ domain: string; token: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN is not set');
  const staticToken = process.env.SHOPIFY_ADMIN_TOKEN;
  if (staticToken?.startsWith('shpat_')) return { domain, token: staticToken };
  const id = process.env.SHOPIFY_CLIENT_ID;
  const secret = process.env.SHOPIFY_CLIENT_SECRET || (staticToken?.startsWith('shpss_') ? staticToken : undefined);
  if (id && secret) return { domain, token: (await exchangeClientCredentials(domain, id, secret)).token };
  throw new Error('Set SHOPIFY_ADMIN_TOKEN (shpat_…), or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET');
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

async function readRemainingVariants(
  shopify: ShopifyClient,
  productId: string,
  after: string | null,
  into: RetailVariant[],
): Promise<void> {
  let cursor = after;
  for (;;) {
    const data: {
      product: {
        variants: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: RetailVariant[];
        };
      } | null;
    } = await shopify.gql(
      `query($id: ID!, $after: String) {
        product(id: $id) {
          variants(first: 100, after: $after) {
            pageInfo { hasNextPage endCursor }
            nodes { id sku price compareAtPrice }
          }
        }
      }`,
      { id: productId, after: cursor },
    );
    if (!data.product) throw new Error(`Product ${productId} disappeared while reading variants`);
    into.push(...data.product.variants.nodes);
    if (!data.product.variants.pageInfo.hasNextPage) return;
    cursor = data.product.variants.pageInfo.endCursor;
  }
}

async function readProducts(shopify: ShopifyClient): Promise<RetailProduct[]> {
  const out: RetailProduct[] = [];
  let after: string | null = null;
  for (;;) {
    const data: {
      products: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{
          id: string;
          handle: string;
          status: string;
          productType: string;
          tags: string[];
          variants: {
            pageInfo: { hasNextPage: boolean; endCursor: string | null };
            nodes: RetailVariant[];
          };
        }>;
      };
    } = await shopify.gql(
      `query($after: String) {
        products(first: 50, after: $after) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id handle status productType tags
            variants(first: 100) {
              pageInfo { hasNextPage endCursor }
              nodes { id sku price compareAtPrice }
            }
          }
        }
      }`,
      { after },
    );
    for (const node of data.products.nodes) {
      const variants = [...node.variants.nodes];
      if (node.variants.pageInfo.hasNextPage) {
        await readRemainingVariants(shopify, node.id, node.variants.pageInfo.endCursor, variants);
      }
      out.push({
        id: node.id,
        handle: node.handle,
        status: node.status,
        productType: node.productType,
        tags: node.tags,
        variants,
      });
    }
    if (!data.products.pageInfo.hasNextPage) return out;
    after = data.products.pageInfo.endCursor;
    if (out.length % 1000 === 0) console.log(`Read ${out.length} products…`);
  }
}

async function main() {
  const apply = process.argv.includes('--apply');
  const { domain, token } = await resolveToken();
  const shopify = new ShopifyClient(domain, token);
  const { shop } = await shopify.verifyAuth();
  console.log(`Shopify auth OK: ${shop}${apply ? '' : ' (dry run — zero writes)'}`);

  const products = await readProducts(shopify);
  const plan = planRetailRoundUp(products);

  await mkdir('out', { recursive: true });
  const rows = [
    'scope,handle,sku,field,old_price,new_price',
    ...plan.feedChanges.map((c) =>
      ['feed-next-sync', c.handle, c.sku ?? '', c.field, c.from.toFixed(2), c.to.toFixed(2)].map(csvEscape).join(','),
    ),
    ...plan.changes.map((c) =>
      ['one-off', c.handle, c.sku ?? '', c.field, c.from.toFixed(2), c.to.toFixed(2)].map(csvEscape).join(','),
    ),
  ];
  await writeFile(OUT_CSV, rows.join('\n') + '\n');

  console.log(`Scanned products: ${plan.scannedProducts}`);
  console.log(`Archived skipped: ${plan.skippedArchived}`);
  console.log(`Loose-diamond feed listings: ${plan.feedListings}`);
  console.log(`Loose-diamond feed listings whose price would change on the next sync: ${plan.feedListingsToChange}`);
  console.log(`Non-feed products whose price would change: ${plan.productsToChange}`);
  console.log(`Non-feed variants whose price would change: ${plan.variantsToChange}`);
  console.log(`Plan rows: ${plan.changes.length + plan.feedChanges.length} → ${OUT_CSV}`);
  const sample = plan.changes.filter((c) => c.field === 'price').slice(0, 15);
  if (sample.length) {
    console.log('Sample one-off price changes:');
    for (const c of sample) console.log(`  ${c.handle}  ${c.from.toFixed(2)} → ${c.to.toFixed(2)}`);
  }

  if (!apply) {
    console.log('Dry run complete. Re-run with --apply to write the one-off prices.');
    return;
  }

  const byProduct = new Map<string, typeof plan.changes>();
  for (const change of plan.changes) {
    const list = byProduct.get(change.productId) ?? [];
    list.push(change);
    byProduct.set(change.productId, list);
  }

  let written = 0;
  const errors: string[] = [];
  for (const [productId, changes] of byProduct) {
    const variants = new Map<string, { id: string; price?: string; compareAtPrice?: string }>();
    for (const change of changes) {
      const row = variants.get(change.variantId) ?? { id: change.variantId };
      if (change.field === 'price') row.price = change.to.toFixed(2);
      else row.compareAtPrice = change.to.toFixed(2);
      variants.set(change.variantId, row);
    }
    try {
      const data = await shopify.gql<{ productVariantsBulkUpdate: { userErrors: Array<{ message: string }> } }>(
        `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
          productVariantsBulkUpdate(productId: $productId, variants: $variants) {
            userErrors { message }
          }
        }`,
        { productId, variants: [...variants.values()] },
      );
      const errs = data.productVariantsBulkUpdate.userErrors;
      if (errs.length) errors.push(`${changes[0]!.handle}: ${errs.map((e) => e.message).join('; ')}`);
      else written += variants.size;
    } catch (err) {
      errors.push(`${changes[0]!.handle}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log(`Wrote ${written} variants. Errors: ${errors.length}`);
  for (const error of errors) console.log(`  ${error}`);
  if (errors.length) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
