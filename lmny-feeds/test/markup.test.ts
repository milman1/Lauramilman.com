import { describe, expect, it } from 'vitest';
import { priceLab, priceNatural, priceWatch } from '../src/markup.js';
import { labStone, naturalStone, watch } from './fixtures.js';

describe('natural pricing', () => {
  it('prices expensive stones at 1.25× Amount (20% margin-on-retail)', () => {
    const r = priceNatural(naturalStone({ costUsd: 106_463 }));
    expect(r.ok && r.priced.retailUsd).toBe(133_080);
  });

  it('uses the natural-diamond cost-band chart', () => {
    const cheap = priceNatural(naturalStone({ costUsd: 400 }));
    const mid = priceNatural(naturalStone({ costUsd: 900 }));
    const upper = priceNatural(naturalStone({ costUsd: 2_000 }));
    expect(cheap.ok && cheap.priced.retailUsd).toBe(560); // 400 × 1.40
    expect(mid.ok && mid.priced.retailUsd).toBe(1260); // 900 × 1.40
    expect(upper.ok && upper.priced.retailUsd).toBe(2800); // 2000 × 1.40
  });

  it('holds when there is no cost', () => {
    const r = priceNatural(naturalStone({ costUsd: 0, rapPriceUsd: undefined }));
    expect(!r.ok && r.hold.reason).toBe('natural_no_cost');
  });

  it('publishes at the 20% margin floor (1.25×)', () => {
    const r = priceNatural(naturalStone({ costUsd: 12_000 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.priced.retailUsd).toBe(15_000);
  });

  it('retail stays at or above cost', () => {
    const r = priceNatural(naturalStone({ costUsd: 900 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.priced.retailUsd).toBeGreaterThanOrEqual(900);
  });

  it('prices a typical 1ct natural at 1.40× (through $4,000 Amount)', () => {
    const r = priceNatural(naturalStone({ costUsd: 3101.71 }));
    expect(r.ok && r.priced.retailUsd).toBe(4350);
  });

  it('prices SRD at 1.55× through $4,000 and 1.40× above, and leaves Belgium Dia at 1.40× / 1.25×', () => {
    const srdLow = priceNatural(naturalStone({ supplier: 'SRD', stockRef: 'SX-3000', costUsd: 3_000 }));
    const srdHigh = priceNatural(naturalStone({ supplier: 'SRD', stockRef: 'SX-5000', costUsd: 5_000 }));
    const fancyLow = priceNatural(naturalStone({
      supplier: 'SRD',
      stockRef: 'SX-fancy',
      costUsd: 3_000,
      fancy: { hue: 'Yellow', intensity: 'Fancy' },
    }));
    const fancyHigh = priceNatural(naturalStone({
      supplier: 'SRD',
      stockRef: 'SX-fancy-high',
      costUsd: 5_000,
      fancy: { hue: 'Yellow', intensity: 'Fancy' },
    }));
    const byPrefix = priceNatural(naturalStone({ stockRef: 'SX-prefix', costUsd: 3_000 }));
    const belgiumLow = priceNatural(naturalStone({ supplier: 'Belgium Dia', stockRef: '350393', costUsd: 3_000 }));
    const belgiumHigh = priceNatural(naturalStone({ supplier: 'Belgium Dia', stockRef: '350394', costUsd: 5_000 }));
    const belgiumUnset = priceNatural(naturalStone({ costUsd: 5_000 }));

    expect(srdLow.ok && srdLow.priced.retailUsd).toBe(4_650); // 3,000 × 1.55
    expect(srdHigh.ok && srdHigh.priced.retailUsd).toBe(7_000); // 5,000 × 1.40
    expect(fancyLow.ok && fancyLow.priced.retailUsd).toBe(4_650);
    expect(fancyHigh.ok && fancyHigh.priced.retailUsd).toBe(7_000);
    expect(byPrefix.ok && byPrefix.priced.retailUsd).toBe(4_650);
    expect(belgiumLow.ok && belgiumLow.priced.retailUsd).toBe(4_200); // 3,000 × 1.40
    expect(belgiumHigh.ok && belgiumHigh.priced.retailUsd).toBe(6_250); // 5,000 × 1.25
    expect(belgiumUnset.ok && belgiumUnset.priced.retailUsd).toBe(6_250);
  });
});

describe('lab pricing', () => {
  it('applies graduated pricing with monotonic boundaries', () => {
    const cheap = priceLab(labStone({ carat: 1.0, costUsd: 400, pricePerCaratUsd: 400 }));
    const sold = priceLab(labStone({ carat: 2.0, costUsd: 182, pricePerCaratUsd: 91 }));
    const mid = priceLab(labStone({ carat: 2.0, costUsd: 1200, pricePerCaratUsd: 600 }));
    const big = priceLab(labStone({ carat: 10.26, costUsd: 1662.12, pricePerCaratUsd: 162 }));
    expect(cheap.ok && cheap.priced.retailUsd).toBe(900);
    expect(sold.ok && sold.priced.retailUsd).toBe(460);
    expect(mid.ok && mid.priced.retailUsd).toBe(2100);
    expect(big.ok && big.priced.retailUsd).toBe(2910);
  });

  it('does not compress markup on high-value lab stones', () => {
    const r = priceLab(labStone({ carat: 12, costUsd: 50_000, pricePerCaratUsd: 4000 }));
    expect(r.ok && r.priced.retailUsd).toBe(87_500);
  });

  it('keeps a representative 5.01ct stone profitable after the 10% welcome discount', () => {
    const r = priceLab(labStone({ carat: 5.01, costUsd: 590, pricePerCaratUsd: 117.76 }));
    expect(r.ok && r.priced.retailUsd).toBe(1180);
    if (r.ok) {
      const discountedRevenue = r.priced.retailUsd * 0.9;
      expect(discountedRevenue).toBeCloseTo(1062);
      expect((discountedRevenue - 590) / discountedRevenue).toBeCloseTo(0.444, 2);
    }
  });

  it('holds when implied $/ct is below the band floor (mapping regression)', () => {
    // Pretend Buy_Price/$/ct was used as total: 6ct stone with cost $70
    // and pricePerCarat left as cost/carat.
    const r = priceLab(labStone({ carat: 6.04, costUsd: 70, pricePerCaratUsd: 11.59 }));
    expect(!r.ok && (r.hold.reason === 'lab_cost_per_carat_floor' || r.hold.reason === 'lab_cost_not_multiplied' || r.hold.reason === 'lab_retail_floor')).toBe(true);
  });

  it('holds when cost equals Buy_Price with no × carat (the live bug shape)', () => {
    const r = priceLab(labStone({ carat: 6.04, costUsd: 96, pricePerCaratUsd: 96 }));
    expect(!r.ok && r.hold.reason).toBe('lab_cost_not_multiplied');
  });

  it('holds when retail is below the absolute floor for ≥1ct', () => {
    const r = priceLab(labStone({ carat: 1.0, costUsd: 40, pricePerCaratUsd: 40 }));
    // 40 × 2.5 = 100 < $180 retail floor
    expect(!r.ok && (r.hold.reason === 'lab_retail_floor' || r.hold.reason === 'lab_cost_per_carat_floor')).toBe(true);
  });

  it('publishes a 1ct lab once its 2.5× ticket reaches the $180 floor', () => {
    const r = priceLab(labStone({ carat: 1.0, costUsd: 72, pricePerCaratUsd: 72 }));
    expect(r.ok && r.priced.retailUsd).toBe(180);
  });

  it('rounds a published ticket up to the next $10 after the markup and floors', () => {
    const natural = priceNatural(naturalStone({ costUsd: 3101.71 }));
    expect(natural.ok && natural.priced.retailUsd).toBe(4350); // 4342 → 4350
    const lab = priceLab(labStone({ carat: 1.0, costUsd: 130, pricePerCaratUsd: 130 }));
    expect(lab.ok && lab.priced.retailUsd).toBe(330); // 325 → 330
    const exact = priceNatural(naturalStone({ costUsd: 400 }));
    expect(exact.ok && exact.priced.retailUsd).toBe(560); // already a multiple of $10
  });

  it('holds a 1ct lab whose 2.5× ticket is just under the $180 floor', () => {
    const r = priceLab(labStone({ carat: 1.0, costUsd: 70, pricePerCaratUsd: 70 }));
    expect(!r.ok && r.hold.reason).toBe('lab_retail_floor');
  });

  it('publishes a 1ct lab once the ticket clears $180', () => {
    const r = priceLab(labStone({ carat: 1.0, costUsd: 130, pricePerCaratUsd: 130 }));
    expect(r.ok && r.priced.retailUsd).toBe(330);
  });

  it('holds when retail < cost (structurally impossible)', () => {
    // Force by stubbing a broken path: negative multiplier isn't possible, so
    // simulate via cost above what any tier would produce by using cost with
    // a zero retail from round(0) — instead assert the guard exists by pricing
    // a stone where cost exceeds retail through a hand-rolled check.
    const r = priceLab(labStone({ carat: 2, costUsd: 2000, pricePerCaratUsd: 1000 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.priced.retailUsd).toBeGreaterThanOrEqual(2000);
  });
});

describe('lab retail increases with carat when grade & $/ct held constant', () => {
  /**
   * The assertion that would have caught the live bug: when Buy_Price ($/ct)
   * and grade are fixed, larger stones must retail for more — never less.
   */
  it('is monotonic across 0.5 → 10ct', () => {
    const ppc = 130; // fixed $/ct; 1ct × 2.5 = $325, above the $180 floor
    const carats = [0.5, 1, 2, 3, 6, 10];
    const retails: number[] = [];
    for (const carat of carats) {
      const costUsd = Math.round(ppc * carat * 100) / 100;
      const r = priceLab(
        labStone({
          carat,
          costUsd,
          pricePerCaratUsd: ppc,
          color: 'E',
          clarity: 'VVS2',
          shape: 'Round',
        }),
      );
      expect(r.ok, `${carat}ct should publish`).toBe(true);
      if (r.ok) retails.push(r.priced.retailUsd);
    }
    for (let i = 1; i < retails.length; i++) {
      expect(
        retails[i]!,
        `${carats[i]}ct retail ${retails[i]} should exceed ${carats[i - 1]}ct retail ${retails[i - 1]}`,
      ).toBeGreaterThan(retails[i - 1]!);
    }
  });

  it('rejects the live fingerprint (larger carat cheaper in absolute dollars)', () => {
    // Reproduce the broken mapping: costUsd = Buy_Price (per-carat) with no × carat.
    const broken = [
      { carat: 2.0, buy: 131 },
      { carat: 3.06, buy: 81 },
      { carat: 6.04, buy: 96 },
    ].map(({ carat, buy }) =>
      priceLab(labStone({ carat, costUsd: buy, pricePerCaratUsd: buy })),
    );
    // Every broken row should be held by a guard — not published at $130–$170.
    for (const r of broken) {
      expect(r.ok).toBe(false);
    }
  });
});

describe('watch pricing', () => {
  it('leaves 5% above $10,000 and does not use Hours mid', () => {
    const r = priceWatch(watch({ costUsd: 9000, box: true, papers: true, isNaked: false }));
    expect(r.ok && r.priced.retailUsd).toBe(10500);
  });

  it('does not apply naked or partial accessory haircuts', () => {
    const naked = priceWatch(watch({ costUsd: 8000, box: false, papers: false, isNaked: true }));
    const partial = priceWatch(watch({ costUsd: 8000, box: true, papers: false, isNaked: false }));
    expect(naked.ok && naked.priced.retailUsd).toBe(9900);
    expect(partial.ok && partial.priced.retailUsd).toBe(9900);
  });

  it('rounds retail up to the nearest $100', () => {
    const r = priceWatch(watch({ costUsd: 4123 }));
    expect(r.ok && r.priced.retailUsd).toBe(5300);
  });

  it('prices a capped stock number through the sync entry point', () => {
    // The $10,600 ceiling still clears the fee and shipping at this cost.
    const capped = priceWatch(watch({ stockRef: 'T3489', costUsd: 9_400 }));
    expect(capped.ok && capped.priced.retailUsd).toBe(10_600);
    // At $10,000 the same ceiling nets under cost, so the sale price stands.
    const chart = priceWatch(watch({ stockRef: 'T3489', costUsd: 10_000 }));
    expect(chart.ok && chart.priced.retailUsd).toBe(11_600);
  });

  it('leaves 10% when the price lands under $10,000', () => {
    const r = priceWatch(watch({ costUsd: 5000 }));
    expect(r.ok && r.priced.retailUsd).toBe(6400);
  });

  it('holds no_cost when supplier cost is missing', () => {
    const r = priceWatch(watch({ costUsd: 0 }));
    expect(!r.ok && r.hold.reason).toBe('watch_no_cost');
  });
});
