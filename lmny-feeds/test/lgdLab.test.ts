import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { dedupeByCert } from '../src/certDedup.js';
import { isLgdHandle, lgdLabEnabled, normalizeLgdLab, normalizeLgdLabInquiries } from '../src/feeds/lgd.js';
import { handleFor, metafieldsFor, titleFor } from '../src/product.js';
import { lgdInquiryRows } from '../src/lgd-inquiries.js';
import { priceLab } from '../src/markup.js';
import { supplierForHandle } from '../src/supplierBackfill.js';
import type { Publishable, StoneItem } from '../src/types.js';

const row = (over: Record<string, unknown> = {}) => ({
  Stock_No: '600123', Availability: 'Available', Shape: 'OVAL', Weight: '2.01', Color: 'E', Clarity: 'VS1',
  Lab: 'IGI', Cut_Grade: 'EX', Polish: 'EX', Symmetry: 'EX', Fluorescence_Intensity: 'NONE',
  Measurements: '9.80x7.10x4.40', TABLE_PER: '60', DEPTH_PER: '62', Certificate: '',
  CertificateLink: 'https://dna3.example.in/x_y/LG612345678.pdf',
  ImageLink: 'https://cdn.example.com/a.jpg', VideoLink: 'https://cdn.example.com/a.mp4',
  Buy_Price: '100', Buy_Price_Total: '201', Rap_Price: '9999', ...over,
});

describe('LGD white lab stones', () => {
  it('is off unless SYNC_FEEDS lists lgd-lab', () => {
    expect(lgdLabEnabled('natural,lab,watch')).toBe(false);
    expect(lgdLabEnabled('natural, lab, watch, lgd-lab')).toBe(true);
    expect(lgdLabEnabled(undefined)).toBe(false);
  });

  it('builds a lab stone with an LGD SKU, lg-lu- handle, cert from the PDF name, and admin-only supplier', () => {
    const { items, holds } = normalizeLgdLab([row()]);
    expect(holds).toEqual([]);
    const s = items[0] as StoneItem;
    expect(s).toMatchObject({ kind: 'lab', stockRef: 'LU-600123', costUsd: 201, certNumber: 'LG612345678', lab: 'IGI', supplier: 'LGD' });
    expect(handleFor(s)).toBe('lg-lu-600123');
    expect(isLgdHandle(handleFor(s))).toBe(true);
    expect(supplierForHandle(handleFor(s))).toBe('LGD');
    const priced = priceLab(s);
    expect(priced.ok).toBe(true);
    const fields = metafieldsFor(s, (priced as { priced: Publishable['priced'] }).priced, 'h', '2026-11-30T00:00:00Z');
    expect(fields).toContainEqual(expect.objectContaining({ namespace: '$app', key: 'supplier', value: 'LGD' }));
    expect(titleFor(s)).not.toMatch(/lgd|belgium/i);
  });

  it('holds memo stones and a total that disagrees with per-carat x weight', () => {
    const { items, holds } = normalizeLgdLab([row({ Availability: 'Memo' }), row({ Stock_No: '2', Buy_Price_Total: '500' })]);
    expect(items).toEqual([]);
    expect(holds.map((h) => [h.stockRef, h.reason])).toEqual([['LU-600123', 'unavailable'], ['LU-2', 'cost_mismatch']]);
  });
});

describe('one listing per IGI report', () => {
  const stone = (stockRef: string, cost: number, retail: number, supplier?: string): Publishable => ({
    item: { kind: 'lab', stockRef, shape: 'Oval', carat: 2, color: 'E', clarity: 'VS1', lab: 'IGI', certNumber: 'LG612345678', costUsd: cost, imageUrls: [], videoUrls: [], supplier } as StoneItem,
    priced: { retailUsd: retail, marginPct: 0.5 },
  });

  it('lists the cheaper supplier', () => {
    const bd = stone('B1', 300, 675);
    const lgd = stone('LU-1', 250, 600, 'LGD');
    const { kept, holds } = dedupeByCert([bd, lgd], new Set());
    expect(kept).toEqual([lgd]);
    expect(holds).toEqual([{ kind: 'lab', stockRef: 'B1', reason: 'listed_from_other_supplier' }]);
  });

  it('keeps the live listing unless the other is at least 2% cheaper', () => {
    const bd = stone('B1', 300, 675);
    const lgd = stone('LU-1', 298, 670, 'LGD');
    expect(dedupeByCert([bd, lgd], new Set(['lg-b1'])).kept).toEqual([bd]);
    const cheaper = stone('LU-1', 250, 600, 'LGD');
    expect(dedupeByCert([bd, cheaper], new Set(['lg-b1'])).kept).toEqual([cheaper]);
  });

  it('leaves stones without a report number alone', () => {
    const a = stone('B1', 300, 675); (a.item as StoneItem).certNumber = undefined;
    const b = stone('LU-1', 250, 600, 'LGD'); (b.item as StoneItem).certNumber = undefined;
    expect(dedupeByCert([a, b], new Set()).kept).toHaveLength(2);
  });
});

describe('LGD inquiry-only inventory', () => {
  it('recognizes only explicit memo/hold and retains existing Shopify pricing gates', () => {
    const input = [row({ Availability: 'memo' }), row({ Stock_No: '7', Availability: 'ON HOLD' }),
      row({ Stock_No: '8', Availability: 'Sold' }), row({ Stock_No: '9', Availability: 'On memo', Buy_Price_Total: '400' }),
      row({ Stock_No: '10' }), row({ Stock_No: '11', Availability: 'Hold' }), row({ Stock_No: '11' })];
    expect(normalizeLgdLab(input).items.map(s => s.stockRef)).toEqual(['LU-10', 'LU-11']);
    expect(normalizeLgdLabInquiries(input).map(s => s.stockRef)).toEqual(['LU-600123', 'LU-7']);
  });
  it('excludes live products and duplicate IGI numbers and exposes only the public inquiry fields', () => {
    const items = normalizeLgdLabInquiries([row({ Availability: 'Hold' }), row({ Stock_No: '7', Availability: 'Memo' })]);
    const active = new Map([['lg-lu-600123', 'ACTIVE']]);
    const catalog = [{ handle: 'lg-lu-600123', gradingLab: 'IGI', certNumber: 'LG612345678' }];
    expect(lgdInquiryRows(items, catalog, active, [])).toEqual([]);
    expect(lgdInquiryRows(items, [], new Map(), [items[0]!])).toEqual([]);
    const result = lgdInquiryRows(items, catalog, new Map([['lg-lu-600123', 'ARCHIVED']]), []);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ stock_ref: 'LU-600123', shape: 'Oval', carat: 2.01, retail_usd: 452 });
    expect(Object.keys(result[0]!).sort()).toEqual(['carat', 'clarity', 'color', 'cut', 'lab', 'retail_usd', 'shape', 'stock_ref'].sort());
  });
});

it('keeps inquiry rows out of ordinary product and ring lookups', () => {
  const edge = readFileSync(new URL('../supabase/functions/diamonds/index.ts', import.meta.url), 'utf8');
  const storefront = readFileSync(new URL('../../assets/diamond-storefront.js', import.meta.url), 'utf8');
  const shopifyLookup = edge.slice(edge.indexOf('if (stockRef)'), edge.indexOf('const kind ='));
  expect(shopifyLookup).toContain('.from("stones")');
  expect(shopifyLookup).toContain('.eq("available", true)');
  expect(shopifyLookup).not.toContain('diamond_inquiries');
  expect(edge).toContain('if (inquiry) return json({ inquiry_stones');
  const ui = storefront.slice(storefront.indexOf('async function loadInquiryPage'), storefront.indexOf('async function load()'));
  expect(ui).toContain('>Confirm availability</button>');
  expect(ui).toContain('data-reserve-stone');
  expect(ui).not.toMatch(/data-buy-handle|data-add-handle|\/products\/|builderActions/);
});

it('uses USD consistently for the inquiry card and its prefilled estimate even in a GBP session', async () => {
  const source = readFileSync(new URL('../../assets/diamond-storefront.js', import.meta.url), 'utf8');
  const result = { innerHTML: '', addEventListener() {} };
  let toggle: () => void = () => { throw new Error('Inquiry toggle was not registered'); };
  const shelf = {
    open: false,
    querySelector: () => result,
    addEventListener(_event: string, handler: () => void) { toggle = handler; },
  };
  const root = {
    dataset: { apiBase: 'https://inventory.example/diamonds', currency: 'GBP' },
    querySelector: (selector: string) => selector === '[data-diamond-inquiry-list]' ? shelf : null,
  };
  const form = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const fetch = async (url: string) => Response.json(url.includes('inquiry_only=1') ?
    { inquiry_stones: [{ stock_ref: 'LU-42', shape: 'Round', carat: 2, color: 'F', clarity: 'VS1', retail_usd: 625 }], total_pages: 1 } :
    { stones: [], total: 0, total_pages: 1 });
  runInNewContext(source, {
    AbortController, URLSearchParams, setTimeout, clearTimeout, fetch,
    document: { getElementById: (id: string) => id === 'lm-diamond-api' ? root : id === 'DiamondFilterForm' ? form : null },
    window: { location: { search: '', pathname: '/collections/lab-grown-diamonds' }, history: { replaceState() {} } },
  });
  await new Promise<void>(resolve => setImmediate(resolve));
  shelf.open = true;
  toggle();
  await new Promise<void>(resolve => setImmediate(resolve));
  expect(result.innerHTML).toContain('$625.00 USD · subject to confirmation');
  expect(result.innerHTML).toContain('data-reserve-price="$625.00 USD"');
  expect(result.innerHTML).not.toContain('£');
});
