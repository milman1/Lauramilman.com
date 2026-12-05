import { handleFor } from './product.js';
import type { Hold, Publishable, StoneItem } from './types.js';

/**
 * One listing per grading report, within one kind. Belgium Dia and LGD can
 * offer the same lab-grown stone; Belgium Dia and SRD can offer the same
 * natural. The merchant lists the cheaper retail price (decision 2026-11-30).
 * Lab suppliers share one chart, so the lower lab retail is the lower cost.
 * SRD naturals use `SRD_STONE_TIERS` and Belgium Dia naturals use `STONE_TIERS`,
 * so a lower SRD cost can still be the higher ticket. A natural and a
 * lab-grown stone are never treated as the same listing.
 *
 * To stop a stone flipping between suppliers (each flip moves it to a new
 * URL) over small price moves, the one already live stays unless the other
 * is at least SWITCH_MARGIN cheaper.
 */
export const SWITCH_MARGIN = 0.02;
export const DUPLICATE_HOLD = 'listed_from_other_supplier';

export function certKey(item: Pick<StoneItem, 'certNumber' | 'lab'>): string | null {
  const raw = (item.certNumber ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^LG/, '');
  return /^\d{6,}$/.test(raw) ? `${item.lab}:${raw}` : null;
}

export function dedupeByCert(
  publishable: Publishable[],
  liveHandles: Set<string>,
  margin = SWITCH_MARGIN,
): { kept: Publishable[]; holds: Hold[] } {
  const groups = new Map<string, Publishable[]>();
  for (const p of publishable) {
    if (p.item.kind === 'watch') continue;
    const key = certKey(p.item);
    if (!key) continue;
    const groupKey = `${p.item.kind}:${key}`;
    groups.set(groupKey, [...(groups.get(groupKey) ?? []), p]);
  }
  const drop = new Set<Publishable>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const byPrice = [...group].sort((a, b) => a.priced.retailUsd - b.priced.retailUsd || a.item.costUsd - b.item.costUsd);
    let winner = byPrice[0]!;
    const incumbent = group.find((p) => liveHandles.has(handleFor(p.item)));
    if (incumbent && incumbent !== winner && winner.priced.retailUsd > incumbent.priced.retailUsd * (1 - margin)) {
      winner = incumbent;
    }
    for (const p of group) if (p !== winner) drop.add(p);
  }
  return {
    kept: publishable.filter((p) => !drop.has(p)),
    holds: [...drop].map((p) => ({ kind: p.item.kind, stockRef: p.item.stockRef, reason: DUPLICATE_HOLD })),
  };
}
