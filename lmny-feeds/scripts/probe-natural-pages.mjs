// Read-only probe: page through the supplier's natural feed directly and
// summarise it. Prints no key. Writes the stock numbers to probe/stock.txt
// (uploaded as a private workflow artifact) so they can be compared with the
// stones the sync still holds.
import { mkdirSync, writeFileSync } from 'node:fs';
const key = process.env.BELGIUMDIA_API_KEY;
if (!key) throw new Error('BELGIUMDIA_API_KEY is not set');
const UA = 'Mozilla/5.0 (compatible; LMNY-FeedSync/1.0; +https://lauramilman.com)';
const all = [];
for (let page = 1; page <= 20; page++) {
  const u = new URL('https://belgiumdia.com/api/developer-api/diamond');
  u.searchParams.set('type', 'natural'); u.searchParams.set('page', String(page)); u.searchParams.set('key', key);
  const body = await (await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': UA } })).json();
  const rows = Array.isArray(body.data) ? body.data : [];
  console.log(`page ${page}: rows ${rows.length}, total_results ${body.total_results}, total_page ${body.total_page}, message ${body.message}`);
  all.push(...rows);
  if (!rows.length || page >= Number(body.total_page || 0)) break;
}
console.log('fields:', Object.keys(all[0] || {}).join(', '));
const skip = /stock|cert|report|image|video|url|link|price|rap|disc|amount|measure|comment|key|weight|carat|depth|table|ratio|diameter|length|width|height|angle|girdle|culet|crown|pavilion/i;
for (const f of Object.keys(all[0] || {})) {
  if (skip.test(f)) continue;
  const c = {};
  for (const r of all) { const v = String(r[f] ?? '').slice(0, 30) || '(blank)'; c[v] = (c[v] || 0) + 1; }
  const top = Object.entries(c).sort((a, b) => b[1] - a[1]);
  if (top.length > 40) continue;
  console.log(`${f}: ${top.slice(0, 12).map(([v, n]) => `${v}=${n}`).join(' | ')}`);
}
const has = (re) => all.filter(r => Object.entries(r).some(([k, v]) => re.test(k) && String(v || '').startsWith('http'))).length;
console.log(`rows ${all.length}; with video link ${has(/video/i)}; with image link ${has(/image/i)}; with cert link ${has(/cert/i)}`);
const stockKey = Object.keys(all[0] || {}).find(k => /^stock/i.test(k));
mkdirSync('probe', { recursive: true });
writeFileSync('probe/stock.txt', all.map(r => String(r[stockKey])).join('\n') + '\n');
console.log(`wrote ${all.length} stock numbers from field ${stockKey}`);
