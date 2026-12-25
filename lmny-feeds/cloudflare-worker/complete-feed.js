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

// Report links (CertificateLink) are grading, not media: categories are tested in order.
function fieldCategory(key) {
  if (/amount|price|discount|cost|rap/i.test(key)) return 'pricing';
  if (/status|avail|memo|hold|location/i.test(key)) return 'availability';
  if (/cert|report|carat|weight|shape|color|clarity|lab/i.test(key)) return 'grading';
  if (/link|url|image|video/i.test(key)) return 'media';
  if (/time|date|updated|created/i.test(key)) return 'timestamps';
  return 'other';
}

// Copies that differ only in media describe the same stone. Keep the copy with
// more media filled in; break ties by value so page order never flips a listing.
function preferredMediaCopy(a, b) {
  const media = row => Object.keys(row)
    .filter(key => fieldCategory(key) === 'media' && row[key] != null && String(row[key]).trim() !== '')
    .sort().map(key => [key, row[key]]);
  const [mediaA, mediaB] = [media(a), media(b)];
  if (mediaA.length !== mediaB.length) return mediaA.length > mediaB.length ? a : b;
  return JSON.stringify(mediaA) <= JSON.stringify(mediaB) ? a : b;
}

// More conflicting stones than this looks like a broken feed, not a bad row.
const MAX_CONFLICTING_STONES = 10;

// Belgium Dia v1 can overlap natural pages by one or more stock numbers.
// Collapse records that are identical or differ only in media, and only if the
// distinct count exactly matches the supplier total. Never pick a winner when
// price, availability, grading, or any other field conflicts: replace that
// stone with a marker row, so the sync leaves its listing as it is (see
// normalizeStones) and the rest of the feed still counts.
export function completeNaturalRows(rows, total) {
  const unique = new Map();
  let mediaConflicts = 0;
  const conflicts = new Map();
  for (const row of rows) {
    const ref = String(row.Stock_No ?? row.stock_no ?? row.stock_ref ?? row.id ?? '').trim().toLowerCase();
    if (!ref) throw new Error('Belgium Dia natural feed: missing stock reference');
    const previous = unique.get(ref);
    if (!previous) {
      unique.set(ref, row);
      continue;
    }
    if (conflicts.has(ref)) continue;
    const fields = new Set([...Object.keys(previous), ...Object.keys(row)]);
    const changes = [...fields].filter(k => JSON.stringify(previous[k]) !== JSON.stringify(row[k]));
    if (changes.length) {
      // Log only categories, never stock numbers, prices, or raw responses.
      const categories = new Set(changes.map(fieldCategory));
      if (categories.size > 1 || !categories.has('media')) {
        conflicts.set(ref, `${changes.length} different fields: ${[...categories].join(', ')}`);
        unique.set(ref, { Stock_No: String(row.Stock_No ?? row.stock_no ?? row.stock_ref ?? row.id).trim(), LMNY_Duplicate_Conflict: true });
        continue;
      }
      mediaConflicts += 1;
      unique.set(ref, preferredMediaCopy(previous, row));
    }
  }
  if (unique.size !== total) {
    throw new Error(`Belgium Dia natural feed: ${rows.length} rows, ${unique.size} distinct, expected ${total}`);
  }
  if (conflicts.size > MAX_CONFLICTING_STONES) {
    throw new Error(`Belgium Dia natural feed: conflicting duplicate stock on ${conflicts.size} stones (limit ${MAX_CONFLICTING_STONES})`);
  }
  if (conflicts.size) console.warn(`Belgium Dia natural: set aside ${conflicts.size} stone(s) listed twice with conflicting details (${[...conflicts.values()].join('; ')})`);
  if (mediaConflicts) console.warn(`Belgium Dia natural: ${mediaConflicts} duplicate(s) differed only in media; kept one copy of each`);
  return [...unique.values()];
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
  let expectedTotal, expectedPages;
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
    if (kind === 'natural') {
      if (page === 1 && payload?.total_page != null) expectedPages = Number(payload.total_page);
      if (expectedPages != null && (!Number.isSafeInteger(expectedPages) || page > expectedPages ||
          expectedPages > maxPages || Number(payload?.total_page) !== expectedPages ||
          Number(payload?.page_no) !== page || payload?.total_results == null)) {
        throw new Error('Feed natural: inconsistent pagination');
      }
      if (payload?.page_no != null && Number(payload.page_no) !== page) {
        throw new Error('Feed natural: unexpected page number');
      }
      if (payload?.total_results != null && (!Number.isSafeInteger(Number(payload.total_results)) || Number(payload.total_results) < 0)) {
        throw new Error('Feed natural: invalid supplier total');
      }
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
    if (kind === 'natural' && expectedTotal != null && all.length >= expectedTotal) {
      if (payload?.total_page != null && Number(payload.total_page) !== page) {
        throw new Error('Feed natural: total reached before declared last page');
      }
      const distinct = completeNaturalRows(all, expectedTotal);
      stats.end = 'declared-total';
      return distinct;
    }
    if (kind === 'watch' || (expectedTotal != null && all.length === expectedTotal)) {
      stats.end = kind === 'watch' ? 'single-page' : 'declared-total';
      return all;
    }
    if (expectedTotal != null && all.length > expectedTotal) throw new Error(`Feed ${kind}: rows exceed declared total`);
  }
  throw new Error(`Feed ${kind}: pagination safety cap reached`);
}
