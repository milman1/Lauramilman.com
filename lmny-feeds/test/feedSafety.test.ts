import { expect, it } from 'vitest';
import { acceptedDiamondDrops, confirmedNaturalListings, deferArchivesOverCap, guardGroupFor, keepConflictingStones, keepMissingPartnerStones, protectIncompleteDiamondFeeds } from '../src/feedSafety.js';
import { diffCatalog } from '../src/diff.js';
import { normalizeStones } from '../src/normalize.js';
import type { CatalogEntry, Decision, Publishable, StoneItem } from '../src/types.js';

function removals(catalog: { handle: string }[], action: 'archive' | 'delete' = 'archive'): Decision[] {
  return catalog.map(({ handle }) => ({ handle, action, reason: 'left_feed' }));
}

it('holds the truncated natural catalog while healthy lab and watch decisions continue', () => {
  const natural = Array.from({ length: 24043 }, (_, i) => ({ handle: `nd-${i}` }));
  const lab = Array.from({ length: 100 }, (_, i) => ({ handle: `lg-${i}` }));
  const naturalRemovals = removals(natural.slice(0, 18609));
  const healthyDecisions: Decision[] = [
    ...removals(lab.slice(0, 2)),
    { handle: 'lg-new', action: 'create', reason: 'new' },
    { handle: 'w-1', action: 'update', reason: 'hash_changed' },
  ];
  const decisions: Decision[] = [
    ...naturalRemovals,
    { handle: 'nd-new', action: 'create', reason: 'new' },
    { handle: 'nd-20000', action: 'update', reason: 'hash_changed' },
    ...structuredClone(healthyDecisions),
  ];
  const result = protectIncompleteDiamondFeeds(decisions, [...natural, ...lab]);
  expect([...result.keys()]).toEqual(['natural']);
  expect(result.get('natural')).toContain('18609/24043');
  expect(decisions.slice(0, -healthyDecisions.length).every(d =>
    d.action === 'skip' && d.reason === 'incomplete_feed')).toBe(true);
  expect(decisions.slice(-healthyDecisions.length)).toEqual(healthyDecisions);
});

it('keeps the guard for the observed 3000-row lab truncation', () => {
  const catalog = Array.from({ length: 24989 }, (_, i) => ({ handle: `lg-${i}` }));
  const decisions = removals(catalog.slice(3000), 'delete');
  expect(protectIncompleteDiamondFeeds(decisions, catalog).has('lab')).toBe(true);
  expect(decisions.every(d => d.action === 'skip')).toBe(true);
});

it('allows ordinary stock turnover at or below 20 percent', () => {
  const catalog = Array.from({ length: 100 }, (_, i) => ({ handle: `nd-${i}` }));
  const decisions = removals(catalog.slice(0, 20));
  expect(protectIncompleteDiamondFeeds(decisions, catalog).size).toBe(0);
  expect(decisions.every(d => d.action === 'archive')).toBe(true);
});

it('does not let retained archives dilute the live-catalog threshold', () => {
  const active = Array.from({ length: 100 }, (_, i) => ({ handle: `lg-${i}`, status: 'ACTIVE' as const }));
  const archived = Array.from({ length: 10000 }, (_, i) => ({ handle: `lg-old-${i}`, status: 'ARCHIVED' as const }));
  const decisions = removals(active.slice(0, 21));
  expect(protectIncompleteDiamondFeeds(decisions, [...active, ...archived]).has('lab')).toBe(true);
});

it('refreshes only active natural listings with a matching grading report and existing media', () => {
  const catalog = Array.from({ length: 30 }, (_, i) => ({ handle: `nd-${i}` }));
  const product = {
    id: '1', status: 'ACTIVE', contentHash: null, tags: [], imageCount: 1,
    mediaCount: 1, videoCount: 0, certNumber: '123456789', gradingLab: 'GIA',
    onlineStoreUrl: 'https://example.test/products/diamond',
  };
  const active: CatalogEntry[] = [
    { ...product, handle: 'nd-present' },
    { ...product, handle: 'nd-reassigned', certNumber: '987654321' },
    { ...product, handle: 'nd-more-media' },
    { ...product, handle: 'nd-no-media' },
    { ...product, handle: 'nd-archived', status: 'ARCHIVED' },
    { ...product, handle: 'nd-other-lab', gradingLab: 'IGI' },
    { ...product, handle: 'nd-unpublished', onlineStoreUrl: null },
  ];
  const stone: StoneItem = {
    kind: 'natural', stockRef: 'PRESENT', lab: 'GIA', certNumber: '123456789',
    shape: 'Oval', carat: 2, color: 'D', clarity: 'VS1', costUsd: 1000,
    imageUrls: ['https://example.test/stone.jpg'], videoUrls: [],
  };
  const rows = [
    stone,
    { ...stone, stockRef: 'REASSIGNED' },
    { ...stone, stockRef: 'MORE-MEDIA', imageUrls: [...stone.imageUrls, 'https://example.test/other.jpg'] },
    { ...stone, stockRef: 'NO-MEDIA', imageUrls: [] },
    { ...stone, stockRef: 'ARCHIVED' },
    { ...stone, stockRef: 'OTHER-LAB' },
    { ...stone, stockRef: 'UNPUBLISHED' },
    { ...stone, stockRef: 'NEW' },
  ];
  const publishable: Publishable[] = rows.map(item => ({ item, priced: { retailUsd: 1500, marginPct: 1 / 3 } }));
  const confirmed = confirmedNaturalListings(publishable, active);
  expect([...confirmed]).toEqual(['nd-present']);
  const decisions: Decision[] = [
    ...removals(catalog),
    ...active.map(({ handle }) => ({ handle, action: 'update' as const, reason: 'hash_changed' })),
    { handle: 'nd-new', action: 'create', reason: 'new' },
  ];
  expect(protectIncompleteDiamondFeeds(decisions, [...catalog, ...active], confirmed).has('natural')).toBe(true);
  expect(decisions.filter(({ action }) => action !== 'skip')).toEqual([
    { handle: 'nd-present', action: 'update', reason: 'hash_changed' },
  ]);
});

it('accepts only the one-time natural backlog, then the guard is back', () => {
  const before = new Date('2026-12-08T12:00:00Z');
  const backlog = removals(Array.from({ length: 17796 }, (_, i) => ({ handle: `nd-${i}` })));
  expect([...acceptedDiamondDrops({ natural: 6195, lab: 28118 }, backlog, before)]).toEqual(['natural']);
  // A broken, shorter natural feed still trips the guard.
  expect(acceptedDiamondDrops({ natural: 4999 }, backlog, before).size).toBe(0);
  // A new drop on top of the backlog still trips it.
  const bigger = removals(Array.from({ length: 18001 }, (_, i) => ({ handle: `nd-${i}` })));
  expect(acceptedDiamondDrops({ natural: 6195 }, bigger, before).size).toBe(0);
  // After the window, the normal guard applies to everything.
  expect(acceptedDiamondDrops({ natural: 6195 }, backlog, new Date('2026-12-10T04:00:00Z')).size).toBe(0);
  // Lab is never accepted.
  const labDrop = removals(Array.from({ length: 20000 }, (_, i) => ({ handle: `lg-${i}` })));
  expect(acceptedDiamondDrops({ lab: 8000 }, labDrop, before).has('lab')).toBe(false);
});

it('lets accepted natural removals through, archives in batches, and still guards lab', () => {
  const natural = Array.from({ length: 24043 }, (_, i) => ({ handle: `nd-${i}` }));
  const lab = Array.from({ length: 100 }, (_, i) => ({ handle: `lg-${i}` }));
  const decisions = [...removals(natural.slice(0, 17796)), ...removals(lab.slice(0, 50))];
  const result = protectIncompleteDiamondFeeds(decisions, [...natural, ...lab], new Set(), new Set(['natural']));
  expect([...result.keys()]).toEqual(['lab']);
  expect(deferArchivesOverCap(decisions, 'natural', 3000)).toBe(14796);
  const nat = decisions.filter(d => d.handle.startsWith('nd-'));
  expect(nat.filter(d => d.action === 'archive')).toHaveLength(3000);
  expect(nat.filter(d => d.reason === 'archive_deferred')).toHaveLength(14796);
  expect(decisions.some(d => d.action === 'delete')).toBe(false);
  expect(decisions.filter(d => d.handle.startsWith('lg-')).every(d => d.action === 'skip' && d.reason === 'incomplete_feed')).toBe(true);
});

it('keeps SRD listings moving while the Belgium Dia natural guard is tripped', () => {
  const belgium = Array.from({ length: 100 }, (_, i) => ({ handle: `nd-xx${i}` }));
  const srd = Array.from({ length: 100 }, (_, i) => ({ handle: `nd-sx-${i}` }));
  const srdDecisions: Decision[] = [
    ...removals(srd.slice(0, 20)),
    { handle: 'nd-sx-new', action: 'create', reason: 'new' },
  ];
  const decisions: Decision[] = [
    ...removals(belgium.slice(0, 50)), { handle: 'nd-new', action: 'create', reason: 'new' },
    ...structuredClone(srdDecisions),
  ];
  const result = protectIncompleteDiamondFeeds(decisions, [...belgium, ...srd]);
  expect([...result.keys()]).toEqual(['natural']);
  expect(result.get('natural')).toContain('50/100');
  expect(decisions.slice(0, 51).every(d => d.action === 'skip')).toBe(true);
  expect(decisions.slice(51)).toEqual(srdDecisions);
});

it('guards SRD on its own count, which Belgium Dia stock cannot dilute', () => {
  const belgium = Array.from({ length: 5000 }, (_, i) => ({ handle: `nd-${i}` }));
  const srd = Array.from({ length: 100 }, (_, i) => ({ handle: `nd-sx-${i}` }));
  const decisions = [...removals(srd.slice(0, 21)), ...removals(belgium.slice(0, 5))];
  const result = protectIncompleteDiamondFeeds(decisions, [...belgium, ...srd]);
  expect([...result.keys()]).toEqual(['srd']);
  expect(decisions.slice(0, 21).every(d => d.action === 'skip')).toBe(true);
  expect(decisions.slice(21).every(d => d.action === 'archive')).toBe(true);
});

it('leaves a listing that mixes both suppliers with the Belgium Dia group', () => {
  expect(guardGroupFor({ handle: 'nd-sx-1' })).toBe('srd');
  expect(guardGroupFor({ handle: 'nd-sx-1', sourceStockRef: 'SX-9' })).toBe('srd');
  expect(guardGroupFor({ handle: 'nd-sx-1', sourceStockRef: 'XX123' })).toBe('natural');
  expect(guardGroupFor({ handle: 'nd-xx123', sourceStockRef: 'SX-9' })).toBe('natural');
  expect(guardGroupFor({ handle: 'lg-1' })).toBe('lab');
  expect(guardGroupFor({ handle: 'w-1' })).toBeNull();
});

it('archives sold SRD stones when only the Belgium Dia natural feed failed', () => {
  const entry = (handle: string): CatalogEntry => ({
    id: handle, handle, status: 'ACTIVE', contentHash: null, tags: [], imageCount: 1, mediaCount: 1, videoCount: 0,
  } as unknown as CatalogEntry);
  const catalog = [entry('nd-sx-sold'), entry('nd-xx1')];
  const srdHealthy = (e: CatalogEntry) => guardGroupFor(e) === 'srd';
  const actions = (d: Decision[]) => d.map(x => [x.handle, x.action, x.reason]);
  expect(actions(diffCatalog([], catalog, new Set(['lab']), new Set(), srdHealthy))).toEqual([
    ['nd-sx-sold', 'archive', 'left_feed'], ['nd-xx1', 'skip', 'feed_unavailable'],
  ]);
  expect(actions(diffCatalog([], catalog, new Set(['lab'])))).toEqual([
    ['nd-sx-sold', 'skip', 'feed_unavailable'], ['nd-xx1', 'skip', 'feed_unavailable'],
  ]);
});

it('keeps missing XX partner stones up while other sold naturals are archived', () => {
  // Live counts on 2026-12-24: 2,848 XX and 294 others missing, 5,886 listings in the group.
  const partner = Array.from({ length: 2848 }, (_, i) => ({ handle: `nd-xx${i}` }));
  const other = Array.from({ length: 3038 }, (_, i) => ({ handle: `nd-b${i}` }));
  const catalog = [...partner, ...other];
  const decisions = [...removals(partner), ...removals(other.slice(0, 294))];
  const kept = keepMissingPartnerStones(decisions, catalog, new Set(['nd-b2000']));
  expect(kept.size).toBe(2848);
  expect(protectIncompleteDiamondFeeds(decisions, catalog, new Set(), new Set(), kept).size).toBe(0);
  expect(decisions.filter(d => d.action === 'archive')).toHaveLength(294);
  expect(decisions.some(d => d.action === 'archive' && d.handle.startsWith('nd-xx'))).toBe(false);
});

it('still trips the guard on another mass removal, measured without the kept XX stones', () => {
  const partner = Array.from({ length: 2848 }, (_, i) => ({ handle: `nd-xx${i}` }));
  const other = Array.from({ length: 1000 }, (_, i) => ({ handle: `nd-b${i}` }));
  const catalog = [...partner, ...other];
  const decisions = [...removals(partner), ...removals(other.slice(0, 201))];
  const kept = keepMissingPartnerStones(decisions, catalog, new Set());
  expect(protectIncompleteDiamondFeeds(decisions, catalog, new Set(), new Set(), kept).get('natural')).toContain('201/1000');
  expect(decisions.every(d => d.action === 'skip')).toBe(true);
});

it('follows the feed again once it carries any XX stone', () => {
  const decisions = removals([{ handle: 'nd-xx1' }]);
  expect(keepMissingPartnerStones(decisions, [{ handle: 'nd-xx1' }], new Set(['nd-xx2'])).size).toBe(0);
  expect(decisions[0]!.action).toBe('archive');
});

it('decides by the stone a listing carries, not its old address', () => {
  const catalog = [{ handle: 'nd-b1', sourceStockRef: 'XX1' }, { handle: 'nd-xx2', sourceStockRef: 'B2' }];
  expect([...keepMissingPartnerStones(removals(catalog), catalog, new Set())]).toEqual(['nd-b1']);
});

it('leaves a listing unchanged when the supplier copies of its stone conflict', () => {
  const { items, holds } = normalizeStones([{ Stock_No: 'AB1', LMNY_Duplicate_Conflict: true }], 'natural');
  expect(items).toEqual([]);
  const catalog = [{ handle: 'nd-ab1' }, { handle: 'nd-other', sourceStockRef: 'AB1' }, { handle: 'nd-sold' }];
  const decisions = removals(catalog);
  expect([...keepConflictingStones(decisions, catalog, holds)]).toEqual(['nd-ab1']);
  expect(decisions.map(d => d.action)).toEqual(['skip', 'skip', 'archive']);
});
