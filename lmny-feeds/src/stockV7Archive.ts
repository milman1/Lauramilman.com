import { certKey } from './certDedup.js';
import { handleForRef } from './product.js';
import type { ShopifyClient } from './shopify.js';
import { isStockV7Ref, STOCK_V7_PILOT_TAG } from './stockV7Ownership.js';

type Target = { id: string; handle: string; variantId: string; sku: string; report: string };
type Level = { location: { id: string }; quantities: { name: string; quantity: number }[] };
type Variant = {
  id: string; sku: string; inventoryPolicy: string; inventoryQuantity: number;
  availableForSale: boolean;
  inventoryItem: { id: string; tracked: boolean; inventoryLevels: { nodes: Level[]; pageInfo: { hasNextPage: boolean } } };
};
type Product = {
  id: string; handle: string; status: string; productType: string; tags: string[];
  supplier: { value: string } | null; lab: { value: string } | null; report: { value: string } | null;
  variants: { nodes: Variant[]; pageInfo: { hasNextPage: boolean } };
};
type Shop = Pick<ShopifyClient, 'gql' | 'archiveProduct'>;

/** Status was independently confirmed archived; stock still needs investigation. */
export class StockArchiveInventoryException extends Error {}

const READ = `query StockV7ArchiveRead($id:ID!) {
  product(id:$id) { id handle status productType tags
    supplier:metafield(namespace:"$app",key:"supplier"){value}
    lab:metafield(namespace:"lmny_feed",key:"lab"){value}
    report:metafield(namespace:"lmny_feed",key:"cert_number"){value}
    variants(first:2) { nodes { id sku inventoryPolicy inventoryQuantity availableForSale
      inventoryItem { id tracked inventoryLevels(first:2) {
        nodes { location { id } quantities(names:["available","on_hand","committed","reserved"]){name quantity} }
        pageInfo {hasNextPage}
      } } } pageInfo {hasNextPage}
    }
  }
}`;

async function readOwned(shop: Shop, target: Target, supplier: string): Promise<Product> {
  const {product:p} = await shop.gql<{product:Product|null}>(READ,{id:target.id});
  const v=p?.variants.nodes[0];
  const white=handleForRef('lab',target.sku);
  if (!p || !supplier || !target.report || p.id!==target.id || p.handle!==target.handle ||
      !isStockV7Ref(target.sku) || ![white,white.replace(/^lg-/,'lg-color-')].includes(p.handle) ||
      p.productType!=='Lab-Grown Diamond' || !p.tags.includes(STOCK_V7_PILOT_TAG) ||
      p.supplier?.value!==supplier || certKey({lab:p.lab?.value??'',certNumber:p.report?.value})!==target.report ||
      p.variants.pageInfo.hasNextPage!==false || p.variants.nodes.length!==1 ||
      v?.id!==target.variantId || v.sku!==target.sku) {
    throw new Error('Stock archive identity changed; no inventory write');
  }
  return p;
}

function quantities(v: Variant, location: string): Record<string,number> | undefined {
  const i=v.inventoryItem, levels=i?.inventoryLevels;
  if (!i?.tracked || !i.id || levels?.pageInfo.hasNextPage!==false || levels.nodes.length!==1) return;
  const level=levels.nodes[0]!;
  if (level.location.id!==location || level.quantities.length!==4) return;
  const q=Object.fromEntries(level.quantities.map(x=>[x.name,x.quantity]));
  if (!['available','on_hand','committed','reserved'].every(name=>Number.isInteger(q[name]) && q[name]!>=0)) return;
  return q;
}

/** Source-owned virtual stock is not physical inventory. Clear exactly its unallocated
 * single unit after archiving; never replenish stock or change committed/reserved units.
 * A real or ambiguous quantity is an exception, not a license to adjust it. */
export async function archiveStockV7Product(shop: Shop, target: Target, supplier: string, location: string): Promise<'cleared'|'already-unavailable'> {
  const before=await readOwned(shop,target,supplier);
  // An unexpectedly changed status needs a new source decision, not a write.
  if (before.status!=='ACTIVE') throw new Error('Stock archive status changed; no inventory write');
  if ((await shop.archiveProduct(target.id,'temporarily_unavailable')).length) throw new Error('Stock withdrawal not verified');
  const p=await readOwned(shop,target,supplier);
  if (p.status!=='ARCHIVED') throw new Error('Stock withdrawal not verified');
  const v=p.variants.nodes[0]!;
  if (v.inventoryItem?.tracked && v.inventoryQuantity===0 && v.inventoryPolicy==='DENY' && v.availableForSale===false) return 'already-unavailable';
  const q=quantities(v,location);
  if (v.inventoryPolicy!=='DENY' || v.inventoryQuantity!==1 || !q ||
      q.available!==1 || q.on_hand!==1 || q.committed!==0 || q.reserved!==0) {
    throw new StockArchiveInventoryException('Stock archived; inventory requires review');
  }
  // Shopify 2026-01 compare-and-set (not inventory activation; no force option).
  const mutation=await shop.gql<{inventorySetQuantities:{userErrors:unknown[]}}>(
    'mutation StockV7ArchiveZero($input:InventorySetQuantitiesInput!){inventorySetQuantities(input:$input){userErrors{field message}}}',
    {input:{name:'available',reason:'correction',ignoreCompareQuantity:false,
      quantities:[{inventoryItemId:v.inventoryItem.id,locationId:location,quantity:0,compareQuantity:1}]}});
  const after=await readOwned(shop,target,supplier);
  const final=after.variants.nodes[0]!, fq=quantities(final,location);
  if (after.status!=='ARCHIVED') throw new Error('Stock archive status changed during inventory withdrawal');
  if (mutation.inventorySetQuantities.userErrors.length ||
      final.inventoryItem.id!==v.inventoryItem.id || final.inventoryPolicy!=='DENY' ||
      final.inventoryQuantity!==0 || final.availableForSale!==false ||
      !fq || fq.available!==0 || fq.on_hand!==0 || fq.committed!==0 || fq.reserved!==0) {
    throw new StockArchiveInventoryException('Stock archived; inventory withdrawal readback failed');
  }
  return 'cleared';
}
