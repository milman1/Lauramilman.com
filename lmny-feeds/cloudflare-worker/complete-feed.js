// Only commit a cache snapshot after every supplier page succeeds.
// Same search as extractRows in src/feeds/belgiumdia.ts: preferred keys
// first, then every other key. Belgium Dia's watch body is { Stock, Message }.
// An empty array is a real page; null means the body has no row array.
const PREFERRED_ROW_KEYS = ['data', 'items', 'results', 'diamonds', 'stones', 'watches', 'products', 'rows', 'Stock'];

export function rowsFrom(payload, depth = 0) {
  if (depth > 4 || !payload || typeof payload !== 'object') return null;
  if (Array.isArray(payload)) return payload.every(r => r && typeof r === 'object') ? payload : null;
  const keys = [
    ...PREFERRED_ROW_KEYS.filter(name => name in payload),
    ...Object.keys(payload).filter(name => !PREFERRED_ROW_KEYS.includes(name)),
  ];
  for (const name of keys) {
    const rows = rowsFrom(payload[name], depth + 1);
    if (rows !== null) return rows;
  }
  return null;
}

// `stats`, when given, records how the snapshot ended so a short feed can be
// told apart from a short collection: pages read, the supplier's declared
// total (null when it sends none), and what stopped pagination.
export async function collectFeed(kind, fetchPage, maxPages = 500, stats = {}) {
  stats.pages = 0;
  stats.declaredTotal = null;
  stats.end = null;
  const all = [];
  const signatures = new Set();
  let expectedTotal;
  for (let page = 1; page <= maxPages; page++) {
    const response = await fetchPage(page);
    stats.pages = page;
    if (!response.ok) throw new Error(`Feed ${kind} page ${page}: HTTP ${response.status}`);
    const payload = await response.json();
    // HTTP 200 rate-limit/error bodies must never masquerade as the terminator.
    if (payload && !Array.isArray(payload) &&
        (payload.success === false || payload.error || /limit|error|unauthor|forbidden/i.test(String(payload.message || '')))) {
      throw new Error(`Feed ${kind} page ${page}: supplier refused request`);
    }
    if (kind === 'natural' && payload?.page_no != null && Number(payload.page_no) !== page) {
      throw new Error('Feed natural: unexpected page number');
    }
    const rows = rowsFrom(payload);
    if (rows === null) throw new Error(`Feed ${kind} page ${page}: missing row array`);
    // Belgium Dia reports its count as total_results beside page_no/total_page.
    const total = payload?.meta?.total ?? payload?.pagination?.total ?? payload?.data?.total ?? payload?.total ?? payload?.total_results;
    if (total != null && Number.isFinite(Number(total))) {
      if (expectedTotal != null && expectedTotal !== Number(total)) throw new Error(`Feed ${kind}: total changed during pagination`);
      expectedTotal = Number(total);
      stats.declaredTotal = expectedTotal;
    }
    if (!rows.length) {
      if (!all.length || (expectedTotal != null && all.length !== expectedTotal)) throw new Error(`Feed ${kind}: incomplete or empty snapshot`);
      stats.end = 'empty-page';
      return all;
    }
    // Some supplier endpoints ignore page. Accept that only when page two
    // exactly repeats the entire first page, and any declared total agrees.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows)));
    const signature = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (signatures.has(signature)) {
      if (page === 2 && (expectedTotal == null || expectedTotal === all.length)) {
        stats.end = 'repeated-page';
        return all;
      }
      throw new Error(`Feed ${kind}: repeated page before completion`);
    }
    signatures.add(signature);
    for (const row of rows) all.push(row);
    if (kind === 'watch' || (expectedTotal != null && all.length === expectedTotal)) {
      stats.end = kind === 'watch' ? 'single-page' : 'declared-total';
      return all;
    }
    if (expectedTotal != null && all.length > expectedTotal) throw new Error(`Feed ${kind}: rows exceed declared total`);
  }
  throw new Error(`Feed ${kind}: pagination safety cap reached`);
}
