/**
 * Belgium Dia feed client.
 *
 * Supplier routes (the cache keeps its existing developer-api paths):
 *   natural: GET https://api.belgiumdia.com/api/v1/inventory/diamond?type=natural&page=N&key=…
 *   lab:     GET /api/developer-api/diamond?type=lab&page=N&key=…
 *   watch:   GET /api/developer-api/watch?key=…
 *
 * The key is a query parameter (provider's contract). It's read from the
 * env secret (slated for rotation) and never logged — error messages carry
 * the status only, never the URL, so the key can't leak into CI logs.
 *
 * The diamond endpoints are paginated; watch is a single request.
 */

// @ts-expect-error Shared native JavaScript from the Cloudflare Worker.
import { completeNaturalRows } from '../../cloudflare-worker/complete-feed.js';

type Raw = Record<string, unknown>;

export type BelgiumDiaKind = 'natural' | 'lab' | 'watch';

const DEFAULT_BASE_URL = 'https://belgiumdia.com';
const NATURAL_API = 'https://api.belgiumdia.com';
function isNaturalSupplier(kind: BelgiumDiaKind, base: string) {
  return kind === 'natural' && (base === DEFAULT_BASE_URL || base === NATURAL_API);
}
/** Safety cap so a misbehaving pager can't loop forever (~3,800 naturals). */
const MAX_PAGES = 500;

/**
 * How the last fetch of each feed's snapshot ended, for the run report: a
 * short feed and a short collection look identical by row count alone.
 * From the cache, the Worker's record of the supplier pagination; direct
 * from the supplier, the total its first page declares.
 */
export interface FeedSnapshotInfo {
  source: 'cache' | 'supplier';
  declaredTotal: string;
  pages: string;
  end: string;
  fetchedAt?: string;
  declaredPages?: number;
}
export const feedSnapshotInfo: Partial<Record<BelgiumDiaKind, FeedSnapshotInfo>> = {};

export function describeSnapshot(info: FeedSnapshotInfo | undefined): string {
  if (!info) return '';
  const at = info.fetchedAt ? `, cached ${info.fetchedAt}` : '';
  return ` (${info.source}: supplier declared total ${info.declaredTotal}, ${info.pages} page(s), ended by ${info.end}${at})`;
}

export function declaredTotalOf(payload: unknown): string {
  const p = payload as { meta?: { total?: unknown }; pagination?: { total?: unknown }; data?: { total?: unknown }; total?: unknown; total_results?: unknown } | null;
  // Belgium Dia reports its count as total_results beside page_no/total_page.
  const total = p?.meta?.total ?? p?.pagination?.total ?? (Array.isArray(p?.data) ? undefined : p?.data?.total) ?? p?.total ?? p?.total_results;
  return total != null && Number.isFinite(Number(total)) ? String(Number(total)) : 'none';
}

function baseUrl(): string {
  const url = process.env.BELGIUMDIA_API_URL || DEFAULT_BASE_URL;
  return url.replace(/\/+$/, '');
}

function requireKey(): string {
  const key = process.env.BELGIUMDIA_API_KEY;
  if (!key) throw new Error('BELGIUMDIA_API_KEY is not set');
  return key;
}

/** Build a request URL. Path is env-overridable; the key stays out of logs. */
function buildUrl(kind: BelgiumDiaKind, page: number, base = baseUrl()): string {
  const key = requireKey();
  const override = process.env[`BELGIUMDIA_${kind.toUpperCase()}_PATH`];
  // Preserve the private Worker route. Only direct natural requests use v1.
  const naturalV1 = isNaturalSupplier(kind, base);
  const origin = naturalV1 ? NATURAL_API : base;
  const url = new URL(origin + (override ?? (naturalV1 ? '/api/v1/inventory/diamond' : defaultPath(kind))));
  if (kind !== 'watch') {
    url.searchParams.set('type', kind === 'natural' ? 'natural' : 'lab');
    url.searchParams.set('page', String(page));
  }
  url.searchParams.set('key', key);
  return url.toString();
}

function defaultPath(kind: BelgiumDiaKind): string {
  return kind === 'watch' ? '/api/developer-api/watch' : '/api/developer-api/diamond';
}

/** Depth-first search for the first array of objects in a JSON payload. */
export function extractRows(payload: unknown, depth = 0): Raw[] | null {
  if (depth > 4 || payload === null || typeof payload !== 'object') return null;
  if (Array.isArray(payload)) {
    if (payload.length === 0) return [];
    return payload.every((r) => r !== null && typeof r === 'object') ? (payload as Raw[]) : null;
  }
  const preferred = ['data', 'items', 'results', 'diamonds', 'stones', 'watches', 'products', 'rows'];
  const obj = payload as Raw;
  const keys = [...preferred.filter((k) => k in obj), ...Object.keys(obj).filter((k) => !preferred.includes(k))];
  for (const key of keys) {
    const found = extractRows(obj[key], depth + 1);
    if (found) return found;
  }
  return null;
}

const REQUEST_HEADERS = {
  Accept: 'application/json',
  // Some WAFs reject requests without a browser-like UA by resetting the
  // connection (surfaces as a network-level "fetch failed", not an HTTP code).
  'User-Agent': 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)',
} as const;

/**
 * The cache (BELGIUMDIA_API_URL) is an optimization, not a dependency. When
 * it answers with an error — stale deploy, missing secret, mismatched key —
 * fall through to the supplier directly rather than failing the run. Costs
 * one wasted request against the 1-per-15-minutes limit, which beats a dead
 * sync, and the whole cache layer becomes optional infrastructure.
 */
async function fetchPage(
  kind: BelgiumDiaKind,
  page: number,
  forceDirect = false,
): Promise<{ rows: Raw[]; direct: boolean }> {
  if (forceDirect) {
    return { rows: await fetchPageFrom(kind, page, DEFAULT_BASE_URL), direct: true };
  }
  const usingCache = baseUrl() !== DEFAULT_BASE_URL && !isNaturalSupplier(kind, baseUrl());
  try {
    const rows = await fetchPageFrom(kind, page, baseUrl());
    // The Worker reports a cold cache as HTTP 200 {data:[]}. On page 1 that
    // means infrastructure is unavailable, not that an entire supplier feed
    // is empty. Page 2 must stay empty because it is the cache's pagination
    // terminator and should never spend an upstream request.
    if (usingCache && page === 1 && rows.length === 0) {
      console.error(`Feed cache empty for ${kind} — falling back to the supplier directly`);
      return { rows: await fetchPageFrom(kind, page, DEFAULT_BASE_URL), direct: true };
    }
    return { rows, direct: !usingCache };
  } catch (err) {
    if (!usingCache) throw err;
    // Once cache page 1 has contributed rows, switching only a later page to
    // the supplier would mix snapshots and can silently omit or duplicate
    // inventory. Fail the whole feed so the sync protects that segment.
    if (page > 1) {
      throw new Error(
        `Belgium Dia ${kind} feed: cache failed after page 1 (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    console.error(
      `Feed cache failed for ${kind} (${err instanceof Error ? err.message : String(err)}) — falling back to the supplier directly`,
    );
    return { rows: await fetchPageFrom(kind, page, DEFAULT_BASE_URL), direct: true };
  }
}

async function fetchPageFrom(kind: BelgiumDiaKind, page: number, base: string): Promise<Raw[]> {
  const url = buildUrl(kind, page, base);
  let res: Response | undefined;
  let lastNetErr = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(url, { headers: REQUEST_HEADERS, signal: AbortSignal.timeout(30_000) });
      break;
    } catch (err) {
      // Surface the underlying cause (DNS/reset/TLS/timeout) without leaking
      // the URL — undici causes carry a host at most, never the key query.
      const cause = (err as { cause?: { code?: string; name?: string; message?: string } }).cause;
      lastNetErr =
        [cause?.code, cause?.name, cause?.message].filter(Boolean).join(': ') ||
        (err instanceof Error ? err.message : String(err));
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
  if (!res) {
    throw new Error(`Belgium Dia ${kind} feed: request failed (${lastNetErr})`);
  }
  if (!res.ok) {
    // Status only — never the URL (it carries the key).
    throw new Error(`Belgium Dia ${kind} feed: HTTP ${res.status}`);
  }
  const payload = await res.json().catch(() => {
    throw new Error(`Belgium Dia ${kind} feed: invalid JSON`);
  });
  const rows = extractRows(payload);
  if (isNaturalSupplier(kind, base)) {
    const pageData = payload as { success?: boolean; error?: unknown; message?: string; page_no?: unknown; total_page?: unknown; total_results?: unknown } | null;
    if (pageData?.success === false || pageData?.error || /limit|error|unauthor|forbidden/i.test(String(pageData?.message ?? ''))) {
      throw new Error('Belgium Dia natural feed: supplier refused request');
    }
    if (pageData?.page_no != null && Number(pageData.page_no) !== page) {
      throw new Error('Belgium Dia natural feed: unexpected page number');
    }
    if (pageData?.total_page != null || (page > 1 && feedSnapshotInfo.natural?.declaredPages != null)) {
      const count = Number(pageData?.total_page);
      if (pageData?.total_results == null || pageData.page_no == null || !Number.isSafeInteger(count) || count < page || count > MAX_PAGES ||
          (page > 1 && feedSnapshotInfo.natural?.declaredPages !== count)) {
        throw new Error('Belgium Dia natural feed: inconsistent page count');
      }
    }
    if (pageData?.total_results != null) {
      const declared = Number(pageData.total_results);
      if (!Number.isSafeInteger(declared) || declared < 0 ||
          (page > 1 && feedSnapshotInfo.natural?.declaredTotal !== String(declared))) {
        throw new Error('Belgium Dia natural feed: invalid or changing total');
      }
    }
  }
  if (rows === null) {
    throw new Error(`Belgium Dia ${kind} feed: could not locate a row array in the response shape`);
  }
  if (page === 1) {
    const cacheVersion = res.headers.get('X-Feed-Cache-Version');
    feedSnapshotInfo[kind] = cacheVersion
      ? {
          source: 'cache',
          declaredTotal: res.headers.get('X-Feed-Declared-Total') ?? 'unknown',
          pages: res.headers.get('X-Feed-Pages') ?? 'unknown',
          end: res.headers.get('X-Feed-End') ?? 'unknown',
          fetchedAt: res.headers.get('X-Feed-Fetched-At') ?? undefined,
        }
      : { source: 'supplier', declaredTotal: declaredTotalOf(payload), pages: 'unknown', end: 'unknown' };
    const pages = (payload as { total_page?: unknown } | null)?.total_page;
    if (isNaturalSupplier(kind, base) && pages != null) {
      Object.assign(feedSnapshotInfo[kind]!, { declaredPages: Number(pages) });
    }
  }
  return rows;
}

/** Signature of a page used to detect an API that ignores `page` and repeats. */
function pageSignature(rows: Raw[]): string {
  return `${rows.length}:${JSON.stringify(rows[0] ?? null).slice(0, 300)}`;
}

export async function fetchBelgiumDiaFeed(kind: BelgiumDiaKind): Promise<Raw[]> {
  requireKey();

  // Watch: single request, no pagination.
  if (kind === 'watch') {
    return (await fetchPage('watch', 1)).rows;
  }

  // Diamonds: page until an empty page, a repeated page, or the safety cap.
  delete feedSnapshotInfo[kind];
  const all: Raw[] = [];
  let prevSig = '';
  let page = 1;
  let direct = false;
  for (; page <= MAX_PAGES; page++) {
    const fetched = await fetchPage(kind, page, direct);
    const rows = fetched.rows;
    direct = fetched.direct;
    const info = feedSnapshotInfo[kind];
    if (rows.length === 0) {
      if (info?.source === 'supplier') Object.assign(info, { pages: String(page), end: 'empty-page' });
      break;
    }
    const sig = pageSignature(rows);
    if (sig === prevSig) {
      // provider ignored `page` / returned the same page again
      if (info?.source === 'supplier') Object.assign(info, { pages: String(page), end: 'repeated-page' });
      break;
    }
    prevSig = sig;
    all.push(...rows);
    if (kind === 'natural' && direct && info?.source === 'supplier' && info.declaredTotal !== 'none') {
      if (all.length >= Number(info.declaredTotal)) {
        if (info.declaredPages != null && info.declaredPages !== page) {
          throw new Error('Belgium Dia natural feed: total reached before declared last page');
        }
        const distinct: Raw[] = completeNaturalRows(all, Number(info.declaredTotal));
        console.log(`Belgium Dia natural: ${all.length} rows, ${distinct.length} distinct, ${all.length - distinct.length} identical repeats`);
        Object.assign(info, { pages: String(page), end: 'declared-total' });
        return distinct;
      }
    }
  }
  const snapshot = feedSnapshotInfo[kind];
  if (kind === 'natural' && direct && (page > MAX_PAGES ||
      (snapshot?.source === 'supplier' && snapshot.declaredTotal !== 'none' && all.length !== Number(snapshot.declaredTotal)))) {
    throw new Error(`Belgium Dia natural feed: incomplete snapshot (${all.length} rows, expected ${snapshot?.declaredTotal}, page ${page})`);
  }
  if (page > MAX_PAGES) {
    console.warn(`Belgium Dia ${kind}: hit the ${MAX_PAGES}-page safety cap; feed may be truncated`);
  }
  return all;
}

/**
 * One raw page-1 request, for diagnostics when a feed answers empty: the
 * HTTP status and a body snippet tell apart "rate-limited", "genuinely
 * empty", and "response shape changed" — which all look identical through
 * fetchBelgiumDiaFeed. The key is redacted from the snippet defensively.
 */
export async function probeFeed(kind: BelgiumDiaKind): Promise<{ status: number; snippet: string }> {
  const res = await fetch(buildUrl(kind, 1), { headers: REQUEST_HEADERS, signal: AbortSignal.timeout(30_000) });
  const body = (await res.text()).slice(0, 400).replaceAll(requireKey(), '[key]');
  return { status: res.status, snippet: body };
}
