import { readFileSync } from 'node:fs';
import { Liquid } from 'liquidjs';
import { describe, expect, it } from 'vitest';
import { buildPayload, cleanText, dateLabel, isExactDate, sameContent } from '../src/storeReviews.js';

const NOW = new Date('2026-12-05T12:00:00Z');

const feed = {
  bio: { overall_star_rating: 4.9, rating_count: 28, link: 'https://www.google.com/maps/search/?api=1&query_place_id=X' },
  reviews: [
    { reviewer_name: 'Old Fan', rating: 5, review_text: '<span class="wiI7pd">Sweet &amp; patient!</span>', review_date_time: '2024-09-28T06:48:19+08:00' },
    { reviewer_name: 'Newest', rating: 5, review_text: 'Line one.\n\nLine two.', review_date_time: '2026-12-04T02:57:50.245Z' },
    { reviewer_name: 'No Text', rating: 5, review_text: null, review_date_time: '2026-12-05T01:00:00.000Z' },
    { reviewer_name: 'Unhappy', rating: 1, review_text: 'Would not return.', review_date_time: '2026-11-30T10:00:00.000Z' },
    { reviewer_name: 'Middle', rating: '5', review_text: 'Great ring.', review_date_time: '2026-10-19T21:30:42.691Z' },
  ],
};

describe('store reviews sync', () => {
  it('keeps the newest reviews with text, whatever their rating, newest first', () => {
    const p = buildPayload(feed, NOW, 3);
    expect(p.rating).toBe(4.9);
    expect(p.count).toBe(28);
    expect(p.reviews.map((r) => r.name)).toEqual(['Newest', 'Unhappy', 'Middle']);
    expect(p.reviews[1]!.rating).toBe(1);
  });

  it('copies text word for word, removing only markup', () => {
    expect(cleanText('<span class="x">Sweet &amp; patient! It&#39;s 😁</span>')).toBe("Sweet & patient! It's 😁");
    const p = buildPayload(feed, NOW, 10);
    expect(p.reviews.find((r) => r.name === 'Newest')!.text).toBe('Line one.\n\nLine two.');
    expect(p.reviews.find((r) => r.name === 'Old Fan')!.text).toBe('Sweet & patient!');
  });

  it('labels exact dates by month and rebuilt dates the way Google does', () => {
    expect(isExactDate('2026-12-04T02:57:50.245Z')).toBe(true);
    expect(isExactDate('2024-09-28T06:48:19+08:00')).toBe(false);
    expect(dateLabel('2026-12-04T02:57:50.245Z', NOW)).toBe('December 2026');
    expect(dateLabel('2024-09-28T06:48:19+08:00', NOW)).toBe('2 years ago');
    expect(dateLabel('2025-11-28T06:48:19+08:00', NOW)).toBe('a year ago');
    expect(dateLabel('2026-09-07T06:48:19+08:00', NOW)).toBe('3 months ago');
  });

  it('refuses a feed without a rating or without reviews, so nothing is written', () => {
    expect(() => buildPayload({ bio: {}, reviews: feed.reviews }, NOW)).toThrow();
    expect(() => buildPayload({ bio: feed.bio, reviews: [] }, NOW)).toThrow();
  });

  it('treats a re-sync with the same reviews as no change', () => {
    const a = buildPayload(feed, NOW);
    const b = buildPayload(feed, new Date('2026-12-06T12:00:00Z'));
    expect(sameContent(a, b)).toBe(true);
    expect(sameContent(a, { ...b, count: 29 })).toBe(false);
    expect(sameContent(a, null)).toBe(false);
  });
});

function themeFile(path: string): string {
  return readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
}

describe('store reviews on product pages', () => {
  const liquid = new Liquid();
  const snippet = themeFile('snippets/store-reviews.liquid');
  const sr = buildPayload(
    { ...feed, reviews: [...feed.reviews, { reviewer_name: '<b>Eve</b>', rating: 5, review_text: 'Nice <script>alert(1)</script> & "good"', review_date_time: '2026-12-01T00:00:00.000Z' }] },
    NOW,
  );
  const shop = { name: 'Laura Milman New York', metafields: { lmny: { store_reviews: { value: sr } } } };

  it('renders the summary and newest cards, labelled as store reviews', async () => {
    const html = await liquid.parseAndRender(snippet, { shop, mode: 'section' });
    expect(html).toContain('Reviews of <em>Laura Milman New York</em>');
    expect(html).toContain('4.9');
    expect(html).toContain('28 reviews on Google');
    expect(html).toContain('not this exact piece');
    expect(html).toContain('Line one.<br />');
    expect(html.indexOf('Line one.')).toBeLessThan(html.indexOf('Would not return.'));
    expect(html).toContain('aria-label="1 out of 5 stars"');
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('application/ld+json');
  });

  it('renders the rating line under the title', async () => {
    const html = await liquid.parseAndRender(snippet, { shop, mode: 'line' });
    expect(html).toContain('href="#StoreReviews"');
    expect(html).toContain('28 Google reviews of our store');
  });

  it('renders nothing until the sync has written reviews', async () => {
    for (const mode of ['line', 'section']) {
      const html = await liquid.parseAndRender(snippet, { shop: { name: 'X', metafields: {} }, mode });
      expect(html.trim()).toBe('');
    }
  });

  it('is on both product layouts and never feeds Product structured data', () => {
    for (const f of ['sections/main-product.liquid', 'sections/main-product-diamond.liquid']) {
      const s = themeFile(f);
      expect(s).toContain("render 'store-reviews', mode: 'line'");
      expect(s).toContain("render 'store-reviews', mode: 'section'");
      expect(s).toContain('"id": "show_store_reviews"');
    }
    expect(themeFile('snippets/structured-data-product.liquid')).not.toContain('store_reviews');
    expect(themeFile('snippets/booster-seo.liquid')).not.toContain('store_reviews');
  });
});
