/**
 * Diamond Atelier loose lab-grown diamonds, white and fancy color: which rows
 * are listed, at what price, and what one run changes. Pure functions only;
 * scripts/sync-diamond-atelier.ts does the reading and writing.
 *
 * Merchant decisions 2026-12-18 and 2026-12-23:
 * - certified IGI stones only (GIA is left out for now), white and color;
 * - priced on the existing loose lab-grown tiers;
 * - a stone is listed when the store has no similar stone, or when its price
 *   is at most 10% above the median of our similar stones;
 * - with no similar stone, it is held when its price per carat is above 1.5
 *   times that of our near matches (2026-12-25).
 *
 * Only stones in stock with a price are listed: memo, hold and transfer rows
 * are held. Shapes are the ten main ones. The feed has no photo field; stones
 * whose viewer is on STILL_HOST have a photo and an MP4 at fixed addresses,
 * and the rest are held. Anything unrecognized is held and counted.
 */
import { DIAMOND_ATELIER_LAB } from '../config/pricing.js';
import { certKey } from './certDedup.js';
import { DIAMOND_ATELIER_SUPPLIER, type DiamondAtelierInventory, type DiamondAtelierRow } from './feeds/diamondatelier.js';
import { CLARITIES, COLORS, INTENSITIES, payloadFor, snapshotHash, titleCase } from './lgd-color/catalog.mjs';
import { priceLab } from './markup.js';
import { normalizeStones } from './normalize.js';
import { buildProductSetInput, contentHashFor, handleForRef } from './product.js';
import { DIAMOND_ATELIER_COLOR_PREFIX, DIAMOND_ATELIER_REF_PREFIX, DIAMOND_ATELIER_TAG, isDiamondAtelierHandle } from './stockV7Ownership.js';
import type { Priced, StoneItem } from './types.js';

const SHAPES: Record<string, string> = {
  Round: 'Round', Oval: 'Oval', Emerald: 'Emerald', Radiant: 'Radiant', 'Sq Radiant': 'Radiant',
  'Cushion L': 'Cushion', 'Cushion S': 'Cushion', Marquise: 'Marquise', Pear: 'Pear', Heart: 'Heart',
  Asscher: 'Asscher', Princess: 'Princess',
};
const FLUORESCENCE: Record<string, string> = { NON: 'None', SLT: 'Slight', VSL: 'Very Slight', STG: 'Strong' };
const STILL_HOST = 'www.gemview.online';

export interface AtelierStone {
  collection: 'white' | 'color';
  handle: string;
  item: StoneItem;
  priced: Priced;
  /** The colored pipeline's stone shape (lgd-color/catalog.mjs); color stones only. */
  colored?: Record<string, unknown>;
}

const text = (row: DiamondAtelierRow, key: string) => (row[key] == null ? '' : String(row[key]).trim());

/** Photo and video behind the viewer link, or null when the viewer has neither. */
export function atelierMedia(viewer: string): { image: string; video: string } | null {
  try {
    const url = new URL(viewer);
    const id = url.searchParams.get('d') ?? '';
    if (url.protocol !== 'https:' || url.hostname !== STILL_HOST || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
    const base = `https://${STILL_HOST}/imaged/${id}/`;
    return { image: `${base}still.jpg`, video: `${base}video.mp4` };
  } catch {
    return null;
  }
}

/** One row to a priced stone, or the reason it is held. */
export function atelierStone(row: DiamondAtelierRow, search: 'white' | 'color'): AtelierStone | string {
  const packet = text(row, 'PACKET_NO');
  if (!/^[A-Za-z0-9_-]+$/.test(packet)) return 'stock';
  if (text(row, 'STONE_STAGE') !== 'Stock' || text(row, 'DEAL_STAGE') !== 'A') return 'unavailable';
  if (text(row, 'LAB') !== 'IGI') return 'lab_not_igi';
  if (!/^(cvd|hpht)$/i.test(text(row, 'PREFIX'))) return 'not_lab_grown';
  const shape = SHAPES[text(row, 'SHAPE')];
  if (!shape) return 'shape';
  const carat = Number(row.WGT);
  const perCarat = Number(row.NET_RATE);
  const cost = Number(row.NET_VALUE);
  if (!(cost > 0) || !(perCarat > 0)) return 'no_price';
  if (!(carat > 0) || Math.abs(cost - perCarat * carat) > Math.max(1, cost * 0.02)) return 'cost_mismatch';
  const digits = text(row, 'REPORT_NO').toUpperCase().replace(/^LG/, '');
  const certUrl = text(row, 'CERT_LINK');
  if (!/^\d{9}$/.test(digits) || !certUrl.startsWith('https://www.igi.org/') || !certUrl.includes(digits)) return 'certificate';
  const clarity = text(row, 'PURITY').toUpperCase();
  if (!CLARITIES.has(clarity)) return 'clarity';
  const media = atelierMedia(text(row, 'VIDEO_PATH'));
  if (!media) return 'photo_or_video';

  const stockRef = DIAMOND_ATELIER_REF_PREFIX + packet.toUpperCase();
  const measurements = text(row, 'MEASUREMENT').replace(/\*/g, 'x');
  const fluorescence = FLUORESCENCE[text(row, 'FLS')];
  const { items } = normalizeStones([{
    stock_ref: stockRef, weight: carat, shape,
    // Color stones get their own color below; the white gate only reads D-Z.
    color: search === 'white' ? text(row, 'COLOR') : 'D',
    clarity, lab: 'IGI', amount: cost, cut_grade: text(row, 'CUT') || undefined,
    polish: text(row, 'POLISH') || undefined, symmetry: text(row, 'SYMM') || undefined,
    fluorescence_intensity: fluorescence, measurements: measurements || undefined,
    table_per: row.TABLE_PER, depth_per: row.DEPTH_PER,
    certificate: `LG${digits}`, certificatelink: certUrl, imagelink: media.image, videolink: media.video,
  }], 'lab');
  const item = items[0] as StoneItem | undefined;
  if (!item) return 'grading';
  item.supplier = DIAMOND_ATELIER_SUPPLIER;
  const price = priceLab(item);
  if (!price.ok) return 'price_guard';
  if (search === 'white') return { collection: 'white', handle: handleForRef('lab', stockRef), item, priced: price.priced };

  const color = titleCase(text(row, 'COLOR'));
  const intensity = titleCase(text(row, 'ICOLOR'));
  // COLOR drops modifiers ("Pink" for "FANCY INTENSE BROWNISH PINK"), so the
  // full phrase must say exactly the intensity and hue being listed.
  if (!COLORS.has(color.toUpperCase()) || !INTENSITIES.has(intensity) ||
      titleCase(text(row, 'COLOR_DESC')) !== `${intensity} ${color}`) return 'color_not_exact';
  item.color = `${intensity} ${color}`;
  const handle = DIAMOND_ATELIER_COLOR_PREFIX + packet.toLowerCase();
  return {
    collection: 'color', handle, item, priced: price.priced,
    colored: {
      stock: stockRef, handle, shape, color, intensity, clarity, carat, cost, certificate: `LG${digits}`, certUrl,
      image: media.image, video: media.video, measurements, polish: item.polish ?? '', symmetry: item.symmetry ?? '',
      fluorescence: item.fluorescence ?? '', table: item.tablePct ?? 0, depth: item.depthPct ?? 0,
      sourceTag: DIAMOND_ATELIER_TAG, supplier: DIAMOND_ATELIER_SUPPLIER, retail: price.priced.retailUsd,
    },
  };
}

export type HoldCounts = Record<string, number>;
const bump = (counts: HoldCounts, key: string) => { counts[key] = (counts[key] ?? 0) + 1; };

export function normalizeAtelier(white: DiamondAtelierRow[], color: DiamondAtelierRow[]): { stones: AtelierStone[]; holds: HoldCounts } {
  const stones: AtelierStone[] = [];
  const holds: HoldCounts = {};
  const handles = new Set<string>();
  const reports = new Set<string>();
  // Color first: a stone in both searches is a fancy-color stone.
  for (const [rows, search] of [[color, 'color'], [white, 'white']] as const) {
    for (const row of rows) {
      const stone = atelierStone(row, search);
      if (typeof stone === 'string') { bump(holds, stone); continue; }
      const report = certKey(stone.item)!;
      if (handles.has(stone.handle) || reports.has(report)) { bump(holds, 'duplicate_in_feed'); continue; }
      handles.add(stone.handle);
      reports.add(report);
      stones.push(stone);
    }
  }
  return { stones, holds };
}

/** Refuses a partial read: a truncated snapshot would look like stones selling. */
export function assertCompleteAtelier(inv: DiamondAtelierInventory, search: 'white' | 'color'): void {
  const total = Array.isArray(inv.summary) ? Number((inv.summary[0] as Record<string, unknown> | undefined)?.TBL_RECD) : NaN;
  const ended = inv.stoppedBecause === 'empty_page' || inv.stoppedBecause === 'repeated_page';
  const floor = search === 'white' ? 5000 : 300;
  // Stock moves during the long read, so allow 2% drift from page 1's total.
  if (!ended || !(total > 0) || inv.rows.length < total * 0.98 || inv.rows.length < floor) {
    throw new Error(`Supplier ${search} snapshot is incomplete (${inv.rows.length} rows); no writes`);
  }
}

/** A lab-grown listing already on the store. */
export interface StoreStone {
  id: string;
  handle: string;
  status: string;
  shape?: string | null;
  carat?: string | null;
  color?: string | null;
  clarity?: string | null;
  lab?: string | null;
  certificate?: string | null;
  price: number;
  sku?: string | null;
  variantId?: string;
  hash?: string | null;
  supplier?: string | null;
  /** The READY photo's Shopify address. */
  imageUrl?: string | null;
}

const specKey = (shape: string, color: string, clarity: string, lab: string) =>
  [shape === 'Cushion Modified' ? 'Cushion' : shape, color, clarity, lab].map((v) => v.trim().toUpperCase()).join('|');

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = values.sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Finds our own similar live stones: same shape, color, clarity and lab, in
 * the same half-carat band, with carat within 5% (white) or 10% (color).
 * Returns their median price, or null when there is none.
 */
export function similarPriceIndex(catalog: readonly StoreStone[]): (stone: AtelierStone) => number | null {
  const index = new Map<string, Array<[number, number]>>();
  for (const p of catalog) {
    const carat = Number(p.carat);
    if (p.status !== 'ACTIVE' || isDiamondAtelierHandle(p.handle) || !(carat > 0) || !(p.price > 0)) continue;
    const key = specKey(p.shape ?? '', p.color ?? '', p.clarity ?? '', p.lab ?? '');
    index.set(key, [...(index.get(key) ?? []), [carat, p.price]]);
  }
  return ({ item, collection }) => {
    const tolerance = item.carat * (collection === 'white' ? 0.05 : 0.1);
    return median((index.get(specKey(item.shape, item.color, item.clarity, item.lab)) ?? [])
      .filter(([carat]) => Math.abs(carat - item.carat) <= tolerance && Math.floor(carat * 2) === Math.floor(item.carat * 2))
      .map(([, price]) => price));
  };
}

const WHITE_GRADES = 'DEFGHIJKL';
const CLARITY_GRADES = ['FL', 'IF', 'VVS1', 'VVS2', 'VS1', 'VS2', 'SI1', 'SI2'];
const withinOneGrade = (a: number, b: number) => a >= 0 && b >= 0 && Math.abs(a - b) <= 1;
const hue = (color: string) => color.trim().toUpperCase().split(' ').at(-1) ?? '';

/**
 * Looser than similarPriceIndex: same shape and lab, carat within 10%, clarity
 * within one grade, and color within one grade (white) or the same hue
 * (color). Returns the median price per carat, or null when there is none.
 */
export function nearPricePerCaratIndex(catalog: readonly StoreStone[]): (stone: AtelierStone) => number | null {
  const index = new Map<string, Array<{ carat: number; color: string; clarity: number; perCarat: number }>>();
  for (const p of catalog) {
    const carat = Number(p.carat);
    if (p.status !== 'ACTIVE' || isDiamondAtelierHandle(p.handle) || !(carat > 0) || !(p.price > 0)) continue;
    const key = specKey(p.shape ?? '', '', '', p.lab ?? '');
    const entry = {
      carat, color: (p.color ?? '').trim().toUpperCase(),
      clarity: CLARITY_GRADES.indexOf((p.clarity ?? '').trim().toUpperCase()), perCarat: p.price / carat,
    };
    const list = index.get(key);
    if (list) list.push(entry); else index.set(key, [entry]);
  }
  return ({ item, collection }) => {
    const clarity = CLARITY_GRADES.indexOf(item.clarity);
    const nearColor = (color: string) => (collection === 'white'
      ? color.length === 1 && withinOneGrade(WHITE_GRADES.indexOf(color), WHITE_GRADES.indexOf(item.color))
      : color.length > 1 && hue(color) === hue(item.color));
    return median((index.get(specKey(item.shape, '', '', item.lab)) ?? [])
      .filter((p) => Math.abs(p.carat - item.carat) <= item.carat * 0.1 && withinOneGrade(p.clarity, clarity) && nearColor(p.color))
      .map((p) => p.perCarat));
  };
}

export const atelierHash = (s: AtelierStone) => (s.colored ? snapshotHash(s.colored) : contentHashFor(s.item, s.priced));

export interface AtelierPlan {
  /** New listings: created as a draft, then activated once the photo is ready. */
  create: AtelierStone[];
  /** Our listings whose details or price changed; `activate` when not live. */
  update: Array<{ stone: AtelierStone; existing: StoreStone; rewrite: boolean; activate: boolean }>;
  /** Our live listings that no longer qualify. */
  archive: StoreStone[];
  unchanged: number;
  noMatch: number;
  withinLimit: number;
  holds: HoldCounts;
}

export function planAtelier(stones: readonly AtelierStone[], catalog: readonly StoreStone[]): AtelierPlan {
  const plan: AtelierPlan = { create: [], update: [], archive: [], unchanged: 0, noMatch: 0, withinLimit: 0, holds: {} };
  const own = new Map(catalog.filter((p) => isDiamondAtelierHandle(p.handle)).map((p) => [p.handle, p]));
  const elsewhere = new Set<string>();
  for (const p of catalog) {
    if (p.status !== 'ACTIVE' || own.has(p.handle)) continue;
    const key = certKey({ lab: p.lab ?? '', certNumber: p.certificate ?? undefined });
    if (key) elsewhere.add(key);
  }
  const similarPrice = similarPriceIndex(catalog);
  const nearPerCarat = nearPricePerCaratIndex(catalog);
  const wanted = new Set<string>();
  for (const stone of stones) {
    const existing = own.get(stone.handle);
    if (elsewhere.has(certKey(stone.item)!)) { bump(plan.holds, 'already_listed'); continue; }
    if (existing && (existing.supplier !== DIAMOND_ATELIER_SUPPLIER ||
        certKey({ lab: existing.lab ?? '', certNumber: existing.certificate ?? undefined }) !== certKey(stone.item))) {
      bump(plan.holds, 'listing_identity_changed');
      continue;
    }
    const similar = similarPrice(stone);
    if (similar !== null && stone.priced.retailUsd > similar * DIAMOND_ATELIER_LAB.maxOverSimilar) {
      bump(plan.holds, 'over_similar_price');
      continue;
    }
    const near = similar === null ? nearPerCarat(stone) : null;
    if (near !== null && stone.priced.retailUsd / stone.item.carat > near * DIAMOND_ATELIER_LAB.maxOverNear) {
      bump(plan.holds, 'over_near_price');
      continue;
    }
    if (similar === null) plan.noMatch++; else plan.withinLimit++;
    wanted.add(stone.handle);
    if (!existing) { plan.create.push(stone); continue; }
    const rewrite = existing.hash !== atelierHash(stone) || existing.price !== stone.priced.retailUsd || !existing.imageUrl;
    const activate = existing.status !== 'ACTIVE';
    if (rewrite || activate) plan.update.push({ stone, existing, rewrite, activate });
    else plan.unchanged++;
  }
  plan.archive = [...own.values()].filter((p) => p.status === 'ACTIVE' && !wanted.has(p.handle));
  return plan;
}

/** productSet input. A new listing is always a draft; an existing one keeps its status. */
export function atelierInput(stone: AtelierStone, existing: StoreStone | undefined, syncedAt: string, locationId: string): Record<string, unknown> {
  let input: Record<string, unknown>;
  if (stone.colored) {
    input = payloadFor(stone.colored, existing ? { variantId: existing.variantId, readyImage: Boolean(existing.imageUrl) } : undefined, 'DRAFT', locationId);
    if (existing) input.id = existing.id;
  } else {
    input = buildProductSetInput(stone.item, stone.priced, syncedAt,
      existing ? { id: existing.id, variantId: existing.variantId, imageCount: existing.imageUrl ? 1 : 0 } : undefined, locationId);
    input.tags = [...new Set([...(input.tags as string[]), DIAMOND_ATELIER_TAG])].sort();
  }
  input.status = existing?.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT';
  return input;
}
