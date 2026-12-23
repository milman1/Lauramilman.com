import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dedupeByCert } from '../src/certDedup.js';
import {
  fetchSrdRows,
  isSrdHandle,
  listingLeak,
  MIN_SRD_ROWS,
  normalizeSrd,
  parseSrdPayload,
  SRD_ENDPOINT,
  srdEnabled,
} from '../src/feeds/srd.js';
import { priceNatural } from '../src/markup.js';
import {
  buildProductSetInput,
  handleFor,
  metafieldsFor,
  seoTitleFor,
  tagsFor,
  titleFor,
} from '../src/product.js';
import { supplierForHandle } from '../src/supplierBackfill.js';
import type { Publishable, StoneItem } from '../src/types.js';

const sample = JSON.parse(
  readFileSync(new URL('./fixtures/srd-sample.json', import.meta.url), 'utf8'),
) as { TABLE: Array<Record<string, unknown>> };

const rows = sample.TABLE;

function byStock(stock: string): StoneItem {
  const { items } = normalizeSrd(rows);
  const item = items.find((stone) => stone.stockRef === stock);
  if (!item) throw new Error(`missing ${stock}`);
  return item;
}

function publicJson(item: StoneItem): string {
  const priced = priceNatural(item);
  if (!priced.ok) throw new Error(priced.hold.reason);
  const input = buildProductSetInput(item, priced.priced, '2026-12-02T00:00:00.000Z');
  const fields = (input.metafields as Array<{ namespace: string; key: string; value: string }>)
    .filter((field) => field.namespace !== '$app');
  return JSON.stringify({
    title: input.title,
    handle: input.handle,
    tags: input.tags,
    description: input.descriptionHtml,
    seo: input.seo,
    sku: (input.variants as Array<{ sku: string }>)[0]?.sku,
    fields,
    files: input.files,
  });
}

describe('SRD feed gate', () => {
  it('is off unless SYNC_FEEDS lists srd', () => {
    expect(srdEnabled('natural,lab,watch')).toBe(false);
    expect(srdEnabled('natural, lab, watch, srd')).toBe(true);
    expect(srdEnabled(undefined)).toBe(false);
  });

  it('parses the live TABLE payload', () => {
    expect(parseSrdPayload(sample)).toHaveLength(6);
  });

  it('refuses a non-success message and a short snapshot', async () => {
    expect(() => parseSrdPayload({ MESSAGE: [{ ErrorMessage: 'Invalid Token', ErrorCode: '0' }], TABLE: [] })).toThrow(/refused/);
    const token = 'super-secret-token';
    const fetcher = (async () => new Response(JSON.stringify({ MESSAGE: [{ ErrorMessage: 'Success', ErrorCode: '1' }], TABLE: rows }), { status: 200 })) as unknown as typeof fetch;
    await expect(fetchSrdRows(token, fetcher, 1)).rejects.toThrow(new RegExp(`< ${MIN_SRD_ROWS}`));
  });

  it('posts an https form with an empty filter and keeps the token out of errors', async () => {
    const token = 'super-secret-token';
    let seen: { url: string; method: string; type: string | null; body: string } | undefined;
    const fetcher = (async (url: string, init?: RequestInit) => {
      seen = {
        url: String(url),
        method: init?.method ?? 'GET',
        type: new Headers(init?.headers).get('content-type'),
        body: String(init?.body ?? ''),
      };
      return new Response(`denied ${token}`, { status: 500 });
    }) as unknown as typeof fetch;
    await expect(fetchSrdRows(token, fetcher, 1)).rejects.toThrow(/HTTP 500/);
    try {
      await fetchSrdRows(token, fetcher, 1);
    } catch (err) {
      expect(String(err)).not.toContain(token);
      expect(String(err)).not.toContain('api.srd.world');
    }
    expect(seen?.url).toBe(SRD_ENDPOINT);
    expect(seen?.method).toBe('POST');
    expect(seen?.type).toContain('application/x-www-form-urlencoded');
    const params = new URLSearchParams(seen?.body);
    expect(params.get('Token')).toBe(token);
    expect(params.get('Shape')).toBe('');
    expect(params.get('Lab')).toBe('');
    expect(params.get('FromSize')).toBe('');
    const previous = process.env.SRD_API_URL;
    process.env.SRD_API_URL = 'http://api.srd.world/webservice.asmx/GetSearchDiamond_JSON';
    await expect(fetchSrdRows(token, fetcher, 1)).rejects.toThrow(/https/);
    if (previous === undefined) delete process.env.SRD_API_URL;
    else process.env.SRD_API_URL = previous;
  });
});

describe('SRD normalize', () => {
  const { items, holds } = normalizeSrd(rows);

  it('keeps GIA and IGI and drops HRD and ungraded', () => {
    expect(items.map((item) => item.stockRef).sort()).toEqual(['SX-4802372', 'SX-5300367', 'SX-7204928', 'SX-9601768']);
    expect(holds.map((hold) => [hold.stockRef, hold.reason, hold.detail])).toEqual([
      ['SX-7203806', 'lab_not_igi_gia', 'HRD'],
      ['SX-9600906', 'lab_not_igi_gia', '(blank)'],
    ]);
  });

  it('prices white stones on the SRD Amount tiers', () => {
    const small = byStock('SX-4802372');
    const large = byStock('SX-5300367');
    expect(small.costUsd).toBe(2821.63);
    expect(large.costUsd).toBe(5051.93);
    const smallPrice = priceNatural(small);
    const largePrice = priceNatural(large);
    expect(smallPrice.ok && smallPrice.priced.retailUsd).toBe(4380); // 2,821.63 × 1.55 → 4,374 → 4,380
    expect(largePrice.ok && largePrice.priced.retailUsd).toBe(7080); // 5,051.93 × 1.40 → 7,073 → 7,080
  });

  it('uses a collision-free SKU and handle and an admin-only supplier', () => {
    const stone = byStock('SX-4802372');
    expect(handleFor(stone)).toBe('nd-sx-4802372');
    expect(isSrdHandle(handleFor(stone))).toBe(true);
    expect(supplierForHandle(handleFor(stone))).toBe('SRD');
    expect(stone.supplier).toBe('SRD');
    expect(stone.lab).toBe('GIA');
    expect(stone.certNumber).toBe('6551637889');
    expect(stone.shape).toBe('Pear');
    expect(stone.fancy).toBeUndefined();
    expect(tagsFor(stone)).toContain('lmny-feed');
    expect(tagsFor(stone)).not.toContain('colored-natural-feed');
    const priced = priceNatural(stone);
    if (!priced.ok) throw new Error(priced.hold.reason);
    const supplier = metafieldsFor(stone, priced.priced, 'h', '2026-12-02T00:00:00.000Z')
      .find((field) => field.namespace === '$app' && field.key === 'supplier');
    expect(supplier?.value).toBe('SRD');
  });

  it('maps long cushion onto Cushion and keeps the 360 viewer off the image list', () => {
    const stone = byStock('SX-5300367');
    expect(stone.shape).toBe('Cushion');
    expect(stone.imageUrls[0]).toMatch(/\/still\.jpg$/);
    expect(stone.videoUrls[0]).toMatch(/Vision360\.html/);
    expect(stone.imageUrls.join(' ')).not.toMatch(/\.html/);
  });

  it('titles a fancy natural with intensity, overtone, and hue', () => {
    const stone = byStock('SX-9601768');
    expect(stone.fancy).toEqual({ hue: 'Yellow', intensity: 'Fancy', overtone: 'Brownish' });
    expect(stone.color).toBe('Fancy Brownish Yellow');
    expect(titleFor(stone)).toBe('1.2ct Cushion Natural Diamond — Fancy Brownish Yellow VS1, GIA Certified');
    const seo = seoTitleFor(stone);
    expect(seo.length).toBeLessThanOrEqual(60);
    expect(seo).toMatch(/Yellow/);
    expect(seo).toMatch(/\| GIA$/);
    expect(tagsFor(stone)).toEqual(expect.arrayContaining(['colored-natural-feed', 'Yellow', 'Fancy', 'Brownish', 'Cushion', 'GIA']));
    expect(tagsFor(stone)).not.toContain('lmny-feed');
    const priced = priceNatural(stone);
    expect(priced.ok && priced.priced.retailUsd).toBe(2090); // 1,347.19 × 1.55 → 2,088 → 2,090
  });

  it('never puts the stone city, the supplier, or Diamond District on the public product', () => {
    for (const item of items) {
      expect(listingLeak(item)).toBeNull();
      const json = publicJson(item);
      expect(json).not.toMatch(/\bMUM\b|\bMumbai\b|\bNY\b|\bNew York\b/i);
      expect(json).not.toMatch(/diamond district/i);
      expect(json).not.toMatch(/\bSRD\b|srd\.world/i);
      expect(json).not.toMatch(/"key":"location"/i);
      expect(json).not.toContain('Location');
    }
  });

  it('holds a cost that does not match per-carat times carat, and a stone that is not available or natural', () => {
    const mismatch = { ...rows[0], Amount: 100 };
    const memo = { ...rows[0], StockNo: 1, Status: 'MEMO' };
    const treated = { ...rows[0], StockNo: 2, TREATMENT: 'HPHT' };
    const parcel = { ...rows[0], StockNo: 3, STOCKTYPE: 'PARCEL' };
    const noVideo = { ...rows[3], StockNo: 4, VIDEOURL: '' };
    const { items: kept, holds: refused } = normalizeSrd([mismatch, memo, treated, parcel, noVideo]);
    expect(kept).toEqual([]);
    expect(refused.map((hold) => hold.reason)).toEqual(['cost_mismatch', 'unavailable', 'treatment', 'stock_type', 'photo_or_video']);
  });
});

describe('natural certificate dedup', () => {
  const stone = (stockRef: string, cost: number, retail: number): Publishable => ({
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
    },
    priced: { retailUsd: retail, marginPct: 0.25 },
  });

  it('lists one natural stone per GIA report, from the cheaper supplier', () => {
    const belgium = stone('B4802372', 3000, 4200);
    // These retails are dedupe inputs. 3,950 is the lower ticket, so SRD stays.
    const srd = stone('SX-4802372', 2821.63, 3950);
    const { kept, holds } = dedupeByCert([belgium, srd], new Set());
    expect(kept).toEqual([srd]);
    expect(holds).toEqual([{ kind: 'natural', stockRef: 'B4802372', reason: 'listed_from_other_supplier' }]);
  });

  it('keeps Belgium Dia when the SRD chart tickets a lower cost above the Belgium Dia price', () => {
    const price = (stockRef: string, costUsd: number, supplier: string): Publishable => {
      const item: StoneItem = {
        kind: 'natural',
        stockRef,
        shape: 'Pear',
        carat: 1.51,
        color: 'D',
        clarity: 'SI2',
        lab: 'GIA',
        certNumber: '6551637889',
        costUsd,
        imageUrls: [],
        videoUrls: [],
        supplier,
      };
      const priced = priceNatural(item);
      if (!priced.ok) throw new Error(priced.hold.reason);
      return { item, priced: priced.priced };
    };
    const belgium = price('B4802372', 3000, 'Belgium Dia');
    const srd = price('SX-4802372', 2821.63, 'SRD');
    expect(belgium.priced.retailUsd).toBe(4200); // 3,000 × 1.40
    expect(srd.priced.retailUsd).toBe(4380); // 2,821.63 × 1.55 → 4,374 → 4,380
    const { kept, holds } = dedupeByCert([belgium, srd], new Set());
    expect(kept).toEqual([belgium]);
    expect(holds).toEqual([{ kind: 'natural', stockRef: 'SX-4802372', reason: 'listed_from_other_supplier' }]);
  });

  it('does not treat a lab-grown report number as the same natural stone', () => {
    const natural = stone('SX-1', 1000, 1400);
    const lab: Publishable = {
      item: { ...(natural.item as StoneItem), kind: 'lab', stockRef: 'LU-1', lab: 'GIA' },
      priced: natural.priced,
    };
    expect(dedupeByCert([natural, lab], new Set()).kept).toHaveLength(2);
  });
});
