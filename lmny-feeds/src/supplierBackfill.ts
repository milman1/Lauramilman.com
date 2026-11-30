import { APP_NAMESPACE, BELGIUM_DIA_SUPPLIER, FEED_TAG, SUPPLIER_KEY } from './product.js';
import type { CatalogEntry } from './types.js';

/**
 * Products this sync writes get `$app.supplier` in their productSet. Existing
 * products only get rewritten when they change, so this fills the label in on
 * the rest a batch per run (metafieldsSet, 25 per call) instead of forcing a
 * rewrite of the whole catalogue. Only products carrying the sync's own tag
 * are touched: every one of them comes from the Belgium Dia feed.
 */
export const SUPPLIER_BACKFILL_PER_RUN = 2500;

export function supplierBackfillWrites(
  catalog: CatalogEntry[],
  skipHandles: Set<string>,
  limit = SUPPLIER_BACKFILL_PER_RUN,
): { writes: Array<{ ownerId: string; namespace: string; key: string; type: string; value: string }>; remaining: number } {
  const missing = catalog.filter(
    (p) => p.tags.includes(FEED_TAG) && p.supplier !== BELGIUM_DIA_SUPPLIER && !skipHandles.has(p.handle),
  );
  const writes = missing.slice(0, limit).map((p) => ({
    ownerId: p.id,
    namespace: APP_NAMESPACE,
    key: SUPPLIER_KEY,
    type: 'single_line_text_field',
    value: BELGIUM_DIA_SUPPLIER,
  }));
  return { writes, remaining: missing.length - writes.length };
}
