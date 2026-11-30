import { describe, expect, it } from 'vitest';
import { dedupeByCert } from '../src/certDedup.js';
import { isLgdHandle, lgdLabEnabled, normalizeLgdLab } from '../src/feeds/lgd.js';
import { handleFor, metafieldsFor, titleFor } from '../src/product.js';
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
