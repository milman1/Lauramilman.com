import { channelsFor, publicationMatchesChannel } from '../../config/channels.js';
import type { ShopifyClient } from '../shopify.js';
import { CUSTOM_NAMESPACE, ESTATE_DOCUMENT_KEYS, FEED_TAG, LEGACY_FEED_TAG, METAFIELD_NAMESPACE, type EstateDocumentation } from './product.js';
import type { VideoRecord } from './video.js';

/** The five channels every estate piece belongs on (config/channels.ts). */
const ESTATE_CHANNELS = channelsFor('estate');

/**
 * Which of the configured channels a product is missing.
 *
 * `nodes` is the product's `resourcePublications`, which lists ONLY the
 * publications the product is published to — a channel it has never been
 * published to has no row at all, and a DRAFT or ARCHIVED product comes back
 * with an empty array. The product's own rows therefore say nothing about
 * what is installed on the store, which is why `installedNames` is a
 * required argument fed from the shop-level `publications` query
 * (`ShopifyClient.publicationIdsByName`). Reading the installed set off the
 * product was the 2026-09-10 bug: every missing channel looked uninstalled,
 * `missingChannels` was always empty, and nothing was ever republished.
 *
 * A configured channel that is not installed cannot be published to and is
 * not counted as missing, so the sync does not loop on it forever.
 * `published` is true only when nothing is missing.
 */
export function publishStateFor(
  nodes: Array<{ isPublished?: boolean; publication: { name: string } }>,
  channels: readonly string[],
  installedNames: readonly string[],
): { published: boolean; missingChannels: string[] } {
  const publishedNames = nodes
    .filter((n) => n.isPublished !== false)
    .map((n) => n.publication.name);
  const missingChannels = channels.filter((channel) => {
    const installed = installedNames.some((name) => publicationMatchesChannel(channel, name));
    if (!installed) return false;
    return !publishedNames.some((name) => publicationMatchesChannel(channel, name));
  });
  return { published: missingChannels.length === 0, missingChannels };
}

export interface BackVaultCatalogEntry {
  id: string;
  handle: string;
  status: string;
  contentHash: string | null;
  /** Still carries LEGACY_FEED_TAG (before the supplier-privacy rename finished). */
  hasLegacyTag?: boolean;
  imageCount: number;
  documentation?: EstateDocumentation;
  /**
   * True when the product is published to every channel in
   * `channelsFor('estate')` that is installed on the store.
   */
  published: boolean;
  /** Configured channels this product is installed for but not published to. */
  missingChannels: string[];
  inventoryTracked?: boolean;
  inventoryItemId?: string;
  inventoryQuantity?: number;
  /**
   * The competitor price this piece last matched at, remembered on the product
   * (`backvault_feed.competitor_price`), null when there is none or it cannot
   * be read. On a run whose competitor index is incomplete, an unmatched piece
   * is priced against this rather than dropped to the flat markup — the
   * midpoint is recomputed against the CURRENT cost, so a supplier markdown
   * still reaches the storefront.
   */
  rememberedCompetitorPrice: number | null;
  /**
   * When that price was read from the competitor
   * (`backvault_feed.competitor_price_at`), ISO 8601, null when unknown. A
   * memory older than the expiry is not used: an unmatched piece with nothing
   * fresh to compare against is flat-priced, exactly as a piece that is not on
   * the competitor at all.
   */
  rememberedCompetitorPriceAt: string | null;
  /** Videos on the product that have not failed processing. */
  videoCount: number;
  /** What the supplier video lookup decided (src/backvault/video.ts). */
  video: VideoRecord;
}

/**
 * Paginated read of every product this feed manages (tag:'backvault-feed').
 * Plain cursor pagination rather than the Belgium Dia sync's bulk-query path
 * (src/shopify.ts fetchCatalog): weekly volume here is at most a few hundred
 * products across 38 brands, well under what bulk operations exist to solve.
 */
export async function fetchBackVaultCatalog(
  client: ShopifyClient,
  installedNames: readonly string[],
): Promise<BackVaultCatalogEntry[]> {
  const entries: BackVaultCatalogEntry[] = [];
  let cursor: string | null = null;
  for (;;) {
    const data: {
      products: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: Array<{
          id: string;
          handle: string;
          status: string;
          tags?: string[];
          contentHash: { value: string } | null;
          competitorPrice: { value: string } | null;
          competitorPriceAt: { value: string } | null;
          videoSource: { value: string } | null;
          videoCheckedAt: { value: string } | null;
          feedVideo: { value: string } | null;
          media: { edges: Array<{ node: { status: string; mediaContentType: string } }> };
          resourcePublications: { nodes: Array<{ isPublished: boolean; publication: { name: string } }> };
          variants?: {
            nodes?: Array<{
              inventoryQuantity?: number | null;
              inventoryItem?: { id?: string; tracked?: boolean } | null;
            }>;
          } | null;
        } & EstateDocumentation>;
      };
    } = await client.gql(
      `query($cursor: String, $q: String!) {
        products(first: 100, after: $cursor, query: $q) {
          pageInfo { hasNextPage endCursor }
          nodes {
            id
            handle
            status
            tags
            contentHash: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "content_hash") { value }
            competitorPrice: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "competitor_price") { value }
            competitorPriceAt: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "competitor_price_at") { value }
            videoSource: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "video_source") { value }
            videoCheckedAt: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "video_checked_at") { value }
            feedVideo: metafield(namespace: "${METAFIELD_NAMESPACE}", key: "video") { value }
            ${ESTATE_DOCUMENT_KEYS.map(key => `${key}: metafield(namespace: "${CUSTOM_NAMESPACE}", key: "${key}") { type value }`).join('\n')}
            media(first: 50) { edges { node { status mediaContentType } } }
            resourcePublications(first: 30) { nodes { isPublished publication { name } } }
            variants(first: 1) { nodes { inventoryQuantity inventoryItem { id tracked } } }
          }
        }
      }`,
      { cursor, q: `tag:'${FEED_TAG}' OR tag:'${LEGACY_FEED_TAG}'` },
    );
    for (const node of data.products.nodes) {
      const imageCount = node.media.edges.filter(
        (e) => e.node.status === 'READY' && e.node.mediaContentType === 'IMAGE',
      ).length;
      const videoCount = node.media.edges.filter(
        (e) => e.node.mediaContentType === 'VIDEO' && e.node.status !== 'FAILED',
      ).length;
      const { published, missingChannels } = publishStateFor(
        node.resourcePublications.nodes,
        ESTATE_CHANNELS,
        installedNames,
      );
      const variant = node.variants?.nodes?.[0];
      // `Number(null)` is 0, and a remembered $0 would price every unmatched
      // piece at half its cost, so a missing value stays null rather than
      // going through Number().
      const rawRemembered = node.competitorPrice?.value == null ? Number.NaN : Number(node.competitorPrice.value);
      const documentation: EstateDocumentation = {};
      for (const key of ESTATE_DOCUMENT_KEYS) {
        const field = node[key];
        if (field?.value) documentation[key] = field;
      }
      entries.push({
        id: node.id,
        handle: node.handle,
        status: node.status,
        contentHash: node.contentHash?.value ?? null,
        hasLegacyTag: (node.tags ?? []).includes(LEGACY_FEED_TAG),
        imageCount,
        documentation,
        published,
        missingChannels,
        inventoryTracked: variant?.inventoryItem?.tracked,
        inventoryItemId: variant?.inventoryItem?.id,
        inventoryQuantity: typeof variant?.inventoryQuantity === 'number' ? variant.inventoryQuantity : undefined,
        rememberedCompetitorPrice: Number.isFinite(rawRemembered) && rawRemembered > 0 ? rawRemembered : null,
        rememberedCompetitorPriceAt: node.competitorPriceAt?.value ?? null,
        videoCount,
        video: {
          source: node.videoSource?.value || null,
          checkedAt: node.videoCheckedAt?.value || null,
          feedVideo: node.feedVideo?.value || null,
        },
      });
    }
    if (!data.products.pageInfo.hasNextPage) break;
    cursor = data.products.pageInfo.endCursor;
  }
  return entries;
}
