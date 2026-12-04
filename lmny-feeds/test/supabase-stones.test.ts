import { describe, expect, it, vi } from 'vitest';
import { labStone, naturalStone, priced } from './fixtures.js';
import { contentHashFor, handleFor } from '../src/product.js';
import {
  stoneRowFor,
  supabaseConfigured,
  dualWriteStones,
  markMissingStonesUnavailable,
} from '../src/supabase-stones.js';

describe('supabaseConfigured', () => {
  it('returns null when either URL or key is missing', () => {
    expect(supabaseConfigured({})).toBeNull();
    expect(supabaseConfigured({ SUPABASE_URL: 'https://x.supabase.co' })).toBeNull();
    expect(supabaseConfigured({ SUPABASE_SERVICE_KEY: 'k' })).toBeNull();
  });

  it('accepts SERVICE_KEY or SERVICE_ROLE_KEY', () => {
    expect(
      supabaseConfigured({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_KEY: 'k' }),
    ).toEqual({ url: 'https://x.supabase.co', key: 'k' });
    expect(
      supabaseConfigured({
        SUPABASE_URL: 'https://x.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'role',
      }),
    ).toEqual({ url: 'https://x.supabase.co', key: 'role' });
  });
});

describe('stoneRowFor', () => {
  it('maps every filter column the App Proxy will query', () => {
    const item = labStone({
      shape: 'Round',
      carat: 1.22,
      color: 'F',
      clarity: 'VVS2',
      cut: 'Ideal',
    });
    const row = stoneRowFor(item, 744, 'hash', '2026-08-02T00:00:00Z');
    expect(row).toMatchObject({
      stock_ref: item.stockRef,
      kind: 'lab',
      shape: 'Round',
      carat: 1.22,
      color: 'F',
      clarity: 'VVS2',
      cut: 'Ideal',
      retail_usd: 744,
      available: true,
      content_hash: 'hash',
      price_per_carat_usd: item.pricePerCaratUsd ?? null,
    });
  });

  it('keeps colour/clarity on naturals too', () => {
    const item = naturalStone();
    const row = stoneRowFor(item, 15000, 'h', '2026-08-02T00:00:00Z');
    expect(row.color).toBe('F');
    expect(row.clarity).toBe('VS1');
    expect(row.cut).toBe('Excellent');
  });
});

describe('dualWriteStones', () => {
  it('hides drafts, archived and failed writes without changing prices or stock references', async () => {
    const items = ['active', 'draft', 'archived', 'failed', 'new-published'].map(stockRef => labStone({ stockRef }));
    const statuses = new Map([
      [handleFor(items[0]!), 'ACTIVE'], [handleFor(items[1]!), 'DRAFT'],
      [handleFor(items[2]!), 'ARCHIVED'], [handleFor(items[4]!), 'ACTIVE'],
    ]);
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const rows = JSON.parse(String(init?.body));
      expect(rows.map((row: { available: boolean }) => row.available)).toEqual([true, false, false, false, true]);
      expect(rows.every((row: { retail_usd: number }) => row.retail_usd === 475)).toBe(true);
      expect(rows.map((row: { stock_ref: string }) => row.stock_ref)).toEqual(items.map(item => item.stockRef));
      return new Response('', { status: 201 });
    }) as unknown as typeof fetch;
    await dualWriteStones(items.map(item => ({ item, priced: priced({ retailUsd: 475 }) })), new Map(), '2026-10-18T00:00:00Z', {
      url: 'https://example.supabase.co', key: 'service', fetchImpl, shopifyStatusByHandle: statuses,
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('POSTs upsert chunks to PostgREST', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response('', { status: 201 });
    }) as unknown as typeof fetch;

    const publishable = [
      { item: labStone(), priced: priced({ retailUsd: 1550 }) },
      { item: naturalStone(), priced: priced({ retailUsd: 15000 }) },
    ];
    const hashes = new Map(
      publishable.map((p) => [p.item.stockRef, contentHashFor(p.item, p.priced)]),
    );
    const result = await dualWriteStones(publishable, hashes, '2026-08-02T00:00:00Z', {
      url: 'https://example.supabase.co',
      key: 'service',
      fetchImpl,
    });
    expect(result.upserted).toBe(2);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain('/rest/v1/stones?on_conflict=stock_ref');
    expect(calls[0]!.body).toHaveLength(2);
  });
});

describe('markMissingStonesUnavailable', () => {
  it('keeps an incomplete natural feed searchable while removing missing lab stock', async () => {
    const fetchImpl = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Response('');
      return Response.json([
        { stock_ref: 'missing-natural', kind: 'natural' },
        { stock_ref: 'missing-lab', kind: 'lab' },
        { stock_ref: 'live-lab', kind: 'lab' },
      ]);
    });
    expect(await markMissingStonesUnavailable(new Set(['live-lab']), {
      url: 'https://example.supabase.co',
      key: 'service',
      fetchImpl,
      keepStockRef: (_ref, kind) => kind === 'natural',
    })).toBe(1);
    expect(fetchImpl.mock.calls[1]?.[0]).toContain('stock_ref=in.(missing-lab)');
  });

  it('pages past the first 1000 available rows before deciding who is gone', async () => {
    const pages: string[][] = [
      Array.from({ length: 1000 }, (_, i) => `live-${i}`),
      ['gone-on-page-2', 'live-tail'],
    ];
    const patches: string[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      if ((init?.method ?? 'GET') === 'GET') {
        const range = headers.get('Range') ?? '';
        const page = range.startsWith('1000-') ? 1 : 0;
        if (!range) throw new Error('unpaged read');
        return new Response(JSON.stringify(pages[page]!.map((stock_ref) => ({ stock_ref }))), { status: 200 });
      }
      const match = String(url).match(/stock_ref=in\.\(([^)]*)\)/);
      patches.push(decodeURIComponent(match?.[1] ?? ''));
      return new Response('', { status: 200 });
    }) as unknown as typeof fetch;

    const live = new Set<string>([...pages[0]!, 'live-tail']);
    const gone = await markMissingStonesUnavailable(live, {
      url: 'https://example.supabase.co',
      key: 'service',
      fetchImpl,
    });
    expect(gone).toBe(1);
    expect(patches).toEqual(['gone-on-page-2']);
  });
});
