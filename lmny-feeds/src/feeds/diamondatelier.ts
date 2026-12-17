/**
 * Diamond Atelier certified-stone inventory API (read-only client).
 *
 * - Portal: https://inventory.diamondatelier.in (Next.js). Its API is
 *   https://api.diamondatelier.in:6023/api. Port 6023 is not 443, so some
 *   sandboxed networks cannot reach it; GitHub-hosted runners can.
 * - Auth: POST /Login/login with { userName, password, wPartyCode: 0 }.
 *   The bearer token is `result`; `party_code`, `party_role` and
 *   `party_rate` go back into every inventory request, as the portal does.
 * - Stock: POST /CertifiedInventory/GetCertifiedInventoryData with the
 *   portal's default (unfiltered) search body, paged by PAGENO. Rows are in
 *   `Table`.
 * - Credentials come only from the DIAMOND_ATELIER_USERNAME and
 *   DIAMOND_ATELIER_PASSWORD repository secrets. Neither they nor the token
 *   are ever logged or written to a report.
 *
 * Status: probe only. Nothing here creates, prices or archives a product.
 * Before this joins the sync it needs its own pricing row in AGENTS.md and
 * constant in config/pricing.ts (AGENTS.md "Any new supplier"), a neutral
 * stock prefix, and `$app.supplier` set on every product (rule 15).
 */

export const DIAMOND_ATELIER_SUPPLIER = 'Diamond Atelier';
export const DIAMOND_ATELIER_API_BASE = 'https://api.diamondatelier.in:6023/api';
/** Stops a paging loop if the API ever ignores PAGENO. */
export const DIAMOND_ATELIER_MAX_PAGES = 400;

export interface DiamondAtelierSession {
  token: string;
  partyCode: string | number;
  partyRole: string;
  partyRate: number;
}

export type DiamondAtelierRow = Record<string, unknown>;

export interface DiamondAtelierInventory {
  rows: DiamondAtelierRow[];
  pages: number;
  /** Top-level keys of the first page's response body. */
  responseKeys: string[];
  /** Why paging stopped. */
  stoppedBecause: 'empty_page' | 'repeated_page' | 'max_pages' | 'unexpected_shape';
  /** When page 1 held no row array: what it held instead (no credentials). */
  unexpected?: string;
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface DiamondAtelierOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
  maxPages?: number;
}

export function diamondAtelierCredentialsFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): { username: string; password: string } {
  const username = env.DIAMOND_ATELIER_USERNAME?.trim() ?? '';
  const password = env.DIAMOND_ATELIER_PASSWORD ?? '';
  if (!username || !password) {
    throw new Error(
      'Diamond Atelier: set the DIAMOND_ATELIER_USERNAME and DIAMOND_ATELIER_PASSWORD secrets',
    );
  }
  return { username, password };
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  body: unknown,
  token?: string,
): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const path = new URL(url).pathname;
  if (!res.ok) throw new Error(`Diamond Atelier ${path}: HTTP ${res.status}`);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Diamond Atelier ${path}: response is not JSON`);
  }
  return decodeNestedJson(data);
}

/**
 * Some endpoints return their JSON encoded a second time (the body is a JSON
 * string holding JSON). Decode up to two extra layers; leave other strings.
 */
export function decodeNestedJson(data: unknown): unknown {
  for (let i = 0; i < 2 && typeof data === 'string'; i++) {
    const t = data.trim();
    if (!t.startsWith('{') && !t.startsWith('[') && !t.startsWith('"')) break;
    try {
      data = JSON.parse(t);
    } catch {
      break;
    }
  }
  return data;
}

/** Finds the row array: `Table`, `data.Table`, `result.Table`, or a bare array. */
export function extractTable(data: unknown): DiamondAtelierRow[] | null {
  if (Array.isArray(data)) return data as DiamondAtelierRow[];
  if (!data || typeof data !== 'object') return null;
  const o = data as Record<string, unknown>;
  for (const k of ['Table', 'table']) if (Array.isArray(o[k])) return o[k] as DiamondAtelierRow[];
  for (const k of ['data', 'Data', 'result', 'Result']) {
    const inner = decodeNestedJson(o[k]);
    if (inner !== o && inner && typeof inner === 'object') {
      const t = extractTable(inner);
      if (t) return t;
    }
  }
  return null;
}

/** Short, single-line description of a reply that held no row array. */
function describeUnexpected(data: unknown): string {
  if (typeof data === 'string') return `string(${data.length}): ${data.slice(0, 300).replace(/\s+/g, ' ')}`;
  if (data && typeof data === 'object') return `keys: ${Object.keys(data).slice(0, 30).join(', ')}`;
  return String(data);
}

export async function loginDiamondAtelier(
  credentials: { username: string; password: string },
  opts: DiamondAtelierOptions = {},
): Promise<DiamondAtelierSession> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl ?? DIAMOND_ATELIER_API_BASE;
  const data = (await postJson(fetchImpl, `${base}/Login/login`, {
    userName: credentials.username,
    password: credentials.password,
    wPartyCode: 0,
  })) as Record<string, unknown> | null;

  const token = typeof data?.result === 'string' ? data.result : '';
  if (!token || data?.error_status) {
    // The portal shows "Invalid username or password or approval pending".
    // Never echo the response: it could carry a partial token.
    throw new Error('Diamond Atelier login refused (wrong login, or account approval pending)');
  }
  return {
    token,
    partyCode: (data?.party_code as string | number | undefined) ?? 0,
    partyRole: String(data?.party_role ?? ''),
    partyRate: Number(data?.party_rate ?? 0) || 0,
  };
}

/** The portal's unfiltered certified-stone search, page `page`. */
export function certifiedSearchBody(session: DiamondAtelierSession, page: number) {
  return {
    deaL_INT_STAGE: '',
    shapE_SEQ: '',
    laB_SEQ: '',
    coloR_SEQ: '',
    puritY_SEQ: '',
    polisH_SEQ: '',
    cuT_SEQ: '',
    symM_SEQ: '',
    reporT_NO: '',
    PACKET_NO: '',
    PREFIX: '',
    froM_WGT: 0,
    tO_WGT: 0,
    ratiO_FROM: 0,
    ratiO_TO: 0,
    tableP_FROM: 0,
    tableP_TO: 0,
    depthP_FROM: 0,
    depthP_TO: 0,
    lengtH_FROM: 0,
    lengtH_TO: 0,
    widtH_FROM: 0,
    widtH_TO: 0,
    deptH_FROM: 0,
    deptH_TO: 0,
    PRATE_FROM: 0,
    PRATE_TO: 0,
    PVALUE_FROM: 0,
    PVALUE_To: 0,
    FDISC_PER: 0,
    TDISC_PER: 0,
    PAGENO: page,
    priceType: '1',
    country: '',
    partyrole: session.partyRole,
    PARTYRATE: session.partyRate,
    PARTY_CODE: session.partyCode,
  };
}

function rowKey(row: DiamondAtelierRow | undefined): string {
  return row ? JSON.stringify(row) : '';
}

export async function fetchDiamondAtelierCertified(
  session: DiamondAtelierSession,
  opts: DiamondAtelierOptions = {},
): Promise<DiamondAtelierInventory> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = opts.baseUrl ?? DIAMOND_ATELIER_API_BASE;
  const maxPages = opts.maxPages ?? DIAMOND_ATELIER_MAX_PAGES;
  const url = `${base}/CertifiedInventory/GetCertifiedInventoryData`;

  const rows: DiamondAtelierRow[] = [];
  let responseKeys: string[] = [];
  let previousFirst = '';
  for (let page = 1; page <= maxPages; page++) {
    const data = await postJson(fetchImpl, url, certifiedSearchBody(session, page), session.token);
    if (page === 1) {
      responseKeys = data && typeof data === 'object' && !Array.isArray(data) ? Object.keys(data) : [];
    }
    const table = extractTable(data);
    if (table === null) {
      return {
        rows,
        pages: page - 1,
        responseKeys,
        stoppedBecause: 'unexpected_shape',
        unexpected: describeUnexpected(data),
      };
    }
    if (table.length === 0) return { rows, pages: page - 1, responseKeys, stoppedBecause: 'empty_page' };
    const first = rowKey(table[0]);
    if (first === previousFirst) {
      return { rows, pages: page - 1, responseKeys, stoppedBecause: 'repeated_page' };
    }
    previousFirst = first;
    rows.push(...table);
  }
  return { rows, pages: maxPages, responseKeys, stoppedBecause: 'max_pages' };
}

export interface FieldProfile {
  field: string;
  filled: number;
  types: string[];
  /** Value counts when the field has at most 40 distinct values. */
  values?: Record<string, number>;
  distinct: number;
}

/** Field names, fill rates and small value sets, for mapping the feed. */
export function profileRows(rows: DiamondAtelierRow[]): FieldProfile[] {
  const fields = new Map<string, { filled: number; types: Set<string>; values: Map<string, number> }>();
  for (const row of rows) {
    for (const [k, v] of Object.entries(row)) {
      let f = fields.get(k);
      if (!f) fields.set(k, (f = { filled: 0, types: new Set(), values: new Map() }));
      if (v === null || v === undefined || v === '') continue;
      f.filled++;
      f.types.add(typeof v);
      if (f.values.size <= 40) {
        const s = String(v);
        f.values.set(s, (f.values.get(s) ?? 0) + 1);
      }
    }
  }
  return [...fields.entries()].map(([field, f]) => ({
    field,
    filled: f.filled,
    types: [...f.types].sort(),
    distinct: f.values.size,
    ...(f.values.size <= 40 ? { values: Object.fromEntries([...f.values].sort((a, b) => b[1] - a[1])) } : {}),
  }));
}
