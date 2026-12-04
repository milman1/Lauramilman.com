import { kindForHandle } from './diff.js';
import type { CatalogEntry, Decision } from './types.js';

const DIAMOND_KINDS = ['natural', 'lab'] as const;
type DiamondKind = (typeof DIAMOND_KINDS)[number];

/** Protect the whole diamond kind when the response suggests a mass removal.
 * Certificate deduplication can change which supplier's listing is kept.
 */
export function protectIncompleteDiamondFeeds(
  decisions: Decision[],
  catalog: (Pick<CatalogEntry, 'handle'> & Partial<Pick<CatalogEntry, 'status'>>)[],
): Map<DiamondKind, string> {
  const protectedKinds = new Map<DiamondKind, string>();
  for (const kind of DIAMOND_KINDS) {
    // Retained archives must not dilute the guard as the historical catalog grows.
    const existing = new Set(catalog.filter(p => kindForHandle(p.handle) === kind && p.status !== 'ARCHIVED').map(p => p.handle)).size;
    const removals = new Set(decisions.filter(d => kindForHandle(d.handle) === kind &&
      (d.action === 'delete' || d.action === 'archive')).map(d => d.handle)).size;
    if (removals >= 20 && removals / existing > 0.2) {
      protectedKinds.set(kind, `Protected ${kind} diamonds: feed would remove ${removals}/${existing} listings (>20%). Check feed completeness.`);
    }
  }
  for (const decision of decisions) {
    const kind = kindForHandle(decision.handle);
    if ((kind === 'natural' || kind === 'lab') && protectedKinds.has(kind)) {
      decision.action = 'skip';
      decision.reason = 'incomplete_feed';
    }
  }
  return protectedKinds;
}
