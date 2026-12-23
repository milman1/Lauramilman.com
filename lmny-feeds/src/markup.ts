import {
  DIAMOND,
  LAB_GUARDS,
  type LabTier,
  labRetailMultipleFromCost,
  roundRetailUpToTen,
  STOCK_V7_LAB,
  SRD_STONE_TIERS,
  STONE_TIERS as FALLBACK_RULES,
} from '../config/pricing.js';
import type { Hold, Priced, StoneItem, WatchItem } from './types.js';
import { classifyWatchCondition } from './ebayCondition.js';
import { SRD_STOCK_PREFIX, SRD_SUPPLIER } from './feeds/srd.js';
import { priceWatchFromCost } from './watchPricing.js';

export { FALLBACK_RULES };

export type PriceResult =
  | { ok: true; priced: Priced }
  | { ok: false; hold: Hold };

function round(usd: number): number {
  return Math.round(usd);
}

function margin(retail: number, cost: number): number {
  return (retail - cost) / retail;
}

function minCostPerCaratFloor(carat: number): number {
  const band = LAB_GUARDS.minCostPerCarat.find((b) => carat <= b.maxCarat);
  return band?.minUsd ?? LAB_GUARDS.minCostPerCarat.at(-1)!.minUsd;
}

/**
 * Ticket = round(Amount × chart multiple). Amount is invoice cost.
 */
function priceFromLmnyCost(item: StoneItem, multiple: number): PriceResult {
  if (!(item.costUsd > 0)) {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: item.kind === 'lab' ? 'lab_no_cost' : 'natural_no_cost',
      },
    };
  }
  const retailUsd = round(item.costUsd * multiple);
  if (retailUsd < item.costUsd) {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: 'retail_below_cost',
        detail: `retail ${retailUsd} < cost ${item.costUsd}`,
      },
    };
  }
  const marginPct = margin(retailUsd, item.costUsd);
  // 1.25× is exactly 20% before rounding; round(cost × 1.25) can sit a
  // fraction of a cent under the floor (stock 350393: 19.9999%).
  if (marginPct < DIAMOND.minMarginPct - 1e-4) {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: item.kind === 'lab' ? 'lab_margin_floor' : 'natural_margin_floor',
        detail: `margin ${(marginPct * 100).toFixed(1)}% < ${(DIAMOND.minMarginPct * 100).toFixed(0)}%`,
      },
    };
  }
  return { ok: true, priced: { retailUsd, marginPct } };
}

/** Round a published ticket up to $10 after every floor and minimum has passed. */
function publishRetail(result: PriceResult, costUsd: number): PriceResult {
  if (!result.ok) return result;
  const retailUsd = roundRetailUpToTen(result.priced.retailUsd);
  return { ok: true, priced: { retailUsd, marginPct: margin(retailUsd, costUsd) } };
}

function retailMultipleForCost(costUsd: number, tiers: readonly LabTier[]): number | undefined {
  return tiers.find((t) => costUsd <= t.maxCostUsd)?.multiplier;
}

/** SRD white and fancy naturals. Belgium Dia (supplier unset or any other label) stays on STONE_TIERS. */
function naturalTiersFor(item: StoneItem): readonly LabTier[] {
  if (item.supplier === SRD_SUPPLIER || item.stockRef.startsWith(SRD_STOCK_PREFIX)) return SRD_STONE_TIERS;
  return FALLBACK_RULES;
}

export function priceNatural(item: StoneItem): PriceResult {
  const multiple = retailMultipleForCost(item.costUsd, naturalTiersFor(item));
  if (multiple === undefined) {
    return { ok: false, hold: { kind: item.kind, stockRef: item.stockRef, reason: 'natural_no_markup_tier' } };
  }
  return publishRetail(priceFromLmnyCost(item, multiple), item.costUsd);
}

/**
 * Lab-grown: source-specific wholesale markup after fail-closed mapping guards.
 */
export function priceLab(item: StoneItem): PriceResult {
  const ppc = item.pricePerCaratUsd ?? (item.carat > 0 ? item.costUsd / item.carat : 0);
  const floor = minCostPerCaratFloor(item.carat);
  if (!(ppc >= floor)) {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: 'lab_cost_per_carat_floor',
        detail: `$${ppc.toFixed(2)}/ct < floor $${floor}/ct at ${item.carat}ct — likely $/ct used as total`,
      },
    };
  }

  // The live bug: costUsd was set to Buy_Price (per-carat) without × carat.
  // For ≥1.5ct, total must be within 15% of ppc × carat.
  if (item.carat >= 1.5 && ppc > 0) {
    const expected = ppc * item.carat;
    if (item.costUsd < expected * 0.85) {
      return {
        ok: false,
        hold: {
          kind: item.kind,
          stockRef: item.stockRef,
          reason: 'lab_cost_not_multiplied',
          detail: `cost ${item.costUsd} << ppc×carat ${expected.toFixed(2)} — Buy_Price used as total`,
        },
      };
    }
  }

  const multiple = item.stockRef.startsWith('VA7-') ? STOCK_V7_LAB.retailMultipleFromCost : labRetailMultipleFromCost;
  const priced = priceFromLmnyCost(item, multiple(item.costUsd));
  if (!priced.ok) return priced;

  if (
    item.carat >= LAB_GUARDS.minCaratForRetailFloor &&
    priced.priced.retailUsd < LAB_GUARDS.minRetailUsd
  ) {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: 'lab_retail_floor',
        detail: `retail ${priced.priced.retailUsd} < $${LAB_GUARDS.minRetailUsd} at ${item.carat}ct`,
      },
    };
  }

  return publishRetail(priced, item.costUsd);
}

export interface WatchComp {
  midUsd: number;
  /** Listing low when the provider returns a range. Stored for audit only. */
  lowUsd?: number;
  /** Number of listings backing the mid. Informational; does not gate pricing. */
  sourceCount?: number;
  asOf?: string;
}

/**
 * Watches: `WATCH_SALE` via watchPricing.ts. No Hours mid. Retail is the
 * lowest $100 that leaves 10% of the price after the eBay watch fee and
 * seller-paid shipping when that price is $10,000 or under, and 5% above
 * that. A market anchor (`WATCH_MARKET_ANCHORS`) may lift it, never lower it.
 * A stock number in `WATCH_RETAIL_CAP_BY_STOCK` may lower it only while the
 * sale still nets at least cost after shipping.
 */
export function priceWatch(item: WatchItem): PriceResult {
  const outcome = priceWatchFromCost({
    costUsd: item.costUsd,
    stockRef: item.stockRef,
    aftermarket: false, // normalize already excludes aftermarket
    reference: item.reference,
    state: classifyWatchCondition(item.condition ?? '')?.state ?? null,
  });

  if (outcome.status === 'no_cost') {
    return {
      ok: false,
      hold: { kind: item.kind, stockRef: item.stockRef, reason: 'watch_no_cost' },
    };
  }
  if (outcome.status === 'excluded') {
    return {
      ok: false,
      hold: {
        kind: item.kind,
        stockRef: item.stockRef,
        reason: 'watch_aftermarket',
        detail: outcome.reason,
      },
    };
  }

  const retailUsd = roundRetailUpToTen(outcome.retailUsd);
  return {
    ok: true,
    priced: {
      retailUsd,
      marginPct: margin(retailUsd, item.costUsd),
    },
  };
}
