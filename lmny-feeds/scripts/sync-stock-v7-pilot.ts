import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { certKey } from '../src/certDedup.js';
import { fetchStockV7Rows, planStockV7 } from '../src/feeds/stock-v7.js';
import { contentHashFor, handleForRef } from '../src/product.js';
import { ShopifyClient, downloadJsonl, exchangeClientCredentials } from '../src/shopify.js';
import { dualWriteStones, supabaseConfigured } from '../src/supabase-stones.js';
import { pilotAction, pilotAllowlist, pilotDraft, pilotHandle, pilotReport, ownedPilot, pilotModeAllows, type PilotMode, type PilotProduct } from '../src/stockV7Pilot.js';
import { STOCK_V7_PILOT_TAG } from '../src/stockV7Ownership.js';

const domain = process.env.SHOPIFY_STORE_DOMAIN ?? '';
const supplier = process.env.STOCK_V7_SUPPLIER_LABEL ?? '';
const modes = (['draft','activate','maintain'] as const).filter(mode=>process.argv.includes('--'+mode));
const mode: PilotMode | undefined = modes.length === 1 ? modes[0] : undefined;
const approved = process.env.STOCK_V7_PILOT_LIVE === 'true' && mode !== undefined;
const scope = process.env.STOCK_V7_PILOT_ALLOWLIST ?? '';
const mediaHosts = new Set((process.env.STOCK_V7_MEDIA_HOSTS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
const fields = `id handle status tags
  supplier: metafield(namespace:"$app",key:"supplier"){value}
  lab: metafield(namespace:"lmny_feed",key:"lab"){value}
  report: metafield(namespace:"lmny_feed",key:"cert_number"){value}
  media(first:5){nodes{status mediaContentType ... on MediaImage{image{url}}}}
  variants(first:2){nodes{id sku price inventoryPolicy inventoryQuantity inventoryItem{tracked}}}`;
const reports = `lab:metafield(namespace:"lmny_feed",key:"lab"){value} report:metafield(namespace:"lmny_feed",key:"cert_number"){value}`;
type Ref = { handle?: string; sku?: string; lab?: {value:string}; report?: {value:string}; product?: Ref };
type Allocations = { refs: Set<string>; reports: Set<string> };

function required(value: string | undefined): string {
  if (!value) throw new Error('Missing pilot authentication or store configuration');
  return value;
}
const reportOf = (item: Ref) => certKey({lab:item.lab?.value ?? '',certNumber:item.report?.value});

async function bulk(shop: ShopifyClient, query: string): Promise<Ref[]> {
  const request = await shop.gql<{bulkOperationRunQuery:{bulkOperation:{id:string}|null;userErrors:unknown[]}}>(
    'mutation($query:String!){bulkOperationRunQuery(query:$query,groupObjects:false){bulkOperation{id}userErrors{code}}}', {query});
  const id = request.bulkOperationRunQuery.bulkOperation?.id;
  if (!id || request.bulkOperationRunQuery.userErrors.length) throw new Error('A pilot preflight bulk read could not start');
  for (let i=0;i<72;i++) {
    if (i) await sleep(5000);
    const {bulkOperation:op} = await shop.gql<{bulkOperation:{status:string;url:string|null;objectCount:string}|null}>(
      'query($id:ID!){bulkOperation(id:$id){status url objectCount}}',{id});
    if (!op) throw new Error('Pilot bulk read status missing');
    if (op.status === 'COMPLETED') {
      if (!op.url) {
        if (Number(op.objectCount) === 0) return [];
        throw new Error('Completed pilot snapshot has no data');
      }
      const rows = await downloadJsonl(op.url) as Ref[];
      if (rows.length !== Number(op.objectCount)) throw new Error('Incomplete pilot bulk data');
      return rows;
    }
    if (!['CREATED','RUNNING'].includes(op.status)) throw new Error('Pilot bulk read did not complete');
  }
  throw new Error('Pilot bulk read timed out');
}

async function allocations(shop: ShopifyClient): Promise<Allocations> {
  const protectedSet: Allocations = {refs:new Set(),reports:new Set()};
  // No fulfillment restriction: shipped and collected stones are still sold.
  // Older/deleted-product allocations must also be supplied in private deploy config.
  const query = `{orders(query:"financial_status:paid OR financial_status:partially_paid OR financial_status:authorized OR financial_status:partially_refunded OR financial_status:refunded"){edges{node{id lineItems{edges{node{sku product{${reports}}}}}}}}}`;
  const drafts = `{draftOrders(query:"status:open OR status:invoice_sent"){edges{node{id lineItems{edges{node{sku product{${reports}}}}}}}}}`;
  for (const row of [...await bulk(shop,query),...await bulk(shop,drafts)]) {
    if (row.sku) protectedSet.refs.add(row.sku.toUpperCase());
    const key = row.product && reportOf(row.product);
    if (key) protectedSet.reports.add(key);
  }
  for (const key of (process.env.STOCK_V7_PROTECTED_REPORTS ?? '').split(/[,\n]/).map(x=>x.trim()).filter(Boolean)) {
    if (!/^(?:IGI|GIA):\d{7,12}$/.test(key)) throw new Error('Invalid protected report configuration');
    protectedSet.reports.add(key);
  }
  return protectedSet;
}

async function state(shop: ShopifyClient): Promise<PilotProduct[]> {
  const p = await shop.gql<{products:{nodes:PilotProduct[];pageInfo:{hasNextPage:boolean}}}>(
    `{ products(first:50,query:"tag:'${STOCK_V7_PILOT_TAG}'"){nodes{${fields}}pageInfo{hasNextPage}} }`);
  if (p.products.pageInfo.hasNextPage) throw new Error('Unexpected pilot catalog size');
  return p.products.nodes;
}

async function readProduct(shop: ShopifyClient,id:string):Promise<PilotProduct> {
  const {product} = await shop.gql<{product:PilotProduct|null}>(`query($id:ID!){product(id:$id){${fields}}}`,{id});
  if (!product) throw new Error('Pilot product readback missing');
  return product;
}

async function main(): Promise<void> {
  if (!scope) throw new Error('Stock v7 pilot is enabled but its exact allowlist is missing');
  if (!supplier || !mediaHosts.size) throw new Error('Pilot supplier label or reviewed media hosts not configured');
  const target = pilotAllowlist(scope);
  const rows = await fetchStockV7Rows();
  if (rows.length < 4700) throw new Error('Supplier snapshot falls below pilot completeness floor; no writes');
  const planned = planStockV7(rows,[],[],mediaHosts);
  const offers = new Map(planned.candidates.map(row=>[row.item.stockRef,row]));
  const token = process.env.SHOPIFY_ADMIN_TOKEN || (await exchangeClientCredentials(required(domain),
    required(process.env.SHOPIFY_CLIENT_ID), required(process.env.SHOPIFY_CLIENT_SECRET))).token;
  const shop = new ShopifyClient(required(domain),token);
  const current = await state(shop);
  if (current.some(p=>!ownedPilot(p,supplier) || !target.has(p.variants.nodes[0]!.sku))) throw new Error('Unexpected pilot product ownership');
  const own = new Map(current.map(p=>[p.variants.nodes[0]!.sku,p]));
  if (own.size !== current.length) throw new Error('Duplicate pilot product identity');

  const sold = await allocations(shop);
  const snapshot = await bulk(shop,`{products(query:"product_type:'Lab-Grown Diamond' OR tag:'colored-stone-feed'"){edges{node{handle ${reports}}}}}`);
  if (snapshot.length < 50_000) throw new Error('Pilot catalog snapshot falls below completeness floor');
  const catalog = new Map<string,Set<string>>();
  const handles = new Set(snapshot.map(p=>p.handle));
  for (const p of snapshot) {
    const key = reportOf(p);
    if (!key || !p.handle) continue;
    const also = catalog.get(key) ?? new Set();
    also.add(p.handle);
    catalog.set(key,also);
  }
  const plan = [...target].map(([ref,expected])=>{
    const offer = offers.get(ref);
    const product = own.get(ref);
    const duplicates = [...(catalog.get(expected)??[])].some(handle=>handle!==product?.handle);
    const handleCollision = !product && !!offer && handles.has(pilotHandle(offer));
    const blocked = duplicates || handleCollision || sold.refs.has(ref) || sold.reports.has(expected);
    return {ref,expected,offer,product,blocked,action:pilotAction(offer,product,expected,supplier,blocked)};
  });
  const counts = Object.fromEntries(['draft','activate','archive','maintain','hold'].map(a=>[a,plan.filter(p=>p.action===a).length]));
  console.log(JSON.stringify({live:approved,mode:mode??'dry-run',supplierRows:rows.length,catalogRows:snapshot.length,plan:counts}));
  if (!approved || !mode) return;
  await writeFile(join(tmpdir(),'stock-v7-plan.json'),JSON.stringify(plan.map(p=>({ref:p.ref,expected:p.expected,id:p.product?.id,action:p.action}))),{mode:0o600,flag:'wx'});
  const sb = supabaseConfigured();
  const online = (await shop.publicationIdsByName(['Online Store'])).ids.get('Online Store');
  const location = await shop.primaryLocationId();
  if (!online || !location || !sb) throw new Error('Pilot requires Online Store, inventory location and live search configuration');
  const active = new Map<string, string>();
  // Bulk reads may take minutes; don't activate off the earlier snapshot.
  const latestRows = await fetchStockV7Rows();
  if (latestRows.length < 4700) throw new Error('Supplier changed during pilot preflight; no writes');
  const latest = new Map(planStockV7(latestRows,[],[],mediaHosts).candidates.map(row=>[row.item.stockRef,row]));
  const findPublication = `query($id:ID!){product(id:$id){status onlineStoreUrl
    resourcePublicationsV2(first:35,onlyPublished:true){nodes{publication{id}}pageInfo{hasNextPage}}}}`;
  async function verifyPublication(id:string):Promise<boolean>{
    const r=await shop.gql<{product:{status:string;onlineStoreUrl:string|null;resourcePublicationsV2:{
      nodes:{publication:{id:string}}[];pageInfo:{hasNextPage:boolean}}}|null}>(findPublication,{id});
    const p=r.product, published=p?.resourcePublicationsV2;
    return p?.status==='ACTIVE'&&!!p.onlineStoreUrl&&published?.pageInfo.hasNextPage===false&&
      published.nodes.length===1&&published.nodes[0]?.publication.id===online;
  }
  async function activePhoto(id:string):Promise<string> {
    const confirmed=await readProduct(shop,id);
    const url=confirmed.media.nodes.find(m=>m.status==='READY'&&m.mediaContentType==='IMAGE')?.image?.url;
    if (!url || new URL(url).hostname !== 'cdn.shopify.com') throw new Error('Pilot image did not resolve to the Shopify CDN');
    return url;
  }
  for(const p of plan){
    if (!pilotModeAllows(mode,p.action)) continue;
    const postRead = latest.get(p.ref);
    if (p.offer && (!postRead || contentHashFor(p.offer.item,p.offer.priced)!==contentHashFor(postRead.item,postRead.priced))) {
      // Indeterminate drift never writes a draft or activates; immediately take a now-missing active SKU off sale.
      if (p.product?.status === 'ACTIVE' && pilotReport(p.product) === p.expected) {
        if ((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length ||
            (await readProduct(shop,p.product.id)).status!=='ARCHIVED') throw new Error('Pilot withdrawal not verified');
      }
      continue;
    }
    if(p.action==='draft'&&p.offer){
      const write=await shop.productSet(pilotDraft(p.offer,supplier,location));
      if(write.errors.length||!write.id) throw new Error('Pilot draft write failed');
      const fresh=await readProduct(shop,write.id);
      if(fresh.status!=='DRAFT'||!ownedPilot(fresh,supplier)||pilotReport(fresh)!==p.expected) throw new Error('Pilot draft readback failed');
    }else if(p.action==='activate'&&p.offer&&p.product){
      const id=p.product.id;
      // Re-read exact inventory and ownership before status-only activation. Never replenish an existing pilot SKU.
      const fresh=await readProduct(shop,id);
      if(pilotAction(p.offer,fresh,p.expected,supplier,p.blocked)!=='activate') throw new Error('Pilot draft changed before activation');
      const activation=await shop.gql<{productUpdate:{userErrors:unknown[]}}>(
        'mutation($input:ProductUpdateInput!){productUpdate(product:$input){userErrors{field message}}}',{input:{id,status:'ACTIVE'}});
      if(activation.productUpdate.userErrors.length) throw new Error('Pilot activation failed');
      try{
        if((await shop.publishToChannels(id,[online])).length||!await verifyPublication(id)) throw new Error('Pilot Online Store publication not verified');
        active.set(p.ref,await activePhoto(id));
      }catch{
        if((await shop.draftProduct(id)).length) throw new Error('Pilot publication and rollback failed: inspect the product now');
        throw new Error('Pilot publication could not be verified; reverted to draft');
      }
    }else if(p.action==='archive'&&p.product){
      if((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length||
         (await readProduct(shop,p.product.id)).status!=='ARCHIVED') throw new Error('Pilot withdrawal not verified');
    }else if(p.action==='maintain'&&p.product&&await verifyPublication(p.product.id)){
      active.set(p.ref,await activePhoto(p.product!.id));
    }
  }
  // White catalog search uses existing Supabase stones; fancy uses its Shopify collection.
  // Restrict all Supabase writes to exact pilot refs. No writes for other sources.
  const publishable = plan.flatMap(p=>active.has(p.ref)&&p.offer?.collection==='white'?[{item:{...p.offer.item,supplier,imageUrls:[active.get(p.ref)!]},priced:p.offer.priced}]:[]);
  const status=new Map(publishable.map(p=>[handleForRef('lab',p.item.stockRef),'ACTIVE']));
  await dualWriteStones(publishable,new Map(publishable.map(p=>[p.item.stockRef, contentHashFor(p.item,p.priced)])),new Date().toISOString(), {...sb,shopifyStatusByHandle:status});
  for(const ref of target.keys()){
    if(status.has(handleForRef('lab',ref)))continue;
    const body=await fetch(`${sb.url}/rest/v1/stones?stock_ref=eq.${encodeURIComponent(ref)}`,{
      method:'PATCH',headers:{apikey:sb.key,Authorization:`Bearer ${sb.key}`,'Content-Type':'application/json'},
      body:JSON.stringify({available:false}),signal:AbortSignal.timeout(15000),
    });
    if(!body.ok)throw new Error('Pilot search availability withdrawal failed');
  }
  console.log(JSON.stringify({verifiedOnlineStore:active.size,whiteSearchRows:publishable.length}));
}

main().catch(()=>{
  // Network/client errors may embed signed URLs or source data; never print them to public Actions logs.
  console.error('Stock v7 pilot stopped. Check private deployment configuration and readback.');
  process.exitCode=1;
});
