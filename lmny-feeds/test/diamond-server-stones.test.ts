import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../assets/diamond-storefront.js', import.meta.url), 'utf8');
const liquid = readFileSync(new URL('../../sections/diamond-filter.liquid', import.meta.url), 'utf8');
const SERVER = '<div data-server-stones><ul class="lm-dfilter__static"><li>6.05ct Round</li></ul></div>';

/** A results host whose server-rendered stones can be found and replaced. */
function host() {
  return {
    innerHTML: SERVER,
    classList: { add() {}, remove() {} },
    addEventListener() {},
    insertAdjacentHTML() {},
    querySelector(sel: string) {
      const self = this;
      if (sel !== '[data-server-stones]' || !self.innerHTML.includes('data-server-stones')) return null;
      return { set outerHTML(h: string) { self.innerHTML = self.innerHTML.replace(SERVER, h); } };
    },
  };
}

function open(search: string, fetch: ReturnType<typeof vi.fn>) {
  const results = host();
  const elements = new Map<string, unknown>([
    ['lm-diamond-api', { dataset: { apiBase: 'https://inventory.example/diamonds' } }],
    ['DiamondFilterForm', { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] }],
    ['lm-diamond-results', results],
    ['lm-diamond-count', { textContent: '' }],
    ['lm-diamond-sort', { value: 'price_asc', addEventListener() {} }],
  ]);
  runInNewContext(source, {
    AbortController, URLSearchParams, TypeError, Date, setTimeout, clearTimeout, fetch, Intl, Promise,
    document: { getElementById: (id: string) => elements.get(id) },
    window: { location: { search, pathname: '/collections/5-carat-and-up-round-lab-grown-diamonds' }, history: { replaceState() {} } },
  });
  return results;
}

describe('server-rendered stones for crawlers', () => {
  it('renders the first stones in the page and lists them in structured data', () => {
    expect(liquid).toContain('for stone in collection.products limit: 24');
    expect(liquid).toContain("render 'structured-data-collection', collection: collection, include_products: true");
    expect(liquid).toContain('section.settings.ring_builder_mode != true -%}\n        <div data-server-stones>');
  });

  it('offers ordinary links to adjacent Shopify result pages before JavaScript loads', () => {
    expect(liquid).toContain('paginate collection.products by 24');
    expect(liquid).toContain('<a href="{{ paginate.next.url | escape }}">Next diamonds</a>');
    expect(liquid).toContain('<a href="{{ paginate.previous.url | escape }}">Previous diamonds</a>');
  });

  it('keeps them on screen until live results replace them on an unfiltered visit', async () => {
    let answer: (r: Response) => void = () => {};
    const fetch = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const results = open('', fetch);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(results.innerHTML).toContain('6.05ct Round');
    answer(Response.json({ total: 1, total_pages: 1, stones: [{ stock_ref: 'LIVE', kind: 'lab', shape: 'Round', carat: 5.1, color: 'D', clarity: 'VS1' }] }));
    await vi.waitFor(() => expect(results.innerHTML).toContain('/products/lg-live'));
    expect(results.innerHTML).not.toContain('6.05ct Round');
  });

  it('never shows them on a visit that arrives already filtered', () => {
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    for (const search of ['?colors=D&clarities=VVS2', '?page=2', '?sort=price_desc', '?lmny_redirect=lg-123', '?ring=solitaire']) {
      const results = open(search, fetch);
      expect(results.innerHTML, search).not.toContain('6.05ct Round');
      expect(results.innerHTML, search).toContain('Loading diamonds matching your selection');
    }
  });
});
