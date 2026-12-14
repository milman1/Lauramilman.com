import { describe, expect, it, vi } from 'vitest';
import { archiveRedirectTarget, reconcileArchiveRedirects, type DiamondRedirectSpecs } from '../src/archiveRedirects.js';
import type { Kind } from '../src/types.js';

const fetched = new Set<Kind>(['natural', 'lab']);
const archived = (handle: string) => ({ id: handle, handle, status: 'ARCHIVED' as const });
const no = () => false;
const client = () => ({
  redirectPaths: vi.fn(async () => new Set<string>()),
  archivedDiamondRedirectSpecs: vi.fn(async (ids: string[]) => new Map<string, DiamondRedirectSpecs>(
    ids.map(id => [id, { shape: null, carat: null }]),
  )),
  redirectProductUrl: vi.fn(async (_handle: string, _target: string): Promise<string[]> => []),
});

describe('archive redirect reconciliation', () => {
  it('repairs earlier archives, skips held, active, draft, unrelated and unavailable-feed products', async () => {
    const c = client();
    const result = await reconcileArchiveRedirects(c, [
      archived('nd-missing'), archived('lg-missing'), archived('nd-held'),
      archived('w-outage'), archived('other'),
      { ...archived('nd-active'), status: 'ACTIVE' }, { ...archived('nd-draft'), status: 'DRAFT' },
    ], fetched, new Set(['nd-held']), no);
    expect(result).toEqual({ ensured: 2, pending: 0, errors: [] });
    expect(c.redirectProductUrl.mock.calls).toEqual([
      ['nd-missing', '/collections/natural-diamonds'],
      ['lg-missing', '/collections/lab-grown-diamonds'],
    ]);
    expect(c.archivedDiamondRedirectSpecs).toHaveBeenCalledWith(['nd-missing', 'lg-missing']);
  });

  it('preserves existing redirects and drains a bounded backlog across runs', async () => {
    const c = client();
    const paths = new Set(['/products/nd-existing']);
    c.redirectPaths.mockImplementation(async () => paths);
    c.redirectProductUrl.mockImplementation(async (h) => { paths.add(`/products/${h}`); return []; });
    const catalog = ['nd-existing', 'nd-one', 'nd-two'].map(archived);
    expect(await reconcileArchiveRedirects(c, catalog, fetched, new Set(), no, 1))
      .toEqual({ ensured: 1, pending: 1, errors: [] });
    expect(await reconcileArchiveRedirects(c, catalog, fetched, new Set(), no, 1))
      .toEqual({ ensured: 1, pending: 0, errors: [] });
    expect(await reconcileArchiveRedirects(c, catalog, fetched, new Set(), no, 1))
      .toEqual({ ensured: 0, pending: 0, errors: [] });
    expect(c.redirectProductUrl).toHaveBeenCalledTimes(2);
  });

  it('reports lookup denial and retries the retained archive next run', async () => {
    const c = client();
    c.redirectPaths.mockRejectedValueOnce(new Error('Access denied'));
    const failed = await reconcileArchiveRedirects(c, [archived('nd-old')], fetched, new Set(), no);
    expect(failed).toMatchObject({ ensured: 0, pending: 1 });
    expect(failed.errors[0]).toContain('write_online_store_navigation');
    expect(c.redirectProductUrl).not.toHaveBeenCalled();
    expect(await reconcileArchiveRedirects(c, [archived('nd-old')], fetched, new Set(), no))
      .toEqual({ ensured: 1, pending: 0, errors: [] });
  });

  it('keeps user errors and thrown permission errors pending', async () => {
    const c = client();
    c.redirectProductUrl.mockResolvedValueOnce(['Invalid target']).mockRejectedValueOnce(new Error('Access denied'));
    const result = await reconcileArchiveRedirects(c, ['nd-a', 'nd-b', 'nd-c'].map(archived), fetched, new Set(), no);
    expect(result).toMatchObject({ ensured: 0, pending: 3 });
    expect(result.errors).toHaveLength(2);
    expect(c.redirectProductUrl).toHaveBeenCalledTimes(2);
  });

  it('keeps merchant-unavailable watch redirects without redirecting active products', async () => {
    const c = client();
    await reconcileArchiveRedirects(c, [archived('estate-watch'), { ...archived('active-watch'), status: 'ACTIVE' }],
      new Set(), new Set(['estate-watch']), () => true);
    expect(c.redirectProductUrl.mock.calls).toEqual([['estate-watch', '/collections/time-pieces']]);
    expect(c.archivedDiamondRedirectSpecs).not.toHaveBeenCalled();
  });

  it('filters new redirects by saved shape and carat and skips a reactivated listing', async () => {
    const c = client();
    c.archivedDiamondRedirectSpecs.mockResolvedValue(new Map([
      ['lg-sold', { shape: 'Dutch Marquise Step', carat: '2.12' }],
    ]));
    const result = await reconcileArchiveRedirects(c, [archived('lg-sold'), archived('lg-returned')], fetched, new Set(), no);
    expect(result).toEqual({ ensured: 1, pending: 1, errors: [] });
    expect(c.redirectProductUrl.mock.calls).toEqual([['lg-sold',
      '/collections/lab-grown-diamonds?shape_key=Dutch_Marquise_Step&min_carat=1.8&max_carat=2.44&lmny_redirect=lg-sold']]);
  });

  it('leaves the diamond pending when the specs read fails', async () => {
    const c = client();
    c.archivedDiamondRedirectSpecs.mockRejectedValue(new Error('Temporary error'));
    const result = await reconcileArchiveRedirects(c, [archived('nd-sold')], fetched, new Set(), no);
    expect(result).toMatchObject({ ensured: 0, pending: 1 });
    expect(result.errors[0]).toContain('Temporary error');
    expect(c.redirectProductUrl).not.toHaveBeenCalled();
  });

  it('keeps known filters when some specs are missing', () => {
    expect(archiveRedirectTarget('natural', 'nd-sold', { shape: 'Emerald', carat: null }))
      .toBe('/collections/natural-diamonds?shape=Emerald&lmny_redirect=nd-sold');
    expect(archiveRedirectTarget('natural', 'nd-small', { shape: null, carat: '0.34' }))
      .toBe('/collections/natural-diamonds?min_carat=0.3&max_carat=0.59&lmny_redirect=nd-small');
  });
});

it('carries original public grades and price on new diamond redirects without changing the collection filters', () => {
  const target = new URL(archiveRedirectTarget('lab', 'lg-426492', {
    shape: 'Round', carat: '2.02', color: 'F', clarity: 'VS1', retail: '787.00',
  }), 'https://example.test');
  expect(target.pathname).toBe('/collections/lab-grown-diamonds');
  expect(Object.fromEntries(target.searchParams)).toMatchObject({
    shape: 'Round', min_carat: '1.72', max_carat: '2.32', lmny_redirect: 'lg-426492',
    original_carat: '2.02', original_color: 'F', original_clarity: 'VS1', original_price: '787',
  });
});
