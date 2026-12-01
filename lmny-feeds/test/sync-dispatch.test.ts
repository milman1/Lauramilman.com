import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import worker from '../cloudflare-worker/feed-cache.js';
// @ts-expect-error Cloudflare Worker runs native JavaScript.
import { SYNC_DISPATCH_CRON, dispatchSync, isSyncDispatch } from '../cloudflare-worker/sync-dispatch.js';

describe('hourly sync dispatch', () => {
  it('does nothing without a token, including a blank or whitespace secret', async () => {
    const fetchImpl = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await dispatchSync({}, fetchImpl)).toEqual({ dispatched: false, reason: 'no_token' });
    expect(await dispatchSync({ GITHUB_DISPATCH_TOKEN: ' \n' }, fetchImpl)).toEqual({ dispatched: false, reason: 'no_token' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('starts the feed sync on main as a scheduled run, never with dry_run=false', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await dispatchSync({ GITHUB_DISPATCH_TOKEN: 'Bearer t\n' }, fetchImpl)).toEqual({ dispatched: true, status: 204 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/milman1/Lauramilman.com/actions/workflows/lmny-feed-sync.yml/dispatches');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer t');
    const body = JSON.parse(init.body as string) as { ref: string; inputs: { scheduled: unknown; dry_run: unknown } };
    // The dispatch API requires strings. A JSON boolean is rejected and no run is created.
    expect(body).toEqual({ ref: 'main', inputs: { scheduled: 'true', dry_run: 'true' } });
    expect(body.inputs.dry_run).not.toBe(false);
    expect(log.mock.calls.map(call => String(call[0])).join('\n')).toContain('"status":204');
    log.mockRestore();
  });

  it('logs the HTTP status before throwing so a refused dispatch is visible', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response('Bad credentials', { status: 401 }));
    await expect(dispatchSync({ GITHUB_DISPATCH_TOKEN: 't' }, fetchImpl)).rejects.toThrow('HTTP 401');
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(error.mock.calls[0][0]))).toEqual({
      message: 'sync dispatch refused',
      status: 401,
      detail: 'Bad credentials',
    });
    error.mockRestore();
  });

  it('logs a network failure before rethrowing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => { throw new Error('network down'); });
    await expect(dispatchSync({ GITHUB_DISPATCH_TOKEN: 't' }, fetchImpl)).rejects.toThrow('network down');
    expect(JSON.parse(String(error.mock.calls[0][0]))).toMatchObject({ message: 'sync dispatch failed', error: 'network down' });
    error.mockRestore();
  });

  it('treats the configured cron and UTC minute 17 as the sync slot', () => {
    expect(isSyncDispatch({ cron: SYNC_DISPATCH_CRON, scheduledTime: Date.UTC(2026, 10, 27, 15, 17) })).toBe(true);
    // A normalized or blank cron at :17 must still dispatch, not refresh a feed.
    expect(isSyncDispatch({ cron: '', scheduledTime: Date.UTC(2026, 10, 27, 15, 17) })).toBe(true);
    expect(isSyncDispatch({ cron: '17 * * * * ', scheduledTime: Date.UTC(2026, 10, 27, 15, 17) })).toBe(true);
    expect(isSyncDispatch({ cron: '7,27,47 * * * *', scheduledTime: Date.UTC(2026, 10, 27, 15, 7) })).toBe(false);
    expect(isSyncDispatch({ cron: '7,27,47 * * * *', scheduledTime: Date.UTC(2026, 10, 27, 15, 27) })).toBe(false);
    expect(isSyncDispatch({ cron: '7,27,47 * * * *', scheduledTime: Date.UTC(2026, 10, 27, 15, 47) })).toBe(false);
  });

  it('the :17 cron dispatches and makes no supplier request', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { GITHUB_DISPATCH_TOKEN: 't', FEED_CACHE: { get: vi.fn(), put: vi.fn() } };
    const waitUntil = vi.fn();
    await worker.scheduled({ cron: SYNC_DISPATCH_CRON, scheduledTime: Date.UTC(2026, 10, 27, 15, 17) }, env, { waitUntil });
    expect(waitUntil).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('api.github.com');
    expect(env.FEED_CACHE.put).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('minute 17 still dispatches when controller.cron does not match the constant', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { GITHUB_DISPATCH_TOKEN: 't', FEED_CACHE: { get: vi.fn(), put: vi.fn() } };
    await worker.scheduled({ cron: '', scheduledTime: Date.UTC(2026, 10, 27, 15, 17) }, env, { waitUntil() { throw new Error('feed path'); } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain('api.github.com');
    expect(env.FEED_CACHE.put).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a refused :17 dispatch fails the scheduled handler', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 422 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const env = { GITHUB_DISPATCH_TOKEN: 't', FEED_CACHE: { get: vi.fn(), put: vi.fn() } };
    await expect(worker.scheduled(
      { cron: SYNC_DISPATCH_CRON, scheduledTime: Date.UTC(2026, 10, 27, 15, 17) },
      env,
      { waitUntil() { throw new Error('feed path'); } },
    )).rejects.toThrow('HTTP 422');
    expect(env.FEED_CACHE.put).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('the feed crons do not call GitHub', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [], total: 0 }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const waits: Promise<unknown>[] = [];
    const env = { GITHUB_DISPATCH_TOKEN: 't', FEED_CACHE: { get: vi.fn(async () => null), put: vi.fn() } };
    await worker.scheduled(
      { cron: '7,27,47 * * * *', scheduledTime: Date.UTC(2026, 10, 27, 15, 7) },
      env,
      { waitUntil: (p: Promise<unknown>) => waits.push(p) },
    );
    await Promise.allSettled(waits);
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls.some(url => url.includes('api.github.com'))).toBe(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});
