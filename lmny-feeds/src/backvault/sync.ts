import { mkdir, writeFile } from 'node:fs/promises';
import { channelsFor } from '../../config/channels.js';
import { BACKVAULT } from '../../config/pricing.js';
import { isUnavailableProductHandle } from '../../config/unavailable.js';
import { exchangeClientCredentials, ShopifyClient } from '../shopify.js';
import { mergeAvailability } from './availability.js';
import { fetchBackVaultCatalog } from './catalog.js';
import {
  describeCompetitorStop,
  fetchCompetitorCatalog,
  indexCompetitor,
  type CompetitorIndex,
  type CompetitorStopReason,
} from './competitor.js';
import {
  applyRememberedCompetitorPrices,
  COMPETITOR_MEMORY_DAYS,
  flatFallbackCount,
  type CompetitorMemoryStats,
  diffBackVaultCatalog,
  promoteBackVaultCompetitorMemory,
  promoteBackVaultInventoryUpdates,
  type Decision,
} from './diff.js';
import { fetchBackVaultAllProducts, fetchBackVaultFeed, fetchBackVaultProductJs } from './feed.js';
import {
  fetchMerchantListings,
  type MerchantListing,
  type MerchantListingPlan,
  planMerchantListings,
  supplierAvailability,
  type SupplierAvailability,
} from './merchantListings.js';
import { sourceConflicts } from './facts.js';
import { normalizeBackVaultFeed } from './normalize.js';
import { buildProductSetInput, contentHashFor, handleFor } from './product.js';
import type { BackVaultItem } from './types.js';
import {
  pickSupplierVideo,
  VIDEO_LOOKUP_BUDGET,
  VIDEO_LOOKUP_DELAY_MS,
  videoCandidateReason,
  videoRecordWrite,
} from './video.js';

interface RunOptions {
  dryRun: boolean;
  limit?: number;
}

function parseArgs(argv: string[]): RunOptions {
  const dryRun = argv.includes('--dry-run');
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : undefined;
  return { dryRun, limit };
}

async function resolveToken(): Promise<{ domain: string; token: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN is not set');
  const staticToken = process.env.SHOPIFY_ADMIN_TOKEN;
  if (staticToken) return { domain, token: staticToken };
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (clientId && clientSecret) {
    const { token } = await exchangeClientCredentials(domain, clientId, clientSecret);
    return { domain, token };
  }
  throw new Error('Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET');
}

/** Competitor price fetch (config/pricing.ts BACKVAULT.competitor). */
interface CompetitorStats {
  /**
   * The run's competitor state in one word, so a reader of the JSON report
   * never has to infer 'failed' from the presence of `error`.
   */
  state: 'off' | 'complete' | 'partial' | 'failed';
  rowsFetched: number | null;
  stockRefsIndexed: number;
  /**
   * True only when the retailer's whole catalogue was read. False means the
   * index is PARTIAL — matches in it are good, but a piece missing from it may
   * be priced on a page that was never read, so an unmatched piece falls back
   * to the comparison remembered on the product.
   */
  complete: boolean;
  pagesRead: number;
  stoppedReason?: CompetitorStopReason;
  /** How far the partial walk got and why it stopped. Absent on a complete read. */
  partial?: string;
  error?: string;
}

/** Weekly availability check against the supplier's full in-stock catalog. */
interface AvailabilityStats {
  /** Rows in the supplier's full products.json (null when the fetch failed). */
  fullCatalogFetched: number | null;
  /** Top-designer in-stock items in the full catalog. */
  fullCatalogInStock: number;
  /** Store items that left new-arrivals but are still in stock — kept, not archived. */
  retained: number;
  /** Set when the full-catalog fetch failed; archives then follow new-arrivals only. */
  error?: string;
}

/** Merchant listings of Back Vault pieces (src/backvault/merchantListings.ts). */
interface MerchantListingStats {
  /** ACTIVE merchant listings found (null when the read failed). */
  active: number | null;
  /** Of those, still in stock at the supplier. */
  inStock: number;
  /** `bv-` copies archived this run because the merchant lists the piece. */
  copiesArchived: string[];
  /** Merchant listings moved to DRAFT this run: the supplier no longer has the piece. */
  drafted: string[];
  /** Why drafting was held, when it was. */
  held?: string;
}

/** Supplier video pass (src/backvault/video.ts). */
interface VideoStats {
  /** Pieces that needed a lookup before this run's budget was applied. */
  candidates: number;
  lookedUp: number;
  /** Lookups that found a video; its player data was saved on the piece. */
  found: number;
  /** Lookups that found none; remembered as "none". */
  none: number;
  /** Dry run: pieces that would have had a video saved. */
  wouldAdd: number;
  /** Lookups or writes that failed; retried next run. */
  failed: number;
  /** Candidates left for later runs (budget, or the supplier asked us to slow down). */
  deferred: number;
  /** True when the supplier answered HTTP 429 and lookups stopped for this run. */
  rateLimited: boolean;
  /** Handles that got a video this run. */
  addedHandles: string[];
}

interface RunSummary {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  feedStats: ReturnType<typeof normalizeBackVaultFeed>['stats'];
  competitor: CompetitorStats;
  availability: AvailabilityStats;
  merchantListings: MerchantListingStats;
  decisions: Decision[];
  published: number;
  /** Sales channels that actually resolved and were published to. */
  channels: string[];
  /** False when the publications read failed (dry run only — a live run refuses to write). */
  channelsResolved: boolean;
  /** Pieces not published because they are not ACTIVE (DRAFT / ARCHIVED). */
  skippedDraft: number;
  /**
   * Pieces that matched the competitor in this run's rows, counted over the
   * SAME set as the two below — everything this run will write, including
   * pieces the availability check retained. `feedStats.competitorMatched` is
   * the new-arrivals normalization and is a different basis.
   */
  competitorMatched: number;
  /**
   * Unmatched pieces whose remembered comparison actually set the price. A
   * remembered midpoint that lost to the cost + markup floor is NOT counted
   * here: that piece was written at the flat price.
   */
  pricedFromMemory: number;
  /** Which ones, named so a person can check them rather than take the count on trust. */
  memoryHandles: string[];
  /** Unmatched pieces written at the plain flat rule, for any of the four reasons. */
  flatFallback: number;
  /** The four reasons, counted apart. */
  flatFallbackReasons: { unremembered: number; expired: number; unusable: number; flooredToFlat: number };
  /** Pieces rewritten only to refresh a remembered comparison that was going stale. */
  memoryRefreshed: number;
  videos: VideoStats;
  /**
   * Something degraded this run without invalidating it — a failed or partial
   * competitor fetch, pieces priced from a remembered comparison. Reported, but
   * never a non-zero exit: only `errors` fails the run.
   */
  warnings: string[];
  errors: string[];
}

export async function run(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  const startedAt = new Date().toISOString();
  const errors: string[] = [];
  // Degraded-but-valid outcomes. Kept apart from `errors` because `errors`
  // alone sets a non-zero exit code: the 2026-09-11 dry run failed purely on
  // a competitor 429 that the sync had already handled by design.
  const warnings: string[] = [];

  console.log(`The Back Vault → Shopify sync starting (${opts.dryRun ? 'DRY RUN' : 'LIVE'})`);

  const rawRows = await fetchBackVaultFeed();
  console.log(`Fetched ${rawRows.length} rows from The Back Vault new-arrivals feed`);

  // Competitor prices, in three states. COMPLETE: every match priced at the
  // midpoint, and an unmatched piece is genuinely unmatched. PARTIAL (the
  // retailer's pagination cap, or the fetch deadline): the rows that came back
  // are still indexed and matched, and an unmatched piece falls back to the
  // comparison remembered on the product, because it may well have a match on
  // a page that was never read. FAILED: no matches at all, so every piece is
  // priced from memory or flat. None of the three is a crash or a failed run
  // on its own.
  let competitor: CompetitorIndex | undefined;
  const competitorStats: CompetitorStats = {
    state: 'failed',
    rowsFetched: null,
    stockRefsIndexed: 0,
    complete: false,
    pagesRead: 0,
  };
  // Set by a failed fetch AND by a partial one: in both cases a piece with no
  // match may still have one we could not read, so the live price is protected.
  let competitorDegraded = false;
  if (!BACKVAULT.competitor.enabled) {
    // Merchant decision 2026-11-11: retail matches the supplier's listed
    // price, so the competitor's catalogue is not read and nothing remembered
    // about it is used.
    competitorStats.state = 'off';
    console.log('Competitor comparison is off: retail is the supplier listed price');
  } else try {
    const result = await fetchCompetitorCatalog();
    competitor = indexCompetitor(result.rows);
    competitorStats.rowsFetched = result.rows.length;
    competitorStats.stockRefsIndexed = competitor.size;
    competitorStats.complete = result.complete;
    competitorStats.pagesRead = result.pagesRead;
    competitorStats.stoppedReason = result.stoppedReason;
    if (result.complete) {
      competitorStats.state = 'complete';
      console.log(
        `Competitor: ${result.rows.length} rows over ${result.pagesRead} pages, ` +
          `${competitor.size} stock numbers indexed (complete)`,
      );
    } else {
      // Partial, not failed: the rows that came back are indexed and used, so
      // a piece that IS found still gets its midpoint price.
      competitorStats.state = 'partial';
      competitorDegraded = true;
      competitorStats.partial = describeCompetitorStop(result);
      console.warn(`Competitor: PARTIAL index — ${competitorStats.partial}; ${competitor.size} stock numbers indexed`);
    }
  } catch (err) {
    competitorStats.state = 'failed';
    competitorStats.error = err instanceof Error ? err.message : String(err);
    competitorDegraded = true;
    console.error(`Competitor fetch failed (${competitorStats.error}); pricing by flat markup only`);
  }
  // The warning itself is raised AFTER the memory pass below: what a degraded
  // index actually cost this run is not known until the matching and the
  // memory fallback have run, and a warning that claims more than was checked
  // is worse than none.

  const { items: allItems, stats } = normalizeBackVaultFeed(rawRows, competitor);
  const availableItems = allItems.filter((item) => !isUnavailableProductHandle(handleFor(item)));
  const droppedUnavailable = allItems.length - availableItems.length;
  const items = opts.limit ? availableItems.slice(0, opts.limit) : availableItems;
  console.log(
    `Normalized: ${stats.accepted} top-designer in-stock items ` +
      `(${stats.notTopDesigner} skipped — not a top designer, ${stats.outOfStock} out of stock, ${stats.malformed} malformed` +
      `${droppedUnavailable ? `, ${droppedUnavailable} merchant-unavailable` : ''})`,
  );

  const { domain, token } = await resolveToken();
  const client = new ShopifyClient(domain, token);
  await client.verifyAuth();
  if (!opts.dryRun) {
    const scopes = await client.grantedScopes();
    const missing = ['write_products', 'write_publications', 'write_inventory', 'read_locations'].filter(
      (s) => !scopes.includes(s) && !(s.startsWith('read_') && scopes.includes(`write_${s.slice(5)}`)),
    );
    if (missing.length > 0) {
      throw new Error(
        `Refusing to write: Shopify token is missing ${missing.join(', ')} ` +
          `(granted: ${scopes.join(', ') || 'none'}). Sales channel publish needs write_publications.`,
      );
    }
    console.log(`Write scopes OK (granted: ${scopes.join(', ')})`);
  }

  // Estate pieces go to every channel in config/channels.ts — Online Store,
  // Shop, Google & YouTube, Facebook & Instagram, Pinterest (merchant
  // decision 2026-09-10). Resolved once per run, before the catalog read:
  // the catalog needs the store's installed publication list to work out
  // which channels a piece is missing, and a product's own
  // resourcePublications cannot supply it (it only lists what the product
  // is already on).
  const wantedChannels = [...channelsFor('estate')];
  let publicationsByName = new Map<string, string>();
  let installedNames: readonly string[] = wantedChannels;
  let channelsResolved = false;
  try {
    const publications = await client.publicationIdsByName(wantedChannels);
    publicationsByName = publications.ids;
    installedNames = publications.installedNames;
    channelsResolved = true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    errors.push(`sales channel lookup: ${message}`);
    if (!opts.dryRun) {
      throw new Error(`Refusing to write: the sales channel lookup failed (${message})`);
    }
    // A dry run is a plan, not a write: fall back to assuming every
    // configured channel is installed, which over-reports publish decisions
    // rather than hiding them, and say so in the report.
    console.error(
      `Sales channel lookup failed (${message}); this dry run assumes all ${wantedChannels.length} ` +
        'configured channels are installed and reports its channels as unresolved',
    );
  }
  if (channelsResolved) {
    for (const name of wantedChannels) {
      if (publicationsByName.has(name)) continue;
      // Not a warning: a configured channel that does not resolve means the
      // run silently under-publishes, so it belongs in the run's errors.
      errors.push(`sales channel not resolved: '${name}' is not installed on this store`);
    }
    if (!publicationsByName.has('Online Store')) {
      const message =
        'the Online Store publication did not resolve — every piece would be written but left 404ing';
      errors.push(`sales channels: ${message}`);
      if (!opts.dryRun) throw new Error(`Refusing to write: ${message}`);
    }
  }
  const publicationIds = [...publicationsByName.values()];
  const channelNames = [...publicationsByName.keys()];
  const channelLabel = channelsResolved
    ? `${channelNames.length} channels (${channelNames.join(', ') || 'none'})`
    : 'unresolved (dry run)';
  console.log(`Sales channels: ${channelLabel}`);

  const catalog = await fetchBackVaultCatalog(client, installedNames);
  const catalogByHandle = new Map(catalog.map((c) => [c.handle, c]));

  // Pieces the merchant listed by hand keep their own listing; the sync must
  // not run a `bv-` copy alongside it. A failed read only means no copy is
  // suppressed and nothing is drafted this run.
  let merchantListings: MerchantListing[] | null = null;
  try {
    merchantListings = await fetchMerchantListings(client);
  } catch (err) {
    // Degraded, not failed: the run then behaves as it did before this step.
    warnings.push(`merchant listings not read: ${err instanceof Error ? err.message : String(err)}`);
  }
  let supplierStock: SupplierAvailability | null = null;

  // Availability: a piece already on the store that rolled off new-arrivals
  // stays listed while the supplier's full catalog still has it in stock.
  // If that fetch fails, fall back to new-arrivals alone (the pre-existing
  // behavior) and say so in the report.
  const availability: AvailabilityStats = { fullCatalogFetched: null, fullCatalogInStock: 0, retained: 0 };
  let desiredItems = items;
  if (!opts.limit) {
    try {
      const allRows = await fetchBackVaultAllProducts();
      supplierStock = supplierAvailability(allRows);
      const full = normalizeBackVaultFeed(allRows, competitor);
      const merged = mergeAvailability(
        items,
        full.items.filter((item) => !isUnavailableProductHandle(handleFor(item))),
        catalog.map((c) => c.handle),
      );
      desiredItems = merged.desired;
      availability.fullCatalogFetched = allRows.length;
      availability.fullCatalogInStock = full.stats.accepted;
      availability.retained = merged.retained;
      console.log(
        `Availability: ${allRows.length} rows in the full catalog, ${full.stats.accepted} top-designer in stock, ` +
          `${merged.retained} store items retained after leaving new-arrivals`,
      );
    } catch (err) {
      availability.error = err instanceof Error ? err.message : String(err);
      errors.push(`availability check: ${availability.error}`);
      console.error(`Availability check failed (${availability.error}); archiving by new-arrivals only`);
    }
  }

  const merchantPlan: MerchantListingPlan = planMerchantListings(
    merchantListings ?? [],
    supplierStock,
    availability.fullCatalogFetched ?? 0,
  );
  const merchantStats: MerchantListingStats = {
    active: merchantListings ? merchantListings.filter((l) => l.status === 'ACTIVE').length : null,
    inStock: merchantPlan.inStock,
    copiesArchived: [],
    drafted: [],
    held: merchantPlan.draftsHeld,
  };
  if (merchantPlan.draftsHeld) warnings.push(`merchant listings: ${merchantPlan.draftsHeld}`);
  // Never create, reactivate or update a copy of a piece the merchant lists.
  desiredItems = desiredItems.filter((item) => !merchantPlan.suppressed.has(handleFor(item)));

  // An unmatched piece on an incomplete index is priced from what the last
  // matching run remembered about it, against this run's cost. Must run BEFORE
  // the content hashes are computed, so the hash matches the price actually
  // written; it also stamps the read date on every piece that matched today.
  const memory = applyRememberedCompetitorPrices(desiredItems, catalog, {
    indexComplete: competitorStats.state === 'complete' || competitorStats.state === 'off',
  });
  const pricedFromMemory = memory.pricedFromMemory;
  const memoryHandles = memory.memoryHandles;
  const flatFallback = flatFallbackCount(memory);
  // Every competitor count on the Done line and in the report is taken over
  // the SAME set — the pieces this run will write, retained ones included —
  // so they can be read against each other. feedStats.competitorMatched is a
  // different basis (new arrivals only) and stays under '## Feed'.
  const competitorMatched = memory.matchedThisRun;
  if (competitorDegraded) {
    warnings.push(competitorWarning(competitorStats, memory));
    if (pricedFromMemory > 0) {
      const note =
        `${pricedFromMemory} piece${pricedFromMemory === 1 ? '' : 's'} priced from a remembered competitor ` +
        `comparison (${memoryHandles.join(', ')}) — the midpoint against this run's cost, not a frozen ticket`;
      warnings.push(note);
      console.warn(note);
    }
  }

  const itemByHandle = new Map<string, BackVaultItem>();
  const desired = desiredItems.map((item) => {
    const handle = handleFor(item);
    itemByHandle.set(handle, item);
    return { handle, contentHash: contentHashFor(item) };
  });

  const decisions = diffBackVaultCatalog(desired, catalog);
  for (const d of decisions) {
    if (d.action === 'archive' && merchantPlan.suppressed.has(d.handle)) d.reason = 'merchant_listing';
  }
  // A piece that matched today but is otherwise unchanged still needs its
  // remembered comparison rewritten before it ages out.
  const memoryRefreshed = promoteBackVaultCompetitorMemory(decisions, desiredItems, catalog, {
    pricedFromMemory: memoryHandles,
  });
  if (memoryRefreshed > 0) {
    console.log(`Competitor memory: ${memoryRefreshed} piece(s) rewritten to refresh the remembered comparison`);
  }
  let locationId: string | null = null;
  try {
    locationId = await client.primaryLocationId();
  } catch (err) {
    errors.push(`location lookup: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (locationId) promoteBackVaultInventoryUpdates(decisions, catalog);
  const syncedAt = new Date().toISOString();
  let published = 0;
  let skippedDraft = 0;

  for (const decision of decisions) {
    if (decision.action === 'skip') continue;
    const candidate = itemByHandle.get(decision.handle);
    if (candidate && decision.action !== 'archive') {
      const conflicts = sourceConflicts(candidate.title, candidate.descriptionHtml);
      if (conflicts.length) {
        warnings.push(decision.handle + ': source facts require verification: ' + conflicts.join('; '));
        continue;
      }
    }
    try {
      if (decision.action === 'archive') {
        if (!opts.dryRun && decision.productId) {
          const existing = catalogByHandle.get(decision.handle);
          if (locationId && existing?.inventoryItemId) {
            const stockErrors = await client.stockInventoryItem(existing.inventoryItemId, locationId, 0);
            if (stockErrors.length) errors.push(`${decision.handle}: inventory ${stockErrors.join('; ')}`);
          }
          await client.archiveProduct(decision.productId);
          // Sold/pulled items keep their URL alive instead of 404ing, same
          // pattern as the Belgium Dia sync (src/shopify.ts
          // redirectProductUrl). Redirect to the all-jewelry catalog
          // (SHOPIFY_SETUP.md §5) rather than a per-designer collection —
          // the archived product's vendor isn't available here. A copy of a
          // merchant listing redirects to that listing instead.
          const merchantHandle = merchantPlan.suppressed.get(decision.handle);
          await client
            .redirectProductUrl(decision.handle, merchantHandle ? `/products/${merchantHandle}` : '/collections/all')
            .catch(() => {});
        }
        if (decision.reason === 'merchant_listing') merchantStats.copiesArchived.push(decision.handle);
        continue;
      }
      if (decision.action === 'publish') {
        // Never publish anything that is not ACTIVE: a DRAFT piece is one the
        // sync deliberately held back (no photos, scrub pending), and pushing
        // it to Google and Meta would list it.
        if (catalogByHandle.get(decision.handle)?.status !== 'ACTIVE') {
          skippedDraft += 1;
          continue;
        }
        if (!opts.dryRun && decision.productId && publicationIds.length > 0) {
          const pubErrors = await client.publishToChannels(decision.productId, publicationIds);
          if (pubErrors.length) errors.push(`${decision.handle}: publish ${pubErrors.join('; ')}`);
          else published += 1;
        } else if (opts.dryRun) {
          published += 1;
        }
        continue;
      }
      const item = itemByHandle.get(decision.handle);
      if (!item) continue; // shouldn't happen: archive is the only decision without a feed item
      const existingEntry = catalogByHandle.get(decision.handle);
      const input = buildProductSetInput(
        item,
        syncedAt,
        existingEntry
          ? {
              id: existingEntry.id,
              imageCount: existingEntry.imageCount,
              video: existingEntry.video,
              hasLegacyTag: existingEntry.hasLegacyTag,
              documentation: existingEntry.documentation,
            }
          : undefined,
        locationId ?? undefined,
      );
      if (!opts.dryRun) {
        const result = await client.productSet(input);
        if (result.errors.length) errors.push(`${decision.handle}: ${result.errors.join('; ')}`);
        if (locationId && result.inventoryItemId) {
          const qty = item.imageUrls.length > 0 ? 1 : 0;
          if (result.inventoryQuantity !== qty) {
            const stockErrors = await client.stockInventoryItem(result.inventoryItemId, locationId, qty);
            if (stockErrors.length) errors.push(`${decision.handle}: inventory ${stockErrors.join('; ')}`);
          }
        }
        const productId = result.id ?? decision.productId;
        const wroteActive = String(input.status) === 'ACTIVE';
        if (!wroteActive) skippedDraft += 1;
        if (wroteActive && productId && publicationIds.length > 0 && result.errors.length === 0) {
          const pubErrors = await client.publishToChannels(productId, publicationIds);
          if (pubErrors.length) errors.push(`${decision.handle}: publish ${pubErrors.join('; ')}`);
          else published += 1;
        }
      }
    } catch (err) {
      errors.push(`${decision.handle}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Supplier videos (merchant decision 2026-11-11). Works off the catalog read
  // taken before this run's writes, like the watch sync: a piece created this
  // run gets its video next run. Never fails the run over media.
  const videos = await attachSupplierVideos(client, catalog, itemByHandle, opts.dryRun, warnings);

  // The supplier no longer has these pieces: the merchant's own listing goes
  // to DRAFT (status only), never ARCHIVED, so it can be switched back by hand.
  for (const listing of merchantPlan.toDraft) {
    try {
      if (!opts.dryRun) {
        const draftErrors = await client.draftProduct(listing.id);
        if (draftErrors.length) {
          errors.push(`${listing.handle}: draft ${draftErrors.join('; ')}`);
          continue;
        }
      }
      merchantStats.drafted.push(listing.handle);
    } catch (err) {
      errors.push(`${listing.handle}: draft ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (merchantStats.drafted.length > 0) {
    console.log(`Merchant listings moved to draft (no longer in stock at the supplier): ${merchantStats.drafted.join(', ')}`);
  }

  const summary: RunSummary = {
    startedAt,
    finishedAt: new Date().toISOString(),
    dryRun: opts.dryRun,
    feedStats: stats,
    competitor: competitorStats,
    availability,
    merchantListings: merchantStats,
    decisions,
    published,
    channels: channelNames,
    channelsResolved,
    skippedDraft,
    competitorMatched,
    pricedFromMemory,
    memoryHandles,
    flatFallback,
    flatFallbackReasons: {
      unremembered: memory.unremembered,
      expired: memory.expired,
      unusable: memory.unusable,
      flooredToFlat: memory.flooredToFlat,
    },
    memoryRefreshed,
    videos,
    warnings,
    errors,
  };

  await writeReport(summary);

  const counts = decisions.reduce<Record<string, number>>((acc, d) => {
    acc[d.action] = (acc[d.action] ?? 0) + 1;
    return acc;
  }, {});
  console.log(
    `Done: create=${counts.create ?? 0} update=${counts.update ?? 0} publish=${counts.publish ?? 0} ` +
      `archive=${counts.archive ?? 0} skip=${counts.skip ?? 0} ` +
      `published=${published} to ${channelLabel} not_active=${skippedDraft} ` +
      `competitor=${competitorLabel(competitorStats)} ` +
      `competitor_matched=${competitorMatched} ` +
      `priced_from_memory=${pricedFromMemory} flat_fallback=${flatFallback} ` +
      `warnings=${warnings.length} errors=${errors.length}`,
  );
  if (warnings.length > 0) {
    console.warn('Warnings:');
    for (const w of warnings) console.warn(`  - ${w}`);
  }
  // Only errors fail the run. A warning is a degraded run that still did the
  // right thing, and failing on it trains everyone to ignore red runs.
  if (errors.length > 0) {
    console.error('Errors:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exitCode = 1;
  }
}

/**
 * The one warning a degraded competitor run raises, built from what actually
 * happened rather than from what the code intends to do. Every clause here is
 * a number this run measured: delete the memory lookup or its expiry and the
 * sentence changes with it.
 */
function competitorWarning(stats: CompetitorStats, memory: CompetitorMemoryStats): string {
  const matched = memory.matchedThisRun;
  const flat = flatFallbackCount(memory);
  const memoryClause =
    memory.pricedFromMemory > 0
      ? `${memory.pricedFromMemory} unmatched piece${memory.pricedFromMemory === 1 ? '' : 's'} priced from a ` +
        `remembered comparison under ${COMPETITOR_MEMORY_DAYS} days old`
      : 'no piece could be priced from a remembered comparison';
  const flatClause =
    flat > 0
      ? `${flat} priced flat at cost + markup (${memory.unremembered} with nothing remembered, ` +
        `${memory.expired} whose memory had expired, ${memory.unusable} whose memory had no readable date, ` +
        `${memory.flooredToFlat} whose remembered midpoint lost to the floor)`
      : 'nothing fell back to the flat markup';
  if (stats.state === 'failed') {
    return (
      `competitor fetch: ${stats.error} — nothing could be matched this run; ${memoryClause}; ${flatClause}`
    );
  }
  const matchClause =
    matched > 0
      ? `${matched} piece${matched === 1 ? '' : 's'} priced from a match in the rows that were read`
      : 'no piece matched in the rows that were read';
  return `competitor index is PARTIAL: ${stats.partial}. ${matchClause}; ${memoryClause}; ${flatClause}`;
}

/**
 * The competitor section of the report, in the same three states as the Done
 * line. A partial read is a WARNING, not an error: it says how much was read,
 * why it stopped, how many pieces it actually priced, how many were priced
 * from a remembered comparison, and how many fell back to the flat markup.
 * Every claim is a counted one.
 */
function competitorReportLines(summary: RunSummary): string[] {
  const stats = summary.competitor;
  const reasons = summary.flatFallbackReasons;
  const aftermath = [
    `- Pieces priced from a match in this run's rows: ${summary.competitorMatched}`,
    summary.pricedFromMemory > 0
      ? `- Priced from a remembered comparison (under ${COMPETITOR_MEMORY_DAYS} days old): ` +
        `${summary.pricedFromMemory} (${summary.memoryHandles.join(', ')})`
      : '- Priced from a remembered comparison: none',
    `- Fell back to the flat markup: ${summary.flatFallback} ` +
      `(${reasons.unremembered} nothing remembered, ${reasons.expired} memory expired, ` +
      `${reasons.unusable} memory with no readable date, ${reasons.flooredToFlat} remembered midpoint below the floor)`,
  ];
  if (stats.state === 'off') {
    return ["- Off: retail is the supplier's listed price, so the competitor catalogue was not read"];
  }
  if (stats.state === 'failed') {
    return [`- FAILED: ${stats.error} — no match was possible this run`, ...aftermath];
  }
  if (stats.state === 'partial') {
    return [
      `- PARTIAL: ${stats.partial ?? 'the walk stopped early'}`,
      `- Stock numbers indexed: ${stats.stockRefsIndexed}`,
      ...aftermath,
      '- A piece with no match here may have one on a page that was not read, which is why an unmatched piece ' +
        `with a comparison under ${COMPETITOR_MEMORY_DAYS} days old is priced against that rather than dropped ` +
        'to the flat markup. This is a warning, not an error.',
    ];
  }
  return [
    `- Rows fetched: ${stats.rowsFetched ?? 'skipped'} over ${stats.pagesRead} pages (complete)`,
    `- Stock numbers indexed: ${stats.stockRefsIndexed}`,
    `- Pieces priced from a competitor match: ${summary.competitorMatched}`,
  ];
}

/**
 * The competitor fetch in one token for the Done line: complete, partial (with
 * how much was read and why it stopped), or failed. A partial index priced
 * whatever it matched, so it must not read as a failure — and must not read as
 * a clean run either. What it cost is on the same line, in competitor_matched
 * priced_from_memory and flat_fallback, rather than asserted here.
 */
function competitorLabel(stats: CompetitorStats): string {
  if (stats.state === 'off') return 'off';
  if (stats.state === 'failed') return 'failed';
  if (stats.state === 'partial') return `PARTIAL(${stats.partial ?? 'stopped early'})`;
  return `complete(${stats.rowsFetched ?? 0} rows/${stats.pagesRead} pages)`;
}

async function writeReport(summary: RunSummary): Promise<void> {
  await mkdir('out', { recursive: true });
  await writeFile('out/backvault-report.json', JSON.stringify(summary, null, 2));

  const counts = summary.decisions.reduce<Record<string, number>>((acc, d) => {
    acc[d.action] = (acc[d.action] ?? 0) + 1;
    return acc;
  }, {});
  const lines = [
    `# The Back Vault sync — ${summary.dryRun ? 'DRY RUN' : 'LIVE'}`,
    '',
    `Started: ${summary.startedAt}  Finished: ${summary.finishedAt}`,
    '',
    `## Feed`,
    `- Fetched: ${summary.feedStats.totalFetched}`,
    `- Accepted (top designer, in stock): ${summary.feedStats.accepted}`,
    `- Skipped — not a top designer: ${summary.feedStats.notTopDesigner}`,
    `- Skipped — out of stock: ${summary.feedStats.outOfStock}`,
    `- Skipped — malformed row: ${summary.feedStats.malformed}`,
    `- Priced from a competitor match: ${summary.feedStats.competitorMatched}`,
    '',
    `## Competitor prices (${BACKVAULT.competitor.name})`,
    ...competitorReportLines(summary),
    '',
    `## Availability check (full supplier catalog)`,
    ...(summary.availability.error
      ? [`- FAILED: ${summary.availability.error} — archived by new-arrivals only this run`]
      : [
          `- Rows fetched: ${summary.availability.fullCatalogFetched ?? 'skipped'}`,
          `- Top designer, in stock: ${summary.availability.fullCatalogInStock}`,
          `- Retained after leaving new-arrivals: ${summary.availability.retained}`,
        ]),
    '',
    `## Merchant listings (pieces listed by hand)`,
    ...(summary.merchantListings.active === null
      ? ['- Not read this run: no copy suppressed, nothing drafted']
      : [
          `- Active: ${summary.merchantListings.active} · still in stock at the supplier: ${summary.merchantListings.inStock}`,
          `- Duplicate \`bv-\` copies archived: ${summary.merchantListings.copiesArchived.length}`,
          ...(summary.merchantListings.copiesArchived.length > 0
            ? [`  - ${summary.merchantListings.copiesArchived.join(', ')}`]
            : []),
          `- Moved to draft (no longer in stock at the supplier): ${summary.merchantListings.drafted.length}`,
          ...(summary.merchantListings.drafted.length > 0 ? [`  - ${summary.merchantListings.drafted.join(', ')}`] : []),
          ...(summary.merchantListings.held ? [`- Drafting held: ${summary.merchantListings.held}`] : []),
        ]),
    '',
    `## Catalog changes`,
    `- Create: ${counts.create ?? 0}`,
    `- Update: ${counts.update ?? 0}`,
    `- Publish to sales channels: ${counts.publish ?? 0}`,
    `- Archive: ${counts.archive ?? 0}`,
    `- Unchanged: ${counts.skip ?? 0}`,
    `- Priced from a remembered competitor comparison: ${summary.pricedFromMemory}`,
    ...(summary.memoryHandles.length > 0 ? [`  - From memory: ${summary.memoryHandles.join(', ')}`] : []),
    `- Fell back to the flat markup (nothing remembered, expired, undated, or below the floor): ${summary.flatFallback}`,
    `- Rewritten only to refresh a remembered comparison: ${summary.memoryRefreshed}`,
    `- Published this run: ${summary.published}`,
    '',
    `## Supplier videos`,
    ...videoReportLines(summary),
    '',
  ];
  if (summary.warnings.length > 0) {
    lines.push(
      `## Warnings (${summary.warnings.length})`,
      '_Degraded, but the run still did the right thing — these do not fail the job._',
      ...summary.warnings.map((w) => `- ${w}`),
      '',
    );
  }
  if (summary.errors.length > 0) {
    lines.push(`## Errors (${summary.errors.length})`, ...summary.errors.map((e) => `- ${e}`), '');
  }
  await writeFile('out/backvault-report.md', lines.join('\n'));
}

// Only run when executed directly (`tsx src/backvault/sync.ts`), not on import (tests import run()).
if (process.argv[1] && process.argv[1].endsWith('sync.ts')) {
  run().catch((err) => {
    console.error(err instanceof Error ? err.stack ?? err.message : String(err));
    process.exitCode = 1;
  });
}

/**
 * Look up the supplier's video for pieces that need it and save its player
 * data on the piece (src/backvault/video.ts). The file stays on the supplier's
 * CDN, so nothing counts against the store's video cap. Budgeted and paced;
 * whatever is left is picked up next run, because only a decided piece gets a
 * record.
 */
async function attachSupplierVideos(
  client: ShopifyClient,
  catalog: Awaited<ReturnType<typeof fetchBackVaultCatalog>>,
  itemByHandle: Map<string, BackVaultItem>,
  dryRun: boolean,
  warnings: string[],
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<VideoStats> {
  const stats: VideoStats = {
    candidates: 0,
    lookedUp: 0,
    found: 0,
    none: 0,
    wouldAdd: 0,
    failed: 0,
    deferred: 0,
    rateLimited: false,
    addedHandles: [],
  };
  const now = Date.now();
  // A piece whose video data went missing goes first, then never-checked,
  // then rechecks of an old "none".
  const rank = { video_missing: 0, never_checked: 1, recheck: 2 } as const;
  const candidates = catalog
    .map((entry) => ({ entry, item: itemByHandle.get(entry.handle), reason: videoCandidateReason(entry, now) }))
    .filter((c): c is { entry: typeof c.entry; item: BackVaultItem; reason: NonNullable<typeof c.reason> } =>
      c.item !== undefined && c.reason !== null,
    )
    .sort((a, b) => rank[a.reason] - rank[b.reason]);
  stats.candidates = candidates.length;

  const errorNotes: string[] = [];
  for (const { entry, item } of candidates) {
    if (stats.lookedUp >= VIDEO_LOOKUP_BUDGET) break;
    if (stats.lookedUp > 0) await sleep(VIDEO_LOOKUP_DELAY_MS);
    stats.lookedUp += 1;
    let found: ReturnType<typeof pickSupplierVideo>;
    try {
      found = pickSupplierVideo(await fetchBackVaultProductJs(item.sourceHandle));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (/HTTP 429/.test(message)) {
        // The supplier asked us to slow down: stop for this run, retry next run.
        stats.rateLimited = true;
        stats.lookedUp -= 1;
        break;
      }
      stats.failed += 1;
      errorNotes.push(`${entry.handle}: lookup ${message}`);
      continue;
    }
    if (found) stats.found += 1;
    else stats.none += 1;
    if (dryRun) {
      if (found) stats.wouldAdd += 1;
      continue;
    }
    try {
      const errs = await client.setMetafields(videoRecordWrite(entry.id, found, new Date().toISOString()));
      if (errs.length) {
        stats.failed += 1;
        errorNotes.push(`${entry.handle}: record ${errs.join('; ')}`);
        continue;
      }
      if (found) stats.addedHandles.push(entry.handle);
    } catch (err) {
      stats.failed += 1;
      errorNotes.push(`${entry.handle}: record ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  stats.deferred = stats.candidates - stats.lookedUp;
  if (stats.rateLimited) {
    warnings.push(`supplier videos: the supplier answered HTTP 429 after ${stats.lookedUp} lookups; the rest wait for the next run`);
  }
  if (errorNotes.length > 0) {
    warnings.push(`supplier videos: ${errorNotes.length} problem(s), retried next run — ${errorNotes.slice(0, 10).join(' | ')}`);
  }
  console.log(
    `Videos: ${stats.candidates} to check, ${stats.lookedUp} looked up, ${stats.found} found, ${stats.none} none, ` +
      `${dryRun ? `${stats.wouldAdd} would be added` : `${stats.addedHandles.length} added`}, ${stats.failed} failed, ` +
      `${stats.deferred} left for later runs${stats.rateLimited ? ' (supplier rate limit)' : ''}`,
  );
  return stats;
}

function videoReportLines(summary: RunSummary): string[] {
  const v = summary.videos;
  return [
    `- Pieces needing a lookup: ${v.candidates}`,
    `- Looked up this run: ${v.lookedUp} (found ${v.found}, none ${v.none})`,
    summary.dryRun ? `- Would be added (dry run): ${v.wouldAdd}` : `- Added: ${v.addedHandles.length}`,
    ...(v.addedHandles.length > 0 ? [`  - ${v.addedHandles.join(', ')}`] : []),
    `- Failed (retried next run): ${v.failed}`,
    `- Left for later runs: ${v.deferred}${v.rateLimited ? ' (the supplier asked us to slow down)' : ''}`,
  ];
}
