import { createHash } from 'node:crypto';
import { coloredLabRetailFromCost } from '../../config/pricing.ts';

// Separate ownership from the Belgium feed; its removal pass must never own these.
export const FEED_TAG = 'colored-stone-feed';
export const PREFIX = 'lg-color-';
// Belgium Dia colored lab stones sit alongside LGD's (merchant decision
// 2026-11-20). They share FEED_TAG, so the storefront treats them the same,
// but carry their own tag and handle prefix so each source withdraws only
// its own stones (src/lgd-color/belgium.ts).
// Neutral on purpose: tags are public (/products/<handle>.js). Never name a supplier in a tag.
export const BELGIUM_TAG = 'colored-stone-feed-b';
export const BELGIUM_PREFIX = 'lg-color-bd-';
// Admin-only supplier label ($app.supplier, merchant decision 2026-11-30):
// read-only on the Shopify Admin product page, never on the storefront. It is
// part of each stone, so the snapshot hash changes and existing listings pick
// it up on their next rewrite.
export const LGD_SUPPLIER = 'LGD';
export const BELGIUM_SUPPLIER = 'Belgium Dia';
export function ownsLgd(p) { return p.tags.includes(FEED_TAG) && p.handle.startsWith(PREFIX) && !p.handle.startsWith(BELGIUM_PREFIX) && !p.handle.startsWith('lg-color-va7-') && !p.handle.startsWith('lg-color-qx-') && !p.tags.includes(BELGIUM_TAG); }
export function ownsBelgium(p) { return p.tags.includes(FEED_TAG) && p.tags.includes(BELGIUM_TAG) && p.handle.startsWith(BELGIUM_PREFIX); }
export const COLORS = new Set(['BLUE', 'BROWN', 'GREEN', 'ORANGE', 'PINK', 'YELLOW']);
export const INTENSITIES = new Set(['Fancy', 'Fancy Light', 'Fancy', 'Fancy Intense', 'Fancy Vivid', 'Fancy Deep', 'Fancy Dark', 'Light', 'Very Light', 'Faint']);
export const CLARITIES = new Set(['FL', 'IF', 'VVS1', 'VVS2', 'VS1', 'VS2', 'SI1', 'SI2']);
export const SHAPES = new Map(['ROUND','PRINCESS','CUSHION','EMERALD','OVAL','RADIANT','ASSCHER','MARQUISE','HEART','PEAR','BAGUETTE','TRILLION'].map(s => [s, titleCase(s)]));
SHAPES.set('CUSHION MODIFIED', 'Cushion');
SHAPES.set('SQUARE RADIANT', 'Radiant');
// Shapes beyond the classic list, named as the storefront shape buttons store
// them (snippets/diamond-shape-order.liquid), so each stone lands on a button.
for (const s of ['ASHOKA','OLD MINER','OLDMINE OVAL','OLDMINE PEAR','PORTUGUESE','MOVAL','TRIANGLE','TRILLIANT','CUSHION BRILLIANT',
  'DUTCH MARQUISE','DUTCH MARQUISE STEP','MARQUISE STEP','OVAL STEP','OVAL STEP CUT','PEAR STEP','HALF MOON','CRISS CUT','SHIELD',
  'BULLET','BUTTERFLY','HEXAGONAL','HEXAGONAL STEP','LOZENGE','LOZENGE STEP','LOZENGE STEP CUT','CADILLAC','PENTAGONAL','PENTAGONAL STEP',
  'HORSE','HORSE HEAD','KITE','KITE STEP','KITE STEP CUT','TRAPEZOID','EUROPEAN CUT','OLD EUROPEAN','LADY HEART','CAPSULE','OCTAGONAL']) SHAPES.set(s, titleCase(s));
SHAPES.set('HALFMOON', 'Half Moon');
SHAPES.set('EUROPEANCUT', 'European Cut');
// Supplier abbreviations of shapes the buttons already have.
SHAPES.set('MARQUISE MODIFIED BRILLI', 'Marquise');
SHAPES.set('MARQUISE MODIFIED BRILLIANT', 'Marquise');
SHAPES.set('OCTAGONAL STEP CUT', 'Octagonal');
for (const s of ['OLDMINE MOVAL','OLD MOVAL','TYCOON','TYCOON CUT','ROUND STAR','TRUMP','CROSS','OLDMINE ASSCHER','DUCK','OLDMINE CUSHION','ANGEL CUT','ROUND ROSE CUT','OLDMINE MARQUISE','OVAL POLYGON STEP CUT','SQUARE CUSHION STEPCUT']) SHAPES.set(s, titleCase(s));
SHAPES.set('OLD MOVAL', 'Oldmine Moval');
function text(v) { return String(v ?? '').trim(); }
const number = v => Number(text(v));
export function titleCase(v) { return text(v).toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()); }
function safeUrl(v, extension) {
  try { const u = new URL(text(v)); return u.protocol === 'https:' && extension.test(u.pathname) && !u.username && !u.password ? u.href : null; }
  catch { return null; }
}
export function certificateFromUrl(v) {
  const url = safeUrl(v, /\.pdf$/i);
  if (!url) return null;
  const m = new URL(url).pathname.match(/\/(LG\d{5,})\.pdf$/i);
  return m ? m[1].toUpperCase() : null;
}
export function normalizeRow(r) {
  const stock = text(r.Stock_No), shape = SHAPES.get(text(r.Shape).toUpperCase());
  const color = text(r.Color).toUpperCase(), intensity = titleCase(text(r.Fancy_Color_Intensity));
  const clarity = text(r.Clarity).toUpperCase(), carat = number(r.Weight);
  const cost = number(r.Buy_Price_Total), perCarat = number(r.Buy_Price);
  const certificate = certificateFromUrl(r.CertificateLink);
  // A `bd-` stock would land in the Belgium handle space (lg-color-bd-…).
  if (!/^[a-z0-9_-]+$/i.test(stock) || /^bd-/i.test(stock)) return { reason: 'stock' };
  if (text(r.Diamond_Type) !== 'Lab Grown' || text(r.Lab) !== 'IGI' || !shape || !COLORS.has(color)) return { reason: 'scope' };
  if (text(r.Availability) !== 'Available') return { reason: 'unavailable' };
  if (!INTENSITIES.has(intensity) || !CLARITIES.has(clarity) || !certificate) return { reason: 'grading_or_certificate' };
  if (!Number.isFinite(carat) || carat <= 0 || !Number.isFinite(cost) || cost <= 0 || !Number.isFinite(perCarat) || perCarat <= 0 || Math.abs(cost - carat * perCarat) > Math.max(0.02, cost * 0.001)) return { reason: 'cost_mismatch' };
  const image = safeUrl(r.ImageLink, /\.(jpg|jpeg|png|webp)$/i);
  const video = safeUrl(r.Video_HTML, /\.(mp4|webm)$/i) || safeUrl(r.VideoLink, /\.(mp4|webm)$/i);
  if (!image || !video) return { reason: 'photo_or_video' };
  const stone = { stock, supplier: LGD_SUPPLIER, handle: PREFIX + stock.toLowerCase(), shape, color: titleCase(color), intensity, clarity, carat, cost, certificate, certUrl: safeUrl(r.CertificateLink, /\.pdf$/i), image,
    video, measurements: text(r.Measurements), polish: text(r.Polish), symmetry: text(r.Symmetry), fluorescence: text(r.Fluorescence_Intensity), table: number(r.TABLE_PER), depth: number(r.DEPTH_PER) };
  stone.retail = coloredLabRetailFromCost(cost);
  return { stone };
}
export function normalizeFeed(rows) {
  const stones = [], holds = {}, stocks = new Set(), certs = new Set();
  for (const row of rows) {
    const stock = text(row.Stock_No);
    if (stocks.has(stock)) throw new Error('Duplicate stock number in source snapshot');
    stocks.add(stock);
    const result = normalizeRow(row);
    if (!result.stone) { holds[result.reason] = (holds[result.reason] || 0) + 1; continue; }
    if (certs.has(result.stone.certificate)) throw new Error('Duplicate certificate in source snapshot');
    certs.add(result.stone.certificate); stones.push(result.stone);
  }
  return { stones, holds };
}
const escape = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Listing copy per docs/seo/listing-seo-geo.md and the loose-diamond formula in
// lmny-feeds/docs/seo-title-formulas.md (same as white loose stones, src/product.ts):
//   title     {carat}ct {shape} Lab-Grown Diamond — {color} {clarity}, IGI Certified
//   SEO title {carat}ct {shape} Lab-Grown Diamond — {color} {clarity} | IGI  (<= 60, suffix and hue kept)
//   SEO desc  one identity sentence with verified specs (<= 160)
//   body      one <p>, answer-first, 40-60 words, facts only, no table or media
// where {color} is the intensity and hue ("Fancy Intense Pink").
function truncateAtWord(v, max) { if (v.length <= max) return v; const cut = v.slice(0, max); const i = cut.lastIndexOf(' '); return (i > 0 ? cut.slice(0, i) : cut).trim(); }
function fitWithSuffix(lead, suffix, max) { return `${truncateAtWord(lead, max - suffix.length - 1)} ${suffix}`.trim(); }
export function listingCopy(s) {
  const carat = Number(s.carat).toFixed(2), color = `${s.intensity} ${s.color}`, shape = s.shape.toLowerCase();
  const measurements = text(s.measurements).replace(/\s*mm$/i, '');
  const title = `${carat}ct ${s.shape} Lab-Grown Diamond — ${color} ${s.clarity}, IGI Certified`;
  // Long shapes or intensities drop clarity, then intensity, before any word is
  // cut, so the hue (the colored-stone search term) always survives.
  const leads = [`${carat}ct ${s.shape} Lab-Grown Diamond — ${color} ${s.clarity}`, `${carat}ct ${s.shape} Lab-Grown Diamond — ${color}`,
    `${carat}ct ${s.shape} Lab-Grown Diamond — ${s.color}`, `${carat}ct ${s.color} ${s.shape} Lab-Grown Diamond`];
  const seoTitle = fitWithSuffix(leads.find(l => l.length + 6 <= 60) ?? leads[3], '| IGI', 60);
  const seoDescription = truncateAtWord(`Shop this ${carat}ct ${shape} lab-grown diamond in ${color}, graded ${s.clarity} clarity and certified by IGI under report ${s.certificate}.`, 160);
  const body = `This ${carat}ct ${shape} lab-grown diamond is graded ${color} color and ${s.clarity} clarity by IGI under report ${s.certificate}` +
    (measurements ? `, and measures ${measurements} mm` : '') +
    '. It is a loose stone, sold without a setting. Its own photograph, 360° video and IGI grading report are on this page.';
  return { title, seoTitle, seoDescription, descriptionHtml: `<p>${escape(body)}</p>` };
}
export function payloadFor(s, existing, status = 'DRAFT', locationId) {
  if (status === 'ACTIVE' && (!existing || existing.status === 'ARCHIVED' || !existing.readyImage)) throw new Error('Activation requires an existing reviewed draft with ready image');
  const color = `${s.intensity} ${s.color}`;
  const copy = listingCopy(s);
  const title = copy.title;
  const seoTitle = copy.seoTitle;
  const descriptionHtml = copy.descriptionHtml;
  const metafields = [
    ['lmny_feed','cert_number','single_line_text_field',s.certificate],['lmny_feed','cert_url','url',s.certUrl],['lmny_feed','lab','single_line_text_field','IGI'],
    ['lmny_feed','measurements','single_line_text_field',s.measurements],['custom','diamond_shape','single_line_text_field',s.shape],
    ['custom','color','single_line_text_field',color],['custom','clarity','single_line_text_field',s.clarity],['custom','carat_weight','number_decimal',String(s.carat)],
    ['lmny_feed','video_url','url',s.video],['lmny_feed','table_pct','number_decimal',s.table > 0 ? String(s.table) : ''],['lmny_feed','depth_pct','number_decimal',s.depth > 0 ? String(s.depth) : ''],
  ].filter(f => f[3]).map(([namespace,key,type,value]) => ({namespace,key,type,value}));
  if (s.supplier) metafields.push({namespace:'$app',key:'supplier',type:'single_line_text_field',value:s.supplier});
  metafields.push({namespace:'colored_feed',key:'content_hash',type:'single_line_text_field',value:snapshotHash(s)});
  const input = { handle:s.handle, title, vendor:'Laura Milman New York', productType:'Lab-Grown Diamond', category:'gid://shopify/TaxonomyCategory/aa-6', templateSuffix:'diamond', status,
    descriptionHtml, tags:[FEED_TAG,...(s.sourceTag?[s.sourceTag]:[]),'Colored Lab-Grown Diamond',s.shape,s.color,s.intensity,s.clarity,'IGI'],
    seo:{title:seoTitle,description:copy.seoDescription},
    metafields, productOptions:[{name:'Title',values:[{name:'Default Title'}]}],
    variants:[{...(existing?.variantId ? {id:existing.variantId}:{}),optionValues:[{optionName:'Title',name:'Default Title'}],sku:s.stock,price:s.retail.toFixed(2),taxable:true,inventoryPolicy:'CONTINUE',inventoryItem:{tracked:true,requiresShipping:true,cost:s.cost.toFixed(2)},...(locationId ? {inventoryQuantities:[{locationId,name:'available',quantity:0}]}:{})}] };
  if (!existing?.readyImage) input.files = [{originalSource:s.image,contentType:'IMAGE',alt:title}];
  return input;
}
export function snapshotHash(value) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
/** Fixed text only. Never include the request URL: it carries the API key. */
export function supplierFetchError(err) {
  const code = err?.cause?.code || err?.code || '';
  const name = err?.name || err?.cause?.name || '';
  const kind = code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA' ? 'host does not resolve'
    : code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || name === 'TimeoutError' ? 'timed out'
    : code === 'ECONNREFUSED' || code === 'ECONNRESET' ? 'connection failed'
    : 'request failed';
  const error = new Error(`LGD supplier ${kind}; no inventory changes are safe`);
  error.safeToLog = true;
  return error;
}
/** type: 'certified_color' (colored sync) or 'certified' (white lab stones, main sync). */
export async function fetchInventory(key, fetcher = fetch, type = 'certified_color') {
  if (!key) throw new Error('LGD_API_KEY is not set');
  const rows = []; let totalPages, totalResults;
  for (let page=1; page<=100; page++) {
    const u = new URL('https://api.lgdusallc.net/api/v1/inventory/diamond');
    u.search = new URLSearchParams({type,page:String(page),key}).toString();
    let response;
    try { response = await fetcher(u, {headers:{Accept:'application/json'},signal:AbortSignal.timeout(60000),redirect:'error'}); }
    catch (err) { throw supplierFetchError(err); }
    if (!response.ok) { const error = new Error(`LGD feed HTTP ${response.status}; no inventory changes are safe`); error.safeToLog = true; throw error; }
    let data; try { data = await response.json(); } catch { throw new Error('LGD returned invalid JSON'); }
    if (!Array.isArray(data.data) || Number(data.page_no)!==page || !Number.isInteger(Number(data.total_page)) || Number(data.total_page)<1 || Number(data.total_page)>100 || !Number.isInteger(Number(data.total_results)) || Number(data.total_results)<=0) throw new Error('Invalid or empty feed snapshot');
    if (page===1) { totalPages=Number(data.total_page); totalResults=Number(data.total_results); }
    if (Number(data.total_page)!==totalPages || Number(data.total_results)!==totalResults || !data.data.length) throw new Error('Feed snapshot changed during pagination');
    rows.push(...data.data);
    if (page===totalPages) {
      // LGD counts distinct stones in total_results but can list one twice
      // (seen 2026-12-01: 1,541 rows, 1,539 stones, the repeats byte-identical).
      // Exact copies collapse to one; a stock number whose copies differ stays,
      // and normalizeFeed refuses it as a duplicate.
      const seen = new Set(), unique = [];
      for (const row of rows) { const k = JSON.stringify(row); if (!seen.has(k)) { seen.add(k); unique.push(row); } }
      if (unique.length!==totalResults) throw new Error('Incomplete feed snapshot');
      return unique;
    }
  }
  throw new Error('Feed page limit exceeded');
}
