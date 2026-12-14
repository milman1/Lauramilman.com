import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const source = readFileSync(new URL('../../assets/diamond-storefront.js', import.meta.url), 'utf8');
const path = '/collections/lab-grown-diamonds';
const api = 'https://inventory.example/diamonds';
const stone = { stock_ref: 'SAMPLE', kind: 'lab', carat: 2, shape: 'Oval', color: 'E', clarity: 'VS1' };
const success = () => Response.json({ total: 1, total_pages: 1, stones: [stone] });
const unavailable = () => new Response('Service unavailable', { status: 503 });

const alt = createRequire(import.meta.url)('../../assets/diamond-alternatives.js');
const query = createRequire(import.meta.url)('../../assets/diamond-query.js');

function openCollection(fetch: ReturnType<typeof vi.fn>, search = '', groupedShape = '') {
  const replacements = { innerHTML: '', hidden: true };
  const note = { hidden: false };
  let changeSort: () => void;
  let reset: (e: { preventDefault(): void }) => void;
  const location = { search, pathname: path };
  const shapeInput = { value: groupedShape, checked: false, addEventListener() {} };
  const resetButton = { addEventListener(_: string, callback: typeof reset) { reset = callback; } };
  const results = {
    innerHTML: '',
    classList: { add() {}, remove() {} },
    addEventListener() {},
    insertAdjacentHTML(_: string, html: string) { this.innerHTML = html + this.innerHTML; },
    querySelector: () => null,
  };
  const count = { textContent: '' };
  const sort = {
    value: 'price_asc',
    addEventListener(_: string, callback: () => void) { changeSort = callback; },
  };
  const elements = new Map<string, unknown>([
    ['lm-diamond-api', { dataset: { apiBase: api }, querySelector: (selector: string) => selector === '[data-sold-note]' ? note : replacements }],
    ['DiamondFilterForm', { addEventListener() {}, reset() { shapeInput.checked = false; }, querySelector: (selector: string) => selector === '.lm-dfilter__reset' ? resetButton : null, querySelectorAll: (selector: string) =>
      groupedShape && (selector === '.lm-shape input' || (selector === '.lm-shape input:checked' && shapeInput.checked)) ? [shapeInput] : [] }],
    ['lm-diamond-results', results],
    ['lm-diamond-count', count],
    ['lm-diamond-sort', sort],
  ]);
  runInNewContext(source, {
    AbortController, URLSearchParams, TypeError, Date, setTimeout, clearTimeout, fetch,
    document: { getElementById: (id: string) => elements.get(id) },
    window: { LMNYDiamondAlternatives: alt, LMNYDiamondQuery: query, location, history: { replaceState(_: unknown, __: string, url: string) { location.search = new URL(url, 'https://store.example').search; } } },
  });
  return {
    results, count, replacements, note, location,
    clearFilters() { reset({ preventDefault() {} }); },
    sortBy(value: string) { sort.value = value; changeSort(); },
  };
}

describe('diamond collection inventory recovery', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('recovers from a first-load 503 without a customer clicking retry', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(success());
    const { results, count } = openCollection(fetch);
    await vi.advanceTimersByTimeAsync(350);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(results.innerHTML).toContain('/products/lg-sample');
    expect(count.textContent).toBe('1 stone');
  });

  it('keeps recent results only for the same query when both requests fail', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(success()).mockImplementation(async () => unavailable());
    const collection = openCollection(fetch);
    await vi.advanceTimersByTimeAsync(0);
    collection.sortBy('price_asc');
    await vi.advanceTimersByTimeAsync(350);
    expect(collection.results.innerHTML).toContain('/products/lg-sample');
    expect(collection.results.innerHTML).toContain('Showing recently loaded diamonds');
    collection.sortBy('price_desc');
    await vi.advanceTimersByTimeAsync(350);
    expect(collection.results.innerHTML).not.toContain('/products/lg-sample');
    expect(collection.count.textContent).toBe('Diamonds unavailable');
  });

  it('does not retry a superseded search or a permanent response', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(unavailable())
      .mockResolvedValueOnce(new Response(null, { status: 400 }));
    const collection = openCollection(fetch);
    await vi.advanceTimersByTimeAsync(0);
    collection.sortBy('price_desc');
    await vi.advanceTimersByTimeAsync(350);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toContain('sort=price_desc');
    expect(collection.count.textContent).toBe('Diamonds unavailable');
  });

  it('times out a stalled response body and retries with a fresh request', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: () => new Promise(() => {}) })
      .mockResolvedValueOnce(success());
    const { results } = openCollection(fetch);
    await vi.advanceTimersByTimeAsync(12350);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(false);
    expect(results.innerHTML).toContain('/products/lg-sample');
  });
});

it('shows up to three independently verified matches on the old-link entry, even with many browse results', async () => {
  const matches = ['old', 'gone', 'first', 'second', 'third', 'fourth'].map((stock_ref, i) => ({
    ...stone, stock_ref, retail_usd: 900 + i, shape: 'Round',
  }));
  const fetch = vi.fn(async (url: string) => {
    if (url.startsWith(api)) {
      const alternatives = new URL(url).searchParams.get('per_page') === '40';
      return Response.json({ total: 20, total_pages: 1, stones: alternatives ? matches : [stone] });
    }
    const handle = url.split('/').at(-1)?.replace(/\.js$/, '');
    return Response.json({ handle, variants: [{ available: handle !== 'lg-gone', price: 83900 }] });
  });
  const { replacements, note, results } = openCollection(fetch, '?lmny_redirect=lg-old&shape=Round&min_carat=1.72&max_carat=2.32');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(note.hidden).toBe(true);
  expect(replacements.innerHTML).toContain('That diamond is currently unavailable');
  expect(replacements.innerHTML).toContain('3 close matches');
  expect(replacements.innerHTML).toContain('/products/lg-third');
  expect(replacements.innerHTML).toContain('$839.00');
  expect(replacements.innerHTML).not.toContain('data-handle="lg-old"');
  expect(replacements.innerHTML).not.toContain('/products/lg-fourth');
  expect(replacements.innerHTML).not.toContain('/products/lg-gone');
  expect(replacements.innerHTML).toContain('Check availability or request a similar diamond');
  expect(results.innerHTML).toContain('/products/lg-sample');
});

it('reads crawl-safe multiword archive filters in ordinary and comparable searches', async () => {
  const fetch = vi.fn(async () => Response.json({ total: 0, total_pages: 0, stones: [] }));
  openCollection(fetch, '?lmny_redirect=lg-old&shape_key=Cushion_Modified&min_carat=1.72&max_carat=2.32');
  await new Promise(resolve => setTimeout(resolve, 0));
  for (const perPage of ['40', '24']) {
    expect(fetch.mock.calls.some((args: unknown[]) => {
      const params = new URL(String(args[0])).searchParams;
      return params.get('per_page') === perPage && params.get('shapes')?.toLowerCase() === 'cushion modified';
    })).toBe(true);
  }
});

it('keeps the archived match and cleared shopper filters after reloading a multiword redirect', async () => {
  const fetch = vi.fn(async () => Response.json({ total: 0, total_pages: 0, stones: [] }));
  const first = openCollection(fetch, '?lmny_redirect=lg-old&shape_key=Cushion_Modified&min_carat=1.72&max_carat=2.32');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(first.location.search).not.toContain('+');
  first.clearFilters();
  const cleared = new URLSearchParams(first.location.search);
  expect(cleared.get('shapes')).toBe('');
  expect(cleared.get('shape_key')).toBe('Cushion_Modified');
  expect(cleared.get('original_carat')).toBe('2.02');
  fetch.mockClear();
  openCollection(fetch, first.location.search);
  await new Promise(resolve => setTimeout(resolve, 0));
  const requests = fetch.mock.calls.map((args: unknown[]) => new URL(String(args[0])).searchParams);
  expect(requests.find(params => params.get('per_page') === '24')?.has('shapes')).toBe(false);
  expect(requests.find(params => params.get('per_page') === '40')?.get('shapes')).toBe('Cushion Modified');
});

it('keeps grouped checkbox aliases out of the original crawl-safe redirect URL', async () => {
  const fetch = vi.fn(async () => Response.json({ total: 0, total_pages: 0, stones: [] }));
  const collection = openCollection(fetch, '?lmny_redirect=lg-old&shape_key=Half_Moon&min_carat=1.72&max_carat=2.32', 'Halfmoon,Half Moon');
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(collection.location.search).not.toContain('+');
  expect(new URLSearchParams(collection.location.search).has('shapes')).toBe(false);
  const requests = fetch.mock.calls.map((args: unknown[]) => new URL(String(args[0])).searchParams);
  expect(requests.find(params => params.get('per_page') === '24')?.get('shapes')).toBe('Halfmoon,Half Moon');
});
