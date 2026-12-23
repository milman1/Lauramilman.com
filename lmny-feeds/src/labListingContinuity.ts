import { certKey, DUPLICATE_HOLD } from './certDedup.js';
import { isSrdHandle } from './feeds/srd.js';
import { isSeparatelyOwnedHandle } from './stockV7Ownership.js';
import { isLgdHandle } from './feeds/lgd.js';
import { handleFor, handleForRef, MEDIA_MISSING_TAG } from './product.js';
import type { CatalogEntry, Hold, Publishable, StoneItem } from './types.js';

type Specs = { shape?: string | null; carat?: string | number | null; color?: string | null; clarity?: string | null };
type StoneOffer = Publishable & { item: StoneItem };

type Origin = StoneItem['kind'];
export type FeedHealth = { lab: boolean; natural: boolean; lgd: boolean; srd: boolean };

function origin(handle: string): Origin | null {
  if (isSeparatelyOwnedHandle(handle)) return null; // Separate owner; never reuse its URL for another source.
  if (handle.startsWith('nd-')) return 'natural';
  return handle.startsWith('lg-') && !handle.startsWith('lg-color-') ? 'lab' : null;
}

function reportKey(kind: Origin | null, lab?: string | null, cert?: string | null): string | null {
  const key = kind && lab?.trim() && certKey({ lab: lab.trim().toUpperCase(), certNumber: cert ?? undefined });
  return key ? kind + ':' + key : null;
}

function listingKey(entry: CatalogEntry): string | null {
  return reportKey(origin(entry.handle), entry.gradingLab, entry.certNumber);
}

export function stoneSpecsMatch(a: Specs, b: Specs): boolean {
  const grade = (value?: string | null) => (value ?? '').trim().toUpperCase();
  return Number(a.carat) > 0 && Number(a.carat) === Number(b.carat) &&
    (['shape', 'color', 'clarity'] as const).every(key => grade(a[key]) !== '' && grade(a[key]) === grade(b[key]));
}

export function sourceHandle(entry: Pick<CatalogEntry, 'handle' | 'sourceStockRef'>): string {
  const kind = origin(entry.handle);
  return kind && entry.sourceStockRef ? handleForRef(kind, entry.sourceStockRef) : entry.handle;
}

export function sourceHealthy(entry: Pick<CatalogEntry, 'handle' | 'sourceStockRef'>, health: FeedHealth): boolean {
  const handle = sourceHandle(entry);
  if (isSeparatelyOwnedHandle(handle)) return false;
  if (isLgdHandle(handle)) return health.lgd;
  if (isSrdHandle(handle)) return health.srd;
  const kind = origin(handle);
  return kind ? health[kind] : true;
}

/** Keep the current eligible source. A new source must independently match
 * the grading report and all four public grades. Prices were computed with
 * the real source before the public SKU is substituted. */
export function planStoneListings(
  publishable: Publishable[], catalog: CatalogEntry[], health: FeedHealth,
): { kept: Publishable[]; holds: Hold[]; switches: number } {
  const kept: Publishable[] = [];
  const holds: Hold[] = [];
  const offers = new Map<string, StoneOffer[]>();
  const listings = new Map<string, CatalogEntry[]>();
  let switches = 0;

  const known = new Map(catalog.map(entry => [entry.handle, listingKey(entry)]));
  for (const row of publishable) {
    if (row.item.kind !== 'watch') {
      const priorKey = known.get(handleFor(row.item));
      if (priorKey && priorKey !== reportKey(row.item.kind, row.item.lab, row.item.certNumber)) {
        holds.push({ kind: row.item.kind, stockRef: row.item.stockRef, reason: 'report_changed_at_existing_url' });
        continue;
      }
    }
    const key = row.item.kind !== 'watch' && reportKey(row.item.kind, row.item.lab, row.item.certNumber);
    if (!key || row.item.kind === 'watch') {
      kept.push(row);
      continue;
    }
    const group = offers.get(key) ?? [];
    group.push({ item: row.item, priced: row.priced });
    offers.set(key, group);
  }
  for (const entry of catalog) {
    const key = listingKey(entry);
    if (!key) continue;
    const group = listings.get(key) ?? [];
    group.push(entry);
    listings.set(key, group);
  }

  for (const [key, group] of offers) {
    const candidates = listings.get(key) ?? [];
    const active = candidates.filter(entry => entry.status === 'ACTIVE');
    const prior = active.length ? active : candidates.filter(entry => entry.status === 'ARCHIVED');
    // Retain an already established listing after a sell-out and later return.
    const canonical = [...prior].sort((a, b) =>
      Number(Boolean(b.sourceStockRef)) - Number(Boolean(a.sourceStockRef)) ||
      a.id.localeCompare(b.id, 'en', { numeric: true }))[0];
    const ranked = [...group].sort((a, b) =>
      a.priced.retailUsd - b.priced.retailUsd || a.item.costUsd - b.item.costUsd);
    const current = canonical && group.find(row => handleFor(row.item) === sourceHandle(canonical));
    let winner = current ?? ranked[0]!;
    let selected: Publishable | undefined = winner;

    if (canonical?.sourceStockRef && current && (!canonical.variantSku || !canonical.variantId ||
        handleForRef(current.item.kind, canonical.variantSku) !== canonical.handle)) {
      selected = undefined;
    }
    if (canonical && !current) {
      const canSwitch = sourceHealthy(canonical, health) &&
        canonical.variantId && canonical.variantSku && !canonical.tags.includes(MEDIA_MISSING_TAG) &&
        handleForRef(winner.item.kind, canonical.variantSku) === canonical.handle;
      const backup = canSwitch && ranked.find(row => row.item.imageUrls.length > 0 && stoneSpecsMatch(canonical, row.item));
      selected = backup || undefined;
      if (backup) {
        winner = backup;
        switches++;
      }
    }
    if (selected && canonical?.variantSku && (canonical.sourceStockRef || !current)) {
      selected = { priced: selected.priced, item: {
        ...winner.item,
        stockRef: canonical.variantSku,
        sourceStockRef: winner.item.stockRef,
      } };
    }
    if (selected) kept.push(selected);
    for (const row of group) {
      if (selected && row === winner) continue;
      holds.push({
        kind: row.item.kind, stockRef: row.item.stockRef,
        reason: selected ? DUPLICATE_HOLD : 'stone_continuity_unverified',
      });
    }
  }
  return { kept, holds, switches };
}

/** Existing archived aliases of the same verified report. */
export function exactStoneAliases(catalog: CatalogEntry[], eligible: ReadonlySet<string>): Map<string, CatalogEntry> {
  const targets = new Map<string, CatalogEntry>();
  const ambiguous = new Set<string>();
  for (const entry of catalog) {
    if (entry.status !== 'ACTIVE' || !eligible.has(entry.handle)) continue;
    const key = listingKey(entry);
    if (!key) continue;
    if (targets.has(key)) ambiguous.add(key);
    targets.set(key, entry);
  }
  const aliases = new Map<string, CatalogEntry>();
  for (const entry of catalog) {
    if (entry.status !== 'ARCHIVED') continue;
    const key = listingKey(entry);
    if (!key || ambiguous.has(key)) continue;
    const target = targets.get(key);
    if (target && target.handle !== entry.handle && stoneSpecsMatch(entry, target)) {
      aliases.set(entry.handle, target);
    }
  }
  return aliases;
}
