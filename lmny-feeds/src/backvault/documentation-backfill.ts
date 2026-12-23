/**
 * Content-only estate catalogue repair. Exact source handle AND variant SKU
 * are required; disagreement in the vendor's own facts is a review exception.
 * PR mode is strictly read-only. The existing workflow executes --apply on
 * main after review when the Git range changes this file alone among triggers. The repair uses the same listing/specs path as new items.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { ShopifyClient, exchangeClientCredentials } from '../shopify.js';
import { fetchBackVaultAllProducts, fetchBackVaultProductJs } from './feed.js';
import { ESTATE_DOCUMENT_KEYS, extractEstateDocumentation, mergeEstateDocumentation, type EstateDocumentation } from './documentation.js';
import { assertScrubbed, scrubText } from './scrub.js';
import { extractSpecs } from './specs.js';
import { sourceConflicts } from './facts.js';
import { buildJewelryListing, conditionMetafield } from './listing.js';
import { estateCopy } from './product.js';
import type { RawBackVaultProduct, ExtractedSpecs } from './types.js';

type Field = { type: string; value: string };
const specKeys = ['metal_type','metal_weight','diamond_weight','measurements','gemstones','era','condition'] as const;
const keys = [...specKeys, ...ESTATE_DOCUMENT_KEYS] as const;
type Key = typeof keys[number];
type Fields = Partial<Record<Key,Field>>;
type Seo = {title:string;description:string};
type Product = { id:string;handle:string;title:string;vendor:string;productType:string;status:string;descriptionHtml:string;seo:Seo;source:{value:string}|null;variants:{nodes:{sku:string|null}[]} } & Partial<Record<Key,Field|null>>;
type Plan = { id:string;handle:string;sourceSku:string;descriptionHtml:string;seo:Seo;fields:Fields;before:Product;changed:boolean };
const live = process.argv.includes('--apply');
const selection = 'id handle title vendor productType status descriptionHtml seo{title description} source:metafield(namespace:"backvault_feed",key:"source_handle"){value} variants(first:1){nodes{sku}} ' +
  keys.map(k=>k+':metafield(namespace:"custom",key:"'+k+'"){type value}').join(' ');
const normalizeHtml = (html:string) => html.replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
function same(p:Product, plan:Plan):boolean {
  return p.id===plan.id && p.handle===plan.handle && p.status==='ACTIVE' && p.title===plan.before.title && p.vendor===plan.before.vendor && p.productType===plan.before.productType && p.source?.value===plan.before.source?.value && p.variants.nodes[0]?.sku===plan.sourceSku &&
    normalizeHtml(p.descriptionHtml)===normalizeHtml(plan.descriptionHtml) && (p.seo.title||'')===plan.seo.title && (p.seo.description||'')===plan.seo.description &&
    keys.every(k=> (p[k]?.value||'')===(plan.fields[k]?.value||plan.before[k]?.value||''));
}
function snapshotSame(p:Product, before:Product):boolean {
  return p.id===before.id && p.handle===before.handle && p.status==='ACTIVE' && p.title===before.title && p.vendor===before.vendor && p.productType===before.productType && p.source?.value===before.source?.value && p.variants.nodes[0]?.sku===before.variants.nodes[0]?.sku &&
    normalizeHtml(p.descriptionHtml)===normalizeHtml(before.descriptionHtml) && (p.seo.title||'')===(before.seo.title||'') && (p.seo.description||'')===(before.seo.description||'') &&
    keys.every(k=>(p[k]?.value||'')===(before[k]?.value||''));
}
async function clientFor():Promise<ShopifyClient>{
  const domain=process.env.SHOPIFY_STORE_DOMAIN;
  if(!domain)throw new Error('SHOPIFY_STORE_DOMAIN not set');
  const token=process.env.SHOPIFY_ADMIN_TOKEN || (await exchangeClientCredentials(domain,process.env.SHOPIFY_CLIENT_ID!,process.env.SHOPIFY_CLIENT_SECRET!)).token;
  return new ShopifyClient(domain,token);
}
async function activeEstate(client:ShopifyClient):Promise<Product[]>{
  let cursor:string|null=null;
  const out:Product[]=[];
  do {
    const data:{products:{pageInfo:{hasNextPage:boolean;endCursor:string|null};nodes:Product[]}}=await client.gql('query($after:String){products(first:100,after:$after,query:"(tag:estate-feed OR tag:backvault-feed) status:active"){pageInfo{hasNextPage endCursor} nodes{'+selection+'}}}',{after:cursor});
    out.push(...data.products.nodes);
    cursor=data.products.pageInfo.hasNextPage?data.products.pageInfo.endCursor:null;
  }while(cursor);
  if(!out.length || out.some(p=>p.status!=='ACTIVE') || new Set(out.map(p=>p.id)).size!==out.length)throw new Error('Unexpected Shopify estate scope');
  return out;
}
function specFields(p:Product,s:ExtractedSpecs):Fields {
  const result:Fields={};
  const add=(key:Key,value:string|undefined)=>{
    if(!value)return;
    const clean=scrubText(value).replace(/\s+/g,' ').trim();
    if(clean)result[key]={type:p[key]?.type||'single_line_text_field',value:clean};
  };
  add('metal_type',s.metalType);
  add('metal_weight',s.metalWeight);
  // A legacy first-carat guess must not continue to surface in the grid or
  // JSON-LD. The storefront ignores this explicit unset sentinel. Retain
  // all other existing fields if the current source does not state a value.
  add('diamond_weight',s.diamondWeight || (p.diamond_weight?.value?'—':undefined));
  add('measurements',s.measurements);
  add('gemstones',s.gemstones);
  add('era',s.era);
  add('condition',conditionMetafield(s.condition,Boolean(s.signed)));
  return result;
}
async function main(){
  await mkdir('out',{recursive:true});
  const client=await clientFor();
  const [rows,products]=await Promise.all([fetchBackVaultAllProducts(),activeEstate(client)]);
  const byHandle=new Map<string,RawBackVaultProduct>();
  for(const row of rows){
    if(!row||typeof row!=='object')continue;
    const p=row as RawBackVaultProduct;
    if(typeof p.handle!=='string'||typeof p.title!=='string'||!Array.isArray(p.variants))continue;
    if(byHandle.has(p.handle))throw new Error('Duplicate source handle: '+p.handle);
    byHandle.set(p.handle,p);
  }
  const plans:Plan[]=[], exceptions:{handle:string;sku:string;reason:string}[]=[], errors:string[]=[];
  let matched=0;
  for(const p of products){
    const sourceHandle=p.source?.value, sku=p.variants.nodes[0]?.sku?.trim()||'';
    const hold=(reason:string)=>exceptions.push({handle:p.handle,sku,reason});
    if(!sourceHandle || p.handle!=='bv-'+sourceHandle.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')){hold('Store source handle mismatch');continue;}
    let source=byHandle.get(sourceHandle);
    if(!source){
      try{
        const raw=await fetchBackVaultProductJs(sourceHandle) as {handle?:string;title?:string;description?:string;variants?:RawBackVaultProduct['variants']}|null;
        if(raw?.handle===sourceHandle && raw.title && Array.isArray(raw.variants) && raw.description)source={handle:raw.handle,title:raw.title,body_html:raw.description,variants:raw.variants} as RawBackVaultProduct;
      }catch(e){console.log('Individual source lookup unavailable for '+p.handle+': '+String(e));}
    }
    if(!source||!source.body_html?.trim()){hold('Current source description unavailable');continue;}
    if(!sku || !source.variants.some(v=>v.sku?.trim().toLowerCase()===sku.toLowerCase())){hold('Exact source variant SKU unavailable');continue;}
    matched++;
    const conflicts=sourceConflicts(source.title,source.body_html);
    if(conflicts.length){hold(conflicts.join('; '));continue;}
    const specs=extractSpecs(source.title,source.body_html);
    for(const k of Object.keys(specs) as (keyof ExtractedSpecs)[])if(specs[k])specs[k]=scrubText(specs[k]);
    const previous:EstateDocumentation={};
    for(const k of ESTATE_DOCUMENT_KEYS)if(p[k]?.value)previous[k]=p[k]!;
    const docs=mergeEstateDocumentation(extractEstateDocumentation(source.title,source.body_html).fields,previous);
    // Only copy and explicit specification fields; price, images, variants,
    // title, inventory, tags, status, channel publication are never written.
    try{
      const listing=buildJewelryListing({sourceHandle,title:p.title,vendorRaw:p.vendor,vendor:p.vendor,productType:p.productType,descriptionHtml:source.body_html,listedPriceUsd:0,costUsd:0,priceUsd:0,available:true,sku,imageUrls:[],specs});
      const copy=estateCopy(listing,docs,specs);
      const fields={...specFields(p,specs),...docs};
      assertScrubbed({description:copy.descriptionHtml,seoTitle:copy.seo.title,seoDescription:copy.seo.description,...Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]))});
      if(copy.seo.title.length>60||copy.seo.description.length>160)throw new Error('SEO length validation failed');
      const plan:Plan={id:p.id,handle:p.handle,sourceSku:sku,...copy,fields,before:p,changed:false};
      plan.changed=!same(p,plan);
      plans.push(plan);
    }catch(e){hold(String(e));}
  }
  const changes=plans.filter(p=>p.changed);
  const summary={mode:live?'live':'dry-run',vendorRows:rows.length,activeEstate:products.length,exactMatches:matched,eligible:plans.length,changed:changes.length,unchanged:plans.length-changes.length,exceptions,plannedSample:changes.slice(0,5).map(({handle,sourceSku,descriptionHtml,seo,fields})=>({handle,sourceSku,descriptionHtml,seo,fields})),written:0,verified:0,errors};
  async function report(){
    // Store the before/after evidence for rollback, review, and verification.
    await writeFile('out/estate-documentation-report.json',JSON.stringify({summary,plans},null,2));
    const lines=Object.entries(summary).filter(([k])=>!['plannedSample','exceptions','errors'].includes(k)).map(([k,v])=>'- '+k+': '+v);
    lines.push('', '### First five',...summary.plannedSample.map(p=>'- '+p.handle+' ('+p.sourceSku+')'),'', '### Held for review',...exceptions.map(x=>'- '+x.handle+' ('+x.sku+'): '+x.reason),...errors.map(x=>'- '+x));
    await writeFile('out/estate-documentation-report.md','# Estate product facts repair\n'+lines.join('\n')+'\n');
    console.log(JSON.stringify({...summary,plannedSample:summary.plannedSample.map(x=>x.handle)}));
  }
  await report();
  if(matched<products.length*.9||plans.length<products.length*.85)throw new Error('Source-match or safe-plan coverage below gate; no writes');
  if(!live)return;
  async function read(batch:Plan[]){
    const data=await client.gql<{nodes:(Product|null)[]}>('query($ids:[ID!]!){nodes(ids:$ids){... on Product{'+selection+'}}}',{ids:batch.map(p=>p.id)});
    return data.nodes;
  }
  async function verify(batch:Plan[]){
    const got=await read(batch);
    for(let i=0;i<batch.length;i++)if(!got[i]||!same(got[i]!,batch[i]!))throw new Error('Readback mismatch: '+batch[i]!.handle);
  }
  async function write(batch:Plan[]){
    const fresh=await read(batch);
    for(let i=0;i<batch.length;i++)if(!fresh[i]||!snapshotSame(fresh[i]!,batch[i]!.before))throw new Error('Changed since plan: '+batch[i]!.handle);
    const query='mutation('+batch.map((_,i)=>'$p'+i+':ProductUpdateInput!').join(',')+'){'+batch.map((_,i)=>'r'+i+':productUpdate(product:$p'+i+'){product{id} userErrors{field message}}').join(' ')+'}';
    const variables=Object.fromEntries(batch.map((p,i)=>['p'+i,{id:p.id,descriptionHtml:p.descriptionHtml,seo:p.seo,metafields:Object.entries(p.fields).map(([key,f])=>({namespace:'custom',key,type:f.type,value:f.value}))}]));
    const result=await client.gql<Record<string,{product:{id:string}|null;userErrors:{message:string}[]}>>(query,variables);
    for(let i=0;i<batch.length;i++){
      const r=result['r'+i];
      if(r?.product?.id===batch[i]!.id&&!r.userErrors.length)summary.written++;
      else errors.push(batch[i]!.handle+': '+JSON.stringify(r?.userErrors));
    }
    if(errors.length)throw new Error('One or more product updates failed; stopping after this batch');
    await verify(batch);
  }
  try{
    if(changes.length){await write(changes.slice(0,5));console.log('First five read back successfully');await report();}
    for(let i=5;i<changes.length;i+=10){await write(changes.slice(i,i+10));if(i%50===5)await report();}
    for(let i=0;i<plans.length;i+=25){const batch=plans.slice(i,i+25);await verify(batch);summary.verified+=batch.length;}
  }catch(e){errors.push(String(e));throw e;}finally{await report();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
