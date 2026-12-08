// Read-only probe: page through the supplier's natural feed directly (not the
// Worker cache) and print how many rows each page returns. Prints no key and
// no stone data. Used to tell a short supplier feed from a short collection.
const key = process.env.BELGIUMDIA_API_KEY;
if (!key) throw new Error('BELGIUMDIA_API_KEY is not set');
const UA = 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)';

function url(page) {
  const u = new URL('https://belgiumdia.com/api/developer-api/diamond');
  u.searchParams.set('type', 'natural');
  u.searchParams.set('page', String(page));
  u.searchParams.set('key', key);
  return u;
}

function rowsOf(p) {
  if (Array.isArray(p)) return p;
  for (const v of Object.values(p ?? {})) if (Array.isArray(v)) return v;
  return null;
}

async function get(page, headers) {
  const res = await fetch(url(page), { headers: { Accept: 'application/json', ...headers } });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  const rows = rowsOf(body);
  const meta = body && !Array.isArray(body)
    ? Object.fromEntries(Object.entries(body).filter(([, v]) => !Array.isArray(v)).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v).slice(0, 200) : v]))
    : {};
  return { status: res.status, rows: rows ? rows.length : null, meta, firstRef: rows?.[0] ? String(rows[0].stock_no ?? rows[0].Stock_No ?? rows[0].id ?? '').slice(0, 4) : '' };
}

let total = 0;
for (let page = 1; page <= 40; page++) {
  const r = await get(page, { 'User-Agent': UA });
  console.log(`with UA  page ${page}: HTTP ${r.status}, rows ${r.rows}, meta ${JSON.stringify(r.meta)}`);
  if (!r.rows) break;
  total += r.rows;
}
console.log(`with UA total: ${total}`);
await new Promise(r => setTimeout(r, 5000));
for (const page of [4, 5]) {
  const r = await get(page, {});
  console.log(`no UA    page ${page}: HTTP ${r.status}, rows ${r.rows}, meta ${JSON.stringify(r.meta)}`);
}
