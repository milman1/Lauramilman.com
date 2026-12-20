import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractRows, fetchBelgiumDiaFeed } from '../src/feeds/belgiumdia.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.BELGIUMDIA_API_KEY;
  delete process.env.BELGIUMDIA_API_URL;
});

describe('belgiumdia response parsing', () => {
  it('finds a bare array of rows', () => {
    expect(extractRows([{ a: 1 }, { a: 2 }])).toHaveLength(2);
  });

  it('finds rows nested under a common wrapper key', () => {
    expect(extractRows({ data: [{ stock_ref: 'X' }] })).toEqual([{ stock_ref: 'X' }]);
    expect(extractRows({ diamonds: [{ id: 1 }], page: 1, total: 3800 })).toEqual([{ id: 1 }]);
  });

  it('returns [] for an empty page (pagination stop signal)', () => {
    expect(extractRows({ data: [] })).toEqual([]);
    expect(extractRows([])).toEqual([]);
  });

  it('returns null when no array of objects is present', () => {
    expect(extractRows({ message: 'no results' })).toBeNull();
    expect(extractRows(null)).toBeNull();
  });
});

describe('belgiumdia cache fallback', () => {
  it('falls back to the supplier when cache page 1 is empty', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-1' }] }))
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-2' }] }))
      .mockResolvedValueOnce(json({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBelgiumDiaFeed('natural')).resolves.toEqual([
      { stock_ref: 'N-1' },
      { stock_ref: 'N-2' },
    ]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://cache.example/api/developer-api/diamond?type=natural&page=1&key=test-key',
      ...[1, 2, 3].map(page => `https://api.belgiumdia.com/api/v1/inventory/diamond?type=natural&page=${page}&key=test-key`),
    ]);
  });

  it('uses v1 through the declared last page after a cache outage', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    const request = vi.fn()
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({ page_no: 1, total_results: 2, data: [{ id: 1 }] }))
      .mockResolvedValueOnce(json({ page_no: 2, total_results: 2, data: [{ id: 2 }] }));
    vi.stubGlobal('fetch', request);
    await expect(fetchBelgiumDiaFeed('natural')).resolves.toEqual([{ id: 1 }, { id: 2 }]);
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]![0]).toBe('https://api.belgiumdia.com/api/v1/inventory/diamond?type=natural&page=2&key=test-key');
  });

  it('rejects short, refused, misnumbered and changing natural snapshots', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    for (const second of [
      { data: [] }, { data: [], message: 'rate limit' },
      { page_no: 1, data: [{ id: 2 }] }, { total_results: 3, data: [{ id: 2 }] },
    ]) {
      vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(json({ page_no: 1, total_results: 2, data: [{ id: 1 }] }))
        .mockResolvedValueOnce(json(second)));
      await expect(fetchBelgiumDiaFeed('natural')).rejects.toThrow(/Belgium Dia natural feed/);
    }
  });

  it('reports aggregate counts for an overfull response without logging the key or supplier data', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json({
        page_no: 1, total_results: 1, data: [{ Stock_No: 'private-stock' }, { Stock_No: 'private-stock' }],
      })));
      await expect(fetchBelgiumDiaFeed('natural')).rejects.toThrow(
        /^Belgium Dia natural feed: 2 rows exceed declared total 1 on page 1 \(2 stock references, 1 distinct\)$/,
      );
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-stock|test-key|https:/);
    } finally {
      log.mockRestore();
    }
  });

  it('keeps the direct lab endpoint unchanged', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    const request = vi.fn().mockResolvedValueOnce(json({ data: [] }));
    vi.stubGlobal('fetch', request);
    await fetchBelgiumDiaFeed('lab');
    expect(request.mock.calls[0]![0]).toBe('https://belgiumdia.com/api/developer-api/diamond?type=lab&page=1&key=test-key');
  });

  it('uses a nonempty cache and preserves its page 2 terminator', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-1' }] }))
      .mockResolvedValueOnce(json({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBelgiumDiaFeed('natural')).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://cache.example'))).toBe(true);
  });

  it('fails the whole feed instead of mixing sources after a late cache error', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ data: [{ stock_ref: 'N-1' }] }))
      .mockResolvedValueOnce(json({ message: 'cache unavailable' }, 500));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBelgiumDiaFeed('natural')).rejects.toThrow(/cache failed after page 1/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('https://cache.example'))).toBe(true);
  });

  it('falls back to the supplier on a cache HTTP error', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    process.env.BELGIUMDIA_API_URL = 'https://cache.example';
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ message: 'forbidden' }, 403))
      .mockResolvedValueOnce(json({ data: [{ Stock: 'RW1' }] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBelgiumDiaFeed('watch')).resolves.toEqual([{ Stock: 'RW1' }]);
    expect(String(fetchMock.mock.calls[1]![0])).toContain('belgiumdia.com');
  });

  it('keeps an empty direct-source response empty and fail closed', async () => {
    process.env.BELGIUMDIA_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue(json({ data: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchBelgiumDiaFeed('watch')).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
