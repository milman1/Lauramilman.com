/**
 * LMNY feed sync — Shopify is currently the live database.
 *
 * Full pass per run: fetch feeds → normalize → price → diff against the
 * Shopify catalog by handle + content_hash → create / update / archive.
 * Unchanged hashes are skipped entirely. --dry-run does everything except
 * writes and produces the full report.
 *
 * When SUPABASE_URL + SUPABASE_SERVICE_KEY are set, priced stones are also
 * upserted into public.stones (dual-write).
 */

import { supplierBackfillWrites } from './supplierBackfill.js';
import { acceptedDiamondDrops, confirmedNaturalListings, deferArchivesOverCap, protectIncompleteDiamondFeeds } from './feedSafety.js';
import { ACCEPTED_DIAMOND_FEED_DROPS } from '../config/pricing.js';
import { reconcileArchiveRedirects, reconcileStoneRedirects } from './archiveRedirects.js';
import { planArchivedDiamondAvailability, repairArchivedDiamondAvailability, type ArchiveTarget } from './archivedDiamondAvailability.js';
import { reconcileGoogleLoose } from './googleLoose.js';
import { isStockV7Handle } from './stockV7Ownership.js';
import { catchUpLooseDiamondChannels } from './channelCatchUp.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describeSnapshot, feedSnapshotInfo, fetchBelgiumDiaFeed } from './feeds/belgiumdia.js';
import { fetchLgdLabRows, lgdLabEnabled, normalizeLgdLab } from './feeds/lgd.js';
import { fetchSrdRows, srdEnabled, normalizeSrd } from './feeds/srd.js';
import { exactStoneAliases, sourceHandle, sourceHealthy, planStoneListings } from './labListingContinuity.js';
import { fetchAllowedWatchStocks, fetchTlvWatchStocks } from './feeds/watchPartners.js';
import { FEED_FETCH_ORDER, parseEnabledFeeds } from './feeds-config.js';
import { channelsFor } from '../config/channels.js';
import { isUnavailableProductHandle } from '../config/unavailable.js';
import {
  applyUnavailableArchives,
  channelsForHandle,
  diffCatalog,
  kindForHandle,
  PRICING_REVIEW_HOLD_REASONS,
  promoteShortMediaUpdates,
  promoteMarketplaceQuantityUpdates,
  promoteUntrackNonMarketplaceInventory,
  promoteUntrackedInventoryUpdates,
  skipPricingReviewArchives,
} from './diff.js';
import { priceLab, priceNatural, priceWatch } from './markup.js';
import { enrichWatchGalleries, watchGalleryStats, type WatchGalleryStats } from './dnaGallery.js';
import { normalizeStones, normalizeWatches } from './normalize.js';
import {
  buildProductSetInput,
  contentHashFor,
  handleFor,
  handleForRef,
  isInvalidShopifyFileUrlError,
  MEDIA_MISSING_TAG,
  PRICING_REVIEW_TAG,
  quarantineProductSetInput,
  titleFor,
  UNIQUE_IN_STOCK_QTY,
  uniqueStockQtyFor,
  watchListsOnUploadify,
  writeErrorsAreSystemic,
} from './product.js';
import {
  holdHistogram,
  labPricingStats,
  naturalMarginStats,
  renderMarkdown,
  summarizeDecisions,
  type SyncReport,
  type WatchLine,
} from './report.js';
import { ShopifyClient, exchangeClientCredentials } from './shopify.js';
import {
  dualWriteStones,
  markMissingStonesUnavailable,
  supabaseConfigured,
} from './supabase-stones.js';
import {
  uploadifyActiveDeletesExcept,
  uploadifyActiveWrites,
  uploadifyJewelryQualifies,
  uploadifyKeepHandles,
  uploadifyMetafieldDeletesForDiamonds,
  uploadifyVendorSkuDeletesFor,
  uploadifyVendorSkuForVariants,
  uploadifyVendorSkuWrites,
  type UploadifyJewelryCandidate,
} from './uploadifyMetafields.js';
import type { CatalogEntry, Decision, FeedItem, Hold, Kind, Publishable } from './types.js';

const BULK_THRESHOLD = 100;
const OUT_DIR = 'out';
/** Fail the run only if more than this share of attempted writes error. */
const WRITE_ERROR_FAIL_RATE = 0.01;
/** Required Shopify scopes for a live write (write_* implies read_* of the same resource). */
const REQUIRED_WRITE_SCOPES = ['write_products', 'write_publications', 'write_inventory', 'read_locations'];
/**
 * Watch videos re-hosted per run. Each is a full download plus a staged
 * upload, so an unbounded pass would blow past the hourly cadence the way 83
 * image rescues once did. 145 watches drain in a handful of runs.
 */
const VIDEO_ATTACH_BUDGET = 100;

interface Flags {
  dryRun: boolean;
  limit: number | null;
}

function parseFlags(argv: string[]): Flags {
  const dryRun = argv.includes('--dry-run');
  const limitArg = argv.find((a) => a.startsWith('--limit='));
  return { dryRun, limit: limitArg ? Number(limitArg.split('=')[1]) : null };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/**
 * Shopify auth accepts EITHER a static Admin API token (SHOPIFY_ADMIN_TOKEN,
 * `shpat_…`) OR a Dev Dashboard app's Client ID + Secret
 * (SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET), which are exchanged for a
 * fresh 24h token at runtime. Stores migrated to the new dev platform have
 * no static token, so the client-credentials pair is the supported path.
 */
const BASE_REQUIRED_ENV = ['SHOPIFY_STORE_DOMAIN', 'BELGIUMDIA_API_KEY'];

function hasShopifyAuth(): boolean {
  return Boolean(
    process.env.SHOPIFY_ADMIN_TOKEN ||
      (process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET),
  );
}

/** Fail with a readable report (not a stack trace) when Actions config is absent. */
async function checkConfiguration(): Promise<void> {
  const missing = BASE_REQUIRED_ENV.filter((name) => !process.env[name]);
  if (!hasShopifyAuth()) {
    missing.push('SHOPIFY_ADMIN_TOKEN (or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET)');
  }
  if (missing.length === 0) return;
  const md = [
    '# LMNY feed sync — missing configuration',
    '',
    'The sync cannot run because these are not set:',
    '',
    ...missing.map((m) => `- \`${m}\``),
    '',
    'Configure them as repository secrets under **Settings → Secrets and variables →',
    'Actions → Secrets**, then re-run. For Shopify auth, either set',
    '`SHOPIFY_ADMIN_TOKEN` (a `shpat_…` token) **or** the Dev Dashboard app pair',
    '`SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET`.',
    '',
  ].join('\n');
  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(path.join(OUT_DIR, 'report.md'), md);
  await writeFile(path.join(OUT_DIR, 'report.json'), JSON.stringify({ error: 'missing_configuration', missing }, null, 2));
  console.error(`Missing configuration: ${missing.join(', ')}`);
  process.exit(1);
}

/**
 * Resolve a Shopify Admin API token: use SHOPIFY_ADMIN_TOKEN directly if set,
 * else exchange the Dev Dashboard Client ID + Secret for one.
 */
async function resolveShopifyToken(domain: string): Promise<string> {
  if (process.env.SHOPIFY_ADMIN_TOKEN) return process.env.SHOPIFY_ADMIN_TOKEN;
  const { token, scope } = await exchangeClientCredentials(
    domain,
    requireEnv('SHOPIFY_CLIENT_ID'),
    requireEnv('SHOPIFY_CLIENT_SECRET'),
  );
  console.log(`Obtained Shopify token via client-credentials grant (scopes: ${scope || 'unknown'})`);
  return token;
}

async function normalizeWatchFeed(rows: Record<string, unknown>[]): Promise<{
  items: FeedItem[];
  holds: Hold[];
  tlvWatchListOk: boolean;
}> {
  const allowedStocks = await fetchAllowedWatchStocks();
  console.log(`Watch partner allowlist: ${allowedStocks.size} stocks (Belgium Watch / ROMAN only)`);
  let tlvStocks = new Set<string>();
  let tlvWatchListOk = false;
  try {
    tlvStocks = await fetchTlvWatchStocks();
    tlvWatchListOk = true;
    console.log(`TLV watch list: ${tlvStocks.size} stocks`);
  } catch (err) {
    console.warn(
      `TLV watch list failed (${err instanceof Error ? err.message : String(err)}) — ` +
        'TLV watches are not imported from the stock list this run; existing watch uploadify_active flags stay',
    );
  }
  const normalized = normalizeWatches(rows, { allowedStocks, tlvStocks });
  return { ...normalized, tlvWatchListOk };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  const notes: string[] = [];

  await checkConfiguration();
  const domain = requireEnv('SHOPIFY_STORE_DOMAIN');
  const shopify = new ShopifyClient(domain, await resolveShopifyToken(domain));
  const { shop } = await shopify.verifyAuth();
  console.log(`Shopify auth OK: ${shop}${flags.dryRun ? ' (dry run — zero writes)' : ''}`);

  const enabledFeeds = parseEnabledFeeds();
  console.log(`Enabled feeds (SYNC_FEEDS): ${[...enabledFeeds].join(', ')}`);
  if (!process.env.BELGIUMDIA_API_URL) {
    const msg =
      'BELGIUMDIA_API_URL is unset — hitting belgiumdia.com directly. ' +
      'The supplier allows ~1 request / 15 minutes, so later feeds in this run often return 0 rows. ' +
      'Set the variable to the lauramilman-com Cloudflare Worker URL to serve all three from cache.';
    console.warn(msg);
    notes.push(msg);
  }

  // 1. Fetch + normalize the enabled feeds. A feed that fails to fetch is
  //    excluded from archive decisions so an outage can't archive its segment.
  //    A feed not in SYNC_FEEDS is skipped entirely (never fetched).
  const items: FeedItem[] = [];
  const holds: Hold[] = [];
  const fetchedKinds = new Set<Kind>();
  let tlvWatchListOk = false;
  const feeds: SyncReport['feeds'] = {
    natural: { fetched: 0, publishable: 0, held: 0 },
    lab: { fetched: 0, publishable: 0, held: 0 },
    watch: { fetched: 0, publishable: 0, held: 0 },
  };

  for (const kind of FEED_FETCH_ORDER) {
    if (!enabledFeeds.has(kind)) {
      feeds[kind].skipped = true;
      console.log(`Feed ${kind}: skipped (not in SYNC_FEEDS)`);
      continue;
    }
    try {
      let rows = await fetchBelgiumDiaFeed(kind);
      if (flags.limit) rows = rows.slice(0, flags.limit);
      // A live feed returning 0 rows is almost always an outage or rate-limit
      // (the API answers 200 with an empty array), NOT a real emptying. Treat
      // it as a soft failure so it never archives the whole catalog segment.
      if (rows.length === 0) {
        feeds[kind].fetched = 0;
        feeds[kind].fetchError = 'returned 0 rows (likely rate-limit/outage) — segment protected, not archived';
        console.error(`Feed ${kind}: 0 rows — treating as outage; catalog segment will NOT be archived`);
        continue;
      }
      const result = await (async () => {
        if (kind !== 'watch') return normalizeStones(rows, kind);
        const watch = await normalizeWatchFeed(rows);
        tlvWatchListOk = watch.tlvWatchListOk;
        return watch;
      })();
      feeds[kind].fetched = rows.length;
      items.push(...result.items);
      holds.push(...result.holds);
      fetchedKinds.add(kind);
      const snapshot = kind === 'watch' ? '' : describeSnapshot(feedSnapshotInfo[kind]);
      console.log(`Fetched ${kind}: ${rows.length} rows, ${result.items.length} past gates${snapshot}`);
      if (snapshot) notes.push(`Belgium Dia ${kind} snapshot: ${rows.length} rows${snapshot}`);
    } catch (err) {
      feeds[kind].fetchError = err instanceof Error ? err.message : String(err);
      console.error(`Feed ${kind} failed: ${feeds[kind].fetchError} — its catalog segment will not be archived`);
    }
  }

  // 1b. LGD white lab stones (src/feeds/lgd.ts). Their own segment: unless
  //     this fetch succeeds, no lg-lu- product is archived.
  //     SRD naturals (src/feeds/srd.ts) are the same idea for nd-sx- handles.
  let lgdOk = false;
  if (lgdLabEnabled()) {
    if (!process.env.LGD_API_KEY) {
      notes.push('lgd-lab is in SYNC_FEEDS but LGD_API_KEY is not set: LGD stones skipped, existing ones protected');
    } else {
      try {
        let rows = await fetchLgdLabRows();
        if (flags.limit) rows = rows.slice(0, flags.limit);
        const result = normalizeLgdLab(rows);
        items.push(...result.items);
        holds.push(...result.holds);
        lgdOk = rows.length > 0 && !flags.limit;
        const msg = `LGD white lab: ${rows.length} rows, ${result.items.length} past gates`;
        console.log(msg);
        notes.push(msg);
      } catch (err) {
        const msg = `LGD white lab feed failed (${err instanceof Error ? err.message : String(err)}): its listings are protected, not archived`;
        console.error(msg);
        notes.push(msg);
      }
    }
  }

  // 1c. SRD natural diamonds, white and fancy (src/feeds/srd.ts). Unless this
  //     fetch succeeds, no nd-sx- product is archived.
  let srdOk = false;
  if (srdEnabled()) {
    if (!process.env.SRD_API_TOKEN) {
      notes.push('srd is in SYNC_FEEDS but SRD_API_TOKEN is not set: SRD stones skipped, existing ones protected');
    } else {
      try {
        const full = await fetchSrdRows();
        const rows = flags.limit ? full.slice(0, flags.limit) : full;
        const result = normalizeSrd(rows);
        items.push(...result.items);
        holds.push(...result.holds);
        // A --limit slice is not the whole stock. Archiving the rest would
        // take live stones down for a sample run.
        srdOk = !flags.limit;
        const fancy = result.items.filter((item) => item.fancy).length;
        const msg = `SRD natural: ${full.length} rows, ${result.items.length} past gates (${result.items.length - fancy} white, ${fancy} fancy)`;
        console.log(msg);
        notes.push(flags.limit ? `${msg}; --limit set, existing SRD stones are not archived` : msg);
      } catch (err) {
        const msg = `SRD natural feed failed (${err instanceof Error ? err.message : String(err)}): its listings are protected, not archived`;
        console.error(msg);
        notes.push(msg);
      }
    }
  }

  // 2. Price. Watches: cost-tier markup (watchPricing.ts). No Hours mid.
  //    Aftermarket already held out at normalize. Missing cost → pricing
  //    review (no auto price write).
  const publishable: Publishable[] = [];
  const watchLines: WatchLine[] = [];

  for (const item of items) {
    let result;
    if (item.kind !== 'watch') {
      result = item.kind === 'natural' ? priceNatural(item) : priceLab(item);
    } else {
      result = priceWatch(item);
      let watchTitle: string;
      try {
        watchTitle = titleFor(item);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        holds.push({ kind: 'watch', stockRef: item.stockRef, reason: 'watch_listing_review', detail });
        watchLines.push({
          stockRef: item.stockRef,
          title: `${item.brand} ${item.reference}`.trim(),
          costUsd: item.costUsd,
          retailUsd: null,
          holdReason: 'watch_listing_review',
        });
        continue;
      }
      watchLines.push({
        stockRef: item.stockRef,
        title: watchTitle,
        costUsd: item.costUsd,
        retailUsd: result.ok ? result.priced.retailUsd : null,
        holdReason: result.ok ? null : result.hold.reason,
      });
    }
    if (result.ok) {
      publishable.push({ item, priced: result.priced });
    } else {
      holds.push(result.hold);
    }
  }

  for (const kind of ['natural', 'lab', 'watch'] as const) {
    feeds[kind].publishable = publishable.filter((p) => p.item.kind === kind).length;
    feeds[kind].held = holds.filter((h) => h.kind === kind).length;
  }

  // 3. Read the catalog and diff. Held items are never created and existing
  //    ones are archived so they can recover with the same ID and handle.
  //    Products absent from a successfully fetched feed also archive.
  const catalog: CatalogEntry[] = (await shopify.fetchCatalog()).filter(entry => !isStockV7Handle(entry.handle));
  const searchStatusByHandle = new Map(catalog.map((p) => [p.handle, p.status]));
  console.log(`Catalog: ${catalog.length} feed-managed products`);
  const pendingUploadifyDeletes = uploadifyMetafieldDeletesForDiamonds(catalog);
  if (pendingUploadifyDeletes.length > 0) {
    const msg = `${pendingUploadifyDeletes.length} Uploadify metafield(s) on loose diamonds to delete`;
    notes.push(flags.dryRun ? `${msg} (dry run — not deleted)` : msg);
    console.log(msg);
  }
  // DNA fill runs AFTER the catalog read so a watch Shopify still shows with
  // one READY photo is filled even when the API listed three 404 `.jpg` extras.
  // Hash/diff see the merged gallery, so extras land as updates this hour.
  let watchGalleries: WatchGalleryStats = { none: 0, one: 0, two: 0, threePlus: 0, onePhotoRefs: [] };
  if (fetchedKinds.has('watch')) {
    const shopifyImageCountByHandle = new Map(
      catalog.filter((c) => kindForHandle(c.handle) === 'watch').map((c) => [c.handle, c.imageCount]),
    );
    const gallery = await enrichWatchGalleries(items, { shopifyImageCountByHandle });
    if (gallery.enriched > 0) {
      const msg =
        `DNA gallery: ${gallery.enriched} short watch listing(s) gained ` +
        `${gallery.extraImages} extra photo(s)` +
        (gallery.extraVideos > 0 ? ` and ${gallery.extraVideos} video(s)` : '');
      notes.push(msg);
      console.log(msg);
    }
    if (gallery.aborted) {
      const msg =
        'DNA gallery: host failed a full fetch wave — remaining short watches skipped this run (retry next hour)';
      notes.push(msg);
      console.warn(msg);
    }
    watchGalleries = watchGalleryStats(items);
    console.log(
      `Watch galleries: 0=${watchGalleries.none} 1=${watchGalleries.one} 2=${watchGalleries.two} 3+=${watchGalleries.threePlus}`,
    );
  }

  // After the DNA fill: a watch that gained its first photo is qty 1 and
  // should carry the Uploadify listing switch. metafieldsSet is separate
  // from productSet so a namespace rejection cannot fail the product write.
  // Only watches that passed the gates and watchListsOnUploadify are flagged.
  // A failed TLV stock list must not delete flags the run could not see.
  const catalogByHandle = new Map(catalog.map((c) => [c.handle, c]));
  if (!tlvWatchListOk && fetchedKinds.has('watch')) {
    const msg =
      'TLV watch list was not read — TLV stocks without a partner name are not imported this run, and existing watch uploadify_active flags stay';
    notes.push(msg);
    console.warn(msg);
  }
  const uploadifyActiveOwners = await shopify.fetchUploadifyActiveOwners();
  const uploadifyOwnerFromSweep = new Map(uploadifyActiveOwners.map((owner) => [owner.handle, owner.id]));
  const uploadifyActiveRows = publishable
    .filter((p) => p.item.kind === 'watch')
    .map((p) => {
      const handle = handleFor(p.item);
      const existing = catalogByHandle.get(handle);
      return {
        handle,
        ownerId: existing?.id ?? uploadifyOwnerFromSweep.get(handle) ?? null,
        current: existing?.uploadifyActive ?? null,
        currentVendorSku: existing?.uploadifyVendorSku ?? null,
        stockRef: p.item.stockRef,
        desired: watchListsOnUploadify(p.item, p.priced),
      };
    });
  const qualifyingHandles = uploadifyActiveRows.filter((row) => row.desired).map((row) => row.handle);
  let uploadifyKeep = uploadifyKeepHandles(qualifyingHandles, []);
  if (!tlvWatchListOk) {
    uploadifyKeep = uploadifyKeepHandles(
      uploadifyActiveOwners.filter((owner) => kindForHandle(owner.handle) === 'watch').map((owner) => owner.handle),
      qualifyingHandles,
    );
  }
  let uploadifyJewelry: UploadifyJewelryCandidate[] = [];
  let jewelryReadOk = true;
  try {
    uploadifyJewelry = await shopify.fetchUploadifyJewelry();
  } catch (err) {
    jewelryReadOk = false;
    const msg = `Uploadify jewelry catalog was not read — existing flags on lab-grown jewelry and gold chains stay (${err instanceof Error ? err.message : String(err)})`;
    notes.push(msg);
    console.warn(msg);
  }
  const uploadifyJewelryRows = uploadifyJewelry.filter(uploadifyJewelryQualifies);
  const jewelryKeep = jewelryReadOk
    ? new Set(uploadifyJewelryRows.map((product) => product.handle))
    : new Set(uploadifyActiveOwners.filter((owner) => kindForHandle(owner.handle) == null).map((owner) => owner.handle));
  const uploadifyActiveClears = uploadifyActiveDeletesExcept(uploadifyActiveOwners, uploadifyKeep, jewelryKeep);
  if (uploadifyActiveClears.length > 0) {
    const msg =
      `${uploadifyActiveClears.length} product(s) other than qualifying watches, lab-grown jewelry, and gold chains have uploadify_active — removing it`;
    notes.push(flags.dryRun ? `${msg} (dry run — not deleted)` : msg);
    console.log(msg);
  }
  const uploadifyActivePlan = uploadifyActiveWrites(uploadifyActiveRows);
  if (uploadifyActivePlan.writes.length > 0 || uploadifyActivePlan.missingOwner > 0) {
    const msg =
      `${uploadifyActivePlan.writes.length} watch(es) need uploadify_active updated` +
      (uploadifyActivePlan.missingOwner > 0
        ? `; ${uploadifyActivePlan.missingOwner} new watch(es) get it after create`
        : '');
    notes.push(flags.dryRun ? `${msg} (dry run — not written)` : msg);
    console.log(msg);
  }
  const uploadifyVendorSkuPlan = uploadifyVendorSkuWrites(
    uploadifyActiveRows.map((row) => ({
      handle: row.handle,
      ownerId: row.ownerId,
      desired: row.desired,
      stockRef: row.stockRef,
      current: row.currentVendorSku,
    })),
  );
  if (uploadifyVendorSkuPlan.writes.length > 0 || uploadifyVendorSkuPlan.missingOwner > 0) {
    const msg =
      `${uploadifyVendorSkuPlan.writes.length} watch(es) need uploadify vendor_sku set to the stock number` +
      (uploadifyVendorSkuPlan.missingOwner > 0
        ? `; ${uploadifyVendorSkuPlan.missingOwner} new watch(es) get it after create`
        : '');
    notes.push(flags.dryRun ? `${msg} (dry run — not written)` : msg);
    console.log(msg);
  }
  if (jewelryReadOk) {
    const jewelryMsg = `${uploadifyJewelryRows.length} active lab-grown jewelry piece(s) and gold chain(s) meet the Uploadify gates`;
    notes.push(flags.dryRun ? `${jewelryMsg} (dry run — not written)` : jewelryMsg);
    console.log(jewelryMsg);
  }
  if (flags.dryRun) {
    const supplierPlan = supplierBackfillWrites(catalog, new Set());
    if (supplierPlan.writes.length > 0) {
      notes.push(`would set the admin-only supplier label on ${supplierPlan.writes.length} existing product(s) (dry run — not written); ${supplierPlan.remaining} more after that`);
    }
  }

  const health = {
    lab: fetchedKinds.has('lab') && !flags.limit, natural: fetchedKinds.has('natural') && !flags.limit,
    lgd: lgdOk, srd: srdOk,
  };
  const plan = planStoneListings(publishable, catalog, health);
  publishable.splice(0, publishable.length, ...plan.kept);
  holds.push(...plan.holds);
  const message = `Grading report continuity: ${plan.switches} supplier changes planned; ${plan.holds.length} offers held.`;
  notes.push(message);
  console.log(message);

  const desired = publishable.map((p) => ({
    handle: handleFor(p.item),
    contentHash: contentHashFor(p.item, p.priced),
  }));
  const dupes = desired.length - new Set(desired.map((d) => d.handle)).size;
  if (dupes > 0) notes.push(`${dupes} duplicate handles in feed data — last occurrence wins`);
  // Every stock ref this run saw, whether or not it survived gates and pricing.
  // Lets the diff say why something is being archived: gone from the feed, or
  // still on offer and merely unpriceable.
  const presentHandles = new Set<string>([
    ...items.map((i) => handleFor(i)),
    ...holds.filter((h) => h.stockRef !== '(unknown)').map((h) => handleForRef(h.kind, h.stockRef)),
  ]);
  const decisions: Decision[] = diffCatalog(desired, catalog, fetchedKinds, presentHandles);
  for (const d of decisions) {
    const existing = catalogByHandle.get(d.handle);
    if (!existing || d.action !== 'archive' || kindForHandle(d.handle) === 'watch') continue;
    if (!sourceHealthy(existing, health)) {
      Object.assign(d, { action: 'skip', reason: 'feed_unavailable' });
    } else if (presentHandles.has(sourceHandle(existing))) {
      presentHandles.add(d.handle);
      d.reason = 'held_in_feed';
    }
  }
  // Per-row review holds must NOT archive or overwrite an existing watch.
  // Valid rows in the same feed continue normally.
  const pricingReviewHolds = holds.filter((h) => PRICING_REVIEW_HOLD_REASONS.has(h.reason));
  const pricingReviewHandles = new Set(
    pricingReviewHolds.map((h) => handleForRef(h.kind, h.stockRef)),
  );
  skipPricingReviewArchives(decisions, pricingReviewHandles);
  const feedImageCountByHandle = new Map(publishable.map((p) => [handleFor(p.item), p.item.imageUrls.length]));
  const mediaShort = promoteShortMediaUpdates(decisions, catalog, feedImageCountByHandle);
  if (mediaShort > 0) {
    notes.push(`${mediaShort} watch(es) skipped as unchanged still hold fewer photos than the feed — re-sending galleries`);
  }
  let locationId: string | null = null;
  try {
    locationId = await shopify.primaryLocationId();
  } catch (err) {
    notes.push(
      `Inventory location lookup failed: ${err instanceof Error ? err.message : String(err)} — ` +
        'grant the app read_locations. Untracked products will keep reporting qty 0 to Uploadify.',
    );
  }
  const marketplaceQtyByHandle = new Map(
    publishable.map((p) => [handleFor(p.item), uniqueStockQtyFor(p.item, p.item.imageUrls.length > 0)]),
  );
  const shouldWriteTracked = (handle: string) => marketplaceQtyByHandle.has(handle);
  const shouldListOnUploadify = (handle: string) => (marketplaceQtyByHandle.get(handle) ?? 0) > 0;
  if (locationId) {
    const inventoryRepaired = promoteUntrackedInventoryUpdates(decisions, catalog, shouldWriteTracked);
    if (inventoryRepaired > 0) {
      notes.push(
        `${inventoryRepaired} product(s) skipped as unchanged are still untracked — writing tracked inventory (watches qty ${UNIQUE_IN_STOCK_QTY}, diamonds qty 0)`,
      );
    }
    const zeroedForUploadify = promoteUntrackNonMarketplaceInventory(
      decisions,
      catalog,
      shouldListOnUploadify,
    );
    if (zeroedForUploadify > 0) {
      notes.push(
        `${zeroedForUploadify} loose diamond(s) still tracked qty > 0 — writing qty 0 so Uploadify delists while the Online Store keeps them`,
      );
    }
    const restoredForUploadify = promoteMarketplaceQuantityUpdates(
      decisions,
      catalog,
      marketplaceQtyByHandle,
    );
    if (restoredForUploadify > 0) {
      notes.push(
        `${restoredForUploadify} watch(es) still tracked qty 0 — restoring qty ${UNIQUE_IN_STOCK_QTY} so Uploadify can list them`,
      );
    }
  } else if (!notes.some((n) => n.includes('Inventory location lookup failed'))) {
    notes.push('Unique inventory not applied: no active Shopify location. Untracked products will keep reporting qty 0 to Uploadify.');
  }
  const unavailableArchived = applyUnavailableArchives(decisions, catalog, isUnavailableProductHandle);
  if (unavailableArchived > 0) {
    notes.push(`${unavailableArchived} listing(s) archived as merchant-unavailable (Hermès Kelly PM + Mother of Pearl)`);
  }
  const confirmedNaturals = confirmedNaturalListings(publishable, catalog);
  const acceptedDrops = acceptedDiamondDrops({ natural: feeds.natural?.fetched, lab: feeds.lab?.fetched }, decisions);
  const protectedKinds = protectIncompleteDiamondFeeds(decisions, catalog, confirmedNaturals, acceptedDrops);
  for (const kind of acceptedDrops) {
    const rule = ACCEPTED_DIAMOND_FEED_DROPS[kind as keyof typeof ACCEPTED_DIAMOND_FEED_DROPS];
    const deferred = deferArchivesOverCap(decisions, kind, rule.archivesPerRun);
    const message = `Accepted one-time ${kind} drop (merchant decision 2026-12-08, until ${rule.until}): ` +
      `archiving up to ${rule.archivesPerRun} listings this run; ${deferred} deferred to later runs.`;
    notes.push(message);
    console.log(message);
  }
  const isProtected = (kind: Kind | null) =>
    (kind === 'natural' || kind === 'lab') && protectedKinds.has(kind);
  for (const [kind, message] of protectedKinds) {
    fetchedKinds.delete(kind);
    notes.push(message);
    console.error(message);
  }
  if (protectedKinds.has('natural')) {
    const updates = decisions.filter(decision => decision.action === 'update' && confirmedNaturals.has(decision.handle)).length;
    const message = `Natural snapshot recovery: ${confirmedNaturals.size} active listings matched by grading report; ${updates} confirmed updates planned.`;
    notes.push(message);
    console.log(message);
  }
  const healthyPublishable = publishable.filter(({ item }) => !isProtected(item.kind) ||
    (item.kind === 'natural' && confirmedNaturals.has(handleFor(item))));
  const summary = summarizeDecisions(decisions);
  const heldInFeed = decisions.filter((d) => d.action === 'archive' && d.reason === 'held_in_feed').length;
  console.log(
    `Diff: create ${summary.create.length}, update ${summary.update.length}, ` +
      `delete ${summary.delete.length}, archive ${summary.archive.length} ` +
      `(${heldInFeed} still in feed but held), skip ${summary.skipped}`,
  );
  if (heldInFeed > 0) {
    notes.push(
      `${heldInFeed} product(s) archived while STILL LISTED in the feed — held by a gate or pricing rule, not sold. ` +
        'See the hold reasons above for the cause.',
    );
  }

  const stoneDestinations = new Set(healthyPublishable
    .filter(({ item }) => item.kind !== 'watch' && item.imageUrls.length > 0)
    .map(({ item }) => handleFor(item)));
  if (flags.dryRun) {
    try {
      const aliases = exactStoneAliases(catalog, stoneDestinations);
      const result = await reconcileStoneRedirects(shopify, catalog, aliases, await shopify.redirectRecords(), true);
      const msg = `Dry run: ${result.plan.length} verified stone redirects in the first batch.`;
      notes.push(msg, ...result.plan.map(row => `${row.handle} → ${row.target}`));
      console.log(msg);
    } catch (err) {
      notes.push(`Exact-report redirect preview unavailable: ${String(err)}`);
    }
  }

  // 4. Execute (live only).
  const writeErrors: string[] = [];
  const mediaQuarantined: string[] = [];
  const mediaRehosted: string[] = [];
  let mediaVideosAttached = 0;
  const redirectErrors: string[] = [];
  let collectionsCreated: string[] = [];
  let publicationsByName = new Map<string, string>();
  let publishedToChannels = 0;
  let skippedDraft = 0;

  // An archived variant can still advertise availableForSale when CONTINUE is
  // set. Preview a bounded legacy repair even on dry runs; never change the
  // active zero-quantity rule or treat an incomplete supplier fetch as sold.
  let archivedAvailability = planArchivedDiamondAvailability([]);
  const newlyArchived: ArchiveTarget[] = [];
  const noteNewArchive = (handle: string, id: string) => {
    const entry = catalogByHandle.get(handle);
    if (entry?.id === id && entry.variantId) newlyArchived.push({ id, handle, variantId: entry.variantId });
    else writeErrors.push(`archive availability ${handle}: exact single variant not known; legacy scan will retry`);
  };
  if (flags.limit === null) {
    try {
      archivedAvailability = planArchivedDiamondAvailability(await shopify.fetchArchivedLooseDiamonds());
      const preview = `Archived diamond availability${flags.dryRun ? ' (dry run)' : ''}: ${archivedAvailability.correct} already unavailable; ` +
        `${archivedAvailability.eligible} eligible policy repairs, ${archivedAvailability.targets.length} planned this run; ` +
        `${archivedAvailability.exceptions.length} inventory/variant exceptions (not changed).`;
      notes.push(preview);
      console.log(preview);
    } catch (err) {
      const message = `Archived diamond availability snapshot failed: ${String(err)}`;
      notes.push(message);
      writeErrors.push(message);
    }
  }
  if (flags.dryRun && flags.limit === null) {
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(path.join(OUT_DIR, 'archived-diamond-availability-plan.json'), JSON.stringify({ dryRun: true,
      ...archivedAvailability, plannedNewArchives: decisions.filter(d=>d.action === 'archive' &&
        (kindForHandle(d.handle) === 'natural' || kindForHandle(d.handle) === 'lab')).map(d=>({ handle:d.handle, id:d.productId,
          variantId:catalogByHandle.get(d.handle)?.variantId })) }, null, 2));
  }

  if (!flags.dryRun) {
    // Assert write scopes before the first real write; fail loudly if missing.
    const scopes = await shopify.grantedScopes();
    const missingScopes = REQUIRED_WRITE_SCOPES.filter((needed) => !hasShopifyScope(scopes, needed));
    if (missingScopes.length > 0) {
      throw new Error(
        `Refusing to write: Shopify token is missing required scopes ${missingScopes.join(', ')} ` +
          `(granted: ${scopes.join(', ') || 'none'}). write_inventory + read_locations are required to set watch quantity for marketplace apps.`,
      );
    }
    console.log(`Write scopes OK (granted: ${scopes.join(', ')})`);

    // Sales channels resolve before the first write, not after it: if Online
    // Store cannot be resolved the run would create products that 404 on the
    // storefront, so the whole write phase is aborted instead.
    const wantedChannels = [...new Set([...channelsFor('watch'), ...channelsFor('diamond')])];
    const publications = await shopify.publicationIdsByName(wantedChannels);
    publicationsByName = publications.ids;
    for (const name of wantedChannels) {
      if (publicationsByName.has(name)) continue;
      // A configured channel that does not resolve is a run error: the sync
      // silently under-publishes otherwise.
      writeErrors.push(`sales channel not resolved: '${name}' is not installed on this store`);
    }
    if (!publicationsByName.has('Online Store')) {
      throw new Error(
        'Refusing to write: the Online Store publication did not resolve — ' +
          'every product would be written but left 404ing on the storefront',
      );
    }
    console.log(`Sales channels: ${[...publicationsByName.keys()].join(', ')}`);

    if (uploadifyActiveClears.length > 0) {
      console.log(
        `Removing uploadify_active from ${uploadifyActiveClears.length} product(s) that are not qualifying watches, lab-grown jewelry, or gold chains`,
      );
      const clearErrors = await shopify.deleteMetafields([
        ...uploadifyActiveClears,
        ...uploadifyVendorSkuDeletesFor(uploadifyActiveClears),
      ]);
      writeErrors.push(...clearErrors.map((e) => `uploadify_active remove: ${e}`));
      notes.push(
        `removed uploadify_active from ${uploadifyActiveClears.length} product(s) that are not qualifying watches, lab-grown jewelry, or gold chains`,
      );
    }

    const uploadifyDeletes = uploadifyMetafieldDeletesForDiamonds(catalog);
    if (uploadifyDeletes.length > 0) {
      console.log(`Deleting ${uploadifyDeletes.length} Uploadify metafield(s) on loose diamonds`);
      const metafieldErrors = await shopify.deleteMetafields(uploadifyDeletes);
      writeErrors.push(...metafieldErrors.map((e) => `uploadify metafield: ${e}`));
      notes.push(
        `deleted ${uploadifyDeletes.length} Uploadify metafield(s) on loose diamonds (watch uploadify_active is set separately)`,
      );
    }

    await shopify.ensureMetafieldDefinitions();
    collectionsCreated = await shopify.ensureCollections();

    const syncedAt = new Date().toISOString();
    const byHandle = new Map(publishable.map((p) => [handleFor(p.item), p]));

    // Media processing is asynchronous, so this always judges the *previous*
    // run's uploads — which is why it runs before this run's writes.
    try {
      const broken = await shopify.auditMedia();
      if (broken.length > 0) console.log(`Media: ${broken.length} products with no usable image — attempting rescue`);
      // Cause-level accounting: run 21 rescued 1 of 83 and the log couldn't
      // say why. Distinguish "stone left the feed" (nothing to rescue, stays
      // quarantined) from "fetch/sniff failed" (worth investigating).
      let noSource = 0;
      let rehostFailed = 0;
      // A slow supplier host must not stall the hourly cadence: 83 rescue
      // fetches × a 30s timeout each is ~40 minutes, which is what dragged
      // run 22 out. Budget the attempts; the backlog drains across runs.
      let rescueBudget = 15;
      for (const p of broken) {
        if (isProtected(kindForHandle(p.handle))) continue;
        const item = byHandle.get(p.handle)?.item;
        const source = item?.imageUrls[0];
        if (!source) noSource += 1;
        if (source && rescueBudget <= 0) continue; // leave for the next run
        if (source) rescueBudget -= 1; // every attempt counts, including successful rescues
        // Shopify refuses some supplier images over their Content-Type alone.
        // Fetching the bytes and re-uploading with a sniffed type rescues the
        // ones that are really images; the rest are genuinely missing.
        const staged = source ? await shopify.rehostImage(source) : null;
        if (source && !staged) {
          rehostFailed += 1;
        }
        if (staged) {
          await shopify.deleteMedia(p.id, p.failedMediaIds);
          const errors = await shopify.attachMedia(p.id, staged, titleFor(item!));
          if (errors.length === 0) {
            mediaRehosted.push(p.handle);
            // Bring back anything a previous run had quarantined for this.
            if (p.status !== 'ACTIVE' || p.tags.includes(MEDIA_MISSING_TAG)) {
              const unquarantineErrors = await shopify.unquarantineProduct(p.id, p.tags);
              if (unquarantineErrors.length === 0) searchStatusByHandle.set(p.handle, 'ACTIVE');
            }
            continue;
          }
          notes.push(`rehost ${p.handle}: ${errors.join('; ')}`);
        }
        if (p.status === 'ACTIVE' && !p.tags.includes(MEDIA_MISSING_TAG)) {
          const errors = await shopify.quarantineProduct(p.id, p.tags);
          if (errors.length === 0) {
            mediaQuarantined.push(p.handle);
            searchStatusByHandle.set(p.handle, 'DRAFT');
          }
        }
      }
      if (broken.length > 0) {
        console.log(
          `Media: rescued ${mediaRehosted.length} of ${broken.length} ` +
            `(attempted: ${15 - rescueBudget}, no feed source: ${noSource}, fetch/sniff failed: ${rehostFailed})`,
        );
      }
    } catch (err) {
      writeErrors.push(`media audit: ${err instanceof Error ? err.message : String(err)}`);
    }
    // productSet keys on id. An update sent without one is treated as a create
    // and rejected as a duplicate handle, so every write carries the catalogue
    // id when the handle is already known.

    const qtyOnlyReasons = new Set(['uploadify_qty_restore', 'uploadify_qty_zero']);
    const qtyOnly = decisions.filter(
      (d) =>
        d.action === 'update' &&
        qtyOnlyReasons.has(d.reason) &&
        Boolean(catalogByHandle.get(d.handle)?.inventoryItemId),
    );
    const qtyOnlyHandles = new Set(qtyOnly.map((d) => d.handle));
    const toWrite = decisions.filter(
      (d) => d.action === 'create' || (d.action === 'update' && !qtyOnlyHandles.has(d.handle)),
    );
    if (locationId && qtyOnly.length > 0) {
      console.log(`Setting inventory on ${qtyOnly.length} product(s) without rewriting listings…`);
      for (const d of qtyOnly) {
        const existing = catalogByHandle.get(d.handle);
        const desired =
          marketplaceQtyByHandle.get(d.handle) ?? (d.reason === 'uploadify_qty_zero' ? 0 : null);
        writeErrors.push(
          ...(await applyTrackedStock(
            shopify,
            locationId,
            d.handle,
            existing?.inventoryItemId ?? null,
            desired,
            existing?.inventoryQuantity ?? null,
          )),
        );
      }
    }
    const inputs = toWrite
      .map((d) => byHandle.get(d.handle))
      .filter((p): p is Publishable => Boolean(p))
      .map((p) => {
        const existing = catalogByHandle.get(handleFor(p.item));
        return buildProductSetInput(
          p.item,
          p.priced,
          syncedAt,
          existing && { id: existing.id, imageCount: existing.imageCount, variantId: existing.variantId },
          locationId ?? undefined,
        );
      });

    // Handle and status travel with the id: the channel list depends on the
    // kind (config/channels.ts), which the handle prefix carries, and a
    // product written as DRAFT is never published to anything.
    const statusByHandle = new Map(
      inputs.map((input) => [String(input.handle), String(input.status ?? 'ACTIVE')]),
    );
    // A failed write must not advertise its new supplier data as purchasable.
    for (const input of inputs) searchStatusByHandle.delete(String(input.handle));
    let createdRefs: Array<{ id: string; handle: string | null; status: string }> = [];
    if (inputs.length >= BULK_THRESHOLD) {
      console.log(`Writing ${inputs.length} products via bulk productSet…`);
      const result = await shopify.bulkProductSet(inputs);
      createdRefs = result.products.map((p) => ({
        id: p.id,
        handle: p.handle,
        status: (p.handle && statusByHandle.get(p.handle)) || 'ACTIVE',
      }));
      writeErrors.push(...result.errors);
      if (locationId) {
        const qtyByHandle = new Map(
          inputs.map((input) => [String(input.handle), uniqueStockQtyFromInput(input)]),
        );
        for (const product of result.products) {
          const handle = product.handle ?? '';
          writeErrors.push(
            ...(await applyTrackedStock(
              shopify,
              locationId,
              handle,
              product.inventoryItemId,
              qtyByHandle.get(handle) ?? null,
              product.inventoryQuantity,
            )),
          );
        }
      }
    } else if (inputs.length > 0) {
      console.log(`Writing ${inputs.length} products via direct productSet…`);
      for (const input of inputs) {
        let written = input;
        let result = await shopify.productSet(input);
        if (result.errors.some((e) => isInvalidShopifyFileUrlError(e))) {
          const quarantined = quarantineProductSetInput(input);
          console.warn(
            `${input.handle}: Shopify rejected file URL — retrying as DRAFT without photos`,
          );
          written = quarantined;
          result = await shopify.productSet(quarantined);
        }
        if (result.id) {
          createdRefs.push({
            id: result.id,
            handle: String(input.handle),
            status: String(written.status ?? 'ACTIVE'),
          });
        }
        writeErrors.push(...result.errors.map((e) => `${input.handle}: ${e}`));
        if (locationId) {
          writeErrors.push(
            ...(await applyTrackedStock(
              shopify,
              locationId,
              String(input.handle),
              result.inventoryItemId,
              uniqueStockQtyFromInput(input),
              result.inventoryQuantity,
            )),
          );
        }
      }
    }

    const writtenHandles = new Set(createdRefs.map(ref => ref.handle));
    for (const { item } of publishable) {
      if (item.kind === 'watch' || !item.sourceStockRef) continue;
      const handle = handleFor(item);
      const existing = catalogByHandle.get(handle);
      if (!existing || existing.status !== 'ACTIVE' || !statusByHandle.has(handle) || writtenHandles.has(handle)) continue;
      if (sourceHandle(existing) === handleForRef(item.kind, item.sourceStockRef)) continue;
      const failures = await shopify.archiveProduct(existing.id, 'temporarily_unavailable');
      if (!failures.length) {
        searchStatusByHandle.set(handle, 'ARCHIVED');
        noteNewArchive(handle, existing.id);
      }
      writeErrors.push(`Supplier handoff failed for ${handle}; ${failures.length ? failures.join('; ') : 'listing archived pending retry'}`);
    }

    const uploadifyOwnerByHandle = new Map(
      uploadifyActiveRows.map((row) => [row.handle, row.ownerId]),
    );
    for (const ref of createdRefs) {
      if (ref.handle && ref.id) uploadifyOwnerByHandle.set(ref.handle, ref.id);
    }
    // productSet drops metafields it is not given. The catalog read happened
    // before that write, so a Vendor SKU that already matched would be skipped
    // and stay deleted. Watches in this run's productSet are written again.
    const productSetHandles = new Set(inputs.map((input) => String(input.handle)));
    const uploadifyActiveLive = uploadifyActiveWrites(
      uploadifyActiveRows.map((row) => ({
        ...row,
        ownerId: uploadifyOwnerByHandle.get(row.handle) ?? row.ownerId,
        current: productSetHandles.has(row.handle) ? null : row.current,
      })),
    );
    if (uploadifyActiveLive.writes.length > 0) {
      console.log(`Setting uploadify_active on ${uploadifyActiveLive.writes.length} watch(es)`);
      const metafieldErrors = await shopify.setMetafields(uploadifyActiveLive.writes);
      writeErrors.push(...metafieldErrors.map((e) => `uploadify_active: ${e}`));
      notes.push(`set uploadify_active on ${uploadifyActiveLive.writes.length} watch(es)`);
    }
    if (uploadifyActiveLive.missingOwner > 0) {
      notes.push(
        `${uploadifyActiveLive.missingOwner} watch(es) qualified for uploadify_active but had no Shopify id`,
      );
    }

    const uploadifyVendorSkuLive = uploadifyVendorSkuWrites(
      uploadifyActiveRows.map((row) => ({
        handle: row.handle,
        ownerId: uploadifyOwnerByHandle.get(row.handle) ?? row.ownerId,
        desired: row.desired,
        stockRef: row.stockRef,
        current: productSetHandles.has(row.handle) ? null : row.currentVendorSku,
      })),
    );
    if (uploadifyVendorSkuLive.writes.length > 0) {
      console.log(`Setting uploadify vendor_sku on ${uploadifyVendorSkuLive.writes.length} watch(es)`);
      const metafieldErrors = await shopify.setMetafields(uploadifyVendorSkuLive.writes);
      writeErrors.push(...metafieldErrors.map((e) => `uploadify vendor_sku: ${e}`));
      notes.push(`set uploadify vendor_sku on ${uploadifyVendorSkuLive.writes.length} watch(es)`);
    }
    const supplierLive = supplierBackfillWrites(catalog, productSetHandles);
    if (supplierLive.writes.length > 0) {
      console.log(`Setting the admin-only supplier label on ${supplierLive.writes.length} existing product(s)`);
      const metafieldErrors = await shopify.setMetafields(supplierLive.writes);
      writeErrors.push(...metafieldErrors.map((e) => `supplier label: ${e}`));
      notes.push(`set the admin-only supplier label on ${supplierLive.writes.length} existing product(s); ${supplierLive.remaining} left for later runs`);
    }
    if (uploadifyVendorSkuLive.missingOwner > 0) {
      notes.push(
        `${uploadifyVendorSkuLive.missingOwner} watch(es) qualified for uploadify vendor_sku but had no Shopify id`,
      );
    }

    if (jewelryReadOk) {
      const jewelryActive = uploadifyActiveWrites(
        uploadifyJewelryRows.map((product) => ({
          handle: product.handle,
          ownerId: product.id,
          current: product.uploadifyActive,
          desired: true,
          audience: 'jewelry' as const,
        })),
      );
      if (jewelryActive.writes.length > 0) {
        console.log(`Setting uploadify_active on ${jewelryActive.writes.length} lab-grown jewelry piece(s) and gold chain(s)`);
        const metafieldErrors = await shopify.setMetafields(jewelryActive.writes);
        writeErrors.push(...metafieldErrors.map((e) => `uploadify jewelry: ${e}`));
        notes.push(`set uploadify_active on ${jewelryActive.writes.length} lab-grown jewelry piece(s) and gold chain(s)`);
      }
      const jewelrySku = uploadifyVendorSkuWrites(
        uploadifyJewelryRows.map((product) => ({
          handle: product.handle,
          ownerId: product.id,
          desired: true,
          audience: 'jewelry' as const,
          stockRef: uploadifyVendorSkuForVariants(product.variants) ?? '',
          current: product.uploadifyVendorSku,
        })),
      );
      if (jewelrySku.writes.length > 0) {
        console.log(`Setting uploadify vendor_sku on ${jewelrySku.writes.length} lab-grown jewelry piece(s) and gold chain(s)`);
        const metafieldErrors = await shopify.setMetafields(jewelrySku.writes);
        writeErrors.push(...metafieldErrors.map((e) => `uploadify jewelry vendor_sku: ${e}`));
        notes.push(`set uploadify vendor_sku on ${jewelrySku.writes.length} single-SKU jewelry piece(s)`);
      }
    }

    if (createdRefs.length > 0) {
      // Watches go to every channel in config/channels.ts; loose stones to
      // LOOSE_DIAMOND_CHANNELS. Ids resolved before the write phase.
      // Only ACTIVE products publish: a DRAFT is either quarantined media or
      // a piece the sync held back, and publishing one lists it.
      const active = createdRefs.filter((ref) => ref.status === 'ACTIVE');
      const publishable = active.filter((ref) => {
        if (!ref.handle || !isProtected(kindForHandle(ref.handle))) return true;
        // The protected refresh only updates already-published storefront rows.
        searchStatusByHandle.set(ref.handle, 'ACTIVE');
        return false;
      });
      skippedDraft = createdRefs.length - active.length;
      // Cache by channel-list identity: `channelsFor` returns the same two
      // constants every time, so this resolves each list once. A cache miss
      // only recomputes; nothing depends on the identity being stable.
      const idsCache = new Map<readonly string[], string[]>();
      const idsFor = (channels: readonly string[]): string[] => {
        const cached = idsCache.get(channels);
        if (cached) return cached;
        const ids = channels
          .map((name) => publicationsByName.get(name))
          .filter((id): id is string => Boolean(id));
        idsCache.set(channels, ids);
        return ids;
      };
      const watchCount = publishable.filter(
        (ref) => ref.handle !== null && kindForHandle(ref.handle) === 'watch',
      ).length;
      console.log(
        `Publishing ${publishable.length} products: ${watchCount} watch(es) to ` +
          `${idsFor(channelsFor('watch')).length} channels, ${publishable.length - watchCount} stone(s) to ` +
          `${idsFor(channelsFor('diamond')).length} channels` +
          (skippedDraft > 0 ? ` (${skippedDraft} not ACTIVE, skipped)` : '') +
          '…',
      );
      for (const ref of publishable) {
        const publicationIds = idsFor(channelsForHandle(ref.handle));
        if (publicationIds.length === 0) continue;
        const errors = await shopify.publishToChannels(ref.id, publicationIds);
        writeErrors.push(...errors.map((e) => `publish ${ref.handle ?? ref.id}: ${e}`));
        if (errors.length === 0) {
          publishedToChannels += 1;
          if (ref.handle) searchStatusByHandle.set(ref.handle, 'ACTIVE');
        }
      }
    }

    const toRemove = decisions.filter((d) => d.action === 'archive');

    for (const d of toRemove) {
      if (!d.productId) continue;
      if (locationId) {
        const existing = catalogByHandle.get(d.handle);
        if (existing?.inventoryItemId) {
          writeErrors.push(
            ...(await applyTrackedStock(shopify, locationId, d.handle, existing.inventoryItemId, 0, existing.inventoryQuantity ?? null)),
          );
        }
      }
      const stone = kindForHandle(d.handle);
      const errors = await shopify.archiveProduct(d.productId,
        stone === 'natural' || stone === 'lab' ? 'temporarily_unavailable' : undefined);
      writeErrors.push(...errors.map((e) => `${d.action} ${d.handle}: ${e}`));
      if (errors.length === 0) {
        searchStatusByHandle.set(d.handle, 'ARCHIVED');
        if (stone === 'natural' || stone === 'lab') noteNewArchive(d.handle, d.productId);
      }
    }
    // Newly archived stones take priority over the old backlog. The fresh
    // policy repair reads ARCHIVED again, so a returned stone is never denied.
    const archiveTargets = [...new Map([...newlyArchived, ...archivedAvailability.targets].map(t=>[t.id,t])).values()];
    await mkdir(OUT_DIR, { recursive: true });
    await writeFile(path.join(OUT_DIR, 'archived-diamond-availability-plan.json'), JSON.stringify({ dryRun: false,
      ...archivedAvailability, newlyArchived, targets: archiveTargets }, null, 2));
    try {
      const availabilityResult = await repairArchivedDiamondAvailability(shopify, archiveTargets);
      const message = `Archived diamond availability: ${availabilityResult.verified} policy repairs verified; ` +
        `${availabilityResult.alreadyCorrect} already correct, ${availabilityResult.skipped} no longer archived, ` +
        `${availabilityResult.errors.length} errors; ${Math.max(0, archivedAvailability.eligible-archivedAvailability.targets.length)} legacy repairs pending.`;
      notes.push(message, ...availabilityResult.errors);
      console.log(message);
      writeErrors.push(...availabilityResult.errors);
    } catch (err) {
      const message = `Archive availability verification failed: ${String(err)}`;
      notes.push(message);
      writeErrors.push(message);
    }
    const redirectCatalog = catalog.map(entry => ({
      ...entry, status: searchStatusByHandle.get(entry.handle) ?? entry.status,
    }));
    let redirectRecords: Awaited<ReturnType<typeof shopify.redirectRecords>> | undefined;
    try {
      redirectRecords = await shopify.redirectRecords();
      const aliases = exactStoneAliases(redirectCatalog, stoneDestinations);
      const exact = await reconcileStoneRedirects(shopify, redirectCatalog, aliases, redirectRecords, false);
      notes.push(`Exact and enriched stone redirects: ${exact.updated} repaired.`);
      redirectErrors.push(...exact.errors);
    } catch (err) {
      redirectErrors.push(`exact-report redirects: ${String(err)}`);
    }
    // A separate, bounded pass retries missing redirects for old archives too.
    // Include temporarily unavailable stones so their pages have useful alternatives.
    const redirects = await reconcileArchiveRedirects(
      shopify,
      redirectCatalog,
      fetchedKinds,
      new Set([...presentHandles].filter(handle => kindForHandle(handle) === 'watch' || handle.startsWith('lg-color-'))),
      isUnavailableProductHandle,
      500,
      redirectRecords ? new Set(redirectRecords.keys()) : undefined,
    );
    redirectErrors.push(...redirects.errors);
    notes.push(`Archive redirects: ${redirects.ensured} ensured; ${redirects.pending} pending (retried next run).`);
    notes.push(...redirectErrors);
    for (const error of redirectErrors) console.error(error);

    // Tag watches held for pricing review; leave their existing price alone.
    let reviewTagged = 0;
    for (const h of pricingReviewHolds.filter((hold) => hold.reason === 'watch_no_cost')) {
      const existing = catalogByHandle.get(handleForRef(h.kind, h.stockRef));
      if (!existing) continue;
      if (existing.tags.includes(PRICING_REVIEW_TAG)) continue;
      const errors = await shopify.setProductTags(existing.id, [...existing.tags, PRICING_REVIEW_TAG]);
      if (errors.length === 0) reviewTagged += 1;
      else writeErrors.push(...errors.map((e) => `pricing-review tag ${existing.handle}: ${e}`));
    }
    if (reviewTagged > 0) {
      console.log(`Tagged ${reviewTagged} watch(es) with ${PRICING_REVIEW_TAG}`);
      notes.push(`pricing-review tagged: ${reviewTagged}`);
    }

    // 4b. Attach feed videos as real Shopify media (watches only).
    //
    // Images attach from a supplier URL inside productSet; video cannot —
    // Shopify takes VIDEO media only from a staged upload — which is why every
    // watch had zero videos. Each attach is a full download + re-upload, so
    // this is budgeted like the image rescue and the backlog drains across
    // runs. Stones are excluded on purpose: their "video" is a 360° viewer
    // served per stone, and re-hosting 24k of them hourly is not affordable —
    // those stay embedded from lmny_feed.video_url(s) by the PDP.
    //
    // Like the media audit, this works off the catalog read taken before this
    // run's writes, so a watch created in this run gets its video next run.
    // Attach every remaining URL when the product is short of the feed's list
    // (not just the first one) — previously videoCount === 0 stopped after a
    // single successful attach while ImageLink2/VideoLink2 sat unused.
    let videoBudget = VIDEO_ATTACH_BUDGET;
    let videosAttached = 0;
    let videoFailures = 0;
    const videoCandidates = publishable
      .map((p) => ({ item: p.item, existing: catalogByHandle.get(handleFor(p.item)) }))
      .filter((c) => c.item.kind === 'watch' && c.item.videoUrls.length > 0)
      .filter((c) => c.existing !== undefined && c.existing.videoCount < c.item.videoUrls.length);
    // Rotate the window each hour. A video URL that can never be fetched stays
    // a candidate forever, and a fixed order would let a handful of dead ones
    // eat the whole budget every run while the rest never get a turn.
    const offset = videoCandidates.length > 0 ? (new Date().getUTCHours() * VIDEO_ATTACH_BUDGET) % videoCandidates.length : 0;
    for (let n = 0; n < videoCandidates.length; n++) {
      if (videoBudget <= 0) break;
      const { item, existing } = videoCandidates[(offset + n) % videoCandidates.length]!;
      if (!existing || item.kind !== 'watch') continue;
      // Assume prior attaches followed feed order; only upload the deficit.
      const pending = item.videoUrls.slice(existing.videoCount);
      for (const url of pending) {
        if (videoBudget <= 0) break;
        videoBudget -= 1;
        try {
          const staged = await shopify.rehostVideo(url);
          if (!staged) {
            videoFailures += 1;
            continue;
          }
          const errors = await shopify.attachMedia(existing.id, staged, titleFor(item), 'VIDEO');
          if (errors.length > 0) {
            videoFailures += 1;
            notes.push(`video ${item.stockRef}: ${errors.join('; ')}`);
            continue;
          }
          videosAttached += 1;
        } catch (err) {
          // Never fail the sync over media — the product itself is written.
          videoFailures += 1;
          notes.push(`video ${item.stockRef}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    if (videosAttached > 0 || videoFailures > 0) {
      mediaVideosAttached = videosAttached;
      console.log(
        `Media: attached ${videosAttached} watch video(s), ${videoFailures} failed` +
          (videoBudget <= 0 ? ` — budget of ${VIDEO_ATTACH_BUDGET} spent, remainder drains next run` : ''),
      );
    }
  }

  // 4c. Optional Supabase dual-write. Shopify remains the live storefront
  //     source until stones is populated and the App Proxy filter ships.
  //     Gated on SUPABASE_URL + SUPABASE_SERVICE_KEY; no-op when unset.
  const sb = supabaseConfigured();
  if (!flags.dryRun && sb) {
    try {
      const syncedAt = new Date().toISOString();
      const searchPublishable = healthyPublishable.filter(({ item }) =>
        !isProtected(item.kind) || searchStatusByHandle.get(handleFor(item)) === 'ACTIVE');
      const hashByRef = new Map(
        searchPublishable.map((p) => [p.item.stockRef, contentHashFor(p.item, p.priced)]),
      );
      const { upserted } = await dualWriteStones(searchPublishable, hashByRef, syncedAt, { ...sb, shopifyStatusByHandle: searchStatusByHandle });
      notes.push(`supabase stones upserted: ${upserted}`);
      console.log(`Supabase: upserted ${upserted} stones`);
      if (!flags.limit && (fetchedKinds.has('natural') || fetchedKinds.has('lab'))) {
        const live = new Set(
          healthyPublishable.filter((p) => p.item.kind !== 'watch').map((p) => p.item.stockRef),
        );
        const gone = await markMissingStonesUnavailable(live, {
          ...sb,
          // Keep search availability aligned with Shopify's feed protection.
          keepStockRef: (ref, kind) =>
            !fetchedKinds.has(kind) ||
            !sourceHealthy(catalogByHandle.get(handleForRef(kind, ref)) ?? { handle: handleForRef(kind, ref) }, health),
        });
        if (gone > 0) {
          notes.push(`supabase stones marked unavailable: ${gone}`);
          console.log(`Supabase: marked ${gone} stones unavailable`);
        }
      }
    } catch (err) {
      // Dual-write must never fail the Shopify sync — the products are still
      // the live copy. Surface the error in the report.
      const msg = `supabase dual-write: ${err instanceof Error ? err.message : String(err)}`;
      writeErrors.push(msg);
      console.error(msg);
    }
  } else if (!sb) {
    notes.push('supabase dual-write skipped (SUPABASE_URL / SERVICE_KEY unset) — Shopify is still the only stone store');
  }

  // Loose diamonds missing a configured channel (unchanged listings and the
  // colored syncs' stones): publish up to CHANNEL_CATCH_UP_PER_RUN per run.
  // ACTIVE only, after this run's archives, so sold stones are not listed.
  if (flags.limit === null) {
    const catchUp = await catchUpLooseDiamondChannels(shopify, { dryRun: flags.dryRun });
    writeErrors.push(...catchUp.errors);
    console.log(catchUp.note);
    notes.push(catchUp.note);
  }

  // Google pilot fields. Since loose diamonds are on Google & YouTube for good
  // (config/channels.ts), it never unpublishes. It never writes prices.
  notes.push(await reconcileGoogleLoose(shopify, publishable, catalog, {
    dryRun: flags.dryRun,
    supplierHealthy: fetchedKinds.has('lab') && flags.limit === null,
    outDir: OUT_DIR,
    keepPublished: channelsFor('diamond').includes('Google & YouTube'),
  }));

  // 5. Report — run summary plus JSON artifact as the audit trail.
  const report: SyncReport = {
    dryRun: flags.dryRun,
    startedAt,
    finishedAt: new Date().toISOString(),
    enabledFeeds: [...enabledFeeds],
    feeds,
    holdHistogram: holdHistogram(holds),
    naturalMargins: naturalMarginStats(publishable, holds),
    labPricing: (() => {
      const stats = labPricingStats(publishable, holds);
      // Fill sample titles properly (report helper only has carat stub).
      stats.sample = publishable
        .filter((p) => p.item.kind === 'lab')
        .slice(0, 8)
        .map((p) => ({
          stockRef: p.item.stockRef,
          title: titleFor(p.item),
          carat: p.item.kind === 'lab' ? p.item.carat : 0,
          pricePerCaratUsd: p.item.kind === 'lab' ? (p.item.pricePerCaratUsd ?? null) : null,
          costUsd: p.item.costUsd,
          retailUsd: p.priced.retailUsd,
          marginPct: p.priced.marginPct,
        }));
      return stats;
    })(),
    sampleNaturals: publishable
      .filter((p) => p.item.kind === 'natural')
      .slice(0, 5)
      .map((p) => ({
        stockRef: p.item.stockRef,
        title: titleFor(p.item),
        costUsd: p.item.costUsd,
        retailUsd: p.priced.retailUsd,
        marginPct: p.priced.marginPct,
      })),
    publishing: {
      published: publishedToChannels,
      skippedDraft,
      channels: [...publicationsByName.keys()],
    },
    watchPricing: { lines: watchLines },
    watchGalleries,
    decisions: summary,
    writeErrors,
    mediaQuarantined,
    mediaVideosAttached,
    collectionsCreated,
    notes,
  };

  await mkdir(OUT_DIR, { recursive: true });
  await writeFile(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  await writeFile(path.join(OUT_DIR, 'report.md'), renderMarkdown(report));

  // Same shape as the earlier watch backfill's needs_review.csv — one row per
  // watch that must not auto-publish a new price.
  if (pricingReviewHolds.length > 0) {
    const header = 'stock_ref,reason,detail,title,cost_usd\n';
    const lines = pricingReviewHolds.map((h) => {
      const line = watchLines.find((w) => w.stockRef === h.stockRef);
      const cells = [
        h.stockRef,
        h.reason,
        h.detail ?? '',
        line?.title ?? '',
        line?.costUsd ?? '',
      ].map((c) => csvEscape(String(c)));
      return cells.join(',');
    });
    await writeFile(path.join(OUT_DIR, 'needs_review.csv'), header + lines.join('\n') + '\n');
    console.log(`Wrote ${pricingReviewHolds.length} pricing-review row(s) to ${path.join(OUT_DIR, 'needs_review.csv')}`);
  }

  console.log(renderMarkdown(report));

  // Finish inventory safety work and publish the report before failing on
  // navigation errors. Never silently mark a missing redirect as successful.
  if (redirectErrors.length > 0 || protectedKinds.size > 0) process.exitCode = 1;

  // A "successful" live run that fetched nothing looks like a deploy from the
  // Actions UI but leaves the storefront unchanged — that is exactly what
  // confused the Aug 7 reprice. Fail closed when every enabled feed came back
  // empty (rate-limit / outage), so the run is red until data actually moves.
  const enabledList = FEED_FETCH_ORDER.filter((k) => enabledFeeds.has(k));
  const anyFetched = enabledList.some((k) => feeds[k].fetched > 0);
  if (!anyFetched && enabledList.length > 0) {
    console.error(
      'No enabled feed returned rows — likely Belgium Dia rate-limit or cache miss. ' +
        'Shopify was not updated. Re-run in 15+ minutes, or set BELGIUMDIA_API_URL to the feed-cache Worker.',
    );
    process.exitCode = 1;
  }

  // Isolated per-record rejections (a malformed feed field) shouldn't fail an
  // otherwise-good run of thousands of products — they're reported either way.
  // Fail only when the failure rate suggests something systemic.
  if (writeErrors.length > 0) {
    const attempted =
      summary.create.length +
      summary.update.length +
      summary.delete.length +
      summary.archive.length;
    const failureRate = attempted > 0 ? writeErrors.length / attempted : 1;
    console.error(`${writeErrors.length} write error(s) across ${attempted} attempted — see report`);
    if (writeErrorsAreSystemic(writeErrors.length, attempted, WRITE_ERROR_FAIL_RATE)) {
      console.error(`Failure rate ${(failureRate * 100).toFixed(1)}% exceeds ${(WRITE_ERROR_FAIL_RATE * 100).toFixed(0)}% — failing the run`);
      process.exitCode = 1;
    } else {
      console.error('Below the failure threshold — run reported as successful with errors logged');
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

function hasShopifyScope(granted: string[], needed: string): boolean {
  if (granted.includes(needed)) return true;
  if (needed.startsWith('read_')) return granted.includes(`write_${needed.slice(5)}`);
  return false;
}

function uniqueStockQtyFromInput(input: Record<string, unknown>): number | null {
  const variants = input.variants as Array<{ inventoryQuantities?: Array<{ quantity?: number }> }> | undefined;
  const qty = variants?.[0]?.inventoryQuantities?.[0]?.quantity;
  return typeof qty === 'number' ? qty : null;
}

async function applyTrackedStock(
  shopify: ShopifyClient,
  locationId: string,
  handle: string,
  inventoryItemId: string | null,
  desiredQty: number | null,
  currentQty: number | null,
): Promise<string[]> {
  if (!inventoryItemId || desiredQty == null) return [];
  // Already at the target on-hand (including diamonds at 0). A previous
  // activate-with-available call on stocked items failed 21k writes; skip
  // those no-ops and only move quantity when it actually differs.
  if (currentQty === desiredQty) return [];
  const errors = await shopify.stockInventoryItem(inventoryItemId, locationId, desiredQty);
  return errors.map((e) => `inventory ${handle}: ${e}`);
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}
