import { diamondWeightPhrase } from './facts.js';
import { googleShoppingMetafields } from '../googleShopping.js';
import { contentHash } from '../hash.js';
import { taxonomyGidForProductType } from '../taxonomy.js';
import { EBAY_CONDITION_PREOWNED } from '../ebayCondition.js';
import { extractEbayWatchSpecifics } from '../ebayWatchSpecifics.js';
import { assertScrubbed } from './scrub.js';
import { documentationParagraph, ESTATE_DOCUMENT_KEYS, mergeEstateDocumentation, extractEstateDocumentation, type EstateDocumentation } from './documentation.js';
export { ESTATE_DOCUMENT_KEYS, type EstateDocumentation } from './documentation.js';
import { assertHouseSettingSkuNotInFeed } from '../settingCenterShape.js';
import { buildJewelryListing, conditionMetafield } from './listing.js';
import type { BackVaultItem, ExtractedSpecs } from './types.js';
import { videoMetafields, type VideoRecord } from './video.js';

/**
 * Tag every synced product carries — scopes catalog reads/diff/archive to this
 * feed only. Neutral on purpose: tags are public (/products/<handle>.js).
 * LEGACY_FEED_TAG named the supplier; it is still read until the rename job
 * (scripts/supplier-privacy-migrate.ts) has moved every product over.
 */
export const FEED_TAG = 'estate-feed';
export const LEGACY_FEED_TAG = 'backvault-feed';
/** Admin-only supplier label ($app.supplier, read-only on the Admin product page). */
export const BACKVAULT_SUPPLIER = 'The Back Vault';
export const CUSTOM_NAMESPACE = 'custom';
export const METAFIELD_NAMESPACE = 'backvault_feed';

/** Bump when the payload shape changes, so an unchanged supplier row still refreshes once. */
export const PRODUCT_SCHEMA_VERSION = 7;

export function sanitizeHandle(ref: string): string {
  return ref
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Deterministic idempotency key — never look products up by title. */
export function handleFor(item: BackVaultItem): string {
  return `bv-${sanitizeHandle(item.sourceHandle)}`;
}

export function tagsFor(item: BackVaultItem): string[] {
  const listing = buildJewelryListing(item);
  const tags = [FEED_TAG, ...listing.tags];
  return [...new Set(tags.map((t) => t.trim()).filter(Boolean))].sort();
}

interface MetafieldValue {
  namespace: string;
  key: string;
  type: string;
  value: string;
}

export function metafieldsFor(item: BackVaultItem, hash: string, syncedAt: string): MetafieldValue[] {
  const c = CUSTOM_NAMESPACE;
  const ns = METAFIELD_NAMESPACE;
  const fields: MetafieldValue[] = [
    { namespace: ns, key: 'source_handle', type: 'single_line_text_field', value: item.sourceHandle },
    { namespace: ns, key: 'content_hash', type: 'single_line_text_field', value: hash },
    { namespace: ns, key: 'synced_at', type: 'date_time', value: syncedAt },
    {
      namespace: 'mm-google-shopping',
      key: 'condition',
      type: 'single_line_text_field',
      value: 'used',
    },
  ];
  // The competitor comparison, remembered on the product so a run that cannot
  // read the whole competitor catalogue can still price this piece against the
  // CURRENT cost instead of dropping it to the flat markup (see
  // applyRememberedCompetitorPrices in diff.ts). Written only when there is a
  // price to remember; never cleared, because the read date is what expires it.
  if (typeof item.competitorPriceUsd === 'number') {
    fields.push({ namespace: ns, key: 'competitor_price', type: 'number_decimal', value: item.competitorPriceUsd.toFixed(2) });
    fields.push({
      namespace: ns,
      key: 'competitor_price_at',
      type: 'date_time',
      value: item.competitorPriceReadAt ?? syncedAt,
    });
  }
  // The theme's product-card.liquid and main-product.liquid already read
  // these exact custom.* keys for existing estate jewelry (SHOPIFY_SETUP.md §1).
  if (item.specs.metalType) fields.push({ namespace: c, key: 'metal_type', type: 'single_line_text_field', value: item.specs.metalType });
  if (item.specs.metalWeight) fields.push({ namespace: c, key: 'metal_weight', type: 'single_line_text_field', value: item.specs.metalWeight });
  if (item.specs.diamondWeight) fields.push({ namespace: c, key: 'diamond_weight', type: 'single_line_text_field', value: item.specs.diamondWeight });
  if (item.specs.measurements) fields.push({ namespace: c, key: 'measurements', type: 'single_line_text_field', value: item.specs.measurements });
  if (item.specs.gemstones) fields.push({ namespace: c, key: 'gemstones', type: 'single_line_text_field', value: item.specs.gemstones });
  if (item.specs.era) fields.push({ namespace: c, key: 'era', type: 'single_line_text_field', value: item.specs.era });
  fields.push({
    namespace: c,
    key: 'condition',
    type: 'single_line_text_field',
    value: conditionMetafield(item.specs.condition, Boolean(item.specs.signed)),
  });
  const listing = buildJewelryListing(item);
  fields.push({
    namespace: c,
    key: 'ebay_condition',
    type: 'single_line_text_field',
    // This feed has no authoritative structured watch state or accessories.
    // Free-text titles/descriptions must never upgrade estate stock to new.
    value: EBAY_CONDITION_PREOWNED,
  });
  if (listing.productType === 'Watch') {
    const ebay = extractEbayWatchSpecifics({
      title: listing.title,
      descriptionHtml: `${item.descriptionHtml ?? ''}\n${listing.descriptionHtml}`,
      sku: item.sku,
    });
    const pushEbay = (key: string, value?: string) => {
      if (!value) return;
      fields.push({ namespace: c, key, type: 'single_line_text_field', value });
    };
    pushEbay('band_material', ebay.values.band_material);
    pushEbay('case_size', ebay.values.case_size);
    pushEbay('department', ebay.values.department);
    pushEbay('handedness', ebay.values.handedness);
    pushEbay('model', ebay.values.model);
    pushEbay('style', ebay.values.style);
    pushEbay('type', ebay.values.type);
  }
  // productSet deletes omitted metafields. Condition stays the feed's "used"
  // value above. These keys keep Google's required apparel attributes and the
  // no-GTIN flag on the next estate rewrite.
  const have = new Set(fields.map((field) => `${field.namespace}.${field.key}`));
  for (const field of googleShoppingMetafields({
    title: listing.title,
    productType: listing.productType,
    metal: item.specs.metalType,
  })) {
    const id = `${field.namespace}.${field.key}`;
    if (have.has(id)) continue;
    fields.push(field);
    have.add(id);
  }
  return fields;
}

export function contentHashFor(item: BackVaultItem): string {
  const listing = buildJewelryListing(item);
  const documentation = extractEstateDocumentation(item.title, item.descriptionHtml).fields;
  return contentHash({
    schemaVersion: PRODUCT_SCHEMA_VERSION,
    handle: handleFor(item),
    title: listing.title,
    vendor: item.vendor,
    productType: listing.productType,
    category: taxonomyGidForProductType(listing.productType),
    tags: tagsFor(item),
    description: listing.descriptionHtml,
    seoTitle: listing.seoTitle,
    seoDescription: listing.seoDescription,
    price: item.priceUsd,
    cost: item.costUsd,
    competitorPrice: item.competitorPriceUsd ?? null,
    images: item.imageUrls,
    specs: item.specs,
    // Metadata changes in the full supplier prose must trigger a refresh.
    ...(Object.keys(documentation).length ? { documentation } : {}),
  });
}

export interface ExistingProduct {
  id: string;
  imageCount: number;
  documentation?: EstateDocumentation;
  /** The remembered supplier video lookup, carried through so productSet does not delete it. */
  video?: VideoRecord;
  /**
   * The product still has LEGACY_FEED_TAG. productSet replaces the whole tag
   * list, so it is kept until the rename job removes it: smart collections
   * switch from the old tag to the new one in between, and a product must
   * never be on neither.
   */
  hasLegacyTag?: boolean;
}

// Apply presentation at the write boundary. Keep the source hash stable so a
// template change alone never rewrites the entire one-of-one catalogue.
export function estateCopy(
  listing: ReturnType<typeof buildJewelryListing>,
  documentation: EstateDocumentation,
  specs?: ExtractedSpecs,
) {
  const facts = listing.descriptionHtml.replace(/<p>Authenticated and hand-inspected[^<]*<\/p>$/, '');
  const descriptionHtml = [
    '<p><strong>Authenticity</strong> This piece was authenticated before it was offered for sale.</p>',
    facts.replace(/<\/p><p>/g, '</p> <p>'),
    documentationParagraph(documentation),
  ].join(' ');

  const watch = listing.productType === 'Watch';
  const name = listing.title.replace(/^Pre-Owned /, '');
  const suffix = watch ? ' | Pre-Owned Watch' : ' | Estate Jewelry';
  const short = watch ? name.replace(/ Watch$/i, '') : name;
  // Remove paired metal phrases as a unit without stripping brand ampersands.
  const metal = '(?:platinum|(?:18K|14K)\\s+(?:yellow|white|rose|pink|two[- ]tone)\\s+gold|(?:18K|14K)\\s+gold)';
  const compact = short.replace(new RegExp('\\b'+metal+'(?:\\s*(?:&|and)\\s*'+metal+')*\\b','gi'), '')
    .replace(/\s+/g, ' ').trim();
  const title = [listing.seoTitle, short + suffix, name, compact + suffix, compact]
    .find((s) => s.length <= 60 && (watch || s.split(' |')[0]?.endsWith(name.split(' ').pop() ?? '')))
    ?? listing.seoTitle;
  const full = listing.title + (watch ? '. Authenticated before listing.' : '. Authenticated by Laura Milman New York.');
  const description = full.length <= 160 ? full : watch ? listing.title.slice(0, 125).replace(/\s+\S*$/, '') + '. Authenticated before listing.' : listing.seoDescription;
  const fact = specs?.diamondWeight ? diamondWeightPhrase(specs.diamondWeight) + '.' : specs?.measurements ? specs.measurements.replace(/\.$/, '') + '.' : '';
  const closer = watch ? 'Authenticated before listing.' : 'Authenticated by Laura Milman New York.';
  const enriched = [listing.title + '.', fact, closer].filter(Boolean).join(' ');
  return { descriptionHtml, seo: { title, description: enriched.length <= 160 ? enriched : description } };
}

/**
 * Build the ProductSetInput for one Back Vault item. Rewrites title, body,
 * and SEO to the LMNY estate listing schema (src/backvault/listing.ts), then
 * runs assertScrubbed over every field SHOPIFY_SETUP.md §3a audits as a
 * hard gate — a run throws rather than let a Back Vault reference reach
 * the live store.
 *
 * Image originalSource URLs may still point at the supplier CDN; Shopify
 * copies those files onto its own CDN, and the URL is never shown as
 * storefront copy, so it is not part of the scrub gate.
 */
export function buildProductSetInput(
  item: BackVaultItem,
  syncedAt: string,
  existing?: ExistingProduct,
  locationId?: string,
): Record<string, unknown> {
  assertHouseSettingSkuNotInFeed(item.sku);
  assertHouseSettingSkuNotInFeed(item.sourceHandle);
  const handle = handleFor(item);
  const listing = buildJewelryListing(item);
  const tags = tagsFor(item);

  assertScrubbed({
    handle,
    title: listing.title,
    description: listing.descriptionHtml,
    vendor: item.vendor,
    seoTitle: listing.seoTitle,
    seoDescription: listing.seoDescription,
  });

  const hash = contentHashFor(item);
  const hasImages = item.imageUrls.length > 0;
  // A piece without photos is written DRAFT and must never reach a
  // marketplace: drop the ebay tag along with adding media-missing.
  const baseTags = hasImages ? tags : [...tags.filter((t) => t !== 'ebay'), 'media-missing'];
  const finalTags = [...new Set(existing?.hasLegacyTag ? [...baseTags, LEGACY_FEED_TAG] : baseTags)].sort();
  const documentation: MetafieldValue[] = [];
  const sourceDocumentation = extractEstateDocumentation(item.title, item.descriptionHtml).fields;
  const effectiveDocumentation = mergeEstateDocumentation(sourceDocumentation, existing?.documentation);
  for (const key of ESTATE_DOCUMENT_KEYS) {
    const field = effectiveDocumentation[key];
    if (!field?.value) continue;
    assertScrubbed({ [key]: field.value });
    documentation.push({ namespace: CUSTOM_NAMESPACE, key, type: field.type, value: field.value });
  }

  const copy = estateCopy(listing, effectiveDocumentation, item.specs);
  assertScrubbed({ description: copy.descriptionHtml, seoTitle: copy.seo.title, seoDescription: copy.seo.description });
  const input: Record<string, unknown> = {
    handle,
    title: listing.title,
    ...copy,
    vendor: item.vendor,
    productType: listing.productType,
    category: taxonomyGidForProductType(listing.productType),
    status: hasImages ? 'ACTIVE' : 'DRAFT',
    tags: finalTags,
    // productSet deletes omitted metafields, so the admin-only supplier label
    // is written on every rewrite. It is app-owned: never on the storefront.
    metafields: [
      ...metafieldsFor(item, hash, syncedAt),
      ...documentation,
      ...videoMetafields(existing?.video),
      { namespace: '$app', key: 'supplier', type: 'single_line_text_field', value: BACKVAULT_SUPPLIER },
    ],
    productOptions: [{ name: 'Title', values: [{ name: 'Default Title' }] }],
    variants: [
      {
        optionValues: [{ optionName: 'Title', name: 'Default Title' }],
        price: item.priceUsd.toFixed(2),
        sku: item.sku ?? item.sourceHandle,
        taxable: true,
        inventoryPolicy: 'DENY',
        inventoryItem: {
          tracked: Boolean(locationId),
          requiresShipping: true,
          // Admin "Cost per item", next to Price: the supplier's listed
          // price less the trade discount (config/pricing.ts BACKVAULT).
          cost: item.costUsd.toFixed(2),
        },
        ...(locationId
          ? {
              inventoryQuantities: [
                {
                  locationId,
                  name: 'available',
                  quantity: hasImages ? 1 : 0,
                },
              ],
            }
          : {}),
      },
    ],
  };
  if (existing) input.id = existing.id;
  // Same re-send-only-if-short rule as the Belgium Dia sync (src/product.ts):
  // productSet fully replaces `files`, so resending on an already-complete
  // product would detach and re-download every photo for nothing.
  if (!existing || existing.imageCount < item.imageUrls.length) {
    input.files = item.imageUrls.map((url, i) => ({
      originalSource: url,
      contentType: 'IMAGE',
      alt: `${listing.title}${i > 0 ? ` — view ${i + 1}` : ''}`,
      duplicateResolutionMode: 'APPEND_UUID',
    }));
  }
  return input;
}
