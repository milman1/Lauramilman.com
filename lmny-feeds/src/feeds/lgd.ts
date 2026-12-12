/**
 * LGD white loose lab-grown diamonds (merchant decision 2026-11-30), listed in
 * the main sync next to Belgium Dia's lab stones, on the same price tiers.
 *
 * - Feed: api.lgdusallc.net `type=certified` (the colored sync reads
 *   `certified_color` from the same API). Enabled by adding `lgd-lab` to the
 *   SYNC_FEEDS repo variable; needs the LGD_API_KEY secret.
 * - Identity: stock ref `LU-<Stock_No>`, so the SKU says LGD and the handle is
 *   `lg-lu-<stock>`, never colliding with a Belgium Dia stock number. The
 *   admin-only $app.supplier says "LGD". Nothing public names the supplier.
 * - Only `Availability: Available` is listed in Shopify. Memo/Hold may enter
 *   the separate storefront inquiry snapshot; they are never Shopify inputs.
 * - Cost is Buy_Price_Total, and must agree with Buy_Price × Weight.
 * - The certificate number is blank in this feed; it is read from the IGI PDF
 *   file name (`LG<digits>.pdf`), same as the colored feed.
 */
import { fetchInventory } from '../lgd-color/catalog.mjs';
import { normalizeStones, type NormalizeResult } from '../normalize.js';
import type { Hold, StoneItem } from '../types.js';

export const LGD_SUPPLIER = 'LGD';
export const LGD_STOCK_PREFIX = 'LU-';
/** handleForRef('lab', 'LU-123') → 'lg-lu-123'. */
export const LGD_HANDLE_PREFIX = 'lg-lu-';
/** Token in SYNC_FEEDS that turns the LGD white feed on. */
export const LGD_FEED_TOKEN = 'lgd-lab';

export function lgdLabEnabled(raw: string | undefined = process.env.SYNC_FEEDS): boolean {
  return (raw ?? '').toLowerCase().split(',').map((s) => s.trim()).includes(LGD_FEED_TOKEN);
}

export function isLgdHandle(handle: string): boolean {
  return handle.startsWith(LGD_HANDLE_PREFIX);
}

type Raw = Record<string, unknown>;

function field(raw: Raw, key: string): string {
  const v = raw[key];
  return v === undefined || v === null ? '' : String(v).trim();
}

export function normalizeLgdLab(rows: Raw[]): NormalizeResult {
  const holds: Hold[] = [];
  const prepared: Raw[] = [];
  for (const raw of rows) {
    const stock = field(raw, 'Stock_No');
    if (!/^[A-Za-z0-9_-]+$/.test(stock)) {
      holds.push({ kind: 'lab', stockRef: '(unknown)', reason: 'missing_stock_ref' });
      continue;
    }
    const stockRef = LGD_STOCK_PREFIX + stock;
    if (field(raw, 'Availability').toLowerCase() !== 'available') {
      holds.push({ kind: 'lab', stockRef, reason: 'unavailable', detail: field(raw, 'Availability') || '(blank)' });
      continue;
    }
    const total = Number(field(raw, 'Buy_Price_Total').replace(/[$,]/g, ''));
    const perCarat = Number(field(raw, 'Buy_Price').replace(/[$,]/g, ''));
    const carat = Number(field(raw, 'Weight'));
    if (!(total > 0) || !(perCarat > 0) || !(carat > 0) || Math.abs(total - perCarat * carat) > Math.max(1, total * 0.02)) {
      holds.push({ kind: 'lab', stockRef, reason: 'cost_mismatch' });
      continue;
    }
    // Only the fields normalizeStones reads, so no other LGD column can be
    // picked up as cost or certificate by a loose key match.
    prepared.push({
      stock_ref: stockRef,
      weight: carat,
      shape: field(raw, 'Shape'),
      color: field(raw, 'Color'),
      clarity: field(raw, 'Clarity'),
      lab: field(raw, 'Lab'),
      amount: total,
      cut_grade: field(raw, 'Cut_Grade'),
      polish: field(raw, 'Polish'),
      symmetry: field(raw, 'Symmetry'),
      fluorescence_intensity: field(raw, 'Fluorescence_Intensity'),
      measurements: field(raw, 'Measurements'),
      table_per: field(raw, 'TABLE_PER'),
      depth_per: field(raw, 'DEPTH_PER'),
      certificate: field(raw, 'Certificate') || undefined,
      certificatelink: field(raw, 'CertificateLink'),
      imagelink: field(raw, 'ImageLink'),
      videolink: field(raw, 'VideoLink') || field(raw, 'Video_HTML'),
    });
  }
  const result = normalizeStones(prepared, 'lab');
  for (const item of result.items) (item as StoneItem).supplier = LGD_SUPPLIER;
  return { items: result.items, holds: [...holds, ...result.holds] };
}

export async function fetchLgdLabRows(key = process.env.LGD_API_KEY, fetcher: typeof fetch = fetch): Promise<Raw[]> {
  return fetchInventory(key, fetcher, 'certified');
}

const INQUIRY_AVAILABILITY = new Set(['memo', 'on memo', 'hold', 'on hold']);

/** The same spec/cost gates, but kept outside the purchasable pipeline. */
export function normalizeLgdLabInquiries(rows: Raw[]): StoneItem[] {
  const purchasable = new Set(rows.filter(row => field(row, 'Availability').toLowerCase() === 'available')
    .map(row => field(row, 'Stock_No').toUpperCase()));
  const inquiryRows = rows.filter(row => INQUIRY_AVAILABILITY.has(field(row, 'Availability').toLowerCase()) &&
    !purchasable.has(field(row, 'Stock_No').toUpperCase()));
  return normalizeLgdLab(inquiryRows.map(row => ({ ...row, Availability: 'Available' }))).items
    .filter((item): item is StoneItem => item.kind === 'lab');
}
