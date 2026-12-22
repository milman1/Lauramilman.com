/**
 * Read the full supplier catalogue and patch only the active, exact-match
 * estate products' descriptions and documentation metafields. This does
 * not call productSet, touch prices/variants, inventory or publication.
 * The PR workflow runs the same plan without writes before merge.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { ShopifyClient, exchangeClientCredentials } from '../shopify.js';
import { fetchBackVaultAllProducts, fetchBackVaultProductJs } from './feed.js';
import { ESTATE_DOCUMENT_KEYS, extractEstateDocumentation, mergeEstateDocumentation, replaceEstateDocumentation, plainDocumentationText, type EstateDocumentation, type EstateDocumentKey } from './documentation.js';
import { assertScrubbed } from './scrub.js';
import type { RawBackVaultProduct } from './types.js';

type Field = { type: string; value: string };
type Product = { id: string; handle: string; title: string; status: string; descriptionHtml: string; source: {value: string} | null; variants: {nodes: {sku: string | null}[]} } & Partial<Record<EstateDocumentKey, Field | null>>;
type Plan = { id: string; handle: string; descriptionHtml: string; fields: EstateDocumentation; sourceFields: EstateDocumentation; evidence: ReturnType<typeof extractEstateDocumentation>['evidence']; changed: boolean; sourceSku: string; sourceMentions: string[]; sourceMatched: boolean; sourceTitle?:string; sourceHtml?:string; sourceSkus?:string[] };
const live = process.argv.includes('--apply');
const selection = 'id handle title status descriptionHtml source:metafield(namespace:"backvault_feed",key:"source_handle"){value} variants(first:1){nodes{sku}} ' +
  ESTATE_DOCUMENT_KEYS.map(k => k + ':metafield(namespace:"custom",key:"' + k + '"){type value}').join(' ');
const normalizeHtml = (html: string) => html.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const same = (p: Product, plan: Plan) =>
  normalizeHtml(p.descriptionHtml) === normalizeHtml(plan.descriptionHtml) &&
  ESTATE_DOCUMENT_KEYS.every(k => (p[k]?.value || '') === (plan.fields[k]?.value || ''));

async function clientFor(): Promise<ShopifyClient> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN not set');
  const token = process.env.SHOPIFY_ADMIN_TOKEN ||
    (await exchangeClientCredentials(domain, process.env.SHOPIFY_CLIENT_ID!, process.env.SHOPIFY_CLIENT_SECRET!)).token;
  return new ShopifyClient(domain, token);
}
async function activeEstate(client: ShopifyClient): Promise<Product[]> {
  let cursor: string | null = null;
  const out: Product[] = [];
  do {
    const data: {products: {pageInfo: {hasNextPage:boolean;endCursor:string|null};nodes:Product[]}} = await client.gql(
      'query($after:String){products(first:100,after:$after,query:"(tag:estate-feed OR tag:backvault-feed) status:active"){pageInfo{hasNextPage endCursor} nodes{'+selection+'}}}', {after: cursor});
    out.push(...data.products.nodes);
    cursor = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor : null;
  } while (cursor);
  if (!out.length || out.some(p => p.status !== 'ACTIVE')) throw new Error('Unexpected Shopify estate scope');
  return out;
}

async function main() {
  await mkdir('out', {recursive:true});
  const client = await clientFor();
  const [rows, products] = await Promise.all([fetchBackVaultAllProducts(), activeEstate(client)]);
  const byHandle = new Map<string,RawBackVaultProduct>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const p = row as RawBackVaultProduct;
    if (typeof p.handle !== 'string' || typeof p.title !== 'string' || !Array.isArray(p.variants)) continue;
    if (byHandle.has(p.handle)) throw new Error('Duplicate source handle: '+p.handle);
    byHandle.set(p.handle,p);
  }
  const plans: Plan[] = [], skipped: {handle:string;reason:string}[] = [], sourceUnavailable: {handle:string;reason:string}[] = [], errors: string[] = [];
  for (const p of products) {
    const sourceHandle = p.source?.value;
    if (!sourceHandle || p.handle !== 'bv-'+sourceHandle.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')) { skipped.push({handle:p.handle,reason:'Store source handle mismatch'}); continue; }
    let source = byHandle.get(sourceHandle);
    // A product missing from the paginated catalogue may still have an
    // accessible canonical product endpoint. Reuse the existing feed client.
    if (!source) {
      try {
        const raw = await fetchBackVaultProductJs(sourceHandle) as {handle?:string;title?:string;description?:string;variants?:RawBackVaultProduct['variants']} | null;
        if (raw?.handle === sourceHandle && raw.title && Array.isArray(raw.variants) && raw.description) {
          source = {handle:raw.handle,title:raw.title,body_html:raw.description,variants:raw.variants} as RawBackVaultProduct;
        }
      } catch (e) { console.log('Individual source lookup unavailable for '+p.handle+': '+String(e)); }
    }
    const sku = p.variants.nodes[0]?.sku?.trim();
    const sourceSkus = source?.variants.map(v=>v.sku?.trim()).filter(Boolean) || [];
    const sourceMatched = Boolean(source && typeof source.body_html === 'string' && source.body_html.trim() && (!sku || !sourceSkus.length || sourceSkus.some(s=>s?.toLowerCase()===sku.toLowerCase())));
    if (!sourceMatched) sourceUnavailable.push({handle:p.handle,reason:source?'Source description or exact SKU unavailable':'Exact source listing unavailable'});
    // For an unavailable source, preserve previously recorded docs and clean
    // the generic message. Never add a new inclusion or absence claim.
    const parsed = sourceMatched ? extractEstateDocumentation(source!.title, source!.body_html!) : {fields:{},evidence:[]};
    const previous: EstateDocumentation = {};
    for (const k of ESTATE_DOCUMENT_KEYS) if (p[k]?.value) previous[k] = p[k]!;
    const fields = mergeEstateDocumentation(parsed.fields,previous);
    let descriptionHtml: string;
    try {
      descriptionHtml = replaceEstateDocumentation(p.descriptionHtml, fields);
      assertScrubbed({descriptionHtml});
    } catch (e) { skipped.push({handle:p.handle,reason:String(e)}); continue; }
    const sourceMentions = plainDocumentationText(sourceMatched ? source!.body_html! : '').split(/[\n;]+|(?<=[.!?])\s+(?=[A-Z])/)
      .filter(t=>/\b(?:box|papers|certificate|cert|report|pouch|screw\s*driver|receipt)\b/i.test(t))
      .map(t=>t.slice(0,300));
    const plan = {id:p.id, handle:p.handle, sourceSku:sku || sourceSkus[0] || '', descriptionHtml, fields, sourceFields:parsed.fields, evidence:parsed.evidence, sourceMentions, sourceMatched, sourceTitle:sourceMatched ? source!.title : undefined, sourceHtml:sourceMatched ? source!.body_html : undefined, sourceSkus, changed:false};
    plan.changed = !same(p,plan);
    plans.push(plan);
  }
  const changes = plans.filter(p=>p.changed);
  // Confirm known documents first, enabling the initial 5-product checkpoint.
  changes.sort((a,b)=>Number(Boolean(Object.keys(b.sourceFields).length))-Number(Boolean(Object.keys(a.sourceFields).length)));
  const summary = { mode:live?'live':'dry-run', vendorRows:rows.length, activeEstate:products.length, exactMatches:plans.filter(p=>p.sourceMatched).length, sourceDocumented:plans.filter(p=>Object.keys(p.sourceFields).length).length, effectiveDocumented:plans.filter(p=>Object.keys(p.fields).length).length, changed:changes.length,
    unchanged:plans.length-changes.length, plannedSample:changes.slice(0,5).map(p=>({handle:p.handle, fields:p.fields})), skipped, sourceUnavailable, written:0, verified:0, errors };
  async function report() {
    await writeFile('out/estate-documentation-report.json',JSON.stringify({summary,plans},null,2));
    const lines = Object.entries(summary).filter(([k])=>!['plannedSample','skipped','sourceUnavailable','errors'].includes(k)).map(([k,v])=>'- '+k+': '+v);
    lines.push('', '### First five proposed changes', ...summary.plannedSample.map(p=>'- '+p.handle+' — '+JSON.stringify(p.fields)), '', '### Exceptions', ...skipped.map(x=>'- '+x.handle+': '+x.reason), ...sourceUnavailable.map(x=>'- '+x.handle+': '+x.reason+'; no new claims'), ...errors.map(x=>'- '+x));
    await writeFile('out/estate-documentation-report.md','# Estate documentation repair\n'+lines.join('\n')+'\n');
    console.log(JSON.stringify(summary));
  }
  await report();
  if (summary.exactMatches < products.length * .9) throw new Error('Source-match coverage below 90%; no writes');
  if (!live) return;

  async function verify(batch:Plan[]) {
    const data = await client.gql<{nodes:(Product|null)[]}>('query($ids:[ID!]!){nodes(ids:$ids){... on Product{'+selection+'}}}',{ids:batch.map(p=>p.id)});
    for (let i=0;i<batch.length;i++) {
      const p = data.nodes[i];
      if (!p || p.status!=='ACTIVE' || !same(p,batch[i])) throw new Error('Readback mismatch: '+batch[i].handle);
    }
  }
  async function write(batch:Plan[]) {
    const query='mutation('+batch.map((_,i)=>'$p'+i+':ProductUpdateInput!').join(',')+'){'+batch.map((_,i)=>'r'+i+':productUpdate(product:$p'+i+'){product{id} userErrors{field message}}').join(' ')+'}';
    const variables=Object.fromEntries(batch.map((p,i)=>['p'+i,{id:p.id,descriptionHtml:p.descriptionHtml,metafields:ESTATE_DOCUMENT_KEYS.flatMap(k=>p.fields[k]?[{namespace:'custom',key:k,type:p.fields[k]!.type,value:p.fields[k]!.value}]:[])}]));
    const result=await client.gql<Record<string,{product:{id:string}|null;userErrors:{message:string}[]}>>(query,variables);
    for(let i=0;i<batch.length;i++){
      const r=result['r'+i];
      if(r?.product?.id!==batch[i].id||r.userErrors.length) throw new Error(batch[i].handle+': '+JSON.stringify(r?.userErrors));
      summary.written++;
    }
    await verify(batch);
  }
  try {
    // Content and metafield readback for the first five before the full repair.
    if (changes.length) { await write(changes.slice(0,5)); console.log('First five verified'); }
    for (let i=5;i<changes.length;i+=10) { await write(changes.slice(i,i+10)); if(i%50===5) console.log('Written '+summary.written); }
    // Re-read all planned rows, including unchanged ones.
    for (let i=0;i<plans.length;i+=25) {const batch=plans.slice(i,i+25);await verify(batch);summary.verified+=batch.length;}
  } catch (e) {errors.push(String(e));throw e;} finally {await report();}
  if (skipped.length) throw new Error('Some active estate listings could not be matched: see report');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
