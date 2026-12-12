import { certKey } from './certDedup.js';
import { priceLab } from './markup.js';
import { handleFor } from './product.js';
import type { CatalogEntry, StoneItem } from './types.js';

export function lgdInquiryRows(
  items: StoneItem[],
  catalog: Pick<CatalogEntry, 'handle' | 'gradingLab' | 'certNumber'>[],
  shopifyStatusByHandle: ReadonlyMap<string, string>,
  purchasableStones: StoneItem[],
) {
  const activeCerts = new Set(catalog.flatMap(row => {
    if (!row.handle.startsWith('lg-') || shopifyStatusByHandle.get(row.handle) !== 'ACTIVE') return [];
    const key = certKey({ lab: row.gradingLab ?? '', certNumber: row.certNumber ?? undefined });
    return key ? [key] : [];
  }));
  for (const item of purchasableStones) {
    const key = certKey(item);
    if (key) activeCerts.add(key);
  }
  const rows = new Map<string, {
    stock_ref: string; shape: string; carat: number; color: string; clarity: string;
    cut: string | null; lab: string; retail_usd: number;
  }>();
  const seen = new Set<string>();
  for (const item of items) {
    const key = certKey(item);
    if (!key || activeCerts.has(key) || seen.has(key) || rows.has(item.stockRef)) continue;
    if (shopifyStatusByHandle.get(handleFor(item)) === 'ACTIVE') continue;
    const price = priceLab(item);
    if (!price.ok) continue;
    seen.add(key);
    // Explicit public allow-list. No supplier, cost, raw media URLs or report data.
    rows.set(item.stockRef, {
      stock_ref: item.stockRef, shape: item.shape, carat: item.carat,
      color: item.color, clarity: item.clarity, cut: item.cut ?? null,
      lab: item.lab, retail_usd: price.priced.retailUsd,
    });
  }
  return [...rows.values()];
}

export async function replaceLgdInquiryRows(
  rows: ReturnType<typeof lgdInquiryRows>,
  config: { url: string; key: string; fetchImpl?: typeof fetch },
): Promise<void> {
  const response = await (config.fetchImpl ?? fetch)(`${config.url}/rest/v1/rpc/replace_diamond_inquiries`, {
    method: 'POST',
    headers: { apikey: config.key, Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_rows: rows }),
  });
  if (!response.ok) throw new Error(`Diamond inquiry snapshot HTTP ${response.status}`);
}
