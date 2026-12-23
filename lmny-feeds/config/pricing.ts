/**
 * LMNY pricing configuration.
 *
 * This file is the single source of truth for markup rules. Pricing changes
 * happen via pull request against this file — never via database pokes or
 * ad-hoc edits in Shopify admin.
 *
 * Every source has its own rule and its own constant; there is no
 * store-wide multiplier. The full matrix (including the sources that are
 * merchant-set and deliberately not in code) is AGENTS.md section 2a.
 *
 * Guards in markup.ts fail closed if the Belgium Dia cost mapping regresses
 * (e.g. treating $/ct as total).
 *
 * Customer-facing retail (merchant decision 2026-12-22, Avi Milman): after
 * the source rule, every selling price is a whole dollar rounded UP to the
 * next $10. An exact multiple of $10 stays. Rounding never lowers a price,
 * so a ticket that already cleared a tier minimum or floor stays at or
 * above it. Cost is never rounded this way.
 */

/** Whole dollars, rounded up to the next $10. Exact multiples of $10 stay. */
export const RETAIL_ROUND_UP_USD = 10;

export function roundRetailUpToTen(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new Error(`Retail rounding: invalid price ${usd}`);
  }
  if (usd === 0) return 0;
  const cents = Math.round(usd * 100);
  const stepCents = RETAIL_ROUND_UP_USD * 100;
  return (Math.ceil(cents / stepCents) * stepCents) / 100;
}

/** True when a customer-facing price is already a whole-dollar multiple of $10. */
export function isRetailRoundedUpToTen(usd: number): boolean {
  if (!Number.isFinite(usd) || usd < 0) return false;
  return Math.round(usd * 100) === Math.round(roundRetailUpToTen(usd) * 100);
}

/**
 * Belgium Dia Amount $ is LMNY's invoice cost for every natural and
 * lab-grown stone. Stock 350393 (5.01ct Emerald): Amount $106,463.
 */
export const DIAMOND = {
  /** Natural-diamond retail floor above $4,000 Amount. 1.25× = 20% margin. */
  amountMultiple: 1.25,
  /** (retail − cost) / retail must be ≥ this, else the stone is held. */
  minMarginPct: 0.2,
} as const;

/** @deprecated Use the Amount column as cost — no extra share. */
export function lmnyStoneCost(amountUsd: number): number {
  return Math.round(amountUsd * 100) / 100;
}

/** Belgium Dia naturals use the tiered STONE_TIERS chart. SRD uses SRD_STONE_TIERS. */
export const NATURAL = DIAMOND;

export interface LabTier {
  /** Tier applies when total costUsd ≤ maxCostUsd. First matching tier wins. */
  maxCostUsd: number;
  /** retail = total cost × multiplier */
  multiplier: number;
}

/**
 * Belgium Dia natural-diamond markup on **Amount** (invoice cost). First
 * match wins. SRD naturals use `SRD_STONE_TIERS`, not this chart.
 *
 *   ≤ $4,000   1.40×  ~29% margin
 *   above      1.25×  20% margin
 *
 * Merchant decision 2026-09-17: collapse the old 1.35× / 1.30× bands into
 * 1.40× through $4,000 (typical 1ct tickets). Stones above $4,000 stay at
 * 1.25× so large-carat naturals do not jump with the small-stone lift.
 */
export const STONE_TIERS: LabTier[] = [
  { maxCostUsd: 4000, multiplier: 1.4 },
  { maxCostUsd: Number.POSITIVE_INFINITY, multiplier: DIAMOND.amountMultiple },
];

/**
 * SRD natural-diamond markup on **Amount** (invoice cost). First match wins.
 * White stones (`lmny-feed`) and fancy stones (`colored-natural-feed`) both
 * use this chart. Belgium Dia naturals stay on `STONE_TIERS`. Lab-grown,
 * colored lab, and watch feeds do not read it.
 *
 *   ≤ $4,000   1.55×  ~35% margin
 *   above      1.40×  ~29% margin
 *
 * Same $4,000 break as Belgium Dia, and the same round-to-the-dollar rule
 * in `markup.ts`. Change SRD here; do not edit `STONE_TIERS` to move SRD.
 */
export const SRD_STONE_TIERS: LabTier[] = [
  { maxCostUsd: 4000, multiplier: 1.55 },
  { maxCostUsd: Number.POSITIVE_INFINITY, multiplier: 1.4 },
];

/**
 * Loose lab-grown diamonds: target 2.5x below $200, 2.25x through $500,
 * 2x through $1,000 and 1.75x above. Boundary price floors prevent a
 * higher supplier cost from producing a lower retail price.
 * Welcome discount remains 10%. Natural diamonds and jewelry are unchanged.
 */
export const LOOSE_LAB_GROWN = {
  tiers: [
    { maxCostUsd: 200, multiplier: 2.5 },
    { maxCostUsd: 500, multiplier: 2.25 },
    { maxCostUsd: 1000, multiplier: 2 },
    { maxCostUsd: Number.POSITIVE_INFINITY, multiplier: 1.75 },
  ],
  welcomeDiscountPct: 0.1,
} as const;

/** Effective cost multiplier including monotonic boundary-price protection. */
export function labRetailMultipleFromCost(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) throw new Error('Invalid lab supplier cost');
  const t = LOOSE_LAB_GROWN.tiers;
  if (costUsd <= 200) return 2.5;
  if (costUsd <= 500) return Math.max(2.25, 200 * 2.5 / costUsd);
  if (costUsd <= 1000) return Math.max(2, 500 * 2.25 / costUsd);
  return Math.max(1.75, 1000 * 2 / costUsd);
}

/** Merchant-approved: new loose lab feed, total wholesale USD per stone. */
export const STOCK_V7_LAB = { retailMultipleFromCost: labRetailMultipleFromCost } as const;

/** @deprecated Use labRetailMultipleFromCost for loose lab stones. */
export const LAB_TIERS: LabTier[] = LOOSE_LAB_GROWN.tiers.map(t => ({...t}));

/**
 * Fail-closed floors for lab stones. A mapping bug that treats $/ct as total
 * lands every size in ~$50–$200 cost and trips these immediately.
 */
export const LAB_GUARDS = {
  /**
   * Absolute site-price floor for stones ≥ minCaratForRetailFloor.
   * Catches the live bug ($96–$170 tickets when Buy_Price was used as a
   * total). 1ct Amount $70 → $175 is held; Amount $72 → $180 publishes.
   */
  minRetailUsd: 180,
  minCaratForRetailFloor: 1.0,
  /**
   * Minimum acceptable Amount $/ct by carat band. First match wins.
   * Tuned below live wholesale p10 so real cheap large stones pass, but a
   * double-divided or zeroed cost cannot.
   */
  minCostPerCarat: [
    { maxCarat: 1.0, minUsd: 35 },
    { maxCarat: 2.0, minUsd: 25 },
    { maxCarat: 3.0, minUsd: 18 },
    { maxCarat: 5.0, minUsd: 12 },
    { maxCarat: 10.0, minUsd: 8 },
    { maxCarat: Number.POSITIVE_INFINITY, minUsd: 5 },
  ],
} as const;

/**
 * Watches from the Belgium Dia / deal API (product type `Watch`, handle `w-`).
 * Retail from supplier unit cost only. Hours comps are not used.
 * Aftermarket, no-papers, iced-out, naked-comment, Power Watch LLC, and
 * Uncle Manny LLC rows are excluded at normalize. Missing cost → hold with
 * tag `pricing-review`; existing Shopify price is left alone.
 *
 * Retail is the lowest $100 price that still leaves a share of the selling
 * price after `EBAY_WATCH_FEE` and seller-paid shipping. Shipping is free to
 * the buyer: postage, signature, and packing are the flat amount, and jewelry
 * insurance is the rate times the sale. Carriers cap ordinary watch coverage
 * near $1,000, so the insurance is a third-party policy at about 1% of the sale.
 *
 * A price of $10,000 or under leaves 10% of the sale. Above $10,000 it leaves
 * 5%. The price does not step down as cost rises, so it can sit at $10,000
 * while that leftover eases from 10% to 5%.
 *
 * A stock-number ceiling in `WATCH_RETAIL_CAP_BY_STOCK` may lower that price
 * only while the eBay sale still nets at least cost after shipping. A ceiling
 * that would lose money is ignored.
 */
export const EBAY_WATCH_FEE = {
  perOrderUsd: 0.4,
  /** Each rate applies only to the slice of the price inside the band. */
  bands: [
    { upToUsd: 1_000, rate: 0.15 },
    { upToUsd: 7_500, rate: 0.065 },
    { upToUsd: Number.POSITIVE_INFINITY, rate: 0.03 },
  ],
} as const;

export const WATCH_SALE = {
  /**
   * Share of the selling price left after cost, the eBay watch fee, and
   * shipping, once the price is above `higherMarginMaxPriceUsd`.
   */
  minNetMarginOfPrice: 0.05,
  /** A selling price at or under this keeps the higher margin. */
  higherMarginMaxPriceUsd: 10_000,
  /** Share left when the selling price is at or under $10,000. */
  higherMinNetMarginOfPrice: 0.1,
  /** Seller-paid postage, signature, and packing. The buyer is not charged. */
  shippingFlatUsd: 120,
  /** Third-party jewelry insurance as a share of the selling price. */
  shippingInsuranceRate: 0.01,
} as const;

/**
 * Retail ceiling, in USD, for feed stock numbers whose chart price sits above
 * the highest comparable ask on record, whose cost still fits under that ask,
 * and whose ceiling still nets at least cost after `EBAY_WATCH_FEE` and
 * seller-paid shipping. Rounded down to $100 so the site price is at or under
 * the ask. 114200 (RW3087) and 126234 (T3691) stay on the chart: the ask there
 * is under cost once the fee and shipping are taken out.
 * Keyed by stock number, not reference: a sibling of the same reference that
 * is already under the ask keeps the chart.
 */
export const WATCH_RETAIL_CAP_BY_STOCK: Readonly<Record<string, number>> = {
  T3489: 10_600, // 116234
  T3559: 14_900, // 124060
  T3652: 15_800, // 116713LN
  T3690: 15_900, // 116613LN
  RW3084: 16_500, // 116613LB
  RW3103: 16_500, // 116613LB
  T3590: 26_400, // 116610LV
  RW3100: 49_000, // 126618LB
};

/**
 * Market anchors for feed watches: the median US dealer asking price for the
 * same reference and condition tier (Bob's, The 1916 Company, Watchfinder,
 * WatchGuys, Chrono24 US dealers, eBay Buy It Now), collected 2026-10-12.
 * Merchant decision 2026-10-12: price at the median dealer ask, raise-only.
 *
 *   retail = max(cost-rule retail, min(anchor, cost-rule retail × (1 + maxRaisePct)))
 *
 * The cost rule (`WATCH_SALE`) stays the floor, so an anchor can only lift a
 * price, never lower it. A stock-number ceiling in `WATCH_RETAIL_CAP_BY_STOCK`
 * still wins. An anchor needs at least `minSamples` asks behind it, expires
 * after `maxAgeDays`, and applies only to a watch with a known condition
 * (Unworn or Pre-Owned); anything else keeps the cost rule.
 *
 * Keyed by reference with no case, spaces, or `-0002` dial suffix. Refresh the
 * table by pull request against this file; stale anchors stop applying.
 */
export interface WatchMarketAnchor {
  /** Median dealer ask in USD, rounded to $100. */
  preownedUsd?: number;
  unwornUsd?: number;
  /** Asks behind the median (smallest tier). */
  samples: number;
}

export const WATCH_MARKET = {
  asOf: '2026-10-12',
  maxAgeDays: 45,
  minSamples: 4,
  /** An anchor lifts a price by at most this share of the cost-rule price. */
  maxRaisePct: 0.15,
} as const;

export const WATCH_MARKET_ANCHORS: Readonly<Record<string, WatchMarketAnchor>> = {
  '124060': { preownedUsd: 13_500, samples: 11 },
  '126231': { preownedUsd: 16_300, samples: 7 },
  '126331': { preownedUsd: 18_400, samples: 7 },
  '126333': { preownedUsd: 17_200, samples: 6 },
  '126334': { preownedUsd: 14_200, samples: 6 },
  '116610LN': { preownedUsd: 12_700, samples: 20 },
  '116610LV': { preownedUsd: 23_500, samples: 4 },
  '116613LB': { preownedUsd: 15_700, samples: 5 },
  '126710BLNR': { preownedUsd: 19_200, samples: 5 },
  '126713GRNR': { preownedUsd: 22_400, samples: 7 },
  '326933': { preownedUsd: 24_000, samples: 5 },
  '336934': { preownedUsd: 25_000, unwornUsd: 24_900, samples: 6 },
  '126500LN': { unwornUsd: 38_100, samples: 6 },
};

export const WATCH = {
  /** Tag applied when pricing returns no_cost. */
  reviewTag: 'pricing-review',
  sale: WATCH_SALE,
  retailCapByStock: WATCH_RETAIL_CAP_BY_STOCK,
  market: WATCH_MARKET,
  marketAnchors: WATCH_MARKET_ANCHORS,
} as const;

/**
 * Lab-grown jewelry (finished pieces — Peaceful Diamonds / lab-tagged SKUs).
 * Distinct from loose Lab-Grown Diamond feed items priced by
 * `LOOSE_LAB_GROWN`.
 * Not sourced from the Belgium Dia diamond API.
 *
 *   engagement-style rings: retail = round(cost × 2.75) to the dollar
 *   everything else:        retail = cost × 2 (rounded to cents)
 *
 * Merchant decision 2026-11-27: the rule matches the live catalog. Every
 * costed engagement-style ring (solitaire SO, hidden halo HH, three-stone 3,
 * side-stone shank SDS: e.g. RG14YSOOV150PNS, RG14WHHRD150P, RG14W3OV150HMPNS,
 * RG14YSDSEM75RDBEW) sits at cost × 2.75 rounded to the dollar; bracelets,
 * necklaces, earrings, eternity bands and fashion rings (BC, NK, ER, EB,
 * RG..SP..) sit at cost × 2. The ring is recognised from the supplier SKU,
 * with or without the LMNY-MTO- made-to-order prefix.
 *
 * Cost is the merchant's wholesale / invoice cost on the piece (Shopify
 * Cost per item when recorded). Do not apply stone, watch, Back Vault, or
 * Royal Chain rules to these products.
 */
export const LAB_GROWN_JEWELRY = {
  vendors: ['Peaceful Diamonds'] as const,
  /** Common Peaceful Diamonds SKU prefixes observed on the store. */
  skuPrefixes: ['BC14', 'NK14'] as const,
  /** retail = cost × this, for everything except engagement-style rings. */
  costMultiple: 2,
  /** retail = round(cost × this) for engagement-style rings. */
  engagementRingCostMultiple: 2.75,
  /** Supplier SKU of an engagement-style ring: metal code then SO, HH, 3 or SDS. */
  engagementRingSku: /^(?:LMNY-MTO-)?RG(?:10|14|18)(?:TT|W|Y|R)(?:SO|HH|3|SDS)/,
} as const;

/** True when a lab-grown jewelry SKU is an engagement-style ring (cost × 2.75). */
export function isLabGrownEngagementRingSku(sku: string | null | undefined): boolean {
  return LAB_GROWN_JEWELRY.engagementRingSku.test((sku ?? '').trim().toUpperCase());
}

/** Retail for lab-grown jewelry from recorded wholesale cost. */
export function labGrownJewelryRetailFromCost(costUsd: number, sku?: string | null): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    throw new Error(`Lab-grown jewelry pricing: invalid cost ${costUsd}`);
  }
  const ticket = isLabGrownEngagementRingSku(sku)
    ? Math.round(costUsd * LAB_GROWN_JEWELRY.engagementRingCostMultiple)
    : Math.round(costUsd * LAB_GROWN_JEWELRY.costMultiple * 100) / 100;
  return roundRetailUpToTen(ticket);
}

/**
 * Merchant decision 2026-12-08 (#540): follow Belgium Dia's smaller natural
 * feed once, then keep the 20% guard. Its API returned 24,391 natural stones
 * on Dec 3 morning and 6,195 since (the XX partner stones with no New York
 * location were cut), leaving 17,796 listings held. A run may archive those
 * only while all of these hold: it fetched at least `minRows` natural rows,
 * it plans no more than `maxRemovals` natural archives (this backlog, not a
 * new drop on top of it), and it runs before `until`. It archives at most
 * `archivesPerRun` per run. Anything else, and every lab run, keeps the guard,
 * so a later drop from the new baseline trips it again. Archive, never delete.
 */
export const ACCEPTED_DIAMOND_FEED_DROPS = {
  natural: { minRows: 5000, maxRemovals: 18000, until: '2026-12-10T04:00:00Z', archivesPerRun: 3000 },
} as const;

/** Quality gates for stones (natural and lab). Worst grade allowed through. */
export const STONE_GATES = {
  worstColor: 'L',
  worstClarity: 'SI2',
  /** Grading labs we list (merchant decision 2026-10-15: every loose stone carries IGI or GIA). */
  allowedLabs: ['IGI', 'GIA'],
} as const;

/**
 * Watch brands that are merchandised under their own storefront collections /
 * Timepieces nav links. Brands outside this list still import (priced the
 * same way) but are tagged `other-watch-brand` and land in the automated
 * "Other Watch Brands" collection.
 *
 * Case-insensitive match.
 */
export const WATCH_BRANDS: string[] = [
  'Rolex',
  'Patek Philippe',
  'Audemars Piguet',
  'Vacheron Constantin',
  'A. Lange & Söhne',
  'Cartier',
  'Omega',
  'Jaeger-LeCoultre',
  'IWC',
  'Breguet',
  'Piaget',
  'Panerai',
  'Hublot',
  'Richard Mille',
  'Tudor',
  'Breitling',
  'Chopard',
  'Girard-Perregaux',
  'Zenith',
  'Ulysse Nardin',
];

/**
 * The Back Vault (estate / vintage designer jewelry, src/backvault/).
 *
 * Merchant decision 2026-11-11: the store sells each piece at the price the
 * supplier shows on its own website, and LMNY buys it at one third off that
 * price.
 *
 *   retail = supplier listed price (+ markupOverListedUsd, which is 0)
 *   cost   = supplier listed price × (1 − tradeDiscount) = two thirds of it
 *
 * The cost is written to Shopify **Cost per item** (`inventoryItem.cost`) so
 * margin shows next to Price in Admin. It is never public.
 *
 * Until 2026-11-11 the listed price was recorded as the cost and retail was
 * cost + $500, or the midpoint with Robinson's Jewelers when the same stock
 * number was on their site. That comparison is switched off
 * (`competitor.enabled`): the sync no longer reads their catalogue. With it
 * on, a matched piece prices at max((listed + competitor) / 2, flat retail).
 * The match key is the supplier stock number (src/backvault/competitor.ts),
 * never a fuzzy title match.
 */
export const BACKVAULT: {
  readonly tradeDiscount: number;
  readonly markupOverListedUsd: number;
  readonly competitor: { readonly enabled: boolean; readonly name: string; readonly baseUrl: string };
} = {
  /** Share of the supplier's listed price LMNY does not pay: one third off. */
  tradeDiscount: 1 / 3,
  /** Dollars added to the supplier's listed price. 0: retail matches the supplier. */
  markupOverListedUsd: 0,
  competitor: {
    enabled: false,
    name: "Robinson's Jewelers",
    baseUrl: 'https://robinsonsjewelers.com',
  },
};

/**
 * Vendor catalogs read weekly from each vendor's public Shopify products.json
 * (src/vendors/, workflow vendor-catalog-sync.yml). Merchant decisions
 * 2026-11-18:
 *
 *   retail = vendor's current price × priceFactor   (1: match the vendor)
 *
 * Prices follow the vendor up or down. A piece the vendor no longer lists,
 * or lists with no available variant, moves to DRAFT; it is never
 * reactivated automatically. Cost per item is not written: the trade cost
 * for these vendors is not recorded yet.
 *
 * Guards: a vendor price of 0 ("contact for pricing") is never written; a
 * single change larger than maxPriceChangeShare is held for review; a vendor
 * whose drafts would exceed maxDraftShare of its active items (minimum
 * minDraftBrake) gets no drafts that run.
 */
export interface VendorCatalogConfig {
  readonly key: string;
  readonly name: string;
  readonly baseUrl: string;
  /**
   * Tag every product imported from this vendor carries. Neutral on purpose:
   * tags and SKUs are public (/products/<handle>.js), so neither may name the
   * supplier. The supplier's name lives only in the admin-only $app.supplier.
   */
  readonly importTag: string;
  /** Earlier tags that named the supplier; still read until the rename job has run. */
  readonly legacyImportTags?: readonly string[];
  /** Our variant SKU is `${skuPrefix}${vendor variant id}` when set. */
  readonly skuPrefix?: string;
  /** Earlier SKU prefixes that named the supplier; still matched. */
  readonly legacySkuPrefixes?: readonly string[];
  /** Untagged products imported before the tag existed, matched by SKU. */
  readonly legacySkus?: readonly string[];
  readonly priceFactor: number;
}

export const VENDOR_CATALOG_SYNC: {
  readonly vendors: readonly VendorCatalogConfig[];
  readonly maxPriceChangeShare: number;
  readonly maxDraftShare: number;
  readonly minDraftBrake: number;
} = {
  vendors: [
    {
      key: 'alyce',
      name: 'Alyce Jewels',
      baseUrl: 'https://alycejewels.com',
      importTag: 'vendor-a-import',
      legacyImportTags: ['alyce-import'],
      skuPrefix: 'VA-',
      legacySkuPrefixes: ['ALYCE-'],
      priceFactor: 1,
    },
    {
      key: 'eric-originals',
      name: 'Eric Originals',
      baseUrl: 'https://ericoriginals.com',
      importTag: 'vendor-b-import',
      legacyImportTags: ['eric-originals-import'],
      legacySkus: ['R8708', 'R8212', 'P3559', 'P2491', 'R8000'],
      priceFactor: 1,
    },
    { key: 'namdar', name: 'Namdar Diamonds', baseUrl: 'https://www.namdardiamondsusa.com', importTag: 'vendor-c-import', legacyImportTags: ['namdar-import'], priceFactor: 1 },
  ],
  maxPriceChangeShare: 0.5,
  maxDraftShare: 0.2,
  minDraftBrake: 3,
};

/**
 * Royal Chain basic chains ONLY (AGENTS.md section 2a and recipe H).
 * Retail is a straight multiple of the wholesale cost read from the
 * merchant's Royal Chain trade account. Only trending items are imported,
 * never a whole category.
 *
 *   retail = roundUpTo10(cost × 2)
 *
 * Merchant decision 2026-11-27, effective 2 December 2026 (after the LMNY20
 * sale): × 3 → × 2, because the chains sat well above Brilliant Earth and
 * Blue Nile for the same width and length and none sold in six months. The
 * live chains were priced to the nearest $10 above, so rounding is $10
 * (the earlier code said $5). Reprice list: docs/pricing/2026-12-02-chain-reprice.csv.
 *
 * This multiple applies to no other source. Watches, loose stones, and
 * Back Vault pieces have their own rules above; Laura Milman fine
 * jewelry and hand-imported estate pieces are merchant-set and have no
 * automated rule. Lab-grown jewelry uses `LAB_GROWN_JEWELRY` (×2, engagement-style rings ×2.75). A new
 * supplier gets its own constant here, never this one.
 */
export const SUPPLIER_INTAKE = {
  supplier: 'Royal Chain',
  costMultiple: 2,
  roundUpToUsd: 10,
} as const;

export function supplierRetailFromCost(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    throw new Error(`Supplier pricing: invalid cost ${costUsd}`);
  }
  const raw = costUsd * SUPPLIER_INTAKE.costMultiple;
  return roundRetailUpToTen(Math.ceil(raw / SUPPLIER_INTAKE.roundUpToUsd) * SUPPLIER_INTAKE.roundUpToUsd);
}

/**
 * Engagement-ring settings sold without a center stone, for a shopper who
 * pairs the ring with a loose diamond (theme: snippets/ring-diamond-pairing,
 * one hidden "setting-only" variant per ring, SKU SET-<ring handle>).
 * Merchant decision 2026-10-02: retail = setting cost × 3, labor to set the
 * shopper's diamond included in that price. Rounded to the nearest dollar;
 * no other rounding was specified. Merchant decision 2026-10-08: × 3 → × 2.25
 * (paired with loose lab-grown 3× → 3.5×).
 *
 *   retail = round(cost × 2.25)
 *
 * Settings only. It is not the Royal Chain rule above, and it never prices a
 * complete ring with its own center stone.
 */
export const SETTING_ONLY = {
  costMultiple: 2.25,
  /** Flat add-on in USD for the 18K option on a setting listed in 14K. */
  upcharge18kUsd: 250,
  /** Optional upgrade from 14K only when the design lacks platinum. */
  upchargePlatinumUsd: 500,
} as const;

export function settingPlatinumRetailFrom14kRetail(retail14kUsd: number, includesPlatinum: boolean): number | null {
  if (includesPlatinum) return null;
  if (!Number.isFinite(retail14kUsd) || retail14kUsd <= 0) {
    throw new Error('Invalid 14K setting retail');
  }
  return Math.round((retail14kUsd + SETTING_ONLY.upchargePlatinumUsd) * 100) / 100;
}

export function setting18kRetailFrom14kRetail(retail14kUsd: number): number {
  if (!Number.isFinite(retail14kUsd) || retail14kUsd <= 0) {
    throw new Error(`Setting 18K pricing: invalid 14K retail ${retail14kUsd}`);
  }
  return retail14kUsd + SETTING_ONLY.upcharge18kUsd;
}

export function settingOnlyRetailFromCost(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    throw new Error(`Setting-only pricing: invalid cost ${costUsd}`);
  }
  return roundRetailUpToTen(Math.round(costUsd * SETTING_ONLY.costMultiple));
}

/**
 * LGD certified colored loose lab diamonds. Merchant decision 2026-10-22: the
 * same graduated tiers as white loose lab-grown (`labRetailMultipleFromCost`),
 * rounded to the dollar; was 3.5x cost from 2026-10-11.
 */
export const LGD_COLOR_DIAMONDS = { welcomeDiscountPct: 0.1 } as const;

/** Dollar ticket from the loose lab-grown tiers, before the $10 round-up. */
export function coloredLabTicketFromCost(costUsd: number): number {
  return Math.round(costUsd * labRetailMultipleFromCost(costUsd));
}

export function coloredLabRetailFromCost(costUsd: number): number {
  return roundRetailUpToTen(coloredLabTicketFromCost(costUsd));
}


/** Skylab retail for finished jewelry or for the net wholesale cost of a setting. */
export const SKYLAB_RETAIL_MULTIPLE = 2.25;

export function skylabRetailFromCost(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) {
    throw new Error(`Skylab pricing: invalid cost ${costUsd}`);
  }
  return roundRetailUpToTen(Math.round(Math.round(costUsd * 100) * SKYLAB_RETAIL_MULTIPLE) / 100);
}

/** Supplier reference pricing for made-to-order ring designs in the builder. */
export const BUILDER_RING_DESIGNS = {
  skylab: { retailMultipleOfNetWholesale: SKYLAB_RETAIL_MULTIPLE },
  alyce: { estimatedCostShareOfRegularRetail: 0.5, priceShareOfRegularRetail: 0.8 },
} as const;

export function builderRingDesignPricing(source: keyof typeof BUILDER_RING_DESIGNS, listedCents: number, centerCostCents?: number) {
  if (!Number.isSafeInteger(listedCents) || listedCents <= 0) return null;
  if (source === 'skylab') {
    if (centerCostCents === undefined || !Number.isSafeInteger(centerCostCents) || centerCostCents <= 0 || centerCostCents >= listedCents) return null;
    const costCents = listedCents - centerCostCents;
    const retailCents = Math.round(roundRetailUpToTen(Math.round(costCents * BUILDER_RING_DESIGNS.skylab.retailMultipleOfNetWholesale) / 100) * 100);
    return Number.isSafeInteger(retailCents) ? { retailCents, costCents, estimatedCost: true } : null;
  }
  const { estimatedCostShareOfRegularRetail, priceShareOfRegularRetail } = BUILDER_RING_DESIGNS.alyce;
  return {
    retailCents: Math.round(roundRetailUpToTen(Math.round(listedCents * priceShareOfRegularRetail) / 100) * 100),
    costCents: Math.round(listedCents * estimatedCostShareOfRegularRetail),
    estimatedCost: true,
  };
}
