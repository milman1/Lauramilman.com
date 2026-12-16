import { certKey } from '../certDedup.js';
import { priceLab } from '../markup.js';
import { normalizeStones, shopifyFileUrl } from '../normalize.js';
import type { Hold, Publishable, StoneItem } from '../types.js';

type Raw = Record<string, unknown>;
type Classified = Publishable & { item: StoneItem; collection: 'white' | 'fancy'; memo: boolean };
type Report = Pick<StoneItem, 'lab' | 'certNumber'>;
const hues = /^(pink|yellow|green|blue|orange|brown)$/i;
const intensities = /^(fancy(?: vivid| intense| deep| light| dark)?|light)$/i;
const overtoneWords = /^(?:greenish|brownish|orangey|bluish|pinkish|yellowish|grayish)(?: (?:greenish|brownish|orangey|bluish|pinkish|yellowish|grayish))?$/i;
const read = (row: Raw, key: string) => typeof row[key] === 'string' || typeof row[key] === 'number' ? String(row[key]).trim() : '';
const displayWords = (text: string) => text.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());

export function parseStockV7Snapshot(payload: unknown): Raw[] {
  if (!payload || typeof payload !== 'object') throw new Error('Invalid new lab feed payload');
  const body = payload as Raw;
  const rows = body.StoneList;
  if (body.ApiStatus !== 'Success' || !Array.isArray(rows) || rows.length < 2500) {
    throw new Error('New lab feed did not return a complete-looking successful snapshot');
  }
  if (!rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) {
    throw new Error('New lab feed contains malformed rows');
  }
  const refs = (rows as Raw[]).map(row => read(row, 'Stone_NO').toUpperCase());
  if (refs.some(ref => !/^[A-Z0-9][A-Z0-9_-]{0,49}$/.test(ref)) || new Set(refs).size !== refs.length) {
    throw new Error('New lab feed contains missing, malformed, or duplicate stock references');
  }
  return rows as Raw[];
}

/** Public availability buckets. Memo is eligible; Hold and anything else are not. */
export function stockV7AvailabilityCounts(rows: readonly Raw[]): Record<string, number> {
  const counts: Record<string, number> = { available: 0, memo: 0, hold: 0, other: 0 };
  for (const row of rows) {
    const status = read(row, 'StockStatus').toUpperCase().replace(/\s+/g, ' ');
    const bucket = status === 'AVAILABLE' ? 'available'
      : status === 'MEMO' || status === 'ON MEMO' ? 'memo'
      : status === 'HOLD' || status === 'ON HOLD' ? 'hold'
      : 'other';
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  return counts;
}

/** Hostnames only. Callers must not log full image URLs. */
export function stockV7ImageHostnames(rows: readonly Raw[]): string[] {
  const hosts = new Set<string>();
  for (const row of rows) {
    try {
      const url = new URL(read(row, 'Stone_Img_url'));
      if (url.protocol === 'https:' && url.hostname) hosts.add(url.hostname.toLowerCase());
    } catch { /* malformed image links are counted later as holds */ }
  }
  return [...hosts].sort();
}

/** Authentication is on the exact HTTPS endpoint. Do not log the URL or forward redirects. */
export async function fetchStockV7Rows(
  token = process.env.STOCK_V7_API_TOKEN,
  endpoint = process.env.STOCK_V7_API_URL,
  fetcher: typeof fetch = fetch,
): Promise<Raw[]> {
  if (!token) throw new Error('New lab feed credential is not configured');
  let url: URL;
  try { url = new URL(endpoint ?? ''); } catch { throw new Error('New lab feed endpoint is not configured'); }
  if (url.protocol !== 'https:' || url.pathname !== '/API/StockSearch' || url.username ||
      url.password || url.search || url.hash) throw new Error('Invalid new lab feed endpoint');
  url.searchParams.set('APIToken', token);
  let response: Response;
  try {
    response = await fetcher(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { Accept: 'application/json' },
    });
  } catch {
    throw new Error('New lab feed request failed');
  }
  if (!response.ok) throw new Error(`New lab feed HTTP ${response.status}`);
  let payload: unknown;
  try { payload = await response.json(); } catch { throw new Error('New lab feed did not return JSON'); }
  return parseStockV7Snapshot(payload);
}

function photo(value: string, imageHosts: ReadonlySet<string>): string | undefined {
  const normalized = shopifyFileUrl(value);
  if (!normalized) return;
  const url = new URL(normalized);
  if (url.protocol === 'https:' && imageHosts.has(url.hostname) &&
      !url.username && !url.password && !url.search && !url.hash &&
      /\.(?:jpe?g|png|webp)$/i.test(url.pathname)) return url.href;
}

/**
 * The supplier's Video_url is the 360 viewer or mp4. Loose diamonds play it
 * from lmny_feed.video_url; they are not uploaded as Shopify video files.
 * A missing link does not hold the stone.
 */
export function stockV7VideoUrl(value: string): string | undefined {
  const text = value.trim();
  if (!text || /^(?:0|n\/?a|null|none|-)$/i.test(text)) return;
  const file = shopifyFileUrl(text);
  const candidate = (file ?? (text.startsWith('//') ? `https:${text}` : text)).replace(/^http:\/\//i, 'https://');
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return;
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return;
  if (!parsed.hostname.includes('.') || parsed.hostname === 'localhost') return;
  if ((!parsed.pathname || parsed.pathname === '/') && !parsed.search) return;
  return parsed.href;
}

/** A certificate the diamond page can open: a PDF, or the lab's own report page. */
export function stockV7CertificateUrl(value: string): string | undefined {
  const url = stockV7VideoUrl(value);
  if (!url) return;
  const parsed = new URL(url);
  const path = parsed.pathname.toLowerCase();
  if (path.endsWith('.pdf')) return url;
  if (parsed.hostname === 'api.igi.org' && path.endsWith('/viewpdf.php')) return url;
  if (parsed.hostname.endsWith('gia.edu') && /report/i.test(parsed.pathname + parsed.search)) return url;
}

/** Direct H.264 file for the native gallery player. Not every viewer page has one. */
export function stockV7DirectMp4(stockNo: string): string | undefined {
  if (!/^\d{1,12}$/.test(stockNo)) return;
  return `https://plg.blob.core.windows.net/plg/www/viewer3/imaged/${stockNo}/video.mp4`;
}

/**
 * The short viewer page (a path that is only the stock id) has a direct mp4.
 * Other https viewers, such as an html 360 page, stay as they are.
 */
export function stockV7GalleryVideo(stockNo: string, viewer: string | undefined): string | undefined {
  const direct = stockV7DirectMp4(stockNo);
  if (!viewer) return direct;
  let path = '';
  try { path = new URL(viewer).pathname; } catch { return viewer; }
  if (/\.mp4$/i.test(path)) return viewer;
  if (direct && path === `/${stockNo}`) return direct;
  return viewer;
}

/** No network writes. Existing, paid and reserved reports must be provided independently. */
export function planStockV7(
  rows: Raw[], catalog: readonly Report[], protectedReports: readonly Report[],
  imageHosts: ReadonlySet<string>,
): { candidates: Classified[]; holds: Hold[] } {
  const keyFor = (report: Report) => certKey({ ...report, lab: report.lab.trim().toUpperCase() });
  const existing = new Set(catalog.map(keyFor).filter(Boolean));
  const protectedKeys = new Set(protectedReports.map(keyFor).filter(Boolean));
  const candidates: Classified[] = [];
  const holds: Hold[] = [];
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = certKey({ lab: read(row, 'Lab').toUpperCase(), certNumber: read(row, 'Lab_Report_No').toUpperCase() });
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const row of rows) {
    const stock = read(row, 'Stone_NO').toUpperCase();
    const stockRef = 'VA7-' + stock;
    const hold = (reason: string) => holds.push({ kind: 'lab', stockRef, reason });
    const status = read(row, 'StockStatus').toUpperCase().replace(/\s+/g, ' ');
    const memo = status === 'MEMO' || status === 'ON MEMO';
    const lab = read(row, 'Lab').toUpperCase();
    const report = read(row, 'Lab_Report_No').toUpperCase();
    const key = certKey({ lab, certNumber: report });
    if ((lab !== 'IGI' && lab !== 'GIA') || !/^(?:LG)?\d{7,12}$/.test(report) || !key) { hold('report_unverified'); continue; }
    if (protectedKeys.has(key)) { hold('paid_or_reserved'); continue; }
    if (existing.has(key)) { hold('existing_catalog_report'); continue; }
    if (counts.get(key) !== 1) { hold('duplicate_feed_report'); continue; }
    if (!/^[A-Z0-9][A-Z0-9_-]{0,49}$/.test(stock) || read(row, 'Diamond_Type').toUpperCase() !== 'LABGROWN') { hold('identity_unverified'); continue; }
    if (status !== 'AVAILABLE' && !memo) { hold('not_available'); continue; }
    const cost = Number(read(row, 'SaleAmt'));
    const rate = Number(read(row, 'SaleRate'));
    const carat = Number(read(row, 'Weight'));
    if (![cost, rate, carat].every(x => Number.isFinite(x) && x > 0) || Math.abs(cost - rate * carat) > 0.05 + 1e-8) { hold('cost_mismatch'); continue; }
    const image = photo(read(row, 'Stone_Img_url'), imageHosts);
    if (!image) { hold('unverified_image_link'); continue; }
    const white = read(row, 'Color').toUpperCase();
    const hue = read(row, 'FColor');
    const intensity = read(row, 'FCIntens');
    const overtone = read(row, 'FCOverton');
    const isFancy = Boolean(hue && hue !== '0');
    if (isFancy && (white || !hues.test(hue) || !intensities.test(intensity) ||
        (overtone && !overtoneWords.test(overtone)))) { hold('ambiguous_fancy_color'); continue; }
    const normalized = normalizeStones([{
      stock_ref: stockRef, weight: carat, shape: read(row, 'Shape'), color: isFancy ? 'D' : white,
      clarity: read(row, 'Clarity'), lab, cert_number: report, amount: cost,
      cut: read(row, 'Cut'), polish: read(row, 'Polish'), symmetry: read(row, 'Symm'),
      fluorescence_intensity: read(row, 'FlrIntens'), measurements: read(row, 'Measurement'),
      table_per: read(row, 'Table_Diameter_Per'), depth_per: read(row, 'Total_Depth_Per'),
    }], 'lab');
    if (!normalized.items.length) { holds.push(...normalized.holds); continue; }
    const item = normalized.items[0] as StoneItem;
    item.pricePerCaratUsd = rate;
    item.imageUrls = [image];
    const video = stockV7GalleryVideo(stock, stockV7VideoUrl(read(row, 'Video_url')));
    if (video) item.videoUrls = [video];
    const certificate = stockV7CertificateUrl(read(row, 'Certificate_file_url'))
      ?? stockV7CertificateUrl(read(row, 'LabLink'));
    if (certificate) item.certUrl = certificate;
    if (isFancy) {
      item.fancy = {
        hue: displayWords(hue), intensity: displayWords(intensity),
        ...(overtone ? { overtone: displayWords(overtone) } : {}),
      };
      item.color = [item.fancy.intensity, item.fancy.overtone, item.fancy.hue].filter(Boolean).join(' ');
    }
    const priced = priceLab(item);
    if (!priced.ok) { holds.push(priced.hold); continue; }
    candidates.push({ item, priced: priced.priced, memo, collection: isFancy ? 'fancy' : 'white' });
  }
  return { candidates, holds };
}
