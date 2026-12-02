/**
 * SRD natural loose diamonds, listed in the main sync next to Belgium Dia.
 *
 * - Feed: POST https://api.srd.world/webservice.asmx/GetSearchDiamond_JSON
 *   (plain http answers 500). Enabled by adding `srd` to SYNC_FEEDS. Needs
 *   the SRD_API_TOKEN secret. The token is a form field, never a query
 *   parameter, and never written into a log line.
 * - Identity: stock ref `SX-<StockNo>`, so the handle is `nd-sx-<stock>` and
 *   cannot collide with a Belgium Dia stock number or an LGD `LU-` / `lg-lu-`
 *   stone. The admin-only $app.supplier says "SRD". Nothing public names the
 *   supplier. `SX-` is a neutral code, the same idea as `LU-` and `VA-`.
 * - Labs: GIA and IGI only. HRD and blank/ungraded rows are held.
 * - White stones (ISFancy false) use the D–L color gate the Belgium Dia
 *   natural sync already uses. Fancy stones (ISFancy true) keep the natural
 *   product type and the natural price chart, with the color written as the
 *   fancy grade ("Fancy Brownish Yellow") instead of a letter. They are not
 *   tagged colored-stone-feed: that flag is the lab-grown colored catalog.
 * - Price: STONE_TIERS via priceNatural. Amount is the total wholesale price
 *   and must agree with PricePerCarat × carat.
 * - Location (NY, MUM, and the city names) is never copied onto a product.
 *   The 360 link is an HTML viewer. The diamond page plays an mp4, so that
 *   URL is not stored as video_url. The still image and the certificate PDF
 *   are.
 */
import {
  certNumberFromUrl,
  normalizeClarityGrade,
  normalizeCutGrade,
  normalizeFluorescence,
  normalizeShape,
  normalizeStones,
  normalizeUrl,
  passesClarityGate,
  passesLabGate,
  shopifyFileUrl,
  type NormalizeResult,
} from '../normalize.js';
import type { Decision, Hold, StoneItem } from '../types.js';

export const SRD_SUPPLIER = 'SRD';
export const SRD_STOCK_PREFIX = 'SX-';
/** handleForRef('natural', 'SX-4802372') → 'nd-sx-4802372'. */
export const SRD_HANDLE_PREFIX = 'nd-sx-';
/** Token in SYNC_FEEDS that turns the SRD natural feed on. */
export const SRD_FEED_TOKEN = 'srd';
export const SRD_ENDPOINT = 'https://api.srd.world/webservice.asmx/GetSearchDiamond_JSON';

/** Empty string on every filter, so the call returns the full stock list. */
const FILTER_FIELDS = [
  'Shape', 'Color', 'Clarity', 'Cut', 'Polish', 'Symm', 'Flour', 'Lab',
  'FromSize', 'ToSize', 'FromLength', 'ToLength', 'FromWidth', 'ToWidth',
  'FromHeight', 'ToHeight', 'FromTablePer', 'ToTablePer', 'FromDepthPer', 'ToDepthPer',
] as const;

const FANCY_HUES = new Set([
  'YELLOW', 'PINK', 'BLUE', 'GREEN', 'ORANGE', 'BROWN', 'RED', 'PURPLE', 'VIOLET', 'GRAY', 'GREY', 'BLACK', 'CHAMELEON',
]);
const FANCY_INTENSITY: Record<string, string> = {
  FANCY: 'Fancy',
  'FANCY LIGHT': 'Fancy Light',
  'FANCY INTENSE': 'Fancy Intense',
  'FANCY VIVID': 'Fancy Vivid',
  'FANCY DEEP': 'Fancy Deep',
  'FANCY DARK': 'Fancy Dark',
  LIGHT: 'Light',
  'VERY LIGHT': 'Very Light',
  FAINT: 'Faint',
};

type Raw = Record<string, unknown>;

export function srdEnabled(raw: string | undefined = process.env.SYNC_FEEDS): boolean {
  return (raw ?? '').toLowerCase().split(',').map((s) => s.trim()).includes(SRD_FEED_TOKEN);
}

export function isSrdHandle(handle: string): boolean {
  return handle.startsWith(SRD_HANDLE_PREFIX);
}

function field(raw: Raw, key: string): string {
  const v = raw[key];
  return v === undefined || v === null ? '' : String(v).trim();
}

function isFancy(raw: Raw): boolean {
  const v = raw.ISFancy ?? raw.IsFancy;
  if (typeof v === 'boolean') return v;
  return /^(1|true|yes)$/i.test(String(v ?? '').trim());
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** "Fancy" + "Brownish" + "Yellow" → "Fancy Brownish Yellow". Unknown parts are refused. */
export function fancyColorLabel(raw: Raw): string | null {
  const hue = field(raw, 'FancyColor').toUpperCase();
  const intensity = FANCY_INTENSITY[field(raw, 'FancyColorIntensity').toUpperCase().replace(/\s+/g, ' ')];
  const overtone = field(raw, 'FancyColorOvertone').replace(/\s+/g, ' ');
  if (!intensity || !FANCY_HUES.has(hue)) return null;
  if (overtone && !/^[A-Za-z][A-Za-z -]{0,40}$/.test(overtone)) return null;
  const hueLabel = hue === 'GREY' ? 'Gray' : titleCase(hue);
  return [intensity, overtone ? titleCase(overtone) : '', hueLabel].filter(Boolean).join(' ');
}

function httpsImage(value: string): string | undefined {
  const url = shopifyFileUrl(value);
  return url?.startsWith('https://') ? url : undefined;
}

/** A certificate PDF with a real file name. `Certificate/.pdf` is not one. */
function httpsCertPdf(value: string): string | undefined {
  const url = normalizeUrl(value);
  if (!url?.startsWith('https://')) return undefined;
  try {
    const stem = new URL(url).pathname.split('/').pop()?.replace(/\.pdf$/i, '') ?? '';
    if (!/\.pdf$/i.test(new URL(url).pathname) || !/\d/.test(stem)) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

function costsAgree(amount: number, perCarat: number, carat: number): boolean {
  if (!(amount > 0) || !(perCarat > 0) || !(carat > 0)) return false;
  return Math.abs(amount - perCarat * carat) <= Math.max(1, amount * 0.02);
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

function hold(stockRef: string, reason: string, detail?: string): Hold {
  return { kind: 'natural', stockRef, reason, ...(detail ? { detail } : {}) };
}

/**
 * SRD withdrawals are their own segment inside the natural handle prefix.
 * A failed SRD fetch must not archive `nd-sx-` stones just because the
 * Belgium natural feed succeeded, and a failed Belgium fetch must not
 * archive them either — unless this SRD fetch itself succeeded.
 */
export function applySrdArchiveGuard(
  decisions: Decision[],
  catalog: Array<{ handle: string; status: string }>,
  opts: {
    srdOk: boolean;
    belgiumNaturalFetched: boolean;
    desiredHandles: Set<string>;
    presentHandles: Set<string>;
  },
): void {
  if (!opts.srdOk) {
    for (const d of decisions) {
      if (d.action === 'archive' && isSrdHandle(d.handle)) {
        d.action = 'skip';
        d.reason = 'feed_unavailable';
      }
    }
    return;
  }
  if (opts.belgiumNaturalFetched) return;
  const byHandle = new Map(catalog.map((c) => [c.handle, c]));
  for (const d of decisions) {
    if (!isSrdHandle(d.handle)) continue;
    if (d.action !== 'skip' || d.reason !== 'feed_unavailable') continue;
    if (opts.desiredHandles.has(d.handle)) continue;
    const have = byHandle.get(d.handle);
    if (!have || have.status === 'ARCHIVED') {
      d.reason = 'already_archived';
      continue;
    }
    d.action = 'archive';
    d.reason = opts.presentHandles.has(d.handle) ? 'held_in_feed' : 'left_feed';
  }
}

export function normalizeSrd(rows: Raw[]): NormalizeResult {
  const holds: Hold[] = [];
  const white: Raw[] = [];
  const fancy: StoneItem[] = [];
  const seen = new Set<string>();

  for (const raw of rows) {
    const stockNo = field(raw, 'StockNo');
    if (!/^\d{3,}$/.test(stockNo)) {
      holds.push(hold('(unknown)', 'missing_stock_ref'));
      continue;
    }
    const stockRef = SRD_STOCK_PREFIX + stockNo;
    if (seen.has(stockRef)) {
      holds.push(hold(stockRef, 'duplicate_stock'));
      continue;
    }
    seen.add(stockRef);

    const treatment = field(raw, 'TREATMENT').toUpperCase();
    if (treatment !== 'NATURAL') {
      holds.push(hold(stockRef, 'not_natural', treatment || '(blank)'));
      continue;
    }
    const status = field(raw, 'Status').toUpperCase();
    if (status !== 'AVAILABLE') {
      holds.push(hold(stockRef, 'unavailable', status || '(blank)'));
      continue;
    }
    const stockType = field(raw, 'STOCKTYPE').toUpperCase();
    if (stockType !== 'SINGLE') {
      holds.push(hold(stockRef, 'not_single', stockType || '(blank)'));
      continue;
    }
    const lab = field(raw, 'Lab');
    if (!passesLabGate(lab)) {
      holds.push(hold(stockRef, 'lab_not_igi_gia', lab || '(blank)'));
      continue;
    }

    const carat = Number(field(raw, 'Carat'));
    const amount = Number(field(raw, 'Amount'));
    const perCarat = Number(field(raw, 'PricePerCarat'));
    if (!(amount > 0)) {
      holds.push(hold(stockRef, 'missing_cost'));
      continue;
    }
    if (!costsAgree(amount, perCarat, carat)) {
      holds.push(hold(stockRef, 'cost_mismatch'));
      continue;
    }
    const shape = field(raw, 'Shape');
    const clarity = field(raw, 'Clarity');
    if (!shape || !clarity) {
      holds.push(hold(stockRef, 'missing_grading_fields'));
      continue;
    }

    const certiNo = field(raw, 'CertiNo');
    const certUrl = httpsCertPdf(field(raw, 'CERTIFICATEURL'));
    const prepared: Raw = {
      stock_ref: stockRef,
      carat,
      shape,
      clarity,
      lab,
      amount,
      cut: field(raw, 'Cut') || undefined,
      polish: field(raw, 'Pol') || undefined,
      symmetry: field(raw, 'Sym') || undefined,
      fluorescence: field(raw, 'Fluo') || undefined,
      measurements: field(raw, 'Measurements') || undefined,
      table_per: field(raw, 'TablePer') || undefined,
      depth_per: field(raw, 'DepthPer') || undefined,
      certificate: /^[A-Za-z0-9-]{5,}$/.test(certiNo) ? certiNo : undefined,
      certificatelink: certUrl,
      imagelink: httpsImage(field(raw, 'IMAGEURL')),
    };

    if (isFancy(raw)) {
      const label = fancyColorLabel(raw);
      if (!label) {
        holds.push(hold(stockRef, 'fancy_color_unrecognized'));
        continue;
      }
      if (!passesClarityGate(clarity)) {
        holds.push(hold(stockRef, 'clarity_below_floor', clarity));
        continue;
      }
      const costUsd = roundCents(amount);
      fancy.push({
        kind: 'natural',
        stockRef,
        shape: normalizeShape(shape),
        carat,
        color: label,
        clarity: normalizeClarityGrade(clarity),
        cut: normalizeCutGrade(field(raw, 'Cut') || undefined),
        polish: normalizeCutGrade(field(raw, 'Pol') || undefined),
        symmetry: normalizeCutGrade(field(raw, 'Sym') || undefined),
        fluorescence: normalizeFluorescence(field(raw, 'Fluo') || undefined),
        lab: lab.toUpperCase(),
        certNumber: (prepared.certificate as string | undefined) ?? certNumberFromUrl(certUrl),
        certUrl,
        measurements: field(raw, 'Measurements') || undefined,
        tablePct: Number(field(raw, 'TablePer')) > 0 ? Number(field(raw, 'TablePer')) : undefined,
        depthPct: Number(field(raw, 'DepthPer')) > 0 ? Number(field(raw, 'DepthPer')) : undefined,
        costUsd,
        listAmountUsd: costUsd,
        pricePerCaratUsd: roundCents(costUsd / carat),
        imageUrls: prepared.imagelink ? [String(prepared.imagelink)] : [],
        videoUrls: [],
        supplier: SRD_SUPPLIER,
      });
      continue;
    }

    const color = field(raw, 'Color');
    if (!color) {
      holds.push(hold(stockRef, 'missing_grading_fields'));
      continue;
    }
    white.push({ ...prepared, color });
  }

  const normalized = normalizeStones(white, 'natural');
  for (const item of normalized.items) {
    if (item.kind === 'watch') continue;
    item.supplier = SRD_SUPPLIER;
    item.videoUrls = [];
  }
  return { items: [...normalized.items, ...fancy], holds: [...holds, ...normalized.holds] };
}

export function parseSrdPayload(payload: unknown): Raw[] {
  if (!payload || typeof payload !== 'object') throw new Error('SRD feed: unexpected response');
  const message = (payload as { MESSAGE?: unknown }).MESSAGE;
  const first = Array.isArray(message) ? message[0] : undefined;
  const code = first && typeof first === 'object' ? String((first as { ErrorCode?: unknown }).ErrorCode ?? '') : '';
  if (code !== '1') throw new Error(`SRD feed: unsuccessful response (${code || 'no code'})`);
  const table = (payload as { TABLE?: unknown }).TABLE;
  if (!Array.isArray(table)) throw new Error('SRD feed: missing stock table');
  return table.filter((row): row is Raw => !!row && typeof row === 'object' && !Array.isArray(row));
}

export async function fetchSrdRows(token = process.env.SRD_API_TOKEN, fetcher: typeof fetch = fetch): Promise<Raw[]> {
  if (!token) throw new Error('SRD_API_TOKEN is not set');
  const body = new URLSearchParams();
  for (const key of FILTER_FIELDS) body.set(key, '');
  body.set('Token', token);
  let res: Response;
  try {
    res = await fetcher(SRD_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)',
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(120_000),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : 'error';
    throw new Error(`SRD feed: request failed (${name})`);
  }
  if (!res.ok) throw new Error(`SRD feed: HTTP ${res.status}`);
  let payload: unknown;
  try {
    payload = await res.json();
  } catch {
    throw new Error('SRD feed: invalid JSON');
  }
  return parseSrdPayload(payload);
}
