/**
 * Plan customer-facing $10 round-up writes. Loose-diamond feed listings are
 * counted here and left for the next feed sync; every other product is in
 * the one-off plan.
 */
import { isRetailRoundedUpToTen, roundRetailUpToTen } from '../config/pricing.js';

export interface RetailVariant {
  id: string;
  sku: string | null;
  price: string;
  compareAtPrice: string | null;
}

export interface RetailProduct {
  id: string;
  handle: string;
  status: string;
  productType: string;
  tags: string[];
  variants: RetailVariant[];
  variantsTruncated?: boolean;
}

export interface RetailChange {
  productId: string;
  handle: string;
  variantId: string;
  sku: string | null;
  field: 'price' | 'compareAtPrice';
  from: number;
  to: number;
}

export interface RetailPlan {
  scannedProducts: number;
  skippedArchived: number;
  skippedTruncated: string[];
  feedListings: number;
  feedListingsToChange: number;
  feedChanges: RetailChange[];
  productsToChange: number;
  variantsToChange: number;
  changes: RetailChange[];
}

const LOOSE_TYPES = new Set(['Natural Diamond', 'Lab-Grown Diamond']);

export function isLooseDiamondFeedListing(product: Pick<RetailProduct, 'handle' | 'productType' | 'tags'>): boolean {
  if (LOOSE_TYPES.has(product.productType)) return true;
  if (product.handle.startsWith('nd-') || product.handle.startsWith('lg-')) return true;
  return product.tags.includes('lmny-feed') || product.tags.includes('colored-stone-feed') || product.tags.includes('colored-natural-feed');
}

function money(value: string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function plannedField(from: number | null): number | null {
  if (from == null || !(from > 0)) return null;
  if (isRetailRoundedUpToTen(from)) return null;
  return roundRetailUpToTen(from);
}

export function planRetailRoundUp(products: RetailProduct[]): RetailPlan {
  const plan: RetailPlan = {
    scannedProducts: products.length,
    skippedArchived: 0,
    skippedTruncated: [],
    feedListings: 0,
    feedListingsToChange: 0,
    feedChanges: [],
    productsToChange: 0,
    variantsToChange: 0,
    changes: [],
  };

  for (const product of products) {
    if (product.status === 'ARCHIVED') {
      plan.skippedArchived += 1;
      continue;
    }
    if (product.variantsTruncated) {
      plan.skippedTruncated.push(product.handle);
      continue;
    }

    const feed = isLooseDiamondFeedListing(product);
    if (feed) plan.feedListings += 1;

    const productChanges: RetailChange[] = [];
    for (const variant of product.variants) {
      const priceTo = plannedField(money(variant.price));
      if (priceTo != null) {
        productChanges.push({
          productId: product.id,
          handle: product.handle,
          variantId: variant.id,
          sku: variant.sku,
          field: 'price',
          from: money(variant.price)!,
          to: priceTo,
        });
      }
      const compareFrom = money(variant.compareAtPrice);
      const compareTo = plannedField(compareFrom);
      if (compareTo != null) {
        productChanges.push({
          productId: product.id,
          handle: product.handle,
          variantId: variant.id,
          sku: variant.sku,
          field: 'compareAtPrice',
          from: compareFrom!,
          to: compareTo,
        });
      }
    }

    if (feed) {
      if (productChanges.length) {
        plan.feedListingsToChange += 1;
        plan.feedChanges.push(...productChanges);
      }
      continue;
    }

    if (productChanges.length) {
      plan.productsToChange += 1;
      plan.variantsToChange += new Set(productChanges.map((c) => c.variantId)).size;
      plan.changes.push(...productChanges);
    }
  }

  return plan;
}
