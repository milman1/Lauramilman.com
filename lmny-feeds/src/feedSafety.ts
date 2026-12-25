import { kindForHandle } from './diff.js';
import { certKey } from './certDedup.js';
import { DUPLICATE_CONFLICT_HOLD } from './normalize.js';
import { handleFor, handleForRef } from './product.js';
import type { CatalogEntry, Decision, Hold, Publishable } from './types.js';
import { ACCEPTED_DIAMOND_FEED_DROPS } from '../config/pricing.js';
import { isSrdHandle } from './feeds/srd.js';
import { sourceHandle } from './labListingContinuity.js';

/** Listings guarded together. `natural` is every natural not wholly SRD's. */
const GUARD_GROUPS = ['natural', 'srd', 'lab'] as const;
export type GuardGroup = (typeof GUARD_GROUPS)[number];
type DiamondKind = 'natural' | 'lab';
type GuardedListing = Pick<CatalogEntry, 'handle'> & Partial<Pick<CatalogEntry, 'sourceStockRef'>>;

/** SRD has its own feed, so a Belgium Dia problem must not hold its listings.
 * A listing that carries one supplier's handle and the other's stone stays with
 * the Belgium Dia group: neither feed alone can prove that it sold.
 */
export function guardGroupFor(listing: GuardedListing): GuardGroup | null {
  const kind = kindForHandle(listing.handle);
  if (kind === 'lab') return 'lab';
  if (kind !== 'natural') return null;
  const source = sourceHandle({ handle: listing.handle, sourceStockRef: listing.sourceStockRef ?? null });
  return isSrdHandle(listing.handle) && isSrdHandle(source) ? 'srd' : 'natural';
}

/**
 * Merchant decision 2026-12-23: Belgium Dia's natural feed stopped sending the
 * XX partner stones (2,848 live) around 2026-12-20. Keep those listings up and
 * let the rest of the natural feed sync normally. The rule ends by itself: once
 * the feed holds any XX stone again, XX listings follow the feed like the rest.
 */
const PARTNER_HANDLE = 'nd-xx';
const isPartnerStone = (listing: GuardedListing) =>
  sourceHandle({ handle: listing.handle, sourceStockRef: listing.sourceStockRef ?? null }).startsWith(PARTNER_HANDLE);

/** Leaves listings alone when the supplier's own copies of the stone disagree.
 * Returns the source handles, which also key the search rows. */
export function keepConflictingStones(
  decisions: Decision[], catalog: GuardedListing[], holds: Hold[],
): Set<string> {
  const conflicts = new Set(holds.filter(h => h.reason === DUPLICATE_CONFLICT_HOLD).map(h => handleForRef(h.kind, h.stockRef)));
  const listings = new Map(catalog.map(p => [p.handle, p]));
  for (const decision of decisions) {
    const listing = listings.get(decision.handle);
    if (decision.action !== 'archive' || !listing) continue;
    if (!conflicts.has(sourceHandle({ handle: listing.handle, sourceStockRef: listing.sourceStockRef ?? null }))) continue;
    decision.action = 'skip';
    decision.reason = DUPLICATE_CONFLICT_HOLD;
  }
  return conflicts;
}

/** Turns the removal of missing XX listings into a skip. Returns the kept handles. */
export function keepMissingPartnerStones(
  decisions: Decision[], catalog: GuardedListing[], presentHandles: ReadonlySet<string>,
): Set<string> {
  const kept = new Set<string>();
  if ([...presentHandles].some(handle => handle.startsWith(PARTNER_HANDLE))) return kept;
  const listings = new Map(catalog.map(p => [p.handle, p]));
  for (const decision of decisions) {
    const listing = listings.get(decision.handle);
    if (decision.action !== 'archive' || !listing || !isPartnerStone(listing)) continue;
    decision.action = 'skip';
    decision.reason = 'partner_stone_kept';
    kept.add(decision.handle);
  }
  return kept;
}

/** A short snapshot can confirm a row that it actually contains. Require the
 * existing active listing's handle, grading lab and report to match before
 * refreshing it. Do not infer removals or publish new listings from this data.
 */
export function confirmedNaturalListings(publishable: Publishable[], catalog: CatalogEntry[]): Set<string> {
  const active = new Map(catalog.filter(product => product.status === 'ACTIVE' && product.onlineStoreUrl &&
    product.imageCount > 0 && product.gradingLab && product.certNumber)
    .map(product => [product.handle, product]));
  const confirmed = new Set<string>();
  for (const { item } of publishable) {
    if (item.kind !== 'natural') continue;
    const handle = handleFor(item);
    const product = active.get(handle);
    if (!product || product.gradingLab?.toUpperCase() !== item.lab ||
        !item.imageUrls.length || item.imageUrls.length > product.imageCount) continue;
    const certificate = certKey(item);
    if (certificate && certificate === certKey({ lab: item.lab, certNumber: product.certNumber ?? undefined })) {
      confirmed.add(handle);
    }
  }
  return confirmed;
}

/** Protect a whole guard group when its feed's response suggests a mass removal.
 * Certificate deduplication can change which supplier's listing is kept.
 */
export function protectIncompleteDiamondFeeds(
  decisions: Decision[],
  catalog: (GuardedListing & Partial<Pick<CatalogEntry, 'status'>>)[],
  confirmedNaturals: ReadonlySet<string> = new Set(),
  accepted: ReadonlySet<DiamondKind> = new Set(),
  /** Listings kept on purpose: they must not dilute the 20% share either. */
  kept: ReadonlySet<string> = new Set(),
): Map<GuardGroup, string> {
  const protectedKinds = new Map<GuardGroup, string>();
  const listings = new Map(catalog.map(p => [p.handle, p]));
  const groupOf = (handle: string) => guardGroupFor(listings.get(handle) ?? { handle });
  for (const kind of GUARD_GROUPS) {
    // Retained archives must not dilute the guard as the historical catalog grows.
    const existing = new Set(catalog.filter(p => guardGroupFor(p) === kind && p.status !== 'ARCHIVED' && !kept.has(p.handle)).map(p => p.handle)).size;
    const removals = new Set(decisions.filter(d => groupOf(d.handle) === kind &&
      (d.action === 'delete' || d.action === 'archive')).map(d => d.handle)).size;
    if (kind !== 'srd' && accepted.has(kind)) continue;
    if (removals >= 20 && removals / existing > 0.2) {
      protectedKinds.set(kind, `Protected ${kind === 'srd' ? 'SRD natural' : kind} diamonds: feed would remove ${removals}/${existing} listings (>20%). Check feed completeness.`);
    }
  }
  for (const decision of decisions) {
    const kind = groupOf(decision.handle);
    if (kind && protectedKinds.has(kind)) {
      if (kind !== 'lab' && decision.action === 'update' && confirmedNaturals.has(decision.handle)) continue;
      decision.action = 'skip';
      decision.reason = 'incomplete_feed';
    }
  }
  return protectedKinds;
}

/** Kinds whose one-time drop the merchant accepted for this run (see config). */
export function acceptedDiamondDrops(
  fetchedRows: Partial<Record<DiamondKind, number>>,
  decisions: Decision[],
  now = new Date(),
): Set<DiamondKind> {
  const accepted = new Set<DiamondKind>();
  for (const [kind, rule] of Object.entries(ACCEPTED_DIAMOND_FEED_DROPS) as
    [DiamondKind, { minRows: number; maxRemovals: number; until: string }][]) {
    const removals = new Set(decisions.filter(d => kindForHandle(d.handle) === kind &&
      (d.action === 'delete' || d.action === 'archive')).map(d => d.handle)).size;
    if ((fetchedRows[kind] ?? 0) >= rule.minRows && removals <= rule.maxRemovals && now < new Date(rule.until)) {
      accepted.add(kind);
    }
  }
  return accepted;
}

/** Archive at most `cap` listings of one kind this run; defer the rest to later runs. */
export function deferArchivesOverCap(decisions: Decision[], kind: DiamondKind, cap: number): number {
  let kept = 0;
  let deferred = 0;
  for (const decision of decisions) {
    if (kindForHandle(decision.handle) !== kind || decision.action !== 'archive') continue;
    if (kept < cap) { kept += 1; continue; }
    decision.action = 'skip';
    decision.reason = 'archive_deferred';
    deferred += 1;
  }
  return deferred;
}
