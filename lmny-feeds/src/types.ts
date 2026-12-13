export type Kind = 'natural' | 'lab' | 'watch';

/** Fancy-color natural: intensity, optional overtone, and hue from the report. */
export interface FancyColor {
  hue: string;
  intensity: string;
  overtone?: string;
}

export interface StoneItem {
  kind: 'natural' | 'lab';
  stockRef: string;
  shape: string;
  carat: number;
  color: string;
  clarity: string;
  cut?: string;
  polish?: string;
  symmetry?: string;
  fluorescence?: string;
  lab: string;
  certNumber?: string;
  certUrl?: string;
  measurements?: string;
  /** Table and depth as percentages. Belgium Dia often omits both. */
  tablePct?: number;
  depthPct?: number;
  /**
   * LMNY invoice cost: Belgium Dia Amount $ (total). Lab fallback is
   * Buy_Price × carat. Natural fallback is Buy_Price or
   * Rap/ct × (1 + Disc) × carat.
   */
  costUsd: number;
  /** Same as costUsd when Amount is present — audit / reconstruct. */
  listAmountUsd?: number;
  /** Amount $/ct (costUsd / carat). Lab guards use this against $/ct floors. */
  pricePerCaratUsd?: number;
  /** Rapaport list **per carat** when the feed sends it — audit only. */
  rapPriceUsd?: number;
  imageUrls: string[];
  videoUrls: string[];
  /** Private fulfillment reference when the original public SKU is retained. */
  sourceStockRef?: string;
  /** Admin-only $app.supplier value. Unset means Belgium Dia. */
  supplier?: string;
  /**
   * Set for a fancy-color natural. The white D–Z feed leaves this unset.
   * `color` is the shopper-facing phrase (intensity, overtone, hue).
   */
  fancy?: FancyColor;
}

export interface WatchItem {
  kind: 'watch';
  stockRef: string;
  brand: string;
  model: string;
  reference: string;
  year?: string;
  condition?: string;
  box: boolean;
  papers: boolean;
  /** No box and no papers. */
  isNaked: boolean;
  /** Case size in mm from the feed `MM` field. */
  caseSizeMm?: string;
  metal?: string;
  dial?: string;
  bezel?: string;
  bracelet?: string;
  /**
   * Extra bracelet links from the feed `Links` field (API name is plural).
   * Kept as a string so values like "-5" are preserved, not forced numeric.
   */
  link?: string;
  comment?: string;
  costUsd: number;
  imageUrls: string[];
  videoUrls: string[];
  /**
   * Partner book. `tlv` is imported for Uploadify and the catalog, and is
   * not tagged for eBay. Absent or `roman` is Belgium Watch.
   */
  book?: 'roman' | 'tlv';
}

export type FeedItem = StoneItem | WatchItem;

export interface Priced {
  retailUsd: number;
  /** (retail − cost) / retail */
  marginPct: number;
}

export interface Hold {
  kind: Kind;
  stockRef: string;
  reason: string;
  detail?: string;
}

export interface Publishable {
  item: FeedItem;
  priced: Priced;
}

export interface CatalogEntry {
  id: string;
  handle: string;
  status: string;
  contentHash: string | null;
  certNumber?: string | null;
  gradingLab?: string | null;
  shape?: string | null;
  carat?: string | null;
  color?: string | null;
  clarity?: string | null;
  variantId?: string;
  sourceStockRef?: string | null;
  onlineStoreUrl?: string | null;
  tags: string[];
  /** READY media of any type. Zero means the product shows no picture at all. */
  mediaCount: number;
  /**
   * READY images only. An update re-sends `files` when the product holds
   * fewer images than the feed supplies, which is how products stuck at the
   * one image the old single-key media parse produced get the rest.
   */
  imageCount: number;
  /**
   * Attached videos, counting ones still processing — Shopify takes minutes
   * to transcode, and re-uploading a video mid-transcode duplicates it.
   */
  videoCount: number;
  /**
   * First variant's inventory tracking flag. Missing when the catalog row
   * predates this field or the product has no variant line in the bulk file.
   * Uploadify treats untracked (and qty 0) watches as out of stock.
   */
  inventoryTracked?: boolean;
  /** First variant's inventory item GID — used to zero stock on archive. */
  inventoryItemId?: string;
  /** Shopify's summed available quantity across locations (may be 0 if untracked). */
  inventoryQuantity?: number;
  /** Uploadify-owned metafields still on this product (diamonds get them deleted). */
  uploadifyMetafields?: Array<{ id: string; namespace: string; key: string }>;
  /**
   * `uploadify_product.uploadify_active`. True or false when the metafield
   * is present; null when the catalog row has no value.
   */
  uploadifyActive?: boolean | null;
  /**
   * `uploadify_product.vendor_sku`. The stock number Uploadify sends as the
   * eBay Custom Label. Null when the metafield is absent or blank.
   */
  uploadifyVendorSku?: string | null;
  /** First variant SKU from the catalog bulk file. */
  variantSku?: string | null;
  /** Admin-only `$app.supplier`. Null when the product has none yet. */
  supplier?: string | null;
}

export interface DesiredEntry {
  handle: string;
  contentHash: string;
}

export type Action = 'create' | 'update' | 'archive' | 'delete' | 'skip';

export interface Decision {
  handle: string;
  action: Action;
  reason: string;
  productId?: string;
}

/** A product whose images all failed to process (or that has none at all). */
export interface BrokenMedia {
  id: string;
  handle: string;
  status: string;
  tags: string[];
  failedMediaIds: string[];
}
