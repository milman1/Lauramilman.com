/**
 * One-time rename: take supplier names out of public product data.
 *
 * Shopify publishes every product's tags and SKUs (/products/<handle>.js,
 * /products.json, customer order pages), so a tag or SKU that names a
 * supplier is public. This moves those products to neutral names and records
 * the real supplier in the admin-only $app.supplier field instead.
 *
 *   tag  backvault-feed           → estate-feed               (The Back Vault)
 *   tag  alyce-import[-YYYYMMDD]  → vendor-a-import[-YYYYMMDD] (Alyce Jewels)
 *   SKU  ALYCE-<vendor variant>   → VA-<vendor variant>
 *
 * Smart collections select products by some of these tags, so the order is:
 *   1. add the new tags (old ones kept), rename SKUs, set $app.supplier;
 *   2. switch every smart-collection rule from the old tag to the new one;
 *   3. remove the old tags.
 * A product is on both tags between 1 and 3, so it never drops out of a
 * collection. Each step is safe to re-run.
 */

export interface RenameRule {
  supplier: string;
  oldTag: string;
  newTag: string;
  /** Dated variants (`<oldTag>-YYYYMMDD`) are renamed to `<newTag>-YYYYMMDD`. */
  datedTags?: boolean;
  oldSkuPrefix?: string;
  newSkuPrefix?: string;
}

export const RENAMES: readonly RenameRule[] = [
  { supplier: 'The Back Vault', oldTag: 'backvault-feed', newTag: 'estate-feed' },
  {
    supplier: 'Alyce Jewels',
    oldTag: 'alyce-import',
    newTag: 'vendor-a-import',
    datedTags: true,
    oldSkuPrefix: 'ALYCE-',
    newSkuPrefix: 'VA-',
  },
];

export interface ProductRow {
  id: string;
  handle: string;
  status: string;
  tags: string[];
  supplier: string | null;
  variants: Array<{ id: string; sku: string | null }>;
}

export interface ProductChange {
  id: string;
  handle: string;
  status: string;
  supplier: string;
  addTags: string[];
  removeTags: string[];
  skus: Array<{ variantId: string; from: string; to: string }>;
  setSupplier: boolean;
}

/** Old tag → new tag for this product (including dated import tags). */
export function tagRenames(tags: string[], rule: RenameRule): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const t of tags) {
    if (t === rule.oldTag) out.push([t, rule.newTag]);
    else if (rule.datedTags && t.startsWith(`${rule.oldTag}-`)) out.push([t, rule.newTag + t.slice(rule.oldTag.length)]);
  }
  return out;
}

export function planProduct(p: ProductRow, rule: RenameRule): ProductChange | null {
  const renames = tagRenames(p.tags, rule);
  const hasNew = p.tags.includes(rule.newTag);
  if (renames.length === 0 && !hasNew) return null;
  const addTags = renames.map(([, to]) => to).filter((t) => !p.tags.includes(t));
  const removeTags = renames.map(([from]) => from);
  const skus =
    rule.oldSkuPrefix && rule.newSkuPrefix
      ? p.variants
          .filter((v) => v.sku?.startsWith(rule.oldSkuPrefix!))
          .map((v) => ({ variantId: v.id, from: v.sku!, to: rule.newSkuPrefix! + v.sku!.slice(rule.oldSkuPrefix!.length) }))
      : [];
  const setSupplier = p.supplier !== rule.supplier;
  if (!addTags.length && !removeTags.length && !skus.length && !setSupplier) return null;
  return { id: p.id, handle: p.handle, status: p.status, supplier: rule.supplier, addTags, removeTags, skus, setSupplier };
}

export interface CollectionRule {
  column: string;
  relation: string;
  condition: string;
}
export interface SmartCollection {
  id: string;
  handle: string;
  appliedDisjunctively: boolean;
  rules: CollectionRule[];
}

/** The collection's rules with every old tag swapped for its new one, or null if none use an old tag. */
export function planCollection(c: SmartCollection, renames = RENAMES): CollectionRule[] | null {
  let changed = false;
  const rules = c.rules.map((r) => {
    if (r.column !== 'TAG') return r;
    const rename = renames.find((x) => x.oldTag === r.condition);
    if (!rename) return r;
    changed = true;
    return { ...r, condition: rename.newTag };
  });
  return changed ? rules : null;
}

/** Any text in a public field that still names a supplier. */
export const SUPPLIER_NAME_PATTERN = /alyce|diamond[\s-]?atelier|back[\s-]?vault|belgium|lgdusa|namdar|eric[\s-]?originals|royal[\s-]?chain/i;
