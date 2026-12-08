import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import { collectFeed } from '../cloudflare-worker/complete-feed.js';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import worker from '../cloudflare-worker/feed-cache.js';
import { declaredTotalOf, describeSnapshot, feedSnapshotInfo, fetchBelgiumDiaFeed } from '../src/feeds/belgiumdia.js';

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', ...headers } });

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.BELGIUMDIA_API_KEY;
  delete process.env.BELGIUMDIA_API_URL;
});

describe('feed snapshot completeness record', () => {
  it('records a supplier-declared total and the pages read', async () => {
    const stats: Record<string, unknown> = {};
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }]];
    await collectFeed('natural', async (p: number) => json({ total: 3, data: pages[p - 1] }), 500, stats);
    expect(stats).toEqual({ pages: 2, declaredTotal: 3, end: 'declared-total' });
  });

  it('records a feed with no declared total that ends on an empty page', async () => {
    const stats: Record<string, unknown> = {};
    const pages = [[{ id: 1 }], [{ id: 2 }], []];
    await collectFeed('natural', async (p: number) => json({ data: pages[p - 1] }), 500, stats);
    expect(stats).toEqual({ pages: 3, declaredTotal: null, end: 'empty-page' });
  });

  it('records a supplier that ignores the page parameter', async () => {
    const stats: Record<string, unknown> = {};
    await collectFeed('natural', async () => json({ data: [{ id: 1 }] }), 500, stats);
    expect(stats).toEqual({ pages: 2, declaredTotal: null, end: 'repeated-page' });
  });

  it('stores the record in the cache metadata and serves it as headers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ Stock: [{ id: 1 }], Message: 'Success' })));
    const stored = new Map<string, { value: ArrayBuffer; metadata: Record<string, unknown> }>();
    const env = {
      API_KEY: 'test-key',
      FEED_CACHE: {
        get: vi.fn(async () => null),
        put: vi.fn(async (key: string, value: BodyInit, opts: { metadata: Record<string, unknown> }) => {
          stored.set(key, { value: await new Response(value).arrayBuffer(), metadata: opts.metadata });
        }),
        getWithMetadata: vi.fn(async (key: string) => stored.get(key) ?? { value: null, metadata: null }),
      },
    };
    const res = await worker.fetch(new Request('https://cache.test/api/developer-api/watch?key=test-key'), env, {});
    expect(stored.get('feed:v2:watch')?.metadata).toMatchObject({ rows: 1, pages: 1, declaredTotal: null, end: 'single-page' });
    expect(res.headers.get('X-Feed-Declared-Total')).toBe('none');
    expect(res.headers.get('X-Feed-Pages')).toBe('1');
    expect(res.headers.get('X-Feed-End')).toBe('single-page');
  });

  it('serves unknown, not none, for a snapshot stored before the record existed', async () => {
    const gz = await new Response(new Blob([JSON.stringify({ data: [{ id: 1 }] })]).stream()
      .pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const old = { value: gz, metadata: { fetchedAt: new Date().toISOString(), bytes: 20, complete: true, rows: 1 } };
    const env = {
      API_KEY: 'test-key',
      FEED_CACHE: { get: vi.fn(async () => null), put: vi.fn(), getWithMetadata: vi.fn(async () => old) },
    };
    const res = await worker.fetch(new Request('https://cache.test/api/developer-api/diamond?type=natural&key=test-key'), env, {});
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Feed-Declared-Total')).toBe('unknown');
    expect(res.headers.get('X-Feed-Pages')).toBe('unknown');
    expect(res.headers.get('X-Feed-End')).toBe('unknown');
  });

  it('reports the cache record in the sync log line', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-1' }] }, {
        'X-Feed-Cache-Version': '2', 'X-Feed-Declared-Total': '6310', 'X-Feed-Pages': '64',
        'X-Feed-End': 'declared-total', 'X-Feed-Fetched-At': '2026-12-06T00:00:00Z',
      }))
      .mockResolvedValueOnce(json({ data: [] })));
    await fetchBelgiumDiaFeed('natural');
    expect(describeSnapshot(feedSnapshotInfo.natural))
      .toBe(' (cache: supplier declared total 6310, 64 page(s), ended by declared-total, cached 2026-12-06T00:00:00Z)');
  });

  it('reports a direct supplier fetch from its own first page', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ total: 2, data: [{ stock_ref: 'N-1' }] }))
      .mockResolvedValueOnce(json({ total: 2, data: [{ stock_ref: 'N-2' }] }))
      .mockResolvedValueOnce(json({ total: 2, data: [] })));
    await fetchBelgiumDiaFeed('natural');
    expect(feedSnapshotInfo.natural).toEqual({ source: 'supplier', declaredTotal: '2', pages: '3', end: 'empty-page' });
  });

  it('says unknown for snapshots cached before the record existed', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-1' }] }, { 'X-Feed-Cache-Version': '2' }))
      .mockResolvedValueOnce(json({ data: [] })));
    await fetchBelgiumDiaFeed('natural');
    expect(feedSnapshotInfo.natural).toMatchObject({ source: 'cache', declaredTotal: 'unknown', pages: 'unknown', end: 'unknown' });
  });
});

describe('supplier declared total', () => {
  it('reads Belgium Dia total_results', () => {
    expect(declaredTotalOf({ page_no: 1, total_page: 3, total_results: 6195, data: [] })).toBe('6195');
    expect(declaredTotalOf({ data: [] })).toBe('none');
  });
});
