import { sourceHandle } from './labListingContinuity.js';
import { isLgdHandle, LGD_SUPPLIER } from './feeds/lgd.js';
import { isSrdHandle, SRD_SUPPLIER } from './feeds/srd.js';
import { APP_NAMESPACE, BELGIUM_DIA_SUPPLIER, FEED_TAG, SUPPLIER_KEY } from './product.js';
import type { CatalogEntry } from './types.js';

/**
 * Products this sync writes get `$app.supplier` in their productSet. Existing
 * products only get rewritten when they change, so this fills the label in on
 * the rest a batch per run (metafieldsSet, 25 per call) instead of forcing a
 * rewrite of the whole catalogue. Only products carrying the sync's own tag
 * are touched: LGD white stones (handle lg-lu-) say LGD, SRD stones
 * (handle nd-sx-) say SRD, and the rest Belgium Dia.
 */
export const SUPPLIER_BACKFILL_PER_RUN = 2500;

export function supplierForHandle(handle: string): string {
  if (isLgdHandle(handle)) return LGD_SUPPLIER;
  if (isSrdHandle(handle)) return SRD_SUPPLIER;
  return BELGIUM_DIA_SUPPLIER;
}

export function supplierBackfillWrites(
  catalog: CatalogEntry[],
  skipHandles: Set<string>,
  limit = SUPPLIER_BACKFILL_PER_RUN,
): { writes: Array<{ ownerId: string; namespace: string; key: string; type: string; value: string }>; remaining: number } {
  const missing = catalog.filter(
    (p) => p.tags.includes(FEED_TAG) && p.supplier !== supplierForHandle(sourceHandle(p)) && !skipHandles.has(p.handle),
  );
  const writes = missing.slice(0, limit).map((p) => ({
    ownerId: p.id,
    namespace: APP_NAMESPACE,
    key: SUPPLIER_KEY,
    type: 'single_line_text_field',
    value: supplierForHandle(sourceHandle(p)),
  }));
  return { writes, remaining: missing.length - writes.length };
}
