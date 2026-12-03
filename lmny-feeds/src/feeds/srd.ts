/**
 * SRD natural loose diamonds (white and fancy color), listed in the main
 * sync next to Belgium Dia naturals, on SRD_STONE_TIERS.
 *
 * - Feed: POST https://api.srd.world/webservice.asmx/GetSearchDiamond_JSON
 *   (http answers 500). Enabled by adding `srd` to the SYNC_FEEDS repo
 *   variable; needs the SRD_API_TOKEN secret. The token is a form field and
 *   is never logged.
 * - One request returns the whole stock. The Belgium Dia cache Worker is
 *   not involved; SRD does not share that supplier's request quota.
 * - Identity: stock ref `SX-<StockNo>`, handle `nd-sx-<StockNo>`. The prefix
 *   does not spell the supplier. Nothing public names SRD, and the stone's
 *   city (`Location`) is never copied onto a product.
 * - Labs: GIA and IGI only. HRD and ungraded rows are held.
 * - White stones (D–L) join the natural feed (`lmny-feed`). Fancy stones
 *   are tagged `colored-natural-feed` and stay out of that white collection.
 * - Cost is `Amount` (total wholesale) and must agree with PricePerCarat × Carat.
 *   Retail is `priceNatural` on `SRD_STONE_TIERS` (1.55× through $4,000 Amount,
 *   1.40× above). Belgium Dia naturals stay on `STONE_TIERS`.
 */
import {
  APP_NAMESPACE,
  COLORED_NATURAL_TAG,
  descriptionFor,
  FEED_TAG,
  handleFor,
  metafieldsFor,
  seoDescriptionFor,
  seoTitleFor,
  SUPPLIER_KEY,
  tagsFor,
  titleFor,
} from '../product.js';
import {
  normalizeCutGrade,
  normalizeFluorescence,
  normalizeShape,
  normalizeStones,
  passesClarityGate,
  shopifyFileUrl,
} from '../normalize.js';
import type { FancyColor, Hold, StoneItem } from '../types.js';

export const SRD_SUPPLIER = 'SRD';
/** Neutral stock prefix. Tags and SKUs are public; this does not spell the supplier. */
export const SRD_STOCK_PREFIX = 'SX-';
/** handleForRef('natural', 'SX-123') → 'nd-sx-123'. */
export const SRD_HANDLE_PREFIX = 'nd-sx-';
/** Token in SYNC_FEEDS that turns the SRD feed on. */
export const SRD_FEED_TOKEN = 'srd';
export const SRD_ENDPOINT = 'https://api.srd.world/webservice.asmx/GetSearchDiamond_JSON';
/**
 * The live stock is about 2,500 rows in one response. A short body is treated
 * as a failed fetch so a partial read cannot archive the stones we already list.
 */
export const MIN_SRD_ROWS = 500;

const FILTER_FIELDS = [
  'Shape', 'Color', 'Clarity', 'Cut', 'Polish', 'Symm', 'Flour', 'Lab',
  'FromSize', 'ToSize', 'FromLength', 'ToLength', 'FromWidth', 'ToWidth',
  'FromHeight', 'ToHeight', 'FromTablePer', 'ToTablePer', 'FromDepthPer', 'ToDepthPer',
] as const;

const HUES = new Map<string, string>([
  ['YELLOW', 'Yellow'], ['BROWN', 'Brown'], ['PINK', 'Pink'], ['BLUE', 'Blue'],
  ['GREEN', 'Green'], ['ORANGE', 'Orange'], ['RED', 'Red'], ['PURPLE', 'Purple'],
  ['VIOLET', 'Purple'], ['GRAY', 'Gray'], ['GREY', 'Gray'], ['BLACK', 'Black'],
]);

const INTENSITY_CODES: Record<string, string> = {
  'FANCY VIVID': 'Fancy Vivid',
  FV: 'Fancy Vivid',
  VIVID: 'Fancy Vivid',
  'FANCY INTENSE': 'Fancy Intense',
  FI: 'Fancy Intense',
  INTENSE: 'Fancy Intense',
  'FANCY DEEP': 'Fancy Deep',
  'FANCY DARK': 'Fancy Dark',
  'FANCY LIGHT': 'Fancy Light',
  FCL: 'Fancy Light',
  FANCY: 'Fancy',
  FC: 'Fancy',
  F: 'Fancy',
  'VERY LIGHT': 'Very Light',
  VL: 'Very Light',
  LIGHT: 'Light',
  L: 'Light',
  FAINT: 'Faint',
};

const OVERTONES = new Map<string, string>([
  ['BROWNISH', 'Brownish'], ['YELLOWISH', 'Yellowish'], ['PINKISH', 'Pinkish'],
  ['GREENISH', 'Greenish'], ['ORANGEY', 'Orangey'], ['ORANGISH', 'Orangey'],
  ['GRAYISH', 'Grayish'], ['GREYISH', 'Grayish'], ['PURPLISH', 'Purplish'],
  ['BLUISH', 'Bluish'], ['REDDISH', 'Reddish'], ['BLACKISH', 'Blackish'],
  ['CHAMPAGNE', 'Champagne'], ['COGNAC', 'Cognac'],
]);

const SHAPE_ALIASES: Record<string, string> = {
  'LONG CUSHION': 'CUSHION',
  'CUSHION BRILLIANT': 'CUSHION',
  'CUSHION MODIFIED': 'CUSHION',
  'CUSHION MODIFIY': 'CUSHION',
  'SQUARE CUSHION': 'CUSHION',
  'OVAL LAMOUR': 'OVAL',
  'RADIANT SQUARE': 'RADIANT',
  'SQUARE RADIANT': 'RADIANT',
};

type Raw = Record<string, unknown>;

export function srdEnabled(raw: string | undefined = process.env.SYNC_FEEDS): boolean {
  return (raw ?? '').toLowerCase().split(',').map((s) => s.trim()).includes(SRD_FEED_TOKEN);
}

export function isSrdHandle(handle: string): boolean {
  return handle.startsWith(SRD_HANDLE_PREFIX);
}

export function isSrdStockRef(stockRef: string): boolean {
  return stockRef.startsWith(SRD_STOCK_PREFIX);
}

function text(raw: Raw, key: string): string {
  const v = raw[key];
  return v === undefined || v === null ? '' : String(v).trim();
}

function endpointUrl(): string {
  const raw = (process.env.SRD_API_URL || SRD_ENDPOINT).trim();
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('SRD_API_URL is not a valid URL');
  }
  if (url.protocol !== 'https:') throw new Error('SRD feed must use https');
  if (url.username || url.password || url.search) throw new Error('SRD feed URL must not carry credentials or a query');
  return url.toString();
}

/** Success is ErrorCode 1 / "Success". Anything else refuses the snapshot. */
export function parseSrdPayload(payload: unknown): Raw[] {
  if (!payload || typeof payload !== 'object') throw new Error('SRD feed: response was not a JSON object');
  const body = payload as Raw;
  const message = Array.isArray(body.MESSAGE) ? body.MESSAGE[0] : undefined;
  if (message && typeof message === 'object') {
    const row = message as Raw;
    const code = text(row, 'ErrorCode');
    const note = text(row, 'ErrorMessage');
    const ok = code === '1' || note.toLowerCase() === 'success';
    if (!ok) throw new Error(`SRD feed: request refused (${code || 'no code'})`);
  }
  const table = body.TABLE;
  if (!Array.isArray(table)) throw new Error('SRD feed: response has no TABLE array');
  return table.filter((row): row is Raw => row !== null && typeof row === 'object');
}

function formBody(token: string): string {
  const params = new URLSearchParams();
  for (const field of FILTER_FIELDS) params.set(field, '');
  params.set('Token', token);
  return params.toString();
}

export async function fetchSrdRows(
  token = process.env.SRD_API_TOKEN,
  fetcher: typeof fetch = fetch,
  attempts = 3,
): Promise<Raw[]> {
  if (!token) throw new Error('SRD_API_TOKEN is not set');
  const url = endpointUrl();
  let res: Response | undefined;
  let lastNet = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      res = await fetcher(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)',
        },
        body: formBody(token),
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
      });
      if (res.ok || (res.status < 500 && res.status !== 429)) break;
      lastNet = `HTTP ${res.status}`;
    } catch (err) {
      const cause = (err as { cause?: { code?: string; message?: string } }).cause;
      lastNet = [cause?.code, cause?.message].filter(Boolean).join(': ') || (err instanceof Error ? err.message : String(err));
    }
    if (attempt < attempts - 1) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
  if (!res) throw new Error(`SRD feed: request failed (${redact(lastNet, token)})`);
  if (!res.ok) throw new Error(`SRD feed: HTTP ${res.status}`);
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    throw new Error('SRD feed: response was not JSON');
  }
  const rows = parseSrdPayload(payload);
  if (rows.length < MIN_SRD_ROWS) {
    throw new Error(`SRD feed returned ${rows.length} rows (< ${MIN_SRD_ROWS}); refusing to sync`);
  }
  return rows;
}

function redact(message: string, token: string): string {
  return token ? message.split(token).join('[token]') : message;
}

function httpsUrl(value: string): URL | undefined {
  if (!value || /\s/.test(value)) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')) return undefined;
  for (const key of ['location', 'city', 'loc', 'branch', 'office']) url.searchParams.delete(key);
  return url;
}

function imageUrl(value: string): string | undefined {
  const url = httpsUrl(value);
  if (!url) return undefined;
  return shopifyFileUrl(url.toString());
}

/** 360 viewers are HTML pages. Direct video files are accepted too. */
function videoUrl(value: string): string | undefined {
  const url = httpsUrl(value);
  if (!url || (url.pathname === '/' && !url.search)) return undefined;
  return url.toString();
}

function certUrl(value: string): string | undefined {
  const url = httpsUrl(value);
  if (!url || !/\.pdf$/i.test(url.pathname) || url.pathname.endsWith('/.pdf')) return undefined;
  return url.toString();
}

function shapeFor(value: string): string {
  const key = value.trim().toUpperCase().replace(/\s+/g, ' ');
  return normalizeShape(SHAPE_ALIASES[key] ?? value);
}

function isFancy(raw: Raw): boolean {
  const flag = raw.ISFancy;
  if (flag === true || String(flag).toLowerCase() === 'true') return true;
  const color = text(raw, 'Color').toUpperCase();
  if (color === 'FANCY' || color.startsWith('FANCY ')) return true;
  return text(raw, 'FancyColor') !== '';
}

function fancyColor(raw: Raw): FancyColor | undefined {
  const hue = HUES.get(text(raw, 'FancyColor').toUpperCase());
  const intensity = INTENSITY_CODES[text(raw, 'FancyColorIntensity').toUpperCase().replace(/\s+/g, ' ')];
  if (!hue || !intensity) return undefined;
  const overtoneRaw = text(raw, 'FancyColorOvertone').toUpperCase().replace(/\s+/g, ' ');
  if (!overtoneRaw || overtoneRaw === 'NONE' || overtoneRaw === 'NIL' || overtoneRaw === 'N/A') {
    return { hue, intensity };
  }
  const overtone = OVERTONES.get(overtoneRaw);
  if (!overtone) return undefined;
  return { hue, intensity, overtone };
}

export function fancyPhrase(fancy: FancyColor): string {
  return [fancy.intensity, fancy.overtone, fancy.hue].filter(Boolean).join(' ');
}

/**
 * Shopper-facing strings for one stone. A hit means the row is held, not
 * edited. City names, the supplier, and "Diamond District" are refused.
 */
export function listingLeak(item: StoneItem): string | null {
  const probe = { retailUsd: 1, marginPct: 0.5 };
  const publicFields = metafieldsFor(item, probe, 'h', '2026-01-01T00:00:00.000Z')
    .filter((field) => field.namespace !== APP_NAMESPACE)
    .map((field) => `${field.namespace}.${field.key}=${field.value}`);
  const chunks = [
    titleFor(item),
    descriptionFor(item),
    seoTitleFor(item),
    seoDescriptionFor(item),
    tagsFor(item).join('\n'),
    handleFor(item),
    item.stockRef,
    item.color,
    item.certNumber ?? '',
    item.certUrl ?? '',
    item.measurements ?? '',
    ...item.imageUrls,
    ...item.videoUrls,
    ...publicFields,
  ].join('\n');
  if (/diamond district/i.test(chunks)) return 'diamond_district';
  if (/\bsrd\b|srd\.world/i.test(chunks)) return 'supplier_name';
  if (/\b(mum|mumbai|bombay|nyc)\b/i.test(chunks) || /\bny\b/i.test(chunks) || /new york/i.test(chunks)) return 'location';
  if (publicFields.some((line) => /\blocation\b/i.test(line.split('=')[0] ?? ''))) return 'location';
  if (tagsFor(item).includes(FEED_TAG) && item.fancy) return 'colored_in_white_feed';
  if (!item.fancy && !tagsFor(item).includes(FEED_TAG)) return 'white_missing_feed_tag';
  if (item.fancy && !tagsFor(item).includes(COLORED_NATURAL_TAG)) return 'colored_missing_tag';
  return null;
}

function num(value: string): number {
  const n = Number(value.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function normalizeSrd(rows: Raw[]): { items: StoneItem[]; holds: Hold[] } {
  const holds: Hold[] = [];
  const whiteRows: Raw[] = [];
  const videos = new Map<string, string>();
  const seen = new Set<string>();
  const fancy: StoneItem[] = [];

  const hold = (stockRef: string, reason: string, detail?: string) => {
    holds.push({ kind: 'natural', stockRef, reason, ...(detail ? { detail } : {}) });
  };

  for (const raw of rows) {
    const stockNo = text(raw, 'StockNo');
    const stockRef = /^\d+$/.test(stockNo) ? SRD_STOCK_PREFIX + stockNo : '';
    if (!stockRef) {
      hold('(unknown)', 'missing_stock_ref');
      continue;
    }
    if (seen.has(stockRef)) {
      hold(stockRef, 'duplicate_stock');
      continue;
    }
    seen.add(stockRef);
    const lab = text(raw, 'Lab').toUpperCase();
    if (lab !== 'GIA' && lab !== 'IGI') {
      hold(stockRef, 'lab_not_igi_gia', lab || '(blank)');
      continue;
    }
    if (text(raw, 'TREATMENT').toUpperCase() !== 'NATURAL') {
      hold(stockRef, 'treatment', text(raw, 'TREATMENT') || '(blank)');
      continue;
    }
    if (text(raw, 'Status').toUpperCase() !== 'AVAILABLE') {
      hold(stockRef, 'unavailable', text(raw, 'Status') || '(blank)');
      continue;
    }
    if (text(raw, 'STOCKTYPE').toUpperCase() !== 'SINGLE') {
      hold(stockRef, 'stock_type', text(raw, 'STOCKTYPE') || '(blank)');
      continue;
    }
    const carat = num(text(raw, 'Carat'));
    const amount = num(text(raw, 'Amount'));
    const perCarat = num(text(raw, 'PricePerCarat'));
    if (!(carat > 0) || !(amount > 0) || !(perCarat > 0) || Math.abs(amount - perCarat * carat) > Math.max(1, amount * 0.02)) {
      hold(stockRef, 'cost_mismatch');
      continue;
    }
    const certNumber = text(raw, 'CertiNo');
    if (!/^\d{5,}$/.test(certNumber)) {
      hold(stockRef, 'missing_certificate');
      continue;
    }
    const imageRaw = text(raw, 'IMAGEURL');
    const image = imageRaw ? imageUrl(imageRaw) : undefined;
    if (imageRaw && !image) {
      hold(stockRef, 'bad_media');
      continue;
    }
    const video = videoUrl(text(raw, 'VIDEOURL'));
    const certificate = certUrl(text(raw, 'CERTIFICATEURL'));
    const shape = shapeFor(text(raw, 'Shape'));
    const clarity = text(raw, 'Clarity');
    if (!shape || !clarity) {
      hold(stockRef, 'missing_grading_fields');
      continue;
    }
    if (!passesClarityGate(clarity)) {
      hold(stockRef, 'clarity_below_floor', clarity);
      continue;
    }

    if (isFancy(raw)) {
      // The colored collection filter only shows a stone that has a still and a
      // 360 viewer. A fancy row missing either is held, not listed as white.
      if (!image || !video) {
        hold(stockRef, 'photo_or_video');
        continue;
      }
      const parsed = fancyColor(raw);
      if (!parsed) {
        hold(stockRef, 'fancy_color', [text(raw, 'FancyColor'), text(raw, 'FancyColorIntensity'), text(raw, 'FancyColorOvertone')].join(' / ') || '(blank)');
        continue;
      }
      const item: StoneItem = {
        kind: 'natural',
        stockRef,
        shape,
        carat,
        color: fancyPhrase(parsed),
        clarity: clarity.toUpperCase().replace(/\s+/g, ''),
        cut: normalizeCutGrade(text(raw, 'Cut') || undefined),
        polish: normalizeCutGrade(text(raw, 'Pol') || undefined),
        symmetry: normalizeCutGrade(text(raw, 'Sym') || undefined),
        fluorescence: normalizeFluorescence(text(raw, 'Fluo') || undefined),
        lab,
        certNumber,
        certUrl: certificate,
        measurements: text(raw, 'Measurements') || undefined,
        tablePct: num(text(raw, 'TablePer')) || undefined,
        depthPct: num(text(raw, 'DepthPer')) || undefined,
        costUsd: Math.round(amount * 100) / 100,
        listAmountUsd: Math.round(amount * 100) / 100,
        pricePerCaratUsd: Math.round((amount / carat) * 100) / 100,
        rapPriceUsd: num(text(raw, 'Rap')) || undefined,
        imageUrls: image ? [image] : [],
        videoUrls: video ? [video] : [],
        supplier: SRD_SUPPLIER,
        fancy: parsed,
      };
      const leak = listingLeak(item);
      if (leak) {
        hold(stockRef, leak);
        continue;
      }
      fancy.push(item);
      continue;
    }

    if (video) videos.set(stockRef, video);
    whiteRows.push({
      stock_ref: stockRef,
      carat,
      shape,
      color: text(raw, 'Color'),
      clarity,
      lab,
      amount,
      rap_price: text(raw, 'Rap') || undefined,
      cut: text(raw, 'Cut') || undefined,
      polish: text(raw, 'Pol') || undefined,
      symmetry: text(raw, 'Sym') || undefined,
      fluorescence_intensity: text(raw, 'Fluo') || undefined,
      measurements: text(raw, 'Measurements') || undefined,
      table_per: text(raw, 'TablePer') || undefined,
      depth_per: text(raw, 'DepthPer') || undefined,
      cert_number: certNumber,
      cert_url: certificate,
      imagelink: image,
    });
  }

  const white = normalizeStones(whiteRows, 'natural');
  const items: StoneItem[] = [];
  for (const item of white.items) {
    const stone = item as StoneItem;
    stone.supplier = SRD_SUPPLIER;
    const video = videos.get(stone.stockRef);
    if (video) stone.videoUrls = [video];
    const leak = listingLeak(stone);
    if (leak) {
      hold(stone.stockRef, leak);
      continue;
    }
    items.push(stone);
  }
  return { items: [...items, ...fancy], holds: [...holds, ...white.holds] };
}
