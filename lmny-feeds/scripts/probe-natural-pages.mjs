// Read-only probe: does Belgium Dia's older "full inventory" address (from its
// public API document) return more natural stones than the paged address the
// sync uses? Prints counts only; never prints the key.
const key = process.env.BELGIUMDIA_API_KEY;
if (!key) throw new Error('BELGIUMDIA_API_KEY is not set');
const UA = 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)';
const u = new URL('https://belgiumdia.com/api/DeveloperAPI');
u.searchParams.set('stock', ''); u.searchParams.set('APIKEY', key);
const res = await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': UA }, signal: AbortSignal.timeout(240_000) });
const text = await res.text();
console.log(`HTTP ${res.status}, ${text.length} bytes, content-type ${res.headers.get('content-type')}`);
let body; try { body = JSON.parse(text); } catch { console.log('not JSON; first 200 chars:', text.slice(0, 200).replace(key, '[key]')); process.exit(0); }
const rows = Array.isArray(body) ? body : Object.values(body).find(Array.isArray) || [];
const meta = Array.isArray(body) ? {} : Object.fromEntries(Object.entries(body).filter(([, v]) => !Array.isArray(v)));
console.log('meta', JSON.stringify(meta).slice(0, 300).replace(key, '[key]'));
console.log(`rows ${rows.length}`);
if (!rows.length) process.exit(0);
console.log('fields:', Object.keys(rows[0]).slice(0, 40).join(', '));
const sk = Object.keys(rows[0]).find(k => /^stock/i.test(k));
const count = (f) => { const c = {}; for (const r of rows) { const v = String(f(r) ?? '').slice(0, 25) || '(blank)'; c[v] = (c[v] || 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([v, n]) => `${v}=${n}`).join(' | '); };
console.log('stock prefix:', count(r => (String(r[sk]).match(/^[A-Za-z]*/) || [''])[0] || '(numeric)'));
for (const f of ['Diamond_Type', 'Type', 'Growth_Type', 'Lab', 'Availability', 'Country', 'Time_to_Location']) if (f in rows[0]) console.log(`${f}:`, count(r => r[f]));
const xx = rows.filter(r => /^XX/i.test(String(r[sk])));
console.log(`XX stones: ${xx.length}`);
