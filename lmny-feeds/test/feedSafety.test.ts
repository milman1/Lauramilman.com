import { expect, it } from 'vitest';
import { protectIncompleteDiamondFeeds } from '../src/feedSafety.js';
import type { Decision } from '../src/types.js';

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
    { handle: 'nd-sx-new', action: 'create', reason: 'new' },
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
