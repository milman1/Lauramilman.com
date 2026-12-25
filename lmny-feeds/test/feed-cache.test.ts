import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import worker from '../cloudflare-worker/feed-cache.js';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import { collectFeed, completeNaturalRows, rowsFrom } from '../cloudflare-worker/complete-feed.js';

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => vi.unstubAllGlobals());

describe('complete feed snapshots', () => {
  it('refreshes all natural pages from v1 into a separate cache entry', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ page_no: 1, total_results: 2, data: [{ id: 1 }] }))
      .mockResolvedValueOnce(json({ page_no: 2, total_results: 2, data: [{ id: 2 }] }));
    vi.stubGlobal('fetch', request);
    const put = vi.fn(async (_key: string, body: BodyInit) => { await new Response(body).arrayBuffer(); });
    const env = { API_KEY: 'test-key', FEED_CACHE: { get: async () => null, put } };
    const tasks: Promise<void>[] = [];
    await worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 20, 13, 7), cron: '7,27,47 13-23,0-3 * * *' },
      env, { waitUntil: (task: Promise<void>) => tasks.push(task) });
    await Promise.all(tasks);
    expect(request.mock.calls.map(([url]) => url)).toEqual([1, 2].map(page =>
      `https://api.belgiumdia.com/api/v1/inventory/diamond?type=natural&page=${page}&key=test-key`));
    expect(put).toHaveBeenCalledWith('feed:v2:natural:inventory-v1', expect.anything(),
      expect.objectContaining({ metadata: expect.objectContaining({ complete: true, rows: 2 }) }));
  });

  it('keeps one exact repeat in a complete natural snapshot and sets a conflicting stone aside', async () => {
    const a = { Stock_No: 'A', Amount: 100 };
    const b = { Stock_No: 'B', Amount: 200 };
    const c = { Stock_No: 'C', Amount: 300 };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const snapshot = (copy: typeof b) => collectFeed('natural', async (page: number) => json({
      page_no: page, total_page: 2, total_results: 3, data: page === 1 ? [a, b] : [copy, c],
    }));
    await expect(snapshot({ ...b })).resolves.toEqual([a, b, c]);
    await expect(snapshot({ ...b, Amount: 201 })).resolves.toEqual([a, { Stock_No: 'B', LMNY_Duplicate_Conflict: true }, c]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/set aside 1 stone.*pricing/));
    warn.mockRestore();
    await expect(snapshot({ ...b, Stock_No: 'D' })).rejects.toThrow(/distinct/);
  });

  it('keeps one copy when duplicates differ only in media, whatever the page order', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = { Stock_No: 'A', Amount: 100 };
    const c = { Stock_No: 'C', Amount: 300 };
    const full = { Stock_No: 'B', Amount: 200, ImageLink: 'https://x.test/1.jpg', VideoLink: 'https://x.test/1.mp4' };
    const snapshot = (first: object, second: object) => collectFeed('natural', async (page: number) => json({
      page_no: page, total_page: 2, total_results: 3, data: page === 1 ? [a, first] : [second, c],
    }));
    const sparse = { ...full, VideoLink: '' };
    await expect(snapshot(full, sparse)).resolves.toEqual([a, full, c]);
    await expect(snapshot(sparse, full)).resolves.toEqual([a, full, c]);
    const other = { ...full, ImageLink: 'https://x.test/2.jpg' };
    expect(await snapshot(other, full)).toEqual(await snapshot(full, other));
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('1 duplicate(s) differed only in media'));
    for (const change of [{ Amount: 201 }, { Availability: 'Memo' }, { CertificateLink: 'https://x.test/9.pdf' }, { Comment: 'x' }]) {
      await expect(snapshot(full, { ...sparse, ...change })).resolves.toEqual([a, { Stock_No: 'B', LMNY_Duplicate_Conflict: true }, c]);
    }
    warn.mockRestore();
  });

  it('rejects the natural feed when many stones conflict, and never revives one from a third copy', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stones = (n: number) => Array.from({ length: n }, (_, i) => ({ Stock_No: `S${i}`, Amount: 100 }));
    const copies = (n: number) => stones(n).map(row => ({ ...row, Amount: 101 }));
    expect(completeNaturalRows([...stones(10), ...copies(10), ...stones(10)], 10)
      .every((row: Record<string, unknown>) => row.LMNY_Duplicate_Conflict)).toBe(true);
    expect(() => completeNaturalRows([...stones(11), ...copies(11)], 11)).toThrow(/conflicting duplicate stock on 11/);
    warn.mockRestore();
  });

  it('isolates v1 snapshots from legacy data and refuses lab requests on the v1 path', async () => {
    const getWithMetadata = vi.fn(async () => ({
      value: new ArrayBuffer(4), metadata: { complete: true, fetchedAt: new Date().toISOString() },
    }));
    const env = { API_KEY: 'test-key', FEED_CACHE: { get: async () => null, getWithMetadata } };
    const read = (kind: string) => worker.fetch(new Request(
      `https://cache.test/api/v1/inventory/diamond?type=${kind}&page=2&key=test-key`), env, {});
    expect((await read('natural')).status).toBe(200);
    expect(getWithMetadata).toHaveBeenCalledWith('feed:v2:natural:inventory-v1', { type: 'arrayBuffer' });
    expect((await read('lab')).status).toBe(404);
    expect(getWithMetadata).toHaveBeenCalledTimes(1);
  });

  it('refuses a natural snapshot with a missing page', async () => {
    await expect(collectFeed('natural', async (page: number) =>
      json({ page_no: page === 1 ? 1 : 3, total_results: 2, data: [{ id: page }] })))
      .rejects.toThrow(/unexpected page number/);
  });

  it('collects all pages, not just the first 3000 rows', async () => {
    const pages = [Array.from({ length: 3000 }, (_, id) => ({ id })), [{ id: 3000 }], []];
    const fetchPage = vi.fn(async (page: number) => json({ data: pages[page - 1] }));
    expect(await collectFeed('lab', fetchPage)).toHaveLength(3001);
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([1, 2, 3]);
  });
  it('rejects a late HTTP failure or rate-limit response', async () => {
    for (const failed of [() => json({}, 429), () => json({ data: [], message: 'Rate limit reached' })]) {
      await expect(collectFeed('lab', async (p: number) => p === 1 ? json({ data: [{ id: 1 }] }) : failed())).rejects.toThrow();
    }
  });
  it('checks declared totals and rejects early termination', async () => {
    await expect(collectFeed('lab', async (p: number) => json({ total: 4, data: p === 1 ? [{ id: 1 }] : [] }))).rejects.toThrow('incomplete');
  });
  it('reads the supplier total_results and stops on the last page', async () => {
    // Shape the supplier returned on Dec 8, 2026: 3,000 per page, 6,195 in all.
    const sizes = [3000, 3000, 195];
    const fetchPage = vi.fn(async (page: number) => json({
      page_no: page, per_page: 3000, total_page: 3, total_results: 6195, message: 'Success', status: 1,
      data: Array.from({ length: sizes[page - 1] ?? 0 }, (_, i) => ({ id: `${page}-${i}` })),
    }));
    const stats: Record<string, unknown> = {};
    expect(await collectFeed('natural', fetchPage, 500, stats)).toHaveLength(6195);
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([1, 2, 3]);
    expect(stats).toMatchObject({ declaredTotal: 6195, pages: 3, end: 'declared-total' });
    await expect(collectFeed('natural', async (p: number) => json({ total_results: 6195, data: p === 1 ? [{ id: 1 }] : [] }))).rejects.toThrow('incomplete');
  });
  it('supports an API ignoring page only when no larger total is declared', async () => {
    expect(await collectFeed('natural', async () => json({ data: [{ id: 1 }] }))).toEqual([{ id: 1 }]);
    await expect(collectFeed('natural', async () => json({ data: [{ id: 1 }], total: 20 }))).rejects.toThrow('repeated');
  });
  it('rejects hitting the page cap and malformed large bodies', async () => {
    await expect(collectFeed('lab', async (p: number) => json({ data: [{ id: p }] }), 2)).rejects.toThrow('cap');
    await expect(collectFeed('lab', async () => json({ error: 'x'.repeat(5000) }))).rejects.toThrow();
  });
  it('never serves a legacy page-one cache or commits a failed refresh', async () => {
    const put = vi.fn();
    const env = { API_KEY: 'test-key', FEED_CACHE: {
      get: vi.fn(async () => null), put,
      getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
    } };
    vi.stubGlobal('fetch', vi.fn(async () => json({ data: [], message: 'rate limit' })));
    const result = await worker.fetch(new Request('https://cache.test/api/developer-api/diamond?type=lab&key=test-key'), env, {});
    expect(result.status).toBe(503);
    expect(put).not.toHaveBeenCalled();
    expect(env.FEED_CACHE.getWithMetadata).toHaveBeenCalledWith('feed:v2:lab', { type: 'arrayBuffer' });
  });
  it('requires a complete fresh snapshot even for the page-two terminator', async () => {
    const env = { API_KEY: 'test-key', FEED_CACHE: {
      get: vi.fn(async () => null), put: vi.fn(),
      getWithMetadata: vi.fn(async () => ({ value: new ArrayBuffer(1), metadata: { complete: true, fetchedAt: new Date().toISOString(), rows: 25378 } })),
    } };
    const result = await worker.fetch(new Request('https://cache.test/api/developer-api/diamond?type=lab&page=2&key=test-key'), env, {});
    expect(await result.json()).toEqual({ data: [] });
  });
});

describe('Belgium Dia watch Stock envelope', () => {
  const watches = [{ Stock_No: 'RW1' }, { Stock_No: 'T3505' }];

  it('reads Stock and still returns null when no row array exists', () => {
    expect(rowsFrom({ Stock: watches, Message: 'Success' })).toEqual(watches);
    expect(rowsFrom({ Message: 'Success' })).toBeNull();
    expect(rowsFrom({ data: [] })).toEqual([]);
    expect(rowsFrom({ data: [], extras: [{ id: 9 }] })).toEqual([]);
    expect(rowsFrom({ Message: 'Success', records: [{ id: 4 }] })).toEqual([{ id: 4 }]);
  });

  it('collects one watch page and does not request another', async () => {
    const fetchPage = vi.fn(async (_page: number) => json({ Stock: watches, Message: 'Success' }));
    await expect(collectFeed('watch', fetchPage)).resolves.toEqual(watches);
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([1]);
  });

  it('paginates a Stock envelope and stops on an empty page', async () => {
    const pages = [[{ id: 1 }, { id: 2 }], [{ id: 3 }], []];
    const fetchPage = vi.fn(async (page: number) => json({ Stock: pages[page - 1], Message: 'Success' }));
    expect(await collectFeed('lab', fetchPage)).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(fetchPage.mock.calls.map(c => c[0])).toEqual([1, 2, 3]);
  });

  it('rejects a watch body with no row array and an empty Stock list', async () => {
    await expect(collectFeed('watch', async () => json({ Message: 'Success' }))).rejects.toThrow('missing row array');
    await expect(collectFeed('watch', async () => json({ Stock: [], Message: 'Success' }))).rejects.toThrow('incomplete or empty');
  });

  it('does not cache a watch body that has no row array', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ Message: 'Success' })));
    const put = vi.fn();
    const env = { API_KEY: 'test-key', FEED_CACHE: {
      get: vi.fn(async () => null), put,
      getWithMetadata: vi.fn(async () => ({ value: null, metadata: null })),
    } };
    const result = await worker.fetch(new Request('https://cache.test/api/developer-api/watch?key=test-key'), env, {});
    expect(result.status).toBe(503);
    expect(put).not.toHaveBeenCalled();
  });

  it('caches a Stock watch snapshot at feed:v2:watch and serves a later page from KV', async () => {
    const upstream = vi.fn(async (url: string) => {
      const parsed = new URL(String(url));
      expect(parsed.pathname).toBe('/api/developer-api/watch');
      expect(parsed.searchParams.get('page')).toBeNull();
      return json({ Stock: watches, Message: 'Success' });
    });
    vi.stubGlobal('fetch', upstream);

    const stored = new Map<string, { value: ArrayBuffer; metadata: { complete?: boolean; rows?: number; fetchedAt?: string } }>();
    const put = vi.fn(async (key: string, value: BodyInit, opts: { metadata: { complete?: boolean; rows?: number; fetchedAt?: string } }) => {
      stored.set(key, { value: await new Response(value).arrayBuffer(), metadata: opts.metadata });
    });
    const env = {
      API_KEY: 'test-key',
      FEED_CACHE: {
        get: vi.fn(async () => null),
        put,
        getWithMetadata: vi.fn(async (key: string) => stored.get(key) ?? { value: null, metadata: null }),
      },
    };

    const first = await worker.fetch(new Request('https://cache.test/api/developer-api/watch?key=test-key'), env, {});
    expect(first.status).toBe(200);
    expect(first.headers.get('X-Feed-Rows')).toBe('2');
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('feed:v2:watch');
    expect(put.mock.calls[0]![2].metadata).toMatchObject({ complete: true, rows: 2 });

    const saved = stored.get('feed:v2:watch');
    expect(saved?.metadata.fetchedAt).toEqual(expect.any(String));
    const text = await new Response(
      new Blob([saved!.value]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
    expect(JSON.parse(text)).toEqual({ data: watches });

    const second = await worker.fetch(new Request('https://cache.test/api/developer-api/watch?page=2&key=test-key'), env, {});
    expect(second.status).toBe(200);
    expect(second.headers.get('X-Feed-Rows')).toBe('2');
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
  });
});
