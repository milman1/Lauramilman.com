import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SRD_NATURAL, STONE_TIERS } from '../config/pricing.js';
import { dedupeByCert } from '../src/certDedup.js';
import { diffCatalog } from '../src/diff.js';
import {
  applySrdArchiveGuard,
  fancyColorLabel,
  fetchSrdRows,
  isSrdHandle,
  normalizeSrd,
  parseSrdPayload,
  SRD_ENDPOINT,
  srdEnabled,
} from '../src/feeds/srd.js';
import { priceNatural } from '../src/markup.js';
import { buildProductSetInput, handleFor, metafieldsFor, seoDescriptionFor, seoTitleFor, tagsFor, titleFor } from '../src/product.js';
import { supplierForHandle } from '../src/supplierBackfill.js';
import type { CatalogEntry, Publishable, StoneItem } from '../src/types.js';

const sample = JSON.parse(
  readFileSync(new URL('./fixtures/srd-sample.json', import.meta.url), 'utf8'),
) as { TABLE: Record<string, unknown>[] };

const rows = sample.TABLE;

function stone(stockNo: number): StoneItem {
  const { items } = normalizeSrd(rows.filter((row) => row.StockNo === stockNo));
  const item = items[0];
  if (!item || item.kind === 'watch') throw new Error(`expected stone ${stockNo}`);
  return item;
}

function publicText(item: StoneItem): string {
  const priced = priceNatural(item);
  if (!priced.ok) throw new Error(priced.hold.reason);
  const input = buildProductSetInput(item, priced.priced, '2026-12-02T00:00:00.000Z');
  const fields = (input.metafields as Array<{ namespace: string; key: string; value: string }>).filter(
    (field) => !(field.namespace === '$app' && field.key === 'supplier'),
  );
  return JSON.stringify({ ...input, metafields: fields });
}

describe('SRD feed gate', () => {
  it('is off unless SYNC_FEEDS lists srd', () => {
    expect(srdEnabled('natural,lab,watch')).toBe(false);
    expect(srdEnabled('natural, lab, watch, srd')).toBe(true);
    expect(srdEnabled(undefined)).toBe(false);
  });

  it('uses the natural loose chart and no other multiplier', () => {
    expect(SRD_NATURAL.tiers).toBe(STONE_TIERS);
  });
});

describe('SRD parsing and gates', () => {
  const { items, holds } = normalizeSrd(rows);

  it('keeps GIA and IGI white and fancy stones and drops HRD and ungraded', () => {
    expect(items.map((item) => item.stockRef).sort()).toEqual(['SX-4802372', 'SX-5300367', 'SX-7204928', 'SX-9601768']);
    expect(holds.map((hold) => [hold.stockRef, hold.reason])).toEqual([
      ['SX-7203806', 'lab_not_igi_gia'],
      ['SX-9600906', 'lab_not_igi_gia'],
    ]);
    expect(holds.find((hold) => hold.stockRef === 'SX-7203806')?.detail).toBe('HRD');
  });

  it('prices Amount with the natural tiers', () => {
    const priced = items.map((item) => {
      if (item.kind === 'watch') throw new Error('watch');
      const result = priceNatural(item);
      if (!result.ok) throw new Error(result.hold.reason);
      return [item.stockRef, item.costUsd, result.priced.retailUsd];
    });
    expect(priced).toEqual([
      ['SX-4802372', 2821.63, 3950],
      ['SX-5300367', 5051.93, 6315],
      ['SX-7204928', 796.25, 1115],
      ['SX-9601768', 1347.19, 1886],
    ]);
  });

  it('builds a collision-free natural SKU and admin-only supplier', () => {
    const gia = stone(4802372);
    expect(gia).toMatchObject({
      kind: 'natural',
      stockRef: 'SX-4802372',
      shape: 'Pear',
      color: 'D',
      clarity: 'SI2',
      lab: 'GIA',
      certNumber: '6551637889',
      supplier: 'SRD',
      videoUrls: [],
    });
    expect(gia.imageUrls[0]).toMatch(/still\.jpg$/);
    expect(gia.certUrl).toMatch(/6551637889\.pdf$/);
    expect(handleFor(gia)).toBe('nd-sx-4802372');
    expect(isSrdHandle(handleFor(gia))).toBe(true);
    expect(supplierForHandle(handleFor(gia))).toBe('SRD');
    expect(supplierForHandle('nd-350393')).toBe('Belgium Dia');
    expect(supplierForHandle('lg-lu-1')).toBe('LGD');
    expect(titleFor(gia)).toBe('1.51ct Pear Natural Diamond — D SI2, GIA Certified');
  });

  it('maps a long cushion onto Cushion and an IGI grade onto the natural title', () => {
    const cushion = stone(5300367);
    expect(cushion.shape).toBe('Cushion');
    expect(cushion.color).toBe('K');
    expect(titleFor(cushion)).toBe('2.01ct Cushion Natural Diamond — K VS1, GIA Certified');
    const igi = stone(7204928);
    expect(igi).toMatchObject({ lab: 'IGI', cut: 'Very Good', polish: 'Excellent', fluorescence: 'None' });
    expect(titleFor(igi)).toBe('1.01ct Heart Natural Diamond — G SI2, IGI Certified');
  });

  it('writes a fancy natural grade instead of the letter FANCY', () => {
    const fancy = stone(9601768);
    expect(fancyColorLabel(rows[3]!)).toBe('Fancy Brownish Yellow');
    expect(fancy).toMatchObject({
      color: 'Fancy Brownish Yellow',
      shape: 'Cushion',
      clarity: 'VS1',
      lab: 'GIA',
      supplier: 'SRD',
    });
    expect(titleFor(fancy)).toBe('1.2ct Cushion Natural Diamond — Fancy Brownish Yellow VS1, GIA Certified');
    expect(seoTitleFor(fancy).length).toBeLessThanOrEqual(60);
    expect(seoTitleFor(fancy)).toMatch(/GIA/);
    expect(seoDescriptionFor(fancy).length).toBeLessThanOrEqual(160);
    expect(tagsFor(fancy)).not.toContain('colored-stone-feed');
    expect(tagsFor(fancy)).not.toContain('FANCY');
  });

  it('never puts stone location, the supplier, or the HTML viewer on a public field', () => {
    const pdp = readFileSync(new URL('../../sections/main-product-diamond.liquid', import.meta.url), 'utf8');
    expect(pdp).not.toMatch(/stone_location|diamond_location|m\.location/i);
    for (const item of items) {
      if (item.kind === 'watch') continue;
      const text = publicText(item);
      expect(text).not.toMatch(/\b(NY|MUM|Mumbai|SRD|srd\.world|Diamond District)\b/);
      expect(text).not.toContain('Location');
      expect(text).not.toContain('Vision360.html');
      const priced = priceNatural(item);
      if (!priced.ok) throw new Error(priced.hold.reason);
      const fields = metafieldsFor(item, priced.priced, 'h', '2026-12-02T00:00:00.000Z');
      expect(fields).toContainEqual(expect.objectContaining({ namespace: '$app', key: 'supplier', value: 'SRD' }));
      expect(fields.find((field) => field.key === 'video_url')).toBeUndefined();
      const input = buildProductSetInput(item, priced.priced, '2026-12-02T00:00:00.000Z');
      expect(JSON.stringify(input.files)).toMatch(/still\.jpg/);
      expect(String((input.variants as Array<{ sku: string }>)[0]?.sku)).toMatch(/^SX-/);
    }
  });

  it('holds a mismatched total, a treated stone, an unavailable stone, and a color below L', () => {
    const base = { ...rows[0]! };
    const { holds: badCost } = normalizeSrd([{ ...base, Amount: 100 }]);
    expect(badCost.map((hold) => hold.reason)).toEqual(['cost_mismatch']);
    const { holds: treated } = normalizeSrd([{ ...base, StockNo: 4802373, TREATMENT: 'HPHT' }]);
    expect(treated.map((hold) => hold.reason)).toEqual(['not_natural']);
    const { holds: gone } = normalizeSrd([{ ...base, StockNo: 4802374, Status: 'HOLD' }]);
    expect(gone.map((hold) => hold.reason)).toEqual(['unavailable']);
    const { items: kept, holds: warm } = normalizeSrd([{ ...base, StockNo: 4802375, Color: 'M' }]);
    expect(kept).toEqual([]);
    expect(warm.map((hold) => hold.reason)).toEqual(['color_below_floor']);
  });
});

describe('SRD certificate dedup', () => {
  const priced = (stockRef: string, cost: number, retail: number, supplier?: string): Publishable => ({
    item: {
      kind: 'natural',
      stockRef,
      shape: 'Pear',
      carat: 1.51,
      color: 'D',
      clarity: 'SI2',
      lab: 'GIA',
      certNumber: '6551637889',
      costUsd: cost,
      imageUrls: [],
      videoUrls: [],
      supplier,
    },
    priced: { retailUsd: retail, marginPct: 0.25 },
  });

  it('lists one natural stone per GIA report, from the cheaper supplier', () => {
    const belgium = priced('350393', 3000, 4200);
    const srd = priced('SX-4802372', 2821.63, 3950, 'SRD');
    const { kept, holds } = dedupeByCert([belgium, srd], new Set());
    expect(kept).toEqual([srd]);
    expect(holds).toEqual([{ kind: 'natural', stockRef: '350393', reason: 'listed_from_other_supplier' }]);
  });

  it('does not collapse a natural report into a lab-grown report', () => {
    const natural = priced('SX-1', 1000, 1400, 'SRD');
    const lab: Publishable = {
      item: { ...(natural.item as StoneItem), kind: 'lab', stockRef: 'LU-1', supplier: 'LGD' },
      priced: natural.priced,
    };
    expect(dedupeByCert([natural, lab], new Set()).kept).toHaveLength(2);
  });
});

describe('SRD fetch', () => {
  it('posts an empty filter set over https and does not log the token', async () => {
    const fetcher = (async (url: string, init?: RequestInit) => {
      expect(url).toBe(SRD_ENDPOINT);
      expect(url.startsWith('https://')).toBe(true);
      expect(init?.method).toBe('POST');
      expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/x-www-form-urlencoded');
      const body = String(init?.body);
      expect(body).toContain('Token=super-secret-token');
      expect(body).toContain('Shape=');
      expect(body).not.toContain('NY');
      return new Response(JSON.stringify({ MESSAGE: [{ ErrorCode: '1', ErrorMessage: 'Success' }], TABLE: [] }), { status: 200 });
    }) as typeof fetch;
    await expect(fetchSrdRows('super-secret-token', fetcher)).resolves.toEqual([]);
  });

  it('refuses a failed response without echoing the token', async () => {
    const fetcher = (async () => {
      throw new Error('connect Token=super-secret-token');
    }) as typeof fetch;
    await expect(fetchSrdRows('super-secret-token', fetcher)).rejects.toThrow(/request failed \(Error\)/);
    await expect(fetchSrdRows('super-secret-token', fetcher)).rejects.toThrow(/^(?!.*super-secret-token)/s);
  });

  it('requires the success code before reading TABLE', () => {
    expect(() => parseSrdPayload({ MESSAGE: [{ ErrorCode: '0' }], TABLE: rows })).toThrow(/unsuccessful/);
    expect(parseSrdPayload({ MESSAGE: [{ ErrorCode: '1' }], TABLE: [{ StockNo: 1 }] })).toEqual([{ StockNo: 1 }]);
  });
});

describe('SRD archive segment', () => {
  function entry(handle: string, status = 'ACTIVE'): CatalogEntry {
    return {
      id: `gid://shopify/Product/${handle}`,
      handle,
      status,
      contentHash: 'h',
      tags: ['lmny-feed'],
      mediaCount: 1,
      imageCount: 1,
      videoCount: 0,
    };
  }

  it('protects SRD stones when the SRD fetch did not succeed', () => {
    const catalog = [entry('nd-sx-1'), entry('nd-100')];
    const decisions = diffCatalog([], catalog, new Set(['natural']), new Set());
    applySrdArchiveGuard(decisions, catalog, {
      srdOk: false,
      belgiumNaturalFetched: true,
      desiredHandles: new Set(),
      presentHandles: new Set(),
    });
    expect(decisions.find((d) => d.handle === 'nd-sx-1')).toMatchObject({ action: 'skip', reason: 'feed_unavailable' });
    expect(decisions.find((d) => d.handle === 'nd-100')).toMatchObject({ action: 'archive', reason: 'left_feed' });
  });

  it('archives an SRD stone that left the feed even when Belgium natural did not fetch', () => {
    const catalog = [entry('nd-sx-1'), entry('nd-sx-2', 'ARCHIVED'), entry('nd-9')];
    const decisions = diffCatalog([{ handle: 'nd-sx-9', contentHash: 'new' }], catalog, new Set(), new Set(['nd-sx-9']));
    applySrdArchiveGuard(decisions, catalog, {
      srdOk: true,
      belgiumNaturalFetched: false,
      desiredHandles: new Set(['nd-sx-9']),
      presentHandles: new Set(['nd-sx-9']),
    });
    expect(decisions.find((d) => d.handle === 'nd-sx-1')).toMatchObject({ action: 'archive', reason: 'left_feed' });
    expect(decisions.find((d) => d.handle === 'nd-sx-2')).toMatchObject({ action: 'skip', reason: 'already_archived' });
    expect(decisions.find((d) => d.handle === 'nd-9')).toMatchObject({ action: 'skip', reason: 'feed_unavailable' });
  });
});
