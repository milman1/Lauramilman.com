/**
 * Supplier privacy rename (src/supplierPrivacy.ts has the rules and order).
 *
 *   npx tsx scripts/supplier-privacy-migrate.ts            # dry run: plan only, zero writes
 *   npx tsx scripts/supplier-privacy-migrate.ts --apply    # write
 *
 * Writes out/supplier-privacy-report.{json,md}. The run ends with a read-back
 * audit: any active product whose public tags or SKUs still name a supplier
 * is listed, and the run exits non-zero.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { exchangeClientCredentials, ShopifyClient } from '../src/shopify.js';
import {
  RENAMES,
  SUPPLIER_NAME_PATTERN,
  planCollection,
  planProduct,
  type ProductChange,
  type ProductRow,
  type RenameRule,
  type SmartCollection,
} from '../src/supplierPrivacy.js';

async function resolveToken(): Promise<{ domain: string; token: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN is not set');
  if (process.env.SHOPIFY_ADMIN_TOKEN) return { domain, token: process.env.SHOPIFY_ADMIN_TOKEN };
  const { SHOPIFY_CLIENT_ID: id, SHOPIFY_CLIENT_SECRET: secret } = process.env;
  if (id && secret) return { domain, token: (await exchangeClientCredentials(domain, id, secret)).token };
  throw new Error('Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET');
}

type Gql = ShopifyClient['gql'];

async function readProducts(gql: Gql, query: string): Promise<ProductRow[]> {
  const out: ProductRow[] = [];
  let after: string | null = null;
  for (;;) {
    const data: {
      products: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{
          id: string; handle: string; status: string; tags: string[];
          supplier: { value: string } | null;
          variants: { nodes: Array<{ id: string; sku: string | null }>; pageInfo: { hasNextPage: boolean } };
        }>;
      };
    } = await gql(
      `query($q: String!, $after: String) {
        products(first: 100, after: $after, query: $q) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id handle status tags
            supplier: metafield(namespace: "$app", key: "supplier") { value }
            variants(first: 100) { nodes { id sku } pageInfo { hasNextPage } }
          }
        }
      }`,
      { q: query, after },
    );
    for (const n of data.products.nodes) {
      if (n.variants.pageInfo.hasNextPage) throw new Error(`${n.handle}: more than 100 variants; refusing to rename part of it`);
      out.push({ id: n.id, handle: n.handle, status: n.status, tags: n.tags, supplier: n.supplier?.value ?? null, variants: n.variants.nodes });
    }
    if (!data.products.pageInfo.hasNextPage) return out;
    after = data.products.pageInfo.endCursor;
  }
}

async function readSmartCollections(gql: Gql): Promise<SmartCollection[]> {
  const out: SmartCollection[] = [];
  let after: string | null = null;
  for (;;) {
    const data: {
      collections: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{ id: string; handle: string; ruleSet: { appliedDisjunctively: boolean; rules: SmartCollection['rules'] } | null }>;
      };
    } = await gql(
      `query($after: String) {
        collections(first: 100, after: $after, query: "collection_type:smart") {
          pageInfo { hasNextPage endCursor }
          nodes { id handle ruleSet { appliedDisjunctively rules { column relation condition } } }
        }
      }`,
      { after },
    );
    for (const n of data.collections.nodes) {
      if (n.ruleSet) out.push({ id: n.id, handle: n.handle, appliedDisjunctively: n.ruleSet.appliedDisjunctively, rules: n.ruleSet.rules });
    }
    if (!data.collections.pageInfo.hasNextPage) return out;
    after = data.collections.pageInfo.endCursor;
  }
}

function userErrors(label: string, errs: Array<{ message: string }> | undefined): string[] {
  return (errs ?? []).map((e) => `${label}: ${e.message}`);
}

async function stepOne(gql: Gql, c: ProductChange): Promise<string[]> {
  const errors: string[] = [];
  if (c.addTags.length) {
    const r = await gql<{ tagsAdd: { userErrors: Array<{ message: string }> } }>(
      `mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { message } } }`,
      { id: c.id, tags: c.addTags },
    );
    errors.push(...userErrors(`${c.handle} tagsAdd`, r.tagsAdd.userErrors));
  }
  if (c.skus.length) {
    const r = await gql<{ productVariantsBulkUpdate: { userErrors: Array<{ message: string }> } }>(
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { message } }
      }`,
      { productId: c.id, variants: c.skus.map((s) => ({ id: s.variantId, inventoryItem: { sku: s.to } })) },
    );
    errors.push(...userErrors(`${c.handle} SKU`, r.productVariantsBulkUpdate.userErrors));
  }
  return errors;
}

async function setSuppliers(gql: Gql, changes: ProductChange[]): Promise<string[]> {
  const errors: string[] = [];
  const rows = changes.filter((c) => c.setSupplier);
  for (let i = 0; i < rows.length; i += 25) {
    const r = await gql<{ metafieldsSet: { userErrors: Array<{ message: string }> } }>(
      `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
      { m: rows.slice(i, i + 25).map((c) => ({ ownerId: c.id, namespace: '$app', key: 'supplier', type: 'single_line_text_field', value: c.supplier })) },
    );
    errors.push(...userErrors('supplier label', r.metafieldsSet.userErrors));
  }
  return errors;
}

function render(apply: boolean, out: Report): string {
  const lines = [`# Supplier privacy rename — ${apply ? 'APPLIED' : 'DRY RUN (nothing written)'}`, ''];
  for (const r of out.rules) {
    lines.push(`## ${r.supplier}: \`${r.oldTag}\` → \`${r.newTag}\``, '');
    lines.push(`- products to change: **${r.changes.length}** (active ${r.changes.filter((c) => c.status === 'ACTIVE').length})`);
    lines.push(`- tags renamed: **${r.changes.reduce((n, c) => n + c.removeTags.length, 0)}**`);
    lines.push(`- SKUs renamed: **${r.changes.reduce((n, c) => n + c.skus.length, 0)}**`);
    lines.push(`- admin-only Supplier set: **${r.changes.filter((c) => c.setSupplier).length}**`);
    const sample = r.changes.slice(0, 5);
    if (sample.length) {
      lines.push('', '| Product | Tags | SKU example |', '|---|---|---|');
      for (const c of sample) {
        lines.push(`| ${c.handle} | ${c.removeTags.map((t, i) => `${t} → ${c.addTags[i] ?? '(already there)'}`).join('<br>') || '—'} | ${c.skus[0] ? `${c.skus[0].from} → ${c.skus[0].to}` : '—'} |`);
      }
    }
    lines.push('');
  }
  lines.push('## Smart collections', '');
  if (!out.collections.length) lines.push('None use an old tag.');
  for (const c of out.collections) {
    lines.push(`- \`${c.handle}\`: ${c.before.filter((r) => r.column === 'TAG').map((r) => `${r.relation} ${r.condition}`).join(', ')} → ${c.after.filter((r) => r.column === 'TAG').map((r) => `${r.relation} ${r.condition}`).join(', ')}`);
  }
  lines.push('', '## Audit (active products, public tags and SKUs)', '');
  lines.push(out.audit.length ? out.audit.map((a) => `- ${a.handle}: ${a.hits.join(', ')}`).join('\n') : 'No active product names a supplier in its tags or SKUs.');
  if (out.errors.length) lines.push('', '## Errors', '', ...out.errors.map((e) => `- ${e}`));
  return lines.join('\n') + '\n';
}

interface Report {
  rules: Array<RenameRule & { changes: ProductChange[] }>;
  collections: Array<{ handle: string; before: SmartCollection['rules']; after: SmartCollection['rules'] }>;
  audit: Array<{ handle: string; hits: string[] }>;
  errors: string[];
}

async function audit(gql: Gql): Promise<Report['audit']> {
  const hits: Report['audit'] = [];
  const query = RENAMES.flatMap((r) => [`tag:${r.oldTag}`, ...(r.oldSkuPrefix ? [`sku:${r.oldSkuPrefix}*`] : [])]).join(' OR ');
  for (const p of await readProducts(gql, `status:active AND (${query})`)) {
    const found = [...p.tags, ...p.variants.map((v) => v.sku ?? '')].filter((t) => SUPPLIER_NAME_PATTERN.test(t));
    if (found.length) hits.push({ handle: p.handle, hits: [...new Set(found)].slice(0, 5) });
  }
  return hits;
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const apply = argv.includes('--apply');
  const { domain, token } = await resolveToken();
  const client = new ShopifyClient(domain, token);
  await client.verifyAuth();
  const gql: Gql = client.gql.bind(client);

  const report: Report = { rules: [], collections: [], audit: [], errors: [] };
  for (const rule of RENAMES) {
    const q = [`tag:${rule.oldTag}`, `tag:${rule.newTag}`, ...(rule.oldSkuPrefix ? [`sku:${rule.oldSkuPrefix}*`] : [])].join(' OR ');
    const rows = await readProducts(gql, q);
    const changes = rows.map((p) => planProduct(p, rule)).filter((c): c is ProductChange => c !== null);
    report.rules.push({ ...rule, changes });
    console.log(JSON.stringify({ supplier: rule.supplier, read: rows.length, changes: changes.length }));
  }
  const smart = await readSmartCollections(gql);
  for (const c of smart) {
    const after = planCollection(c);
    if (after) report.collections.push({ handle: c.handle, before: c.rules, after });
  }
  console.log(JSON.stringify({ smartCollections: smart.length, collectionsToSwitch: report.collections.length }));

  if (apply) {
    const all = report.rules.flatMap((r) => r.changes);
    // 1. New tags on (old kept), SKUs renamed, supplier recorded.
    for (const c of all) report.errors.push(...(await stepOne(gql, c)));
    report.errors.push(...(await setSuppliers(gql, all)));
    if (report.errors.length) throw new Error(`Step 1 failed; collections and old tags left as they were:\n${report.errors.join('\n')}`);
    // 2. Smart collections switch to the new tags.
    for (const c of report.collections) {
      const col = smart.find((s) => s.handle === c.handle)!;
      const r = await gql<{ collectionUpdate: { userErrors: Array<{ message: string }> } }>(
        `mutation($input: CollectionInput!) { collectionUpdate(input: $input) { userErrors { message } } }`,
        { input: { id: col.id, ruleSet: { appliedDisjunctively: col.appliedDisjunctively, rules: c.after } } },
      );
      report.errors.push(...userErrors(`collection ${c.handle}`, r.collectionUpdate.userErrors));
    }
    if (report.errors.length) throw new Error(`Step 2 failed; old tags left on products:\n${report.errors.join('\n')}`);
    // 3. Old tags off.
    for (const c of all) {
      if (!c.removeTags.length) continue;
      const r = await gql<{ tagsRemove: { userErrors: Array<{ message: string }> } }>(
        `mutation($id: ID!, $tags: [String!]!) { tagsRemove(id: $id, tags: $tags) { userErrors { message } } }`,
        { id: c.id, tags: c.removeTags },
      );
      report.errors.push(...userErrors(`${c.handle} tagsRemove`, r.tagsRemove.userErrors));
    }
  }
  // Read back (a dry run shows today's exposure; an applied run should show none).
  report.audit = await audit(gql);

  await mkdir('out', { recursive: true });
  await writeFile('out/supplier-privacy-report.json', JSON.stringify({ apply, ...report }, null, 2));
  await writeFile('out/supplier-privacy-report.md', render(apply, report));
  if (report.errors.length || (apply && report.audit.length)) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('supplier-privacy-migrate.ts')) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
