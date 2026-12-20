import type { ShopifyClient } from './shopify.js';

/** Archive repair is intentionally different from active inventory management. */
export const ARCHIVED_DIAMOND_REPAIRS_PER_RUN = 500;

export interface ArchiveVariant {
  id: string;
  inventoryPolicy: string;
  inventoryQuantity: number | null;
  availableForSale: boolean;
  inventoryItem: { tracked: boolean } | null;
}

export interface ArchiveDiamond {
  id: string;
  handle: string;
  status: string;
  productType: string;
  variants: ArchiveVariant[];
}

export interface ArchiveTarget {
  id: string;
  handle: string;
  variantId: string;
}

export const ARCHIVED_DIAMOND_QUERY = `{
  products(query: "status:archived (product_type:'Natural Diamond' OR product_type:'Lab-Grown Diamond')") {
    edges { node { id handle status productType
      variants { edges { node { id inventoryPolicy inventoryQuantity availableForSale inventoryItem { tracked } } } }
    } }
  }
}`;

/** The Shopify search filter isn't trusted on its own. Check type and exact status. */
function archivedLooseDiamond(p: ArchiveDiamond): boolean {
  return p.status === 'ARCHIVED' && (
    (p.productType === 'Natural Diamond' && p.handle.startsWith('nd-')) ||
    (p.productType === 'Lab-Grown Diamond' && p.handle.startsWith('lg-'))
  );
}

export function parseArchivedDiamondRows(rows: unknown[]): ArchiveDiamond[] {
  const products = new Map<string, ArchiveDiamond>();
  for (const raw of rows) {
    const r = raw as ArchiveDiamond & ArchiveVariant & { __parentId?: string };
    if (typeof r.handle === 'string' && r.id?.startsWith('gid://shopify/Product/')) {
      const p = { id: r.id, handle: r.handle, status: r.status, productType: r.productType, variants: [] };
      if (archivedLooseDiamond(p)) products.set(r.id, p);
    }
    if (r.__parentId && r.id?.startsWith('gid://shopify/ProductVariant/')) {
      products.get(r.__parentId)?.variants.push({ id: r.id, inventoryPolicy: r.inventoryPolicy,
        inventoryQuantity: r.inventoryQuantity, availableForSale: r.availableForSale, inventoryItem: r.inventoryItem });
    }
  }
  return [...products.values()];
}

/** Never alter inventory quantities or tracking for legacy archives, including real-stock feeds. */
function state(p: ArchiveDiamond): 'correct' | 'repair' | 'exception' | 'skip' {
  if (!archivedLooseDiamond(p)) return 'skip';
  if (p.variants.length !== 1) return 'exception';
  const v = p.variants[0]!;
  if (v.inventoryPolicy === 'DENY' && v.availableForSale === false) return 'correct';
  if (v.inventoryPolicy === 'CONTINUE' && v.inventoryItem?.tracked === true &&
      v.inventoryQuantity === 0 && typeof v.availableForSale === 'boolean') return 'repair';
  return 'exception';
}

export function planArchivedDiamondAvailability(products: ArchiveDiamond[], limit = ARCHIVED_DIAMOND_REPAIRS_PER_RUN) {
  const repair: ArchiveTarget[] = [];
  const exceptions: Array<{ id: string; handle: string; variants: ArchiveVariant[] }> = [];
  let correct = 0;
  for (const p of products) {
    switch (state(p)) {
      case 'correct': correct++; break;
      case 'repair': repair.push({ id: p.id, handle: p.handle, variantId: p.variants[0]!.id }); break;
      case 'exception': exceptions.push({ id: p.id, handle: p.handle, variants: p.variants }); break;
    }
  }
  return { correct, eligible: repair.length, targets: repair.slice(0, limit), exceptions };
}

const READ = `query ArchivedDiamondAvailability($ids:[ID!]!) {
  nodes(ids:$ids) { ... on Product { id handle status productType
    variants(first:2) { nodes { id inventoryPolicy inventoryQuantity availableForSale inventoryItem { tracked } }
      pageInfo { hasNextPage } }
  } }
}`;

export async function readArchiveDiamonds(shopify: Pick<ShopifyClient, 'gql'>, ids: string[]): Promise<ArchiveDiamond[]> {
  const results: ArchiveDiamond[] = [];
  for (let offset = 0; offset < ids.length; offset += 50) {
    const data = await shopify.gql<{ nodes: Array<(Omit<ArchiveDiamond,'variants'> & {
      variants: { nodes: ArchiveVariant[]; pageInfo: { hasNextPage: boolean } } }) | null> }>(READ, { ids: ids.slice(offset, offset + 50) });
    for (const p of data.nodes) {
      if (!p?.id || !p.variants) continue;
      // A truncated variant list cannot prove the one-variant invariant.
      if (p.variants.pageInfo.hasNextPage) continue;
      results.push({ ...p, variants: p.variants.nodes });
    }
  }
  return results;
}

const UPDATE = `mutation DenyArchivedDiamond($id:ID!, $variants:[ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId:$id,variants:$variants,allowPartialUpdates:false) { userErrors { field message } }
}`;

/** Revalidate exact identity and ARCHIVED status right before updating only the policy. */
export async function repairArchivedDiamondAvailability(shopify: Pick<ShopifyClient, 'gql'>, targets: ArchiveTarget[]) {
  let verified = 0, alreadyCorrect = 0, skipped = 0;
  const errors: string[] = [];
  for (let offset = 0; offset < targets.length; offset += 25) {
    const batch = targets.slice(offset, offset + 25);
    const before = new Map((await readArchiveDiamonds(shopify, batch.map(t => t.id))).map(p => [p.id,p]));
    const attempted: ArchiveTarget[] = [];
    for (const t of batch) {
      const p = before.get(t.id);
      if (!p || p.handle !== t.handle || p.variants.length !== 1 || p.variants[0]?.id !== t.variantId) {
        errors.push(`archive availability ${t.handle}: identity/variant changed or missing`); continue;
      }
      const status = state(p);
      if (status === 'skip') { skipped++; continue; } // returned to feed / no longer archived
      if (status === 'correct') { alreadyCorrect++; continue; }
      if (status !== 'repair') { errors.push(`archive availability ${t.handle}: inventory requires review`); continue; }
      attempted.push(t);
      try {
        const result = await shopify.gql<{productVariantsBulkUpdate:{userErrors:{message:string}[]}}>(UPDATE,
          { id: t.id, variants: [{ id: t.variantId, inventoryPolicy: 'DENY' }] });
        if (result.productVariantsBulkUpdate.userErrors.length) errors.push(`archive availability ${t.handle}: ${result.productVariantsBulkUpdate.userErrors.map(e=>e.message).join('; ')}`);
      } catch { errors.push(`archive availability ${t.handle}: write outcome uncertain; readback follows`); }
    }
    if (!attempted.length) continue;
    const after = new Map((await readArchiveDiamonds(shopify,attempted.map(t=>t.id))).map(p=>[p.id,p]));
    for (const t of attempted) {
      const p = after.get(t.id);
      if (p && p.handle === t.handle && p.variants[0]?.id === t.variantId && state(p) === 'correct' &&
          p.variants[0].inventoryQuantity === 0 && p.variants[0].inventoryItem?.tracked === true) verified++;
      else errors.push(`archive availability ${t.handle}: independent readback mismatch`);
    }
  }
  return { verified, alreadyCorrect, skipped, errors };
}
