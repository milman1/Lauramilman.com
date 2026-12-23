import { describe, expect, it } from 'vitest';
import { fetchStockV7Rows, parseStockV7Snapshot, planStockV7, stockV7AvailabilityCounts, stockV7CertificateUrl, stockV7DirectMp4, stockV7GalleryVideo, stockV7ImageHostnames, stockV7VideoUrl } from '../src/feeds/stock-v7.js';
const planParin = (
  rows: Parameters<typeof planStockV7>[0], catalog: Parameters<typeof planStockV7>[1],
  protectedReports: Parameters<typeof planStockV7>[2],
) => planStockV7(rows, catalog, protectedReports, new Set(['images.example.com']));

const stone = (change: Record<string, unknown> = {}) => ({
  Stone_NO: 'SAMPLE-1', StockStatus: 'AVAILABLE', Diamond_Type: 'LABGROWN',
  Shape: 'OVAL', Weight: 2, Color: 'E', Clarity: 'VS1', Lab: 'IGI', Lab_Report_No: 'LG123456789',
  SaleAmt: 250, SaleRate: 125, Stone_Img_url: 'https://images.example.com/sample.jpg',
  ...change,
});

describe('new loose lab feed preflight', () => {
  it('prices total USD and treats Memo as available but not Hold', () => {
    const memo = planParin([stone({ StockStatus: 'On Memo' })], [], []);
    expect(memo.candidates[0]).toMatchObject({ memo: true, collection: 'white', priced: { retailUsd: 570 } });
    expect(planParin([stone({ StockStatus: 'HOLD' })], [], []).holds[0]?.reason).toBe('not_available');
    expect(planParin([stone({ StockStatus: '' })], [], []).holds[0]?.reason).toBe('not_available');
  });

  it('rejects misleading per-carat totals, non-lab stones and non-image URLs', () => {
    expect(planParin([stone({ SaleAmt: 125 })], [], []).holds[0]?.reason).toBe('cost_mismatch');
    expect(planParin([stone({ Diamond_Type: 'NATURAL' })], [], []).holds[0]?.reason).toBe('identity_unverified');
    expect(planParin([stone({ Stone_Img_url: 'https://images.example.com/view.html' })], [], []).holds[0]?.reason).toBe('unverified_image_link');
  });

  it('keeps fancy out of white and refuses an ambiguous color', () => {
    const fancy = { FColor: 'Pink', FCIntens: 'Fancy Vivid' };
    expect(planParin([stone({ ...fancy, Color: '' })], [], []).candidates[0])
      .toMatchObject({ collection: 'fancy', item: { color: 'Fancy Vivid Pink' } });
    expect(planParin([stone(fancy)], [], []).holds[0]?.reason).toBe('ambiguous_fancy_color');
  });

  it('checks paid and reserved reports separately and ignores IGI LG prefix', () => {
    const report = { lab: 'IGI', certNumber: '123456789' };
    expect(planParin([stone()], [report], []).holds[0]?.reason).toBe('existing_catalog_report');
    expect(planParin([stone()], [report], [report]).holds[0]?.reason).toBe('paid_or_reserved');
    expect(planParin([stone(), stone({ Stone_NO: 'SAMPLE-2' })], [], []).holds.map(h => h.reason))
      .toEqual(['duplicate_feed_report', 'duplicate_feed_report']);
  });

  it('refuses partial and repeated snapshots', () => {
    expect(() => parseStockV7Snapshot({ ApiStatus: 'Success', StoneList: [stone()] })).toThrow('complete-looking');
    expect(() => parseStockV7Snapshot({ ApiStatus: 'Success', StoneList: Array(2500).fill(stone()) })).toThrow('duplicate');
  });

  it('counts Memo as available and Hold as unavailable without exposing image hosts beyond the hostname', () => {
    const rows = [
      stone({ StockStatus: 'AVAILABLE' }),
      stone({ Stone_NO: 'SAMPLE-2', StockStatus: 'On Memo', Lab_Report_No: 'LG123456788' }),
      stone({ Stone_NO: 'SAMPLE-3', StockStatus: 'HOLD', Lab_Report_No: 'LG123456787' }),
      stone({ Stone_NO: 'SAMPLE-4', StockStatus: 'CALL', Lab_Report_No: 'LG123456786' }),
    ];
    expect(stockV7AvailabilityCounts(rows)).toEqual({ available: 1, memo: 1, hold: 1, other: 1 });
    expect(stockV7ImageHostnames(rows)).toEqual(['images.example.com']);
  });

  it('carries an https video or 360 link and leaves a stone without one sellable', () => {
    expect(planParin([stone({ Video_url: 'https://videos.example.com/stone.mp4' })], [], []).candidates[0]?.item.videoUrls)
      .toEqual(['https://videos.example.com/stone.mp4']);
    expect(planParin([stone({ Video_url: 'https://view.example.com/360.html?d=1' })], [], []).candidates[0]?.item.videoUrls)
      .toEqual(['https://view.example.com/360.html?d=1']);
    expect(planParin([stone({ Certificate_file_url: 'https://certs.example.com/report.pdf' })], [], []).candidates[0]?.item.certUrl)
      .toBe('https://certs.example.com/report.pdf');
    expect(planParin([stone()], [], []).candidates[0]?.item.videoUrls).toEqual([]);
    expect(stockV7VideoUrl('http://videos.example.com/a.mp4')).toBe('https://videos.example.com/a.mp4');
    expect(stockV7VideoUrl('http://view.example.com/360.html?d=1')).toBe('https://view.example.com/360.html?d=1');
    expect(stockV7CertificateUrl('http://certs.example.com/report.pdf')).toBe('https://certs.example.com/report.pdf');
    expect(stockV7CertificateUrl('https://videos.example.com/stone.mp4')).toBeUndefined();
    expect(stockV7GalleryVideo('41504', 'https://videos.example.com/41504'))
      .toBe('https://plg.blob.core.windows.net/plg/www/viewer3/imaged/41504/video.mp4');
    expect(stockV7GalleryVideo('41504', 'https://view.example.com/gem360.html?d=1'))
      .toBe('https://view.example.com/gem360.html?d=1');
    expect(stockV7DirectMp4('ABC')).toBeUndefined();
    expect(planParin([stone({ Video_url: 'https://videos.example.com/SAMPLE-1' })], [], []).candidates[0]?.item.videoUrls)
      .toEqual(['https://videos.example.com/SAMPLE-1']);
    expect(planParin([stone({ Stone_NO: '41504', Video_url: 'https://videos.example.com/41504' })], [], []).candidates[0]?.item.videoUrls)
      .toEqual(['https://plg.blob.core.windows.net/plg/www/viewer3/imaged/41504/video.mp4']);
    expect(stockV7VideoUrl('https://user:secret@videos.example.com/a.mp4')).toBeUndefined();
  });

  it('does not leak the query credential through fetch errors or follow redirects', async () => {
    const fakeFetch: typeof fetch = async (input, init) => {
      expect(new URL(String(input)).searchParams.get('APIToken')).toBe('fake-test-value');
      expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
      throw new Error(String(input));
    };
    await expect(fetchStockV7Rows('fake-test-value', 'https://stock.example.com/API/StockSearch', fakeFetch)).rejects.toThrow(/^New lab feed request failed$/);
  });
});
