/**
 * Store reviews sync: the store's Google reviews -> one shop metafield the
 * theme renders on every product page (`snippets/store-reviews.liquid`).
 *
 * Source: the SociableKit feed behind the site's Google reviews widget, which
 * mirrors the Google Business Profile. The newest reviews that have text are
 * kept, whatever their star rating (merchant decision 2026-12-05: always show
 * the most recent). Text is copied word for word; only HTML markup is removed.
 *
 * These are reviews of the store, not of a product. The theme labels them so
 * and never turns them into Product rating structured data.
 *
 * A feed that cannot be read, or reads with no rating or no reviews, writes
 * nothing, so the last good copy stays on the store.
 *
 * Run: tsx src/storeReviews.ts [--dry-run]
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { exchangeClientCredentials, ShopifyClient } from './shopify.js';

export const STORE_REVIEWS = {
  feedUrl: 'https://data.accentapi.com/feed/25717519.json',
  namespace: 'lmny',
  key: 'store_reviews',
  /** Cards shown on product pages. */
  count: 6,
};

export interface StoreReview {
  name: string;
  rating: number;
  text: string;
  /** ISO time of the review as the feed gives it. */
  date: string;
  /** "December 2026" when the feed has the exact time; else Google-style "a year ago". */
  date_label: string;
}

export interface StoreReviewsPayload {
  rating: number;
  count: number;
  url: string;
  synced_at: string;
  reviews: StoreReview[];
}

interface FeedReview {
  reviewer_name?: string;
  rating?: number | string;
  review_text?: string | null;
  review_date_time?: string | null;
  created_time?: string | null;
}

interface Feed {
  bio?: { overall_star_rating?: number | string; rating_count?: number | string; link?: string };
  reviews?: FeedReview[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

/** Remove HTML markup and decode the common entities; keep the words as written. */
export function cleanText(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z0-9]+);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (k in ENTITIES) return ENTITIES[k]!;
      if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
      if (k.startsWith('#')) return String.fromCodePoint(parseInt(k.slice(1), 10));
      return m;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * The feed has exact timestamps (with milliseconds, UTC) only for recent
 * reviews; older ones are rebuilt from Google's "x years ago" and are not
 * real dates.
 */
export function isExactDate(iso: string): boolean {
  return /\.\d{3}Z$/.test(iso);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function dateLabel(iso: string, now: Date): string {
  const d = new Date(iso);
  if (isExactDate(iso)) return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  const months = Math.max(0, Math.round((now.getTime() - d.getTime()) / (30.44 * 86400000)));
  if (months < 1) return 'this month';
  if (months === 1) return 'a month ago';
  if (months < 12) return `${months} months ago`;
  const years = Math.round(months / 12);
  return years === 1 ? 'a year ago' : `${years} years ago`;
}

export function buildPayload(feed: Feed, now: Date, count = STORE_REVIEWS.count): StoreReviewsPayload {
  const rating = Number(feed.bio?.overall_star_rating);
  const total = Number(feed.bio?.rating_count);
  if (!(rating > 0 && rating <= 5) || !(total > 0)) throw new Error('Feed has no overall rating or review count');

  const reviews = (feed.reviews ?? [])
    .map((r) => ({
      name: cleanText(r.reviewer_name ?? ''),
      rating: Number(r.rating),
      text: cleanText(r.review_text ?? ''),
      date: r.review_date_time || r.created_time || '',
    }))
    .filter((r) => r.name && r.text && r.date && !Number.isNaN(Date.parse(r.date)) && r.rating >= 1 && r.rating <= 5)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, count)
    .map((r) => ({ ...r, date_label: dateLabel(r.date, now) }));
  if (reviews.length === 0) throw new Error('Feed has no reviews with text');

  return {
    rating: Math.round(rating * 10) / 10,
    count: total,
    url: feed.bio?.link || 'https://www.google.com/maps/search/?api=1&query=Laura%20Milman%20New%20York',
    synced_at: now.toISOString(),
    reviews,
  };
}

async function fetchFeed(url: string): Promise<Feed> {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Feed HTTP ${res.status}`);
  return (await res.json()) as Feed;
}

async function resolveToken(): Promise<{ domain: string; token: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN is not set');
  if (process.env.SHOPIFY_ADMIN_TOKEN) return { domain, token: process.env.SHOPIFY_ADMIN_TOKEN };
  const { SHOPIFY_CLIENT_ID: id, SHOPIFY_CLIENT_SECRET: secret } = process.env;
  if (id && secret) return { domain, token: (await exchangeClientCredentials(domain, id, secret)).token };
  throw new Error('Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET');
}

const READ = `query storeReviews($ns: String!, $key: String!) { shop { id metafield(namespace: $ns, key: $key) { value } } }`;
const WRITE = `mutation setStoreReviews($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) { metafields { id } userErrors { field message } }
}`;

/** Same reviews in the same order, ignoring the sync time and relative date labels. */
export function sameContent(a: StoreReviewsPayload, b: StoreReviewsPayload | null): boolean {
  if (!b) return false;
  const key = (p: StoreReviewsPayload) => JSON.stringify([p.rating, p.count, p.url, p.reviews.map((r) => [r.name, r.rating, r.text, r.date])]);
  return key(a) === key(b);
}

function report(p: StoreReviewsPayload, outcome: string): string {
  return [
    '# Store reviews sync', '',
    `Outcome: ${outcome}`, '',
    `Rating ${p.rating} from ${p.count} Google reviews.`, '',
    ...p.reviews.map((r) => `- ${r.name} · ${r.rating}★ · ${r.date_label}: ${r.text.slice(0, 100)}${r.text.length > 100 ? '…' : ''}`),
    '',
  ].join('\n');
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
  const dryRun = argv.includes('--dry-run');
  const payload = buildPayload(await fetchFeed(STORE_REVIEWS.feedUrl), new Date());
  await mkdir('out', { recursive: true });
  await writeFile('out/store-reviews.json', JSON.stringify(payload, null, 2));

  const { domain, token } = await resolveToken();
  const client = new ShopifyClient(domain, token);
  const vars = { ns: STORE_REVIEWS.namespace, key: STORE_REVIEWS.key };
  const before = await client.gql<{ shop: { id: string; metafield: { value: string } | null } }>(READ, vars);
  const current = before.shop.metafield ? (JSON.parse(before.shop.metafield.value) as StoreReviewsPayload) : null;
  const unchanged = sameContent(payload, current);

  let outcome: string;
  if (dryRun) {
    outcome = unchanged ? 'dry run, no change' : 'dry run, would update';
  } else {
    const res = await client.gql<{ metafieldsSet: { userErrors: Array<{ message: string }> } }>(WRITE, {
      metafields: [{ ownerId: before.shop.id, namespace: vars.ns, key: vars.key, type: 'json', value: JSON.stringify(payload) }],
    });
    const errs = res.metafieldsSet.userErrors;
    if (errs.length) throw new Error(`metafieldsSet: ${errs.map((e) => e.message).join('; ')}`);
    // Independent read-back: the store must now hold exactly this payload.
    const after = await client.gql<{ shop: { metafield: { value: string } | null } }>(READ, vars);
    const stored = after.shop.metafield ? (JSON.parse(after.shop.metafield.value) as StoreReviewsPayload) : null;
    if (!sameContent(payload, stored) || stored?.synced_at !== payload.synced_at) throw new Error('Read-back does not match what was written');
    outcome = unchanged ? 'refreshed (same reviews, dates relabelled), verified' : 'updated, verified';
  }
  const md = report(payload, outcome);
  await writeFile('out/store-reviews.md', md);
  console.log(md);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
