import { certKey, DUPLICATE_HOLD } from './certDedup.js';
import { isLgdHandle } from './feeds/lgd.js';
import { handleFor, handleForRef, MEDIA_MISSING_TAG } from './product.js';
import type { CatalogEntry, Hold, Publishable, StoneItem } from './types.js';

type Specs = { shape?: string | null; carat?: string | number | null; color?: string | null; clarity?: string | null };
type LabOffer = Publishable & { item: StoneItem };

export function labReportKey(entry: CatalogEntry): string | null {
  return entry.handle.startsWith('lg-') && !entry.handle.startsWith('lg-color-') && entry.gradingLab
    ? certKey({ lab: entry.gradingLab.trim().toUpperCase(), certNumber: entry.certNumber ?? undefined })
    : null;
}

export function labSpecsMatch(a: Specs, b: Specs): boolean {
  const grade = (value?: string | null) => (value ?? '').trim().toUpperCase();
  return Number(a.carat) > 0 && Number(a.carat) === Number(b.carat) &&
    (['shape', 'color', 'clarity'] as const).every(key => grade(a[key]) !== '' && grade(a[key]) === grade(b[key]));
}

export function labSourceHandle(entry: CatalogEntry): string {
  return entry.sourceStockRef ? handleForRef('lab', entry.sourceStockRef) : entry.handle;
}

export function labSourceHealthy(entry: CatalogEntry, belgiumOk: boolean, lgdOk: boolean): boolean {
  return isLgdHandle(labSourceHandle(entry)) ? lgdOk : belgiumOk;
}

export function labStockSourceHealthy(
  ref: string, catalog: ReadonlyMap<string, CatalogEntry>, belgiumOk: boolean, lgdOk: boolean,
): boolean {
  const handle = handleForRef('lab', ref);
  const entry = catalog.get(handle);
  return entry ? labSourceHealthy(entry, belgiumOk, lgdOk) : (isLgdHandle(handle) ? lgdOk : belgiumOk);
}

/** Retain the eligible source and public SKU of the existing listing. */
export function planLabListings(
  publishable: Publishable[], catalog: CatalogEntry[], belgiumOk: boolean, lgdOk: boolean,
): { kept: Publishable[]; holds: Hold[]; switches: number } {
  const kept: Publishable[] = [];
  const holds: Hold[] = [];
  const offers = new Map<string, LabOffer[]>();
  const listings = new Map<string, CatalogEntry[]>();
  let switches = 0;

  for (const row of publishable) {
    const key = row.item.kind === 'lab' && certKey({ ...row.item, lab: row.item.lab.trim().toUpperCase() });
    if (!key || row.item.kind !== 'lab') {
      kept.push(row);
      continue;
    }
    const group = offers.get(key) ?? [];
    group.push({ item: row.item, priced: row.priced });
    offers.set(key, group);
  }
  for (const entry of catalog) {
    const key = labReportKey(entry);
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
    const current = canonical && group.find(row => handleFor(row.item) === labSourceHandle(canonical));
    let winner = current ?? ranked[0]!;
    let selected: Publishable | undefined = winner;

    if (canonical && !current) {
      const canSwitch = labSourceHealthy(canonical, belgiumOk, lgdOk) &&
        canonical.variantId && canonical.variantSku && !canonical.tags.includes(MEDIA_MISSING_TAG) &&
        handleForRef('lab', canonical.variantSku) === canonical.handle;
      const backup = canSwitch && ranked.find(row => row.item.imageUrls.length > 0 && labSpecsMatch(canonical, row.item));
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
        kind: 'lab', stockRef: row.item.stockRef,
        reason: selected ? DUPLICATE_HOLD : 'lab_continuity_unverified',
      });
    }
  }
  return { kept, holds, switches };
}

/** Existing archived aliases of the same verified report. */
export function exactLabAliases(catalog: CatalogEntry[], eligible: ReadonlySet<string>): Map<string, CatalogEntry> {
  const targets = new Map<string, CatalogEntry>();
  const ambiguous = new Set<string>();
  for (const entry of catalog) {
    if (entry.status !== 'ACTIVE' || !eligible.has(entry.handle)) continue;
    const key = labReportKey(entry);
    if (!key) continue;
    if (targets.has(key)) ambiguous.add(key);
    targets.set(key, entry);
  }
  const aliases = new Map<string, CatalogEntry>();
  for (const entry of catalog) {
    if (entry.status !== 'ARCHIVED') continue;
    const key = labReportKey(entry);
    if (!key || ambiguous.has(key)) continue;
    const target = targets.get(key);
    if (target && target.handle !== entry.handle && labSpecsMatch(entry, target)) {
      aliases.set(entry.handle, target);
    }
  }
  return aliases;
}
