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
 *   `Table`. Two searches use it, as the portal does: white ("Certified
 *   Stone", no color setting) and color ("Color Stone → Certified",
 *   `coloR_DESC: "a"` with an empty `icolor_desc` for every color).
 *   Non-certified stock (/NonCertifiedInventory/...) is never read.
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
/** Default page cap. A page holds about 30 stones, so 2,000 pages is about 60,000. */
export const DIAMOND_ATELIER_MAX_PAGES = 2000;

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
  /** Page 1's `Table1`, when present (the portal's summary block, e.g. totals). */
  summary?: unknown;
  /** Rows whose PACKET_NO was already read on an earlier page. */
  duplicateRows: number;
}

export interface DiamondAtelierProgress {
  page: number;
  pageRows: number;
  rows: DiamondAtelierRow[];
  summary?: unknown;
  duplicateRows: number;
}

/** 'white': the Certified Stone search. 'color': Color Stone → Certified. */
export type DiamondAtelierSearch = 'white' | 'color';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface DiamondAtelierOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
  maxPages?: number;
  /** Extra tries for a failed page (network error, 429 or 5xx). Default 0. */
  retries?: number;
  /** Which certified search to run. Default 'white'. */
  search?: DiamondAtelierSearch;
  /** Called after every page that added rows. */
  onPage?: (progress: DiamondAtelierProgress) => void;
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
  retries = 0,
): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const path = new URL(url).pathname;
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000) });
      if (attempt >= retries || (res.status !== 429 && res.status < 500)) break;
    } catch {
      if (attempt >= retries) throw new Error(`Diamond Atelier ${path}: request failed`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
  }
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
export function certifiedSearchBody(
  session: DiamondAtelierSession,
  page: number,
  search: DiamondAtelierSearch = 'white',
) {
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
    // The portal's color search adds these two; the white search sends neither.
    ...(search === 'color' ? { coloR_DESC: 'a', icolor_desc: '' } : {}),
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
  let summary: unknown;
  let duplicateRows = 0;
  const seen = new Set<string>();
  const done = (
    pages: number,
    stoppedBecause: DiamondAtelierInventory['stoppedBecause'],
    unexpected?: string,
  ): DiamondAtelierInventory => ({
    rows,
    pages,
    responseKeys,
    stoppedBecause,
    duplicateRows,
    ...(summary !== undefined ? { summary } : {}),
    ...(unexpected !== undefined ? { unexpected } : {}),
  });

  for (let page = 1; page <= maxPages; page++) {
    const data = await postJson(fetchImpl, url, certifiedSearchBody(session, page, opts.search), session.token, opts.retries);
    if (page === 1) {
      const isObj = data && typeof data === 'object' && !Array.isArray(data);
      responseKeys = isObj ? Object.keys(data) : [];
      if (isObj && (data as Record<string, unknown>).Table1 !== undefined) {
        summary = (data as Record<string, unknown>).Table1;
      }
    }
    const table = extractTable(data);
    if (table === null) return done(page - 1, 'unexpected_shape', describeUnexpected(data));
    if (table.length === 0) return done(page - 1, 'empty_page');

    // A page that adds no new stone means the API is repeating itself.
    let fresh = 0;
    for (const row of table) {
      const key = row.PACKET_NO != null && row.PACKET_NO !== '' ? `p:${String(row.PACKET_NO)}` : `r:${rowKey(row)}`;
      if (seen.has(key)) {
        duplicateRows++;
        continue;
      }
      seen.add(key);
      rows.push(row);
      fresh++;
    }
    if (fresh === 0) return done(page - 1, 'repeated_page');
    opts.onPage?.({ page, pageRows: table.length, rows, summary, duplicateRows });
  }
  return done(maxPages, 'max_pages');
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

/** Fields that carry supplier cost, or who holds the stone. */
const PRIVATE_FIELD = /RATE$|VALUE|DISC|PRICE|COST|AMOUNT|AMT|NAME|SELLER|MEMO/i;

/**
 * Rows with cost, discount, seller and memo fields removed. Everything a
 * workflow uploads or prints goes through this: the repository is public, so
 * its artifacts and logs are public too.
 */
export function withoutPrivateFields(rows: readonly DiamondAtelierRow[]): DiamondAtelierRow[] {
  return rows.map(
    (row) => Object.fromEntries(Object.entries(row).filter(([key]) => !PRIVATE_FIELD.test(key))) as DiamondAtelierRow,
  );
}
