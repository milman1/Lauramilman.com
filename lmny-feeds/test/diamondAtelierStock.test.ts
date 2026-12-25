import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DIAMOND_ATELIER_LAB, labRetailMultipleFromCost } from '../config/pricing.js';
import { assertCompleteAtelier, atelierHash, atelierInput, atelierMedia, atelierStone, normalizeAtelier, planAtelier, type AtelierStone, type StoreStone } from '../src/diamondAtelierStock.js';
import { sourceHealthy } from '../src/labListingContinuity.js';
import { ownsLgd } from '../src/lgd-color/catalog.mjs';
import { isSeparatelyOwnedHandle } from '../src/stockV7Ownership.js';

const row = (over: Record<string, unknown> = {}) => ({
  PACKET_NO: 'T-1-1', STONE_STAGE: 'Stock', DEAL_STAGE: 'A', SHAPE: 'Oval', WGT: 2, COLOR: 'E', ICOLOR: 'E', COLOR_DESC: null,
  PURITY: 'VS1', LAB: 'IGI', PREFIX: 'Cvd', REPORT_NO: '700000001', CERT_LINK: 'https://www.igi.org/verify-your-report/?r=700000001',
  NET_RATE: 100, NET_VALUE: 200, POLISH: 'EX', SYMM: 'EX', FLS: 'NON', MEASUREMENT: '9.80-7.10*4.40', TABLE_PER: 60, DEPTH_PER: 62,
  VIDEO_PATH: 'https://www.gemview.online/index.html?d=T-1-1', ...over,
});
const pink = (over: Record<string, unknown> = {}) => row({
  PACKET_NO: 'T-2-2', COLOR: 'Pink', ICOLOR: 'Fancy Intense', COLOR_DESC: 'FANCY INTENSE PINK', REPORT_NO: '700000002',
  CERT_LINK: 'https://www.igi.org/verify-your-report/?r=700000002', ...over,
});
const ok = (r: Record<string, unknown>, s: 'white' | 'color' = 'white') => {
  const stone = atelierStone(r, s);
  if (typeof stone === 'string') throw new Error(stone);
  return stone;
};
const similar = (price: number, over: Partial<StoreStone> = {}): StoreStone => ({
  id: 'gid://x/9', handle: 'lg-b1', status: 'ACTIVE', shape: 'Oval', carat: '2.05', color: 'E', clarity: 'VS1', lab: 'IGI', certificate: 'LG600000009', price, ...over,
});
const listed = (s: AtelierStone, over: Partial<StoreStone> = {}): StoreStone => ({
  id: 'gid://x/1', handle: s.handle, status: 'ACTIVE', shape: s.item.shape, carat: String(s.item.carat), color: s.item.color, clarity: s.item.clarity,
  lab: 'IGI', certificate: s.item.certNumber, price: s.priced.retailUsd, supplier: 'Diamond Atelier', hash: atelierHash(s), imageUrl: 'https://cdn.shopify.com/a.jpg', variantId: 'v', ...over,
});

describe('Diamond Atelier rows', () => {
  it('prices a white stone on the loose lab tiers', () => {
    const s = ok(row());
    expect(s).toMatchObject({ handle: 'lg-qx-t-1-1', collection: 'white', priced: { retailUsd: 500 } });
    expect(s.item).toMatchObject({ stockRef: 'QX-T-1-1', certNumber: 'LG700000001', supplier: 'Diamond Atelier', shape: 'Oval', polish: 'Excellent', fluorescence: 'None' });
    expect(DIAMOND_ATELIER_LAB.retailMultipleFromCost).toBe(labRetailMultipleFromCost);
  });

  it('lists a color stone only when the full phrase is exactly its intensity and hue', () => {
    expect(ok(pink(), 'color')).toMatchObject({ handle: 'lg-color-qx-t-2-2', item: { color: 'Fancy Intense Pink' } });
    expect(atelierStone(pink({ COLOR_DESC: 'FANCY INTENSE BROWNISH PINK' }), 'color')).toBe('color_not_exact');
  });

  it.each([
    [{ STONE_STAGE: 'Memo' }, 'unavailable'], [{ DEAL_STAGE: 'WP' }, 'unavailable'], [{ LAB: 'GIA' }, 'lab_not_igi'],
    [{ LAB: 'NO-CERT' }, 'lab_not_igi'], [{ PREFIX: 'Nd' }, 'not_lab_grown'], [{ SHAPE: 'Kite' }, 'shape'], [{ NET_VALUE: null }, 'no_price'],
    [{ NET_VALUE: 100 }, 'cost_mismatch'], [{ REPORT_NO: '12' }, 'certificate'], [{ PURITY: 'I1' }, 'clarity'], [{ COLOR: 'M' }, 'grading'],
    [{ VIDEO_PATH: null }, 'photo_or_video'], [{ VIDEO_PATH: 'https://v360.in/diamondview.aspx?d=1' }, 'photo_or_video'], [{ NET_RATE: 5, NET_VALUE: 10 }, 'price_guard'],
  ])('holds %j as %s', (over, reason) => expect(atelierStone(row(over), 'white')).toBe(reason));

  it('builds photo and video addresses only from a clean viewer id', () => {
    expect(atelierMedia('https://www.gemview.online/index.html?d=A-1')).toEqual({ image: 'https://www.gemview.online/imaged/A-1/still.jpg', video: 'https://www.gemview.online/imaged/A-1/video.mp4' });
    expect(atelierMedia('https://www.gemview.online/index.html?d=../x')).toBeNull();
  });

  it('counts a repeated report once', () => {
    const r = normalizeAtelier([row(), row({ PACKET_NO: 'T-9' })], []);
    expect(r.stones).toHaveLength(1);
    expect(r.holds).toEqual({ duplicate_in_feed: 1 });
  });

  it('refuses a partial read', () => {
    const inv = (n: number, total: number, stoppedBecause: 'empty_page' | 'max_pages' = 'empty_page') =>
      ({ rows: Array(n).fill({}), pages: 1, responseKeys: [], duplicateRows: 0, stoppedBecause, summary: [{ TBL_RECD: total }] });
    expect(() => assertCompleteAtelier(inv(16000, 16142), 'white')).not.toThrow();
    expect(() => assertCompleteAtelier(inv(9000, 16142), 'white')).toThrow(/incomplete/);
    expect(() => assertCompleteAtelier(inv(16142, 16142, 'max_pages'), 'white')).toThrow(/incomplete/);
    expect(() => assertCompleteAtelier(inv(10, 10), 'color')).toThrow(/incomplete/);
  });
});

describe('Diamond Atelier plan', () => {
  const s = ok(row());

  it('lists a stone with no similar stone, or up to 10% above our median', () => {
    expect(planAtelier([s], [])).toMatchObject({ create: [s], noMatch: 1 });
    expect(planAtelier([s], [similar(455)])).toMatchObject({ create: [s], withinLimit: 1 });
    expect(planAtelier([s], [similar(454)])).toMatchObject({ create: [], holds: { over_similar_price: 1 } });
    expect(planAtelier([s], [similar(500, { color: 'F' }), similar(100, { carat: '2.5' }), similar(100, { status: 'ARCHIVED' })]).noMatch).toBe(1);
  });

  it('holds a stone with only near matches above 1.5 times their price per carat', () => {
    // 2ct at $500, so a near match of the same size may cost no less than $333.33.
    const near = (price: number, over: Partial<StoreStone> = {}) => similar(price, { carat: '2', color: 'F', clarity: 'VS2', ...over });
    expect(planAtelier([s], [near(334)])).toMatchObject({ create: [s], noMatch: 1 });
    expect(planAtelier([s], [near(332)])).toMatchObject({ create: [], holds: { over_near_price: 1 } });
    for (const far of [{ color: 'G' }, { clarity: 'SI1' }, { carat: '2.3' }, { shape: 'Pear' }, { color: 'Fancy Pink' }, { handle: 'lg-qx-z' }]) {
      expect(planAtelier([s], [near(100, far)]).create).toEqual([s]);
    }
    // An exact match decides on its own.
    expect(planAtelier([s], [similar(500), near(100)]).withinLimit).toBe(1);
  });

  it('compares a color stone with near matches of the same hue', () => {
    const c = ok(pink(), 'color');
    const near = (color: string) => similar(100, { carat: '2', color });
    expect(planAtelier([c], [near('Fancy Vivid Pink')]).holds).toEqual({ over_near_price: 1 });
    expect(planAtelier([c], [near('Fancy Vivid Blue')]).create).toEqual([c]);
  });

  it('never compares our own Diamond Atelier stones with each other', () => {
    expect(planAtelier([s], [similar(100, { handle: 'lg-qx-z' })]).create).toEqual([s]);
  });

  it('skips a report another supplier already has live', () => {
    expect(planAtelier([s], [similar(900, { certificate: 'LG700000001' })])).toMatchObject({ create: [], holds: { already_listed: 1 } });
  });

  it('leaves a matching listing alone, updates a price, and archives a stone that left', () => {
    expect(planAtelier([s], [listed(s)])).toMatchObject({ unchanged: 1, create: [], update: [], archive: [] });
    expect(planAtelier([s], [listed(s, { price: 1 })]).update).toMatchObject([{ rewrite: true, activate: false }]);
    expect(planAtelier([s], [listed(s, { status: 'DRAFT' })]).update).toMatchObject([{ rewrite: false, activate: true }]);
    expect(planAtelier([], [listed(s), similar(1)]).archive.map((p) => p.handle)).toEqual([s.handle]);
  });
});

describe('Diamond Atelier listings', () => {
  const inputs = [ok(row()), ok(pink(), 'color')].map((s) => atelierInput(s, undefined, '2026-12-23T00:00:00Z', 'gid://shopify/Location/1'));

  it('creates drafts with zero tracked stock, a private supplier and no eBay tag', () => {
    for (const input of inputs) {
      expect(input.status).toBe('DRAFT');
      expect(input.tags).toContain('stone-feed-q');
      expect(input.tags).not.toContain('ebay');
      expect(input.metafields).toContainEqual({ namespace: '$app', key: 'supplier', type: 'single_line_text_field', value: 'Diamond Atelier' });
      expect(input.variants).toMatchObject([{ inventoryPolicy: 'CONTINUE', inventoryItem: { tracked: true }, inventoryQuantities: [{ quantity: 0 }] }]);
    }
    expect(inputs[0]!.tags).toContain('lmny-feed');
    expect(inputs[1]!.tags).toEqual(expect.arrayContaining(['colored-stone-feed', 'Colored Lab-Grown Diamond']));
  });

  it('names the supplier nowhere public', () => {
    for (const input of inputs) {
      const metafields = (input.metafields as Array<{ namespace: string }>).filter((m) => m.namespace !== '$app');
      expect(JSON.stringify({ ...input, metafields })).not.toMatch(/atelier/i);
    }
  });

  it('keeps every other sync away from these stones', () => {
    for (const handle of ['lg-qx-t-1-1', 'lg-color-qx-t-2-2']) {
      expect(isSeparatelyOwnedHandle(handle)).toBe(true);
      expect(sourceHealthy({ handle }, { lab: true, natural: true, lgd: true, srd: true })).toBe(false);
    }
    expect(ownsLgd({ handle: 'lg-color-qx-t-2-2', tags: ['colored-stone-feed'] })).toBe(false);
    expect(ownsLgd({ handle: 'lg-color-123', tags: ['colored-stone-feed'] })).toBe(true);
  });
});

it('the public report carries no cost', () => {
  const script = readFileSync(new URL('../scripts/sync-diamond-atelier.ts', import.meta.url), 'utf8');
  expect(script).not.toMatch(/costUsd|NET_VALUE|NET_RATE/);
});
