import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const alt = require('../../assets/diamond-alternatives.js');

const request = {
  kind: 'lab',
  shapes: ['Oval'],
  colors: ['G'],
  clarities: ['VS1'],
  cuts: ['Ideal'],
  minCarat: 1,
  maxCarat: 1.5,
  maxPrice: 5000,
};

function stone(over: Record<string, unknown> = {}) {
  return {
    stock_ref: 'S1', kind: 'lab', shape: 'Oval', carat: 1.2, color: 'G',
    clarity: 'VS1', cut: 'Ideal', retail_usd: 4000, ...over,
  };
}

describe('Smart Alternatives rules', () => {
  it('relaxes colour and clarity two grades down and one up, cut one grade, carat and price by 10%', () => {
    const r = alt.relaxed(request);
    expect(r.colors).toEqual(['F', 'G', 'H', 'I']);
    expect(r.clarities).toEqual(['VVS2', 'VS1', 'VS2', 'SI1']);
    expect(r.cuts).toEqual(['Ideal', 'Excellent']);
    expect(r.minCarat).toBe(0.9);
    expect(r.maxCarat).toBe(1.65);
    expect(r.maxPrice).toBe(5500);
  });

  it('never relaxes cut below Very Good', () => {
    expect(alt.relaxed({ cuts: ['Excellent'] }).cuts).toEqual(['Excellent', 'Very Good']);
    expect(alt.relaxed({ cuts: ['Very Good'] }).cuts).toEqual(['Very Good']);
    expect(alt.assess({ cuts: ['Excellent'] }, stone({ cut: 'Good' }))).toBeNull();
  });

  it('never swaps lab-grown and natural, and never changes shape', () => {
    expect(alt.assess(request, stone({ kind: 'natural', color: 'H' }))).toBeNull();
    expect(alt.assess(request, stone({ shape: 'Pear', color: 'H' }))).toBeNull();
    for (const search of alt.plan(request)) {
      expect(search.params.kind).toBe('lab');
      expect(search.params.shapes).toBe('Oval');
    }
  });

  it('rejects stones beyond the limits', () => {
    expect(alt.assess(request, stone({ color: 'J' }))).toBeNull(); // three grades
    expect(alt.assess(request, stone({ clarity: 'SI2' }))).toBeNull(); // three grades
    expect(alt.assess(request, stone({ carat: 0.89 }))).toBeNull(); // over 10% short
    expect(alt.assess(request, stone({ retail_usd: 5600 }))).toBeNull(); // over 10% budget
  });

  it('says why each stone is a good alternative and what differs', () => {
    const a = alt.assess(request, stone({ color: 'H', carat: 0.95 }));
    expect(a.changes).toBe(2);
    expect(a.differences).toEqual([
      'H color instead of G (one grade)',
      '0.95 ct instead of 1.00 ct (about 2% narrower across the top)',
    ]);
    expect(a.reasons[0]).toMatch(/very hard to see once a stone is set/);
    expect(a.reasons[1]).toMatch(/just under 1 ct usually cost noticeably less/);
  });

  it('is honest about lower clarity grades', () => {
    expect(alt.assess(request, stone({ clarity: 'VS2' })).reasons[0]).toMatch(/only under magnification/);
    expect(alt.assess(request, stone({ clarity: 'SI1' })).reasons[0]).toMatch(/Watch the video/);
    expect(JSON.stringify(alt.assess({ clarities: ['VS2'] }, stone({ clarity: 'SI2' })))).not.toMatch(/eye-clean/i);
  });

  it('labels a price-only stretch as meeting every grade', () => {
    const a = alt.assess(request, stone({ retail_usd: 5300 }));
    expect(a.differences).toEqual(['$300 over your budget (6%)']);
    expect(a.reasons[0]).toMatch(/meets every grade and size you chose/);
  });

  it('notes a better grade as a bonus, not a difference', () => {
    const a = alt.assess(request, stone({ color: 'F', clarity: 'VS2' }));
    expect(a.differences).toEqual(['VS2 clarity instead of VS1']);
    expect(a.reasons).toContain('Bonus: F color, a grade better than you asked for.');
  });

  it('ranks closest first, drops duplicates, exact matches and stones already shown', () => {
    const ranked = alt.rank(request, [
      stone({ stock_ref: 'two-off', color: 'I', clarity: 'SI1' }),
      stone({ stock_ref: 'one-off', color: 'H' }),
      stone({ stock_ref: 'one-off', color: 'H' }),
      stone({ stock_ref: 'exact' }),
      stone({ stock_ref: 'shown', color: 'H' }),
    ], { exclude: ['shown'] });
    expect(ranked.map((m: { stone: { stock_ref: string } }) => m.stone.stock_ref)).toEqual(['one-off', 'two-off']);
  });

  it('applies the cut rule only to round diamonds, which are the only ones graded for cut', () => {
    const oval = alt.assess(request, stone({ cut: null }));
    expect(oval.differences).toEqual(['No cut grade (oval diamonds are not graded for cut)']);
    expect(oval.reasons[0]).toMatch(/graded only on round diamonds/);
    const round = { ...request, shapes: ['Round'] };
    expect(alt.assess(round, stone({ shape: 'Round', cut: null }))).toBeNull();
    for (const search of alt.plan(request)) expect(search.params.cuts, search.key).toBeUndefined();
    expect(alt.plan(round).find((s: { key: string }) => s.key === 'cut').params.cuts).toBe('Ideal,Excellent');
    expect(alt.plan({ kind: 'lab', cuts: ['Ideal'] }).map((s: { key: string }) => s.key)).toEqual(['cut']);
  });

  it('plans one search per dimension the shopper set, plus a combined one', () => {
    expect(alt.plan(request).map((s: { key: string }) => s.key)).toEqual(['color', 'clarity', 'cut', 'carat', 'price', 'all']);
    expect(alt.plan({ kind: 'lab', colors: ['E'] }).map((s: { key: string }) => s.key)).toEqual(['color']);
    expect(alt.plan({ kind: 'lab' })).toEqual([]);
  });
});

describe('Smart Alternatives on the diamond search', () => {
  const source = readFileSync(new URL('../../assets/diamond-storefront.js', import.meta.url), 'utf8');

  function checked(value: string) { return { value }; }

  it('shows ranked alternatives with reasons when the search is empty', async () => {
    const results = {
      innerHTML: '',
      classList: { add() {}, remove() {} },
      addEventListener() {},
      insertAdjacentHTML(_: string, html: string) { this.innerHTML += html; },
      querySelector(sel: string) {
        const self = this;
        if (sel === '[data-smart-alts-status]') {
          return self.innerHTML.includes('data-smart-alts-status')
            ? { set textContent(t: string) { self.innerHTML = self.innerHTML.replace(/Looking for Smart Alternatives…/, t); } }
            : null;
        }
        if (sel === '[data-smart-alts]') {
          return self.innerHTML.includes('<div data-smart-alts></div>')
            ? { set innerHTML(h: string) { self.innerHTML = self.innerHTML.replace('<div data-smart-alts></div>', h); } }
            : null;
        }
        return null;
      },
    };
    const grades: Record<string, ReturnType<typeof checked>[]> = {
      '[data-scale="color"] input:checked': [checked('G')],
      '[data-scale="clarity"] input:checked': [checked('VS1')],
      '.lm-shape input:checked': [checked('Oval')],
    };
    const form = {
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: (sel: string) => grades[sel] || [],
    };
    const elements = new Map<string, unknown>([
      ['lm-diamond-api', { dataset: { apiBase: 'https://inventory.example/diamonds' } }],
      ['DiamondFilterForm', form],
      ['lm-diamond-results', results],
      ['lm-diamond-count', { textContent: '' }],
      ['lm-diamond-sort', { value: 'price_asc', addEventListener() {} }],
    ]);
    const fetch = vi.fn(async (url: string) => {
      const q = new URL(url).searchParams;
      if (q.get('colors') === 'G' && q.get('clarities') === 'VS1') {
        return Response.json({ total: 0, total_pages: 1, stones: [] });
      }
      return Response.json({
        total: 1, total_pages: 1,
        stones: [{ stock_ref: 'ALT1', kind: 'lab', shape: 'Oval', carat: 1.1, color: 'H', clarity: 'VS1', cut: 'Ideal', retail_usd: 3900 }],
      });
    });
    const window = {
      location: { search: '', pathname: '/collections/lab-grown-diamonds' },
      history: { replaceState() {} },
      LMNYDiamondAlternatives: alt,
    };
    runInNewContext(source, {
      AbortController, URLSearchParams, TypeError, Date, setTimeout, clearTimeout, fetch, Intl, Promise,
      document: { getElementById: (id: string) => elements.get(id) },
      window,
    });
    await vi.waitFor(() => expect(results.innerHTML).toContain('Smart Alternatives</h2>'));
    expect(results.innerHTML).toContain('We don’t have that exact stone right now');
    expect(results.innerHTML).toContain('/products/lg-alt1');
    expect(results.innerHTML).toContain('Why it’s a smart alternative');
    expect(results.innerHTML).toContain('H color instead of G (one grade)');
    expect(results.innerHTML).toContain('Ask us to source your stone');
    expect(results.innerHTML).toContain("/blogs/journal/diamond-4cs-what-to-spend-on-first");
    for (const [url] of fetch.mock.calls) expect(new URL(url).searchParams.get('kind')).toBe('lab');
  });
});
