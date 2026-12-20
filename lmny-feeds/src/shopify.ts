import { setTimeout as sleep } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { publicationMatchesChannel } from '../config/channels.js';
import { APP_NAMESPACE, COLORED_NATURAL_COLLECTION, COLORED_NATURAL_HANDLE, COLORED_NATURAL_TAG, COLORED_NATURAL_TEMPLATE, CUSTOM_NAMESPACE, SUPPLIER_KEY, FEED_TAG, MEDIA_MISSING_TAG, METAFIELD_NAMESPACE, OTHER_WATCH_BRAND_TAG, OTHER_WATCH_BRANDS_COLLECTION, PRODUCT_TYPES } from './product.js';
import type { BrokenMedia, CatalogEntry } from './types.js';
import type { DiamondRedirectSpecs } from './archiveRedirects.js';
import { ARCHIVED_DIAMOND_QUERY, parseArchivedDiamondRows, type ArchiveDiamond } from './archivedDiamondAvailability.js';
import {
  isUploadifyNamespace,
  UPLOADIFY_ACTIVE_KEY,
  UPLOADIFY_VENDOR_SKU_KEY,
  type MetafieldIdentifier,
  type UploadifyJewelryCandidate,
} from './uploadifyMetafields.js';

const API_VERSION = '2026-01';
/** Matches the feed client's identity — some supplier hosts refuse bare clients. */
const BROWSER_UA = 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)';

/**
 * Identify an image by its magic number rather than trusting the server's
 * Content-Type, which is exactly the header that's wrong on the feed images
 * Shopify rejects. Returns null for anything that isn't a recognisable image
 * — usually an HTML error page served with a .jpg URL.
 */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const at = (i: number) => bytes[i] ?? -1;
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return 'image/gif';
  // RIFF....WEBP
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
      at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  return null;
}

/**
 * Identify a video container by its magic number, same reasoning as
 * `sniffImageMime`: the supplier serves some .mp4 files as
 * application/octet-stream, and Shopify's staged upload wants a real type.
 * Returns null for anything that isn't a recognisable video — usually an HTML
 * 360° viewer page served behind a .mp4-looking URL, which must not be
 * uploaded as media.
 */
export function sniffVideoMime(bytes: Uint8Array): string | null {
  const at = (i: number) => bytes[i] ?? -1;
  // ISO base media (MP4/MOV/M4V): a `ftyp` box at offset 4, brand at 8.
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70) {
    const brand = String.fromCharCode(at(8), at(9), at(10), at(11));
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  // EBML header — WebM / Matroska.
  if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3) return 'video/webm';
  return null;
}

interface GqlError {
  message: string;
  extensions?: { code?: string };
}

interface GqlResponse<T> {
  data?: T;
  errors?: GqlError[];
  extensions?: { cost?: GqlCost };
}

interface GqlCost {
  requestedQueryCost?: number;
  throttleStatus?: { maximumAvailable?: number; currentlyAvailable: number; restoreRate: number };
}

/** How long a THROTTLED request keeps retrying before the run gives up. */
export const THROTTLE_BUDGET_MS = 10 * 60 * 1000;

/**
 * How long to wait after a THROTTLED answer: until the bucket holds this
 * query's cost again, plus a little slack, between 1 and 30 seconds. The
 * store's syncs share one bucket, so another sync running at the same time
 * (2026-11-11 22:57: the hourly feed sync and the colored sync) can keep it
 * low for minutes.
 */
export function throttleWaitMs(cost: GqlCost | undefined): number {
  const status = cost?.throttleStatus;
  if (!status || !(status.restoreRate > 0)) return 2000;
  const needed = cost?.requestedQueryCost ?? status.maximumAvailable ?? 1000;
  const ms = ((needed - status.currentlyAvailable) / status.restoreRate) * 1000 + 250;
  return Math.min(30_000, Math.max(1000, Math.ceil(ms)));
}

export const PRODUCT_SET_MUTATION = `mutation call($input: ProductSetInput!) {
  productSet(input: $input) {
    product {
      id
      handle
      variants(first: 1) {
        nodes {
          inventoryQuantity
          inventoryItem { id tracked }
        }
      }
    }
    userErrors { field message code }
  }
}`;

/**
 * Client-credentials grant for Dev Dashboard apps: exchanges the app's
 * Client ID + Secret for a 24h Admin API access token. This is the auth
 * path for stores migrated to the new dev platform, where static shpat_
 * custom-app tokens no longer exist. The token is minted fresh per run,
 * so expiry never matters for a CI job.
 */
export async function exchangeClientCredentials(
  domain: string,
  clientId: string,
  clientSecret: string,
): Promise<{ token: string; scope: string }> {
  const host = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const res = await fetch(`https://${host}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    const hint = text.includes('shop_not_permitted')
      ? ' (the app and store must belong to the same Dev Dashboard organization, and the app must be installed on the store)'
      : '';
    throw new Error(`Client-credentials token exchange failed: HTTP ${res.status}${hint}: ${text.slice(0, 300)}`);
  }
  const body = JSON.parse(text) as { access_token?: string; scope?: string };
  if (!body.access_token) {
    throw new Error('Client-credentials token exchange returned no access_token');
  }
  return { token: body.access_token, scope: body.scope ?? '' };
}

/**
 * Parse the bulk catalog JSONL. Nested connections (media, variants) arrive
 * as follow-on rows with `__parentId` pointing at the product.
 */
export function parseFeedCatalogRows(lines: unknown[]): CatalogEntry[] {
  const byId = new Map<string, CatalogEntry>();
  const order: string[] = [];
  for (const row of lines) {
    const r = row as Record<string, unknown>;
    if (typeof r.handle === 'string') {
      const id = r.id as string;
      const uploadifyMetafields: NonNullable<CatalogEntry['uploadifyMetafields']> = [];
      const inline = r.uploadifyActive as { id?: string; namespace?: string; key?: string; value?: string } | null | undefined;
      if (inline?.id && inline.namespace && inline.key && isUploadifyNamespace(inline.namespace)) {
        uploadifyMetafields.push({ id: inline.id, namespace: inline.namespace, key: inline.key });
      }
      const uploadifyActive = inline?.value === 'true' ? true : inline?.value === 'false' ? false : null;
      const vendorSkuInline = r.uploadifyVendorSku as { value?: string } | null | undefined;
      const vendorSku = typeof vendorSkuInline?.value === 'string' ? vendorSkuInline.value.trim() : '';
      byId.set(id, {
        id,
        handle: r.handle,
        status: r.status as string,
        tags: (r.tags as string[]) ?? [],
        mediaCount: 0,
        imageCount: 0,
        videoCount: 0,
        contentHash: (r.metafield as { value: string } | null)?.value ?? null,
        certNumber: (r.certNumber as { value: string } | null)?.value ?? null,
        gradingLab: (r.gradingLab as { value: string } | null)?.value ?? null,
        shape: (r.shape as { value: string } | null)?.value ?? null,
        carat: (r.carat as { value: string } | null)?.value ?? null,
        color: (r.color as { value: string } | null)?.value ?? null,
        clarity: (r.clarity as { value: string } | null)?.value ?? null,
        sourceStockRef: (r.sourceStockRef as { value: string } | null)?.value ?? null,
        onlineStoreUrl: typeof r.onlineStoreUrl === 'string' ? r.onlineStoreUrl : null,
        uploadifyMetafields,
        uploadifyActive,
        uploadifyVendorSku: vendorSku || null,
        supplier: (r.supplier as { value?: string } | null | undefined)?.value ?? null,
      });
      order.push(id);
      continue;
    }
    if (typeof r.__parentId !== 'string') continue;
    const parent = byId.get(r.__parentId);
    if (!parent) continue;
    if (typeof r.mediaContentType === 'string') {
      if (r.status === 'READY') parent.mediaCount += 1;
      if (r.mediaContentType === 'VIDEO') {
        // Count PROCESSING/UPLOADED too: a transcoding video already exists,
        // and re-staging it would attach a second copy.
        if (r.status !== 'FAILED') parent.videoCount += 1;
      } else if (r.status === 'READY') {
        parent.imageCount += 1;
      }
      continue;
    }
    if (typeof r.namespace === 'string' && typeof r.key === 'string' && typeof r.id === 'string' && isUploadifyNamespace(r.namespace)) {
      parent.uploadifyMetafields ??= [];
      if (!parent.uploadifyMetafields.some((mf) => mf.namespace === r.namespace && mf.key === r.key)) {
        parent.uploadifyMetafields.push({ id: r.id, namespace: r.namespace, key: r.key });
      }
      continue;
    }
    if (r.inventoryItem !== undefined || typeof r.inventoryQuantity === 'number' || typeof r.sku === 'string') {
      if (typeof r.id === 'string' && r.id.startsWith('gid://shopify/ProductVariant/')) {
        if (parent.variantId === undefined) parent.variantId = r.id;
        else if (parent.variantId !== r.id) parent.variantId = '';
      }
      const item = r.inventoryItem as { id?: string; tracked?: boolean } | null;
      if (typeof item?.tracked === 'boolean') parent.inventoryTracked = item.tracked;
      if (typeof item?.id === 'string') parent.inventoryItemId = item.id;
      if (typeof r.inventoryQuantity === 'number') parent.inventoryQuantity = r.inventoryQuantity;
      if (typeof r.sku === 'string' && r.sku.trim() && !parent.variantSku) parent.variantSku = r.sku.trim();
    }
  }
  return order.map((id) => byId.get(id)!);
}

export interface UploadifyActiveOwner {
  id: string;
  handle: string;
}

interface UploadifyJewelryNode {
  id: string;
  handle: string;
  title: string;
  status: string;
  vendor: string;
  productType: string;
  tags: string[];
  descriptionHtml: string;
  category: { id: string } | null;
  uploadifyActive: { value: string } | null;
  uploadifyVendorSku: { value: string } | null;
  variants: {
    nodes: Array<{
      sku: string | null;
      price: string | null;
      inventoryQuantity: number | null;
      inventoryItem: { tracked: boolean } | null;
    }>;
  };
}

function uploadifyJewelryFromNode(node: UploadifyJewelryNode, inChainsCollection: boolean): UploadifyJewelryCandidate {
  const active = node.uploadifyActive?.value;
  return {
    id: node.id,
    handle: node.handle,
    status: node.status,
    vendor: node.vendor ?? '',
    productType: node.productType ?? '',
    tags: node.tags ?? [],
    title: node.title ?? '',
    descriptionHtml: node.descriptionHtml ?? '',
    categoryId: node.category?.id ?? null,
    inChainsCollection,
    uploadifyActive: active === 'true' ? true : active === 'false' ? false : null,
    uploadifyVendorSku: node.uploadifyVendorSku?.value?.trim() || null,
    variants: node.variants.nodes.map((variant) => ({
      sku: variant.sku ?? '',
      qty: variant.inventoryQuantity ?? 0,
      tracked: variant.inventoryItem?.tracked === true,
      priceUsd: Number(variant.price ?? '0'),
    })),
  };
}

/** Products whose `uploadify_product.uploadify_active` metafield exists. */
export function parseUploadifyActiveOwnerRows(lines: unknown[]): UploadifyActiveOwner[] {
  const out: UploadifyActiveOwner[] = [];
  const seen = new Set<string>();
  for (const row of lines) {
    const r = row as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.handle !== 'string') continue;
    const mf = r.uploadifyActive as { id?: string } | null | undefined;
    if (!mf?.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({ id: r.id, handle: r.handle });
  }
  return out;
}

interface ProductSetProduct {
  id: string;
  handle?: string | null;
  variants?: {
    nodes?: Array<{
      inventoryQuantity?: number | null;
      inventoryItem?: { id?: string; tracked?: boolean } | null;
    }>;
  };
}

function productSetVariant(product: ProductSetProduct | null | undefined): {
  inventoryItemId: string | null;
  inventoryQuantity: number | null;
} {
  const variant = product?.variants?.nodes?.[0];
  return {
    inventoryItemId: variant?.inventoryItem?.id ?? null,
    inventoryQuantity: typeof variant?.inventoryQuantity === 'number' ? variant.inventoryQuantity : null,
  };
}

export class ShopifyClient {
  private endpoint: string;
  private token: string;

  constructor(domain: string, token: string) {
    const host = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
    this.endpoint = `https://${host}/admin/api/${API_VERSION}/graphql.json`;
    this.token = token;
  }

  async gql<T = Record<string, unknown>>(query: string, variables?: Record<string, unknown>): Promise<T> {
    let throttledMs = 0;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': this.token,
        },
        body: JSON.stringify({ query, variables }),
      });
      if (res.status === 429 || res.status >= 500) {
        if (attempt >= 5) throw new Error(`Shopify HTTP ${res.status} after ${attempt + 1} attempts`);
        await sleep(2 ** attempt * 1000);
        continue;
      }
      if (!res.ok) {
        throw new Error(`Shopify HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
      }
      const body = (await res.json()) as GqlResponse<T>;
      if (body.errors?.length) {
        const throttled = body.errors.some((e) => e.extensions?.code === 'THROTTLED');
        if (throttled && throttledMs < THROTTLE_BUDGET_MS) {
          const waitMs = throttleWaitMs(body.extensions?.cost);
          throttledMs += waitMs;
          await sleep(waitMs);
          continue;
        }
        throw new Error(`Shopify GraphQL: ${body.errors.map((e) => e.message).join('; ')}`);
      }
      return body.data as T;
    }
  }

  async verifyAuth(): Promise<{ shop: string }> {
    const data = await this.gql<{ shop: { name: string; myshopifyDomain: string } }>(
      `{ shop { name myshopifyDomain } }`,
    );
    return { shop: data.shop.myshopifyDomain };
  }

  /** Access scopes actually granted to this token (write_* implies read_*). */
  async grantedScopes(): Promise<string[]> {
    const data = await this.gql<{ currentAppInstallation: { accessScopes: Array<{ handle: string }> } }>(
      `{ currentAppInstallation { accessScopes { handle } } }`,
    );
    return data.currentAppInstallation.accessScopes.map((s) => s.handle);
  }

  /**
   * Location used for unique-watch on-hand qty. Prefer the primary active
   * location, then any location that fulfills online orders.
   */
  async primaryLocationId(): Promise<string | null> {
    const data = await this.gql<{
      locations: {
        nodes: Array<{ id: string; isActive: boolean; isPrimary: boolean; fulfillsOnlineOrders: boolean }>;
      };
    }>(
      `{ locations(first: 25) { nodes { id name isActive isPrimary fulfillsOnlineOrders } } }`,
    );
    const active = data.locations.nodes.filter((n) => n.isActive);
    return active.find((n) => n.isPrimary)?.id
      ?? active.find((n) => n.fulfillsOnlineOrders)?.id
      ?? active[0]?.id
      ?? null;
  }

  // ---------------------------------------------------------------- metafields

  /**
   * Ensure the metafield definitions the sync writes to.
   *
   * Three groups, with deliberately different storefront access:
   *  - lmny_feed.*  sync bookkeeping, storefront NONE.
   *  - $app.*       cost_cents, app-reserved so it can never reach the
   *                 Storefront API or the theme.
   *  - custom.*     the gemological facets, PUBLIC_READ because the diamond
   *                 filter faces on them (filter.p.m.custom.<key>). These
   *                 mirror the definitions the estate catalogue already uses,
   *                 so filtering behaves the same store-wide.
   *
   * Existing definitions are left untouched (TAKEN errors are ignored) — the
   * store already has most of the custom.* set; only custom.cut is new.
   */
  async ensureMetafieldDefinitions(): Promise<void> {
    const definitions: Array<{
      namespace: string;
      key: string;
      name: string;
      type: string;
      storefront?: 'NONE' | 'PUBLIC_READ';
      /** App-owned ($app) definitions only. Default: read-only in Admin. */
      admin?: 'MERCHANT_READ' | 'MERCHANT_READ_WRITE';
      pin?: boolean;
    }> = [
      { namespace: METAFIELD_NAMESPACE, key: 'stock_ref', name: 'Stock ref', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'kind', name: 'Feed kind', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'cert_number', name: 'Cert number', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'cert_url', name: 'Cert URL', type: 'url' },
      { namespace: METAFIELD_NAMESPACE, key: 'content_hash', name: 'Content hash', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'synced_at', name: 'Synced at', type: 'date_time' },
      { namespace: METAFIELD_NAMESPACE, key: 'is_naked', name: 'Watch is naked', type: 'boolean' },
      // Pinned so Cost sits at the top of the product metafields card in Admin.
      // Native Cost per item (inventoryItem.cost) is the field next to Price.
      { namespace: METAFIELD_NAMESPACE, key: 'cost_usd', name: 'Cost', type: 'money', pin: true },
      { namespace: METAFIELD_NAMESPACE, key: 'comp_mid_usd', name: 'Comp mid (USD)', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'comp_low_usd', name: 'Comp low (USD)', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'comp_anchor_usd', name: 'Comp anchor (USD)', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'accessory_haircut', name: 'Accessory haircut', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'comp_as_of', name: 'Comp as of', type: 'date' },
      { namespace: METAFIELD_NAMESPACE, key: 'lab', name: 'Grading lab', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'polish', name: 'Polish', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'symmetry', name: 'Symmetry', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'fluorescence', name: 'Fluorescence', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'measurements', name: 'Measurements', type: 'single_line_text_field' },
      { namespace: METAFIELD_NAMESPACE, key: 'table_pct', name: 'Table %', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'depth_pct', name: 'Depth %', type: 'number_decimal' },
      { namespace: METAFIELD_NAMESPACE, key: 'video_url', name: '360° video URL', type: 'url' },
      { namespace: METAFIELD_NAMESPACE, key: 'video_urls', name: '360° video URLs', type: 'list.url' },
      { namespace: APP_NAMESPACE, key: 'cost_cents', name: 'Cost (cents)', type: 'number_integer' },
      // Admin-only (app-owned, storefront NONE); pinned so it sits on the product
      // page, and editable there so the merchant can label pieces no sync knows.
      { namespace: APP_NAMESPACE, key: SUPPLIER_KEY, name: 'Supplier', type: 'single_line_text_field', admin: 'MERCHANT_READ_WRITE', pin: true },
      { namespace: APP_NAMESPACE, key: 'source_stock_ref', name: 'Supplier stock reference', type: 'single_line_text_field', admin: 'MERCHANT_READ_WRITE', pin: true },
      { namespace: CUSTOM_NAMESPACE, key: 'diamond_shape', name: 'Diamond shape', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'carat_weight', name: 'Carat weight', type: 'number_decimal', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'color', name: 'Color', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'clarity', name: 'Clarity', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'cut', name: 'Cut', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      // Watch PDP specs grid (sections/main-product.liquid `.product-specs`).
      // Jewelry already uses custom.metal; watches reuse it. Blank rows hide.
      { namespace: CUSTOM_NAMESPACE, key: 'brand', name: 'Brand', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'model', name: 'Model', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'reference', name: 'Reference', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'year', name: 'Year', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'case_size', name: 'Case size', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'band_material', name: 'Band material', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'department', name: 'Department', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'handedness', name: 'Handedness', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'style', name: 'Style', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'type', name: 'Type', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'metal', name: 'Metal', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'dial', name: 'Dial', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'bezel', name: 'Bezel', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'bracelet', name: 'Bracelet', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'condition', name: 'Condition', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'condition_grade', name: 'Condition grade', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'box', name: 'Box', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'papers', name: 'Papers', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      {
        namespace: CUSTOM_NAMESPACE,
        key: 'ebay_condition',
        name: 'eBay condition',
        type: 'single_line_text_field',
        storefront: 'PUBLIC_READ',
      },
      {
        namespace: CUSTOM_NAMESPACE,
        key: 'features',
        name: 'eBay features',
        type: 'single_line_text_field',
        storefront: 'PUBLIC_READ',
      },
      { namespace: CUSTOM_NAMESPACE, key: 'original_tag', name: 'Original tag', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'link', name: 'Link', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
      { namespace: CUSTOM_NAMESPACE, key: 'stock_number', name: 'Stock #', type: 'single_line_text_field', storefront: 'PUBLIC_READ' },
    ];
    const mutation = `mutation def($definition: MetafieldDefinitionInput!) {
      metafieldDefinitionCreate(definition: $definition) {
        createdDefinition { id }
        userErrors { code message }
      }
    }`;
    for (const { storefront = 'NONE', admin, ...def } of definitions) {
      const data = await this.gql<{
        metafieldDefinitionCreate: { userErrors: Array<{ code: string; message: string }> };
      }>(mutation, {
        definition: {
          ...def,
          ownerType: 'PRODUCT',
          access: { storefront, ...(admin ? { admin } : {}) },
        },
      });
      const errors = data.metafieldDefinitionCreate.userErrors.filter((e) => e.code !== 'TAKEN');
      if (errors.length) {
        throw new Error(`metafieldDefinitionCreate ${def.namespace}.${def.key}: ${errors.map((e) => e.message).join('; ')}`);
      }
    }
  }

  // --------------------------------------------------------------- collections

  /**
   * Ensure the automated feed collections. Keyed on the lmny-feed tag
   * plus product type, so existing (non-feed) estate watches and jewelry are
   * never swept in. Fancy naturals use colored-natural-feed instead, so they
   * stay out of the white Natural Diamonds collection. "Peaceful Diamonds by LMNY" is deliberately left alone.
   *
   * collectionCreate does NOT publish to the Online Store (unlike the admin
   * UI, which publishes by default) — an unpublished collection 404s on the
   * storefront. Collections created here are therefore published explicitly.
   * Collections that already exist are left as-is: whether an existing
   * collection is visible is a merchandising decision, not the sync's call.
   * Unpublished pre-existing ones are reported so they aren't silently
   * invisible.
   */
  async ensureCollections(): Promise<string[]> {
    const wanted: Array<{
      title: string;
      handle?: string;
      templateSuffix?: string;
      rules: Array<{ column: string; relation: string; condition: string }>;
    }> = [
      {
        title: 'Natural Diamonds',
        rules: [
          { column: 'TAG', relation: 'EQUALS', condition: FEED_TAG },
          { column: 'TYPE', relation: 'EQUALS', condition: PRODUCT_TYPES.natural },
        ],
      },
      {
        title: 'Lab-Grown Diamonds',
        rules: [
          { column: 'TAG', relation: 'EQUALS', condition: FEED_TAG },
          { column: 'TYPE', relation: 'EQUALS', condition: PRODUCT_TYPES.lab },
        ],
      },
      {
        title: 'Timepieces',
        rules: [
          { column: 'TAG', relation: 'EQUALS', condition: FEED_TAG },
          { column: 'TYPE', relation: 'EQUALS', condition: PRODUCT_TYPES.watch },
        ],
      },
      {
        // Fancy-color naturals. Not the white Natural Diamonds rules: those
        // require lmny-feed, and these stones do not carry that tag.
        title: COLORED_NATURAL_COLLECTION,
        handle: COLORED_NATURAL_HANDLE,
        templateSuffix: COLORED_NATURAL_TEMPLATE,
        rules: [
          { column: 'TAG', relation: 'EQUALS', condition: COLORED_NATURAL_TAG },
          { column: 'TYPE', relation: 'EQUALS', condition: PRODUCT_TYPES.natural },
        ],
      },
      {
        // Brands outside the curated WATCH_BRANDS list. Same product type as
        // Timepieces; the extra tag keeps them filterable as a group.
        title: OTHER_WATCH_BRANDS_COLLECTION,
        rules: [
          { column: 'TAG', relation: 'EQUALS', condition: FEED_TAG },
          { column: 'TAG', relation: 'EQUALS', condition: OTHER_WATCH_BRAND_TAG },
          { column: 'TYPE', relation: 'EQUALS', condition: PRODUCT_TYPES.watch },
        ],
      },
    ];
    const created: string[] = [];
    const publicationId = await this.onlineStorePublicationId();
    for (const want of wanted) {
      const existing = await this.gql<{
        collections: {
          nodes: Array<{
            id: string;
            title: string;
            handle: string;
            ruleSet: unknown;
            resourcePublications: { nodes: Array<{ isPublished: boolean }> };
          }>;
        };
      }>(
        `query($q: String!) {
          collections(first: 10, query: $q) {
            nodes {
              id title handle
              ruleSet { rules { column condition } }
              resourcePublications(first: 10) { nodes { isPublished } }
            }
          }
        }`,
        { q: `title:'${want.title}'` },
      );
      // Match on title alone. Matching on the rule set instead meant an
      // existing collection with the right name but different rules went
      // unrecognised and a second one was created beside it — which is how
      // the store ended up with two "Timepieces". The merchant's own
      // collection of that name is the one to use; broadening its rules to
      // cover feed products is their call, not the sync's.
      const match = existing.collections.nodes.find((c) => c.title === want.title);
      if (match) {
        // Report, don't silently change: publishing an existing collection is
        // a storefront-visibility decision for the merchant to make.
        const published = match.resourcePublications.nodes.some((p) => p.isPublished);
        if (!published) {
          console.warn(
            `Collection "${match.title}" (/collections/${match.handle}) exists but is not published — it will 404 on the storefront until published.`,
          );
        }
        continue;
      }
      const data = await this.gql<{ collectionCreate: { collection: { id: string } | null; userErrors: Array<{ message: string }> } }>(
        `mutation($input: CollectionInput!) {
          collectionCreate(input: $input) { collection { id } userErrors { message } }
        }`,
        {
          input: {
            title: want.title,
            ...(want.handle ? { handle: want.handle } : {}),
            ...(want.templateSuffix ? { templateSuffix: want.templateSuffix } : {}),
            ruleSet: {
              appliedDisjunctively: false,
              rules: want.rules,
            },
          },
        },
      );
      if (data.collectionCreate.userErrors.length) {
        throw new Error(`collectionCreate ${want.title}: ${data.collectionCreate.userErrors.map((e) => e.message).join('; ')}`);
      }
      const collectionId = data.collectionCreate.collection?.id;
      if (collectionId) {
        // Without this the collection exists in admin but 404s on the storefront.
        const errors = await this.publishResource(collectionId, publicationId);
        if (errors.length) {
          throw new Error(`publish collection ${want.title}: ${errors.join('; ')}`);
        }
      }
      created.push(want.title);
    }
    return created;
  }

  // -------------------------------------------------------------- catalog read

  /**
   * Full read of feed-managed products via a bulk query (no pagination throttling).
   *
   * Includes every `lmny-feed` product plus every Watch product. Feed watches
   * use `w-<stock>` handles; those that lost the tag (or never got it) still
   * have to be visible to the diff so a successful watch fetch can archive
   * them when they leave the API. Estate watches use non-`w-` handles and
   * `kindForHandle` ignores them — they are never archived by this path.
   *
   * Uploadify listing metafields are read through one `metafields` connection
   * (bulk queries cap connections at five; two aliased metafields connections
   * would blow that). Child JSONL rows are filtered to `uploadify` /
   * `uploadify_product` in `parseFeedCatalogRows`. `uploadifyActive` is a
   * single-field alias, not a connection, so the listing switch is still
   * captured if the connection is slow to page. `uploadifyVendorSku` is the
   * same kind of alias for the stock number Uploadify sends as the eBay
   * Custom Label.
   *
   * mediaCount deliberately counts only READY media. Shopify's own mediaCount
   * includes FAILED images, and a failed image is worse than none — the
   * product reports that it has a picture while the storefront shows the
   * default placeholder. The supplier serves some images as
   * application/octet-stream, which Shopify refuses with
   * UNSUPPORTED_IMAGE_FILE_TYPE, so this is a live condition, not a theoretical
   * one. Counting only usable media means those products look imageless to the
   * sync, which is the truth: files get re-sent, and if that fails again the
   * media audit quarantines them.
   */
  async fetchCatalog(): Promise<CatalogEntry[]> {
    const query = `{
      products(query: "tag:'${FEED_TAG}' OR tag:'${COLORED_NATURAL_TAG}' OR product_type:'${PRODUCT_TYPES.watch}'") {
        edges {
          node {
            id
            handle
            status
            tags
            metafield(namespace: "${METAFIELD_NAMESPACE}", key: "content_hash") { value }
            certNumber: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "cert_number") { value }
            gradingLab: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "lab") { value }
            shape: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "diamond_shape") { value }
            carat: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "carat_weight") { value }
            color: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "color") { value }
            clarity: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "clarity") { value }
            sourceStockRef: metafield(namespace: "${APP_NAMESPACE}", key: "source_stock_ref") { value }
            onlineStoreUrl
            supplier: metafield(namespace: "${APP_NAMESPACE}", key: "${SUPPLIER_KEY}") { value }
            uploadifyActive: metafield(namespace: "uploadify_product", key: "${UPLOADIFY_ACTIVE_KEY}") { id namespace key value }
            uploadifyVendorSku: metafield(namespace: "uploadify_product", key: "${UPLOADIFY_VENDOR_SKU_KEY}") { value }
            metafields { edges { node { id namespace key } } }
            media { edges { node { status mediaContentType } } }
            variants { edges { node { id sku inventoryQuantity inventoryItem { id tracked } } } }
          }
        }
      }
    }`;
    const url = await this.runBulkQuery(query);
    if (!url) return []; // zero results → Shopify provides no file
    const lines = await downloadJsonl(url);
    return parseFeedCatalogRows(lines);
  }

  /** The archived-only scan also covers colored-diamond listings outside fetchCatalog. */
  async fetchArchivedLooseDiamonds(): Promise<ArchiveDiamond[]> {
    const result = await this.gql<{bulkOperationRunQuery:{bulkOperation:{id:string}|null;userErrors:{message:string}[]}}>(
      `mutation($query:String!) { bulkOperationRunQuery(query:$query,groupObjects:true) { bulkOperation { id } userErrors { message } } }`,
      {query: ARCHIVED_DIAMOND_QUERY});
    const id = result.bulkOperationRunQuery.bulkOperation?.id;
    if (!id || result.bulkOperationRunQuery.userErrors.length) throw new Error('Archived diamond bulk snapshot could not start');
    // Poll this operation, not currentBulkOperation: another supplier job
    // can begin a bulk read while this scan is queued.
    for (let i=0;i<120;i++) {
      if (i) await sleep(5000);
      const {bulkOperation:op} = await this.gql<{bulkOperation:{status:string;url:string|null;objectCount:string}|null}>(
        `query($id:ID!) { bulkOperation(id:$id) { status url objectCount } }`,{id});
      if (!op) throw new Error('Archived diamond bulk snapshot status missing');
      if (op.status === 'COMPLETED') {
        if (!op.url && Number(op.objectCount) === 0) return [];
        if (!op.url) throw new Error('Archived diamond bulk snapshot file missing');
        const rows = await downloadJsonl(op.url);
        if (rows.length !== Number(op.objectCount)) throw new Error('Archived diamond bulk snapshot incomplete');
        return parseArchivedDiamondRows(rows);
      }
      if (!['CREATED','RUNNING'].includes(op.status)) throw new Error(`Archived diamond bulk snapshot ${op.status}`);
    }
    throw new Error('Archived diamond bulk snapshot timed out');
  }

  /**
   * Every Shopify product that currently has `uploadify_active`, store-wide.
   * Slim on purpose: the feed catalog query does not see jewelry, estate
   * pieces, or other non-watch products, and those must not keep the flag.
   * Call only after any other bulk query has finished.
   */
  async fetchUploadifyActiveOwners(): Promise<UploadifyActiveOwner[]> {
    const query = `{
      products {
        edges {
          node {
            id
            handle
            uploadifyActive: metafield(namespace: "uploadify_product", key: "${UPLOADIFY_ACTIVE_KEY}") { id }
          }
        }
      }
    }`;
    const url = await this.runBulkQuery(query);
    if (!url) return [];
    const lines = await downloadJsonl(url);
    return parseUploadifyActiveOwnerRows(lines);
  }

  /**
   * Lab-grown finished jewelry and the gold-chains collection. Loose diamonds
   * can appear in the lab-grown tag query; the caller drops them. Paginated
   * on purpose so this does not start a second bulk operation.
   */
  async fetchUploadifyJewelry(): Promise<UploadifyJewelryCandidate[]> {
    const chains = await this.pageUploadifyJewelry(`collection handle`, 'chains');
    const chainIds = new Set(chains.map((product) => product.id));
    const [peaceful, tagged] = await Promise.all([
      this.pageUploadifyJewelry('vendor', `vendor:'Peaceful Diamonds'`),
      this.pageUploadifyJewelry('tag', 'tag:lab-grown'),
    ]);
    const byId = new Map<string, UploadifyJewelryCandidate>();
    for (const product of chains) byId.set(product.id, { ...product, inChainsCollection: true });
    for (const product of [...peaceful, ...tagged]) {
      const existing = byId.get(product.id);
      if (existing) continue;
      byId.set(product.id, { ...product, inChainsCollection: chainIds.has(product.id) });
    }
    return [...byId.values()];
  }

  private async pageUploadifyJewelry(mode: 'vendor' | 'tag' | 'collection handle', queryOrHandle: string): Promise<UploadifyJewelryCandidate[]> {
    const out: UploadifyJewelryCandidate[] = [];
    let cursor: string | null = null;
    const fields = `
      id handle title status vendor productType tags descriptionHtml
      category { id }
      uploadifyActive: metafield(namespace: "uploadify_product", key: "${UPLOADIFY_ACTIVE_KEY}") { value }
      uploadifyVendorSku: metafield(namespace: "uploadify_product", key: "${UPLOADIFY_VENDOR_SKU_KEY}") { value }
      variants(first: 100) {
        nodes { sku price inventoryQuantity inventoryItem { tracked } }
      }
    `;
    for (let page = 0; page < 40; page++) {
      if (mode === 'collection handle') {
        const data = await this.gql<{
          collections: {
            nodes: Array<{
              handle: string;
              products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: UploadifyJewelryNode[] };
            }>;
          };
        }>(
          `query($cursor: String) {
            collections(first: 1, query: "handle:${queryOrHandle}") {
              nodes {
                handle
                products(first: 50, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ${fields} } }
              }
            }
          }`,
          { cursor },
        );
        const collection = data.collections.nodes.find((node) => node.handle === queryOrHandle);
        if (!collection) break;
        out.push(...collection.products.nodes.map((node) => uploadifyJewelryFromNode(node, true)));
        if (!collection.products.pageInfo.hasNextPage) break;
        cursor = collection.products.pageInfo.endCursor;
        continue;
      }
      const data = await this.gql<{
        products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: UploadifyJewelryNode[] };
      }>(
        `query($q: String!, $cursor: String) {
          products(first: 50, after: $cursor, query: $q) {
            pageInfo { hasNextPage endCursor }
            nodes { ${fields} }
          }
        }`,
        { q: queryOrHandle, cursor },
      );
      out.push(...data.products.nodes.map((node) => uploadifyJewelryFromNode(node, false)));
      if (!data.products.pageInfo.hasNextPage) break;
      cursor = data.products.pageInfo.endCursor;
    }
    return out;
  }

  private async runBulkQuery(query: string): Promise<string | null> {
    const data = await this.gql<{
      bulkOperationRunQuery: { bulkOperation: { id: string } | null; userErrors: Array<{ message: string }> };
    }>(
      `mutation($query: String!) {
        bulkOperationRunQuery(query: $query) { bulkOperation { id } userErrors { message } }
      }`,
      { query },
    );
    if (data.bulkOperationRunQuery.userErrors.length) {
      throw new Error(`bulkOperationRunQuery: ${data.bulkOperationRunQuery.userErrors.map((e) => e.message).join('; ')}`);
    }
    return this.pollBulkOperation('QUERY');
  }

  private async pollBulkOperation(type: 'QUERY' | 'MUTATION'): Promise<string | null> {
    for (let i = 0; i < 360; i++) {
      await sleep(Math.min(10_000, 1000 * (i + 1)));
      const data = await this.gql<{
        currentBulkOperation: { status: string; errorCode: string | null; url: string | null; objectCount: string } | null;
      }>(`{ currentBulkOperation(type: ${type}) { status errorCode url objectCount } }`);
      const op = data.currentBulkOperation;
      if (!op) throw new Error(`No current bulk ${type.toLowerCase()} operation found`);
      if (op.status === 'COMPLETED') return op.url;
      if (['FAILED', 'CANCELED', 'EXPIRED'].includes(op.status)) {
        throw new Error(`Bulk ${type.toLowerCase()} ${op.status}: ${op.errorCode ?? 'unknown error'}`);
      }
    }
    throw new Error(`Bulk ${type.toLowerCase()} operation timed out`);
  }

  // ------------------------------------------------------------------- writes

  /** Direct (non-bulk) productSet for small daily deltas. */
  async productSet(input: Record<string, unknown>): Promise<{
    id: string | null;
    handle: string | null;
    inventoryItemId: string | null;
    inventoryQuantity: number | null;
    errors: string[];
  }> {
    const data = await this.gql<{
      productSet: {
        product: ProductSetProduct | null;
        userErrors: Array<{ message: string; field: string[] | null }>;
      };
    }>(
      `mutation($input: ProductSetInput!, $synchronous: Boolean!) {
        productSet(input: $input, synchronous: $synchronous) {
          product {
            id
            handle
            variants(first: 1) {
              nodes {
                inventoryQuantity
                inventoryItem { id tracked }
              }
            }
          }
          userErrors { field message }
        }
      }`,
      { input, synchronous: true },
    );
    const product = data.productSet.product;
    const variant = productSetVariant(product);
    return {
      id: product?.id ?? null,
      handle: product?.handle ?? null,
      inventoryItemId: variant.inventoryItemId,
      inventoryQuantity: variant.inventoryQuantity,
      errors: data.productSet.userErrors.map((e) => `${(e.field ?? []).join('.')}: ${e.message}`),
    };
  }

  /**
   * Bulk path for large deltas / the initial ~3,800-product load:
   * staged JSONL upload + bulkOperationRunMutation(productSet).
   * Returns per-line results parsed from the operation's result file.
   */
  async bulkProductSet(inputs: Array<Record<string, unknown>>): Promise<{
    ids: string[];
    errors: string[];
    products: Array<{ id: string; handle: string | null; inventoryItemId: string | null; inventoryQuantity: number | null }>;
  }> {
    const jsonl = inputs.map((input) => JSON.stringify({ input })).join('\n');
    const stagedPath = await this.stageJsonlUpload(jsonl);
    const data = await this.gql<{
      bulkOperationRunMutation: { bulkOperation: { id: string } | null; userErrors: Array<{ message: string }> };
    }>(
      `mutation($mutation: String!, $stagedUploadPath: String!) {
        bulkOperationRunMutation(mutation: $mutation, stagedUploadPath: $stagedUploadPath) {
          bulkOperation { id }
          userErrors { message }
        }
      }`,
      { mutation: PRODUCT_SET_MUTATION, stagedUploadPath: stagedPath },
    );
    if (data.bulkOperationRunMutation.userErrors.length) {
      throw new Error(`bulkOperationRunMutation: ${data.bulkOperationRunMutation.userErrors.map((e) => e.message).join('; ')}`);
    }
    const url = await this.pollBulkOperation('MUTATION');
    const ids: string[] = [];
    const errors: string[] = [];
    const products: Array<{ id: string; handle: string | null; inventoryItemId: string | null; inventoryQuantity: number | null }> = [];
    if (url) {
      for (const row of await downloadJsonl(url)) {
        const r = row as { data?: { productSet?: { product?: ProductSetProduct | null; userErrors?: Array<{ message: string }> } } };
        const ps = r.data?.productSet;
        if (ps?.product?.id) {
          ids.push(ps.product.id);
          const variant = productSetVariant(ps.product);
          products.push({
            id: ps.product.id,
            handle: ps.product.handle ?? null,
            inventoryItemId: variant.inventoryItemId,
            inventoryQuantity: variant.inventoryQuantity,
          });
        }
        for (const e of ps?.userErrors ?? []) errors.push(e.message);
      }
    }
    return { ids, errors, products };
  }

  /**
   * Stock a variant at `locationId`. Activate without `available` — Shopify
   * rejects setting quantity on activate once the item is already stocked
   * ("Not allowed to set available quantity when the item is already active
   * at the location"). Then always `inventorySetQuantities`, which is the
   * mutation that actually moves on-hand on an active item.
   */
  async stockInventoryItem(inventoryItemId: string, locationId: string, quantity: number): Promise<string[]> {
    const activated = await this.gql<{
      inventoryActivate: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($inventoryItemId: ID!, $locationId: ID!) {
        inventoryActivate(inventoryItemId: $inventoryItemId, locationId: $locationId) {
          userErrors { field message }
        }
      }`,
      { inventoryItemId, locationId },
    );
    const activateErrors = activated.inventoryActivate.userErrors.map((e) => e.message);
    const alreadyStocked =
      activateErrors.length === 0 ||
      activateErrors.every((m) => /already stocked|already activated|already active/i.test(m));
    if (!alreadyStocked) return activateErrors;

    const set = await this.gql<{
      inventorySetQuantities: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($input: InventorySetQuantitiesInput!) {
        inventorySetQuantities(input: $input) {
          userErrors { field message }
        }
      }`,
      {
        input: {
          name: 'available',
          reason: 'correction',
          ignoreCompareQuantity: true,
          quantities: [{ inventoryItemId, locationId, quantity }],
        },
      },
    );
    return set.inventorySetQuantities.userErrors.map((e) => e.message);
  }

  private async stageJsonlUpload(jsonl: string): Promise<string> {
    const data = await this.gql<{
      stagedUploadsCreate: {
        stagedTargets: Array<{ url: string; resourceUrl: string; parameters: Array<{ name: string; value: string }> }>;
        userErrors: Array<{ message: string }>;
      };
    }>(
      `mutation($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets { url resourceUrl parameters { name value } }
          userErrors { message }
        }
      }`,
      {
        input: [
          {
            resource: 'BULK_MUTATION_VARIABLES',
            filename: 'productset.jsonl',
            mimeType: 'text/jsonl',
            httpMethod: 'POST',
          },
        ],
      },
    );
    if (data.stagedUploadsCreate.userErrors.length) {
      throw new Error(`stagedUploadsCreate: ${data.stagedUploadsCreate.userErrors.map((e) => e.message).join('; ')}`);
    }
    const target = data.stagedUploadsCreate.stagedTargets[0];
    if (!target) throw new Error('stagedUploadsCreate returned no target');
    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append('file', new Blob([jsonl], { type: 'text/jsonl' }), 'productset.jsonl');
    const res = await fetch(target.url, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`Staged upload failed: HTTP ${res.status}`);
    const keyParam = target.parameters.find((p) => p.name === 'key');
    if (!keyParam) throw new Error('Staged upload target has no key parameter');
    return keyParam.value;
  }

  /**
   * Point a sold stone's URL at its collection instead of leaving a 404.
   *
   * An archived product 404s on the storefront, so every stone that sells
   * turns a live, indexed page into a dead link — bad for anyone following an
   * old link, and bad for the search ranking those pages earn. A redirect
   * lands the visitor on the collection, where the stones we do have are.
   *
   * Idempotent: an existing redirect for the path comes back as TAKEN and is
   * treated as success.
   */
  async redirectProductUrl(handle: string, target: string, allowExisting = true): Promise<string[]> {
    const data = await this.gql<{
      urlRedirectCreate: { userErrors: Array<{ code: string | null; message: string }> };
    }>(
      `mutation($redirect: UrlRedirectInput!) {
        urlRedirectCreate(urlRedirect: $redirect) {
          urlRedirect { id }
          userErrors { code message }
        }
      }`,
      { redirect: { path: `/products/${handle}`, target } },
    );
    return data.urlRedirectCreate.userErrors.filter((e) => allowExisting ? e.code !== 'TAKEN' : true).map((e) => e.message);
  }

  /** Read saved specs only for diamond products needing a new redirect. */
  async archivedDiamondRedirectSpecs(ids: string[]): Promise<Map<string, DiamondRedirectSpecs>> {
    const specs = new Map<string, DiamondRedirectSpecs>();
    for (let start = 0; start < ids.length; start += 100) {
      const data = await this.gql<{ nodes: Array<{
        id?: string;
        status?: string;
        shape?: { value: string } | null;
        carat?: { value: string } | null;
        color?: { value: string } | null;
        clarity?: { value: string } | null;
        variants?: { nodes: Array<{ price: string }> };
      } | null> }>(
        `query($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on Product {
              id
              status
              shape: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "diamond_shape") { value }
              carat: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "carat_weight") { value }
              color: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "color") { value }
              clarity: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "clarity") { value }
              variants(first: 1) { nodes { price } }
            }
          }
        }`,
        { ids: ids.slice(start, start + 100) },
      );
      for (const node of data.nodes) {
        if (node?.id && node.status === 'ARCHIVED') {
          const retail = node.variants?.nodes[0]?.price;
          specs.set(node.id, {
            shape: node.shape?.value ?? null,
            carat: node.carat?.value ?? null,
            ...(node.color?.value ? { color: node.color.value } : {}),
            ...(node.clarity?.value ? { clarity: node.clarity.value } : {}),
            ...(retail ? { retail } : {}),
          });
        }
      }
    }
    return specs;
  }

  async archiveProduct(id: string, availability?: 'temporarily_unavailable'): Promise<string[]> {
    const data = await this.gql<{
      productUpdate: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($product: ProductUpdateInput!) {
        productUpdate(product: $product) { userErrors { message } }
      }`,
      { product: { id, status: 'ARCHIVED', ...(availability ? { metafields: [
        { namespace: APP_NAMESPACE, key: 'stone_availability', type: 'single_line_text_field', value: availability },
      ] } : {}) } },
    );
    if (availability && data.productUpdate.userErrors.length) {
      // Never leave a missing stone for sale because its private marker failed.
      console.warn('Retrying stone archive without availability metadata', id);
      return this.archiveProduct(id);
    }
    return data.productUpdate.userErrors.map((e) => e.message);
  }

  /** Status-only move to DRAFT: title, price, tags and media are untouched. */
  async draftProduct(id: string): Promise<string[]> {
    const data = await this.gql<{
      productUpdate: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($product: ProductUpdateInput!) {
        productUpdate(product: $product) { userErrors { message } }
      }`,
      { product: { id, status: 'DRAFT' } },
    );
    return data.productUpdate.userErrors.map((e) => e.message);
  }

  /** Read every redirect, including later pages, to retry only missing paths. */
  async redirectPaths(): Promise<Set<string>> {
    return new Set((await this.redirectRecords()).keys());
  }

  async redirectRecords(): Promise<Map<string, { id: string; target: string }>> {
    const records = new Map<string, { id: string; target: string }>();
    let cursor: string | null = null;
    do {
      const data: { urlRedirects: {
        nodes: Array<{ id: string; path: string; target: string }>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      } } = await this.gql(
        `query($after: String) {
          urlRedirects(first: 250, after: $after) {
            nodes { id path target }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { after: cursor },
      );
      for (const row of data.urlRedirects.nodes) records.set(row.path, { id: row.id, target: row.target });
      const page = data.urlRedirects.pageInfo;
      if (!page.hasNextPage) break;
      if (!page.endCursor || page.endCursor === cursor) throw new Error('Redirect pagination did not advance');
      cursor = page.endCursor;
    } while (true);
    return records;
  }

  async updateProductRedirect(id: string, path: string, target: string): Promise<string[]> {
    const data = await this.gql<{ urlRedirectUpdate: { userErrors: Array<{ message: string }> } }>(
      `mutation($id: ID!, $redirect: UrlRedirectInput!) {
        urlRedirectUpdate(id: $id, urlRedirect: $redirect) { userErrors { message } }
      }`, { id, redirect: { path, target } },
    );
    return data.urlRedirectUpdate.userErrors.map(error => error.message);
  }

  async onlineDiamondHandles(ids: string[]): Promise<Set<string>> {
    const handles = new Set<string>();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const data = await this.gql<{ nodes: Array<{
        handle?: string; status?: string; onlineStoreUrl?: string | null;
      } | null> }>(
        `query($ids: [ID!]!) { nodes(ids: $ids) {
          ... on Product { handle status onlineStoreUrl }
        } }`, { ids: ids.slice(offset, offset + 100) },
      );
      for (const row of data.nodes) {
        if (row?.handle && row.status === 'ACTIVE' && row.onlineStoreUrl) handles.add(row.handle);
      }
    }
    return handles;
  }

  /**
   * Drop Uploadify listing metafields. Batches of 25 — Shopify's max for
   * metafieldsDelete. Missing fields come back as userErrors and are ignored
   * so a second run is a no-op.
   */
  async deleteMetafields(identifiers: MetafieldIdentifier[]): Promise<string[]> {
    const errors: string[] = [];
    for (let i = 0; i < identifiers.length; i += 25) {
      const batch = identifiers.slice(i, i + 25);
      const data = await this.gql<{
        metafieldsDelete: {
          deletedMetafields: Array<{ key: string; namespace: string } | null> | null;
          userErrors: Array<{ message: string }>;
        };
      }>(
        `mutation($metafields: [MetafieldIdentifierInput!]!) {
          metafieldsDelete(metafields: $metafields) {
            deletedMetafields { key namespace ownerId }
            userErrors { field message }
          }
        }`,
        { metafields: batch },
      );
      for (const e of data.metafieldsDelete.userErrors) {
        if (/does not exist|not found/i.test(e.message)) continue;
        errors.push(e.message);
      }
    }
    return errors;
  }

  /**
   * Upsert metafields in batches of 25 (Shopify's metafieldsSet cap).
   * Used by the eBay watch-specifics backfill so we do not productSet the
   * whole listing just to fill custom.band_material etc.
   */
  async setMetafields(
    metafields: Array<{ ownerId: string; namespace: string; key: string; type: string; value: string }>,
  ): Promise<string[]> {
    const errors: string[] = [];
    for (let i = 0; i < metafields.length; i += 25) {
      const batch = metafields.slice(i, i + 25);
      const data = await this.gql<{
        metafieldsSet: {
          metafields: Array<{ key: string }> | null;
          userErrors: Array<{ message: string; field?: string[] | null }>;
        };
      }>(
        `mutation($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            metafields { key namespace }
            userErrors { field message }
          }
        }`,
        { metafields: batch },
      );
      for (const e of data.metafieldsSet.userErrors) {
        errors.push(e.message);
      }
    }
    return errors;
  }

  // ------------------------------------------------------------- publications

  async onlineStorePublicationId(): Promise<string> {
    const data = await this.gql<{ publications: { nodes: Array<{ id: string; name: string }> } }>(
      `{ publications(first: 25) { nodes { id name } } }`,
    );
    const online = data.publications.nodes.find((p) => p.name === 'Online Store') ?? data.publications.nodes[0];
    if (!online) throw new Error('No publications found');
    return online.id;
  }

  /**
   * Publication ids for the requested channel names, in one query.
   *
   * Returns the ids that resolved, keyed by the configured channel name, and
   * every publication name installed on the store. `installedNames` is the
   * only trustworthy installed set: a product's own `resourcePublications`
   * lists the channels it IS on, so a channel it was never published to
   * simply has no row and cannot be told apart from an uninstalled one.
   *
   * A requested name missing from `ids` is a run error for the caller to
   * record — this method neither warns nor throws, because only the caller
   * knows whether the channel is required (Online Store) or optional.
   */
  async publicationIdsByName(
    names: string[],
  ): Promise<{ ids: Map<string, string>; installedNames: string[] }> {
    const data = await this.gql<{ publications: { nodes: Array<{ id: string; name: string }> } }>(
      `{ publications(first: 30) { nodes { id name } } }`,
    );
    const nodes = data.publications.nodes;
    const ids = new Map<string, string>();
    for (const name of names) {
      // Alias-aware: 'Online Store 2.0' is the same channel as 'Online Store'.
      const match = nodes.find((p) => publicationMatchesChannel(name, p.name));
      if (match) ids.set(name, match.id);
    }
    return { ids, installedNames: nodes.map((p) => p.name) };
  }

  async publishResource(id: string, publicationId: string): Promise<string[]> {
    const data = await this.gql<{
      publishablePublish: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) { userErrors { message } }
      }`,
      { id, input: [{ publicationId }] },
    );
    return data.publishablePublish.userErrors.map((e) => e.message);
  }

  /**
   * Publish one resource to several channels in a single mutation.
   * `publishablePublish` takes the whole publication list at once, so a
   * five-channel publish costs one call, not five.
   */
  async publishToChannels(id: string, publicationIds: string[]): Promise<string[]> {
    if (publicationIds.length === 0) return [];
    const data = await this.gql<{
      publishablePublish: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($id: ID!, $input: [PublicationInput!]!) {
        publishablePublish(id: $id, input: $input) { userErrors { message } }
      }`,
      { id, input: publicationIds.map((publicationId) => ({ publicationId })) },
    );
    return data.publishablePublish.userErrors.map((e) => e.message);
  }

  // -------------------------------------------------------------- media audit

  /**
   * Products whose media all failed processing (dead source URLs) get the
   * media-missing tag and DRAFT status. Runs at the start of each live sync,
   * auditing the previous run's async media processing.
   */
  async auditMedia(): Promise<BrokenMedia[]> {
    const query = `{
      products(query: "tag:'${FEED_TAG}'") {
        edges {
          node {
            id
            handle
            status
            tags
            media {
              edges { node { id status } }
            }
          }
        }
      }
    }`;
    const url = await this.runBulkQuery(query);
    if (!url) return [];
    const rows = await downloadJsonl(url);
    // Bulk queries flatten nested connections: media rows follow their parent
    // product row and carry __parentId.
    const products = new Map<string, { id: string; handle: string; status: string; tags: string[]; media: Array<{ id: string; status: string }> }>();
    for (const row of rows) {
      const r = row as Record<string, unknown>;
      if (typeof r.handle === 'string') {
        products.set(r.id as string, {
          id: r.id as string,
          handle: r.handle,
          status: r.status as string,
          tags: (r.tags as string[]) ?? [],
          media: [],
        });
      } else if (typeof r.__parentId === 'string' && typeof r.status === 'string') {
        products.get(r.__parentId)?.media.push({ id: r.id as string, status: r.status });
      }
    }
    const broken: BrokenMedia[] = [];
    for (const p of products.values()) {
      if (p.status === 'ARCHIVED') continue;
      const usable = p.media.some((m) => m.status === 'READY');
      // Media still uploading isn't broken — it just hasn't finished.
      const settled = p.media.every((m) => m.status !== 'PROCESSING' && m.status !== 'UPLOADED');
      if (usable || !settled) continue;
      broken.push({
        id: p.id,
        handle: p.handle,
        status: p.status,
        tags: p.tags,
        failedMediaIds: p.media.filter((m) => m.status === 'FAILED').map((m) => m.id),
      });
    }
    return broken;
  }

  /**
   * Re-host an image Shopify refused to fetch for itself.
   *
   * Attaching by URL is the cheap path and works for most of the feed, but
   * some supplier images are served as application/octet-stream and Shopify
   * rejects them with UNSUPPORTED_IMAGE_FILE_TYPE — the file is a perfectly
   * good JPEG, the Content-Type header just doesn't say so. Fetching the
   * bytes here and uploading them with a type sniffed from the file's own
   * magic number sidesteps the supplier's header entirely.
   *
   * Returns the staged resource URL, or null if the image can't be fetched or
   * isn't actually an image.
   */
  async rehostImage(sourceUrl: string): Promise<string | null> {
    let bytes: Uint8Array;
    try {
      const res = await fetch(sourceUrl, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*,*/*' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) return null;
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    }
    const mime = sniffImageMime(bytes);
    if (!mime) return null; // not an image at all — nothing to rescue

    const filename = `${sourceUrl.split('/').filter(Boolean).slice(-2).join('-').replace(/[^\w.-]/g, '-')}`;
    const data = await this.gql<{
      stagedUploadsCreate: {
        stagedTargets: Array<{ url: string; resourceUrl: string; parameters: Array<{ name: string; value: string }> }>;
        userErrors: Array<{ message: string }>;
      };
    }>(
      `mutation($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets { url resourceUrl parameters { name value } }
          userErrors { message }
        }
      }`,
      { input: [{ resource: 'IMAGE', filename, mimeType: mime, httpMethod: 'POST', fileSize: String(bytes.byteLength) }] },
    );
    if (data.stagedUploadsCreate.userErrors.length) return null;
    const target = data.stagedUploadsCreate.stagedTargets[0];
    if (!target) return null;

    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append('file', new Blob([bytes as BlobPart], { type: mime }), filename);
    const upload = await fetch(target.url, { method: 'POST', body: form });
    if (!upload.ok) return null;
    return target.resourceUrl;
  }

  /** Drop media that failed to process, so a rescued image isn't stacked behind it. */
  async deleteMedia(productId: string, mediaIds: string[]): Promise<string[]> {
    if (mediaIds.length === 0) return [];
    const data = await this.gql<{ productDeleteMedia: { mediaUserErrors: Array<{ message: string }> } }>(
      `mutation($productId: ID!, $mediaIds: [ID!]!) {
        productDeleteMedia(productId: $productId, mediaIds: $mediaIds) {
          mediaUserErrors { message }
        }
      }`,
      { productId, mediaIds },
    );
    return data.productDeleteMedia.mediaUserErrors.map((e) => e.message);
  }

  /**
   * Re-host a feed video so it can be attached as Shopify media.
   *
   * Images attach straight from a supplier URL; video does not — Shopify only
   * accepts VIDEO media from a staged upload, which is why the feed's .mp4s
   * were never attached at all and every watch showed zero videos. This is the
   * image rescue path with a video resource: fetch the bytes, confirm from the
   * magic number that it really is a video, stage, upload.
   *
   * Skips anything over `maxBytes` on the Content-Length rather than buffering
   * it — a runner holds these in memory.
   */
  async rehostVideo(sourceUrl: string, maxBytes = 200 * 1024 * 1024): Promise<string | null> {
    let bytes: Uint8Array;
    try {
      const res = await fetch(sourceUrl, {
        headers: { 'User-Agent': BROWSER_UA, Accept: 'video/*,*/*' },
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) return null;
      const declared = Number(res.headers.get('content-length') ?? '0');
      if (declared > maxBytes) {
        await res.body?.cancel();
        return null;
      }
      bytes = new Uint8Array(await res.arrayBuffer());
    } catch {
      return null;
    }
    if (bytes.byteLength === 0 || bytes.byteLength > maxBytes) return null;
    const mime = sniffVideoMime(bytes);
    if (!mime) return null; // a 360° viewer page or a dead link, not a video

    const ext = mime === 'video/webm' ? 'webm' : mime === 'video/quicktime' ? 'mov' : 'mp4';
    const stem = sourceUrl.split('/').filter(Boolean).slice(-2).join('-').replace(/[^\w.-]/g, '-');
    const filename = /\.(mp4|mov|webm)$/i.test(stem) ? stem : `${stem}.${ext}`;
    const data = await this.gql<{
      stagedUploadsCreate: {
        stagedTargets: Array<{ url: string; resourceUrl: string; parameters: Array<{ name: string; value: string }> }>;
        userErrors: Array<{ message: string }>;
      };
    }>(
      `mutation($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets { url resourceUrl parameters { name value } }
          userErrors { message }
        }
      }`,
      { input: [{ resource: 'VIDEO', filename, mimeType: mime, httpMethod: 'POST', fileSize: String(bytes.byteLength) }] },
    );
    if (data.stagedUploadsCreate.userErrors.length) return null;
    const target = data.stagedUploadsCreate.stagedTargets[0];
    if (!target) return null;

    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append('file', new Blob([bytes as BlobPart], { type: mime }), filename);
    const upload = await fetch(target.url, { method: 'POST', body: form });
    if (!upload.ok) return null;
    return target.resourceUrl;
  }

  /**
   * Stage a local, validated image for product media. The caller owns the
   * subsequent product attachment, which keeps this primitive usable by
   * dry-run-first bulk jobs that must de-duplicate per product.
   */
  async stageLocalImage(filePath: string, publicFilename = path.basename(filePath)): Promise<string> {
    const bytes = new Uint8Array(await readFile(filePath));
    const mime = sniffImageMime(bytes);
    if (!mime) throw new Error(`${filePath}: not a recognised image file`);
    const filename = path.basename(publicFilename);
    if (!filename || filename !== publicFilename || /royal[\s._-]*chain/i.test(filename)) {
      throw new Error(`${filePath}: unsafe public staged filename`);
    }
    const data = await this.gql<{
      stagedUploadsCreate: {
        stagedTargets: Array<{ url: string; resourceUrl: string; parameters: Array<{ name: string; value: string }> }>;
        userErrors: Array<{ message: string }>;
      };
    }>(
      `mutation($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets { url resourceUrl parameters { name value } }
          userErrors { message }
        }
      }`,
      { input: [{ resource: 'IMAGE', filename, mimeType: mime, httpMethod: 'POST', fileSize: String(bytes.byteLength) }] },
    );
    if (data.stagedUploadsCreate.userErrors.length) {
      throw new Error(`stagedUploadsCreate: ${data.stagedUploadsCreate.userErrors.map((e) => e.message).join('; ')}`);
    }
    const target = data.stagedUploadsCreate.stagedTargets[0];
    if (!target) throw new Error('stagedUploadsCreate returned no target');
    const form = new FormData();
    for (const parameter of target.parameters) form.append(parameter.name, parameter.value);
    form.append('file', new Blob([bytes as BlobPart], { type: mime }), filename);
    const upload = await fetch(target.url, { method: 'POST', body: form });
    if (!upload.ok) throw new Error(`staged image upload failed: HTTP ${upload.status}`);
    return target.resourceUrl;
  }

  /**
   * Attach already-staged media to a product. Video processing is async, so
   * this returning cleanly means Shopify accepted the upload, not that the
   * video is playable yet — the next run's catalog read confirms that.
   */
  async attachMedia(
    productId: string,
    resourceUrl: string,
    alt: string,
    mediaContentType: 'IMAGE' | 'VIDEO' = 'IMAGE',
  ): Promise<string[]> {
    const data = await this.gql<{ productCreateMedia: { mediaUserErrors: Array<{ message: string }> } }>(
      `mutation($productId: ID!, $media: [CreateMediaInput!]!) {
        productCreateMedia(productId: $productId, media: $media) {
          mediaUserErrors { message }
        }
      }`,
      { productId, media: [{ originalSource: resourceUrl, mediaContentType, alt }] },
    );
    return data.productCreateMedia.mediaUserErrors.map((e) => e.message);
  }

  /** Put a rescued product back on the storefront. */
  async unquarantineProduct(id: string, tags: string[]): Promise<string[]> {
    const data = await this.gql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(
      `mutation($product: ProductUpdateInput!) {
        productUpdate(product: $product) { userErrors { message } }
      }`,
      { product: { id, status: 'ACTIVE', tags: tags.filter((t) => t !== MEDIA_MISSING_TAG) } },
    );
    return data.productUpdate.userErrors.map((e) => e.message);
  }

  async quarantineProduct(id: string, tags: string[]): Promise<string[]> {
    const data = await this.gql<{
      productUpdate: { userErrors: Array<{ message: string }> };
    }>(
      `mutation($product: ProductUpdateInput!) {
        productUpdate(product: $product) { userErrors { message } }
      }`,
      { product: { id, status: 'DRAFT', tags: [...new Set([...tags, MEDIA_MISSING_TAG])] } },
    );
    return data.productUpdate.userErrors.map((e) => e.message);
  }

  /** Replace product tags without touching status, variants, or price. */
  async setProductTags(id: string, tags: string[]): Promise<string[]> {
    const data = await this.gql<{ productUpdate: { userErrors: Array<{ message: string }> } }>(
      `mutation($product: ProductUpdateInput!) {
        productUpdate(product: $product) { userErrors { message } }
      }`,
      { product: { id, tags: [...new Set(tags)] } },
    );
    return data.productUpdate.userErrors.map((e) => e.message);
  }

  /** Remove only the named tags, preserving concurrent tags added by other apps. */
  async removeProductTags(id: string, tags: string[]): Promise<string[]> {
    if (tags.length === 0) return [];
    const data = await this.gql<{ tagsRemove: { userErrors: Array<{ message: string }> } }>(
      `mutation($id: ID!, $tags: [String!]!) {
        tagsRemove(id: $id, tags: $tags) { userErrors { message } }
      }`,
      { id, tags: [...new Set(tags)] },
    );
    return data.tagsRemove.userErrors.map((e) => e.message);
  }
}

export async function downloadJsonl(url: string): Promise<unknown[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`JSONL download failed: HTTP ${res.status}`);
  const text = await res.text();
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}
