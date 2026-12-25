import { setTimeout as sleep } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { certKey } from '../src/certDedup.js';
import { fetchStockV7Rows, planStockV7, stockV7ImageHostnames } from '../src/feeds/stock-v7.js';
import { contentHashFor, handleForRef } from '../src/product.js';
import { ShopifyClient, downloadJsonl, exchangeClientCredentials } from '../src/shopify.js';
import { dualWriteStones, supabaseConfigured } from '../src/supabase-stones.js';
import { pilotAction, pilotAllowlist, fullStockScope, protectedReportKeys, fullStockAction, fullModeAllows, orderConflictCheck, repriceVariant, restoreAction, stockChannelsOk, STOCK_V7_MAX_CHANNEL_WITHDRAWALS, STOCK_V7_RESTORE, pilotDraft, pilotHandle, pilotReport, ownedPilot, pilotModeAllows, type FullMode, type PilotCandidate, type PilotProduct, type StockAction } from '../src/stockV7Pilot.js';
import { STOCK_V7_PILOT_TAG } from '../src/stockV7Ownership.js';

const domain = process.env.SHOPIFY_STORE_DOMAIN ?? '';
const supplier = process.env.STOCK_V7_SUPPLIER_LABEL ?? '';
const full = process.argv.includes('--full');
const modes = (['draft','activate','maintain','cycle'] as const).filter(mode=>process.argv.includes('--'+mode));
const mode: FullMode | undefined = modes.length === 1 && (modes[0]!=='cycle'||full) ? modes[0] : undefined;
const approved = (full ? process.env.STOCK_V7_FULL_LIVE : process.env.STOCK_V7_PILOT_LIVE) === 'true' && mode !== undefined;
const scope = process.env.STOCK_V7_PILOT_ALLOWLIST ?? '';
let mediaHosts = new Set((process.env.STOCK_V7_MEDIA_HOSTS ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
const mediaHostsConfigured = mediaHosts.size > 0;
const fields = `id handle status tags updatedAt
  supplier: metafield(namespace:"$app",key:"supplier"){value}
  lab: metafield(namespace:"lmny_feed",key:"lab"){value}
  report: metafield(namespace:"lmny_feed",key:"cert_number"){value}
  media(first:5){nodes{status mediaContentType ... on MediaImage{image{url}}}}
  variants(first:2){nodes{id sku price inventoryPolicy inventoryQuantity inventoryItem{tracked unitCost{amount currencyCode}}}}`;
const reports = `lab:metafield(namespace:"lmny_feed",key:"lab"){value} report:metafield(namespace:"lmny_feed",key:"cert_number"){value}`;
type Ref = { handle?: string; sku?: string; lab?: {value:string}; report?: {value:string}; product?: Ref };
type Allocations = { refs: Set<string>; reports: Set<string> };

function required(value: string | undefined): string {
  if (!value) throw new Error('Missing pilot authentication or store configuration');
  return value;
}
const reportOf = (item: Ref) => certKey({lab:item.lab?.value ?? '',certNumber:item.report?.value});

/** An empty full-mode list means no extra exclusions are stored. A bad list still fails. */
function extraProtectedReports(): string[] {
  const raw = process.env.STOCK_V7_PROTECTED_REPORTS ?? '';
  if (full && raw.trim() === '') return [];
  return protectedReportKeys(raw, full);
}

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

let orderConflictNoted = false;
async function allocations(shop: ShopifyClient, conflict: 'read' | 'skip'): Promise<Allocations> {
  const protectedSet: Allocations = {refs:new Set(),reports:new Set()};
  if (conflict === 'skip') {
    if (!orderConflictNoted) {
      orderConflictNoted = true;
      console.log(JSON.stringify({
        orderConflictCheck: 'skipped',
        reason: 'read_orders and read_draft_orders are not granted. Paid and reserved stones in orders are not excluded by that read. Inventory quantity still withdraws a stone that is no longer in stock.',
      }));
    }
  } else {
    // No fulfillment restriction: shipped and collected stones are still sold.
    // Older/deleted-product allocations must also be supplied in private deploy config.
    const query = `{orders(query:"financial_status:paid OR financial_status:partially_paid OR financial_status:authorized OR financial_status:partially_refunded OR financial_status:refunded"){edges{node{id lineItems{edges{node{sku product{${reports}}}}}}}}}`;
    const drafts = `{draftOrders(query:"status:open OR status:invoice_sent"){edges{node{id lineItems{edges{node{sku product{${reports}}}}}}}}}`;
    for (const row of [...await bulk(shop,query),...await bulk(shop,drafts)]) {
      if (row.sku) protectedSet.refs.add(row.sku.toUpperCase());
      const key = row.product && reportOf(row.product);
      if (key) protectedSet.reports.add(key);
    }
  }
  for (const key of extraProtectedReports()) protectedSet.reports.add(key);
  return protectedSet;
}

async function state(shop: ShopifyClient): Promise<PilotProduct[]> {
  const all: PilotProduct[] = [];
  let cursor: string | null = null;
  for (;;) {
    const p: {products:{nodes:PilotProduct[];pageInfo:{hasNextPage:boolean;endCursor:string|null}}} = await shop.gql(
      `query($cursor:String){ products(first:50,after:$cursor,query:"tag:'${STOCK_V7_PILOT_TAG}'"){nodes{${fields}}pageInfo{hasNextPage endCursor}} }`,{cursor});
    all.push(...p.products.nodes);
    if (!p.products.pageInfo.hasNextPage) return all;
    const next = p.products.pageInfo.endCursor;
    if (!full || !next || next === cursor) throw new Error('Unexpected stock catalog pagination');
    cursor = next;
  }
}

async function readProduct(shop: ShopifyClient,id:string):Promise<PilotProduct> {
  const {product} = await shop.gql<{product:PilotProduct|null}>(`query($id:ID!){product(id:$id){${fields}}}`,{id});
  if (!product) throw new Error('Pilot product readback missing');
  return product;
}

/** Check the approved HTTPS image itself; do not follow redirects or disclose the URL. */
async function imageReadable(url: string | undefined): Promise<boolean> {
  if (!url) return false;
  try {
    const response = await fetch(url,{redirect:'error',headers:{Range:'bytes=0-63'},signal:AbortSignal.timeout(12000)});
    if (!response.ok || !response.body || !/^image\/(?:jpeg|png|webp)(?:;|$)/i.test(response.headers.get('content-type')??'')) {
      await response.body?.cancel();
      return false;
    }
    const reader=response.body.getReader();
    const {value}=await reader.read();
    await reader.cancel();
    if (!value || value.length<12) return false;
    return (value[0]===0xff&&value[1]===0xd8&&value[2]===0xff) ||
      (value[0]===0x89&&value[1]===0x50&&value[2]===0x4e&&value[3]===0x47) ||
      (String.fromCharCode(...value.slice(0,4))==='RIFF'&&String.fromCharCode(...value.slice(8,12))==='WEBP');
  } catch { return false; }
}

async function main(): Promise<void> {
  if (!full && !scope) throw new Error('Stock v7 pilot is enabled but its exact allowlist is missing');
  if (!supplier) throw new Error('Stock supplier label or reviewed media hosts not configured');
  const protectedRaw = (process.env.STOCK_V7_PROTECTED_REPORTS ?? '').trim();
  if (full && protectedRaw === '') {
    console.log(JSON.stringify({
      protectedReports: 'not configured',
      reason: 'No extra certificate exclusions are stored. Catalog dedupe still applies.',
    }));
  } else {
    extraProtectedReports();
  }
  const rows = await fetchStockV7Rows();
  if (rows.length < 4700) throw new Error('Supplier snapshot falls below pilot completeness floor; no writes');
  if (!mediaHosts.size) {
    mediaHosts = new Set(stockV7ImageHostnames(rows));
    console.log(JSON.stringify({
      mediaHostsConfigured: false,
      distinctImageHosts: mediaHosts.size,
      reason: 'No reviewed media-host list is stored. Hosts on the authenticated feed are used, and each image is still byte-checked.',
    }));
  }
  if (!mediaHosts.size) throw new Error('Stock supplier label or reviewed media hosts not configured');
  const planned = planStockV7(rows,[],[],mediaHosts);
  const offers = new Map(planned.candidates.map(row=>[row.item.stockRef,row]));
  const token = process.env.SHOPIFY_ADMIN_TOKEN || (await exchangeClientCredentials(required(domain),
    required(process.env.SHOPIFY_CLIENT_ID), required(process.env.SHOPIFY_CLIENT_SECRET))).token;
  const shop = new ShopifyClient(required(domain),token);
  const scopes = await shop.grantedScopes();
  const conflict = orderConflictCheck(scopes);
  const current = await state(shop);
  if (current.some(p=>!ownedPilot(p,supplier))) throw new Error('Unexpected stock product ownership');
  const target = full ? fullStockScope(planned.candidates,current) : pilotAllowlist(scope);
  if (current.some(p=>!target.has(p.variants.nodes[0]!.sku))) throw new Error('Unexpected pilot product scope');
  const own = new Map(current.map(p=>[p.variants.nodes[0]!.sku,p]));
  if (own.size !== current.length) throw new Error('Duplicate pilot product identity');

  const startedAt = new Date();
  const sold = await allocations(shop, conflict);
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
    let action:StockAction=full?fullStockAction(offer,product,expected,supplier,blocked):pilotAction(offer,product,expected,supplier,blocked);
    if(full&&action==='hold'&&restoreAction(offer,product,expected,supplier,blocked,startedAt)!=='hold')action='restore';
    return {ref,expected,offer,product,blocked,action};
  });
  // Bounded so the hourly job is not held for hours; the next runs take the rest.
  let restores=0, restoresLeft=0;
  for(const p of plan)if(p.action==='restore'&&++restores>STOCK_V7_RESTORE.maxPerRun){p.action='hold';restoresLeft++;}
  // A full dry run validates each new/reviewed image, not just its URL suffix.
  let imageHolds=0;
  if (full) {
    const mediaPlan=plan.filter(p=>p.action==='draft'||p.action==='activate'||p.action==='reprice'||p.action==='restore');
    for(let i=0;i<mediaPlan.length;i+=12){
      await Promise.all(mediaPlan.slice(i,i+12).map(async p=>{
        if (!await imageReadable(p.offer?.item.imageUrls[0])) { p.action=p.product?.status==='ACTIVE'?'archive':'hold'; imageHolds++; }
      }));
    }
  }
  const counts = Object.fromEntries(['draft','activate','archive','maintain','hold','reprice','restore'].map(a=>[a,plan.filter(p=>p.action===a).length]));
  const holdReasons: Record<string, number> = {};
  for (const hold of planned.holds) holdReasons[hold.reason] = (holdReasons[hold.reason] ?? 0) + 1;
  const ready = plan.filter(p => p.action === 'draft' || p.action === 'activate');
  console.log(JSON.stringify({full,live:approved,mode:mode??'dry-run',supplierRows:rows.length,catalogRows:snapshot.length,
    orderAndDraftReads:conflict==='read',orderConflictCheck:conflict,mediaHostsConfigured,whiteCandidates:planned.candidates.filter(c=>c.collection==='white').length,
    fancyCandidates:planned.candidates.filter(c=>c.collection==='fancy').length,
    whiteReady:ready.filter(p=>p.offer?.collection==='white').length,
    fancyReady:ready.filter(p=>p.offer?.collection==='fancy').length,
    sourceHolds:planned.holds.length,sourceHoldReasons:holdReasons,imageHolds,restoresLeft,plan:counts}));
  if (!approved || !mode) return;
  if (full && counts.archive > Math.max(25,Math.floor(current.filter(p=>p.status==='ACTIVE').length * 0.20)))
    throw new Error('Full stock withdrawal exceeds safety cap; no writes');
  await writeFile(join(tmpdir(),`stock-v7-${mode}-plan.json`),JSON.stringify(plan.map(p=>({ref:p.ref,expected:p.expected,id:p.product?.id,action:p.action}))),{mode:0o600,flag:'w'});
  const sb = supabaseConfigured();
  const channels = (await shop.publicationIdsByName(['Online Store','Point of Sale'])).ids;
  const online = channels.get('Online Store'), pointOfSale = channels.get('Point of Sale');
  const location = await shop.primaryLocationId();
  if (!online || !location || !sb) throw new Error('Pilot requires Online Store, inventory location and live search configuration');
  const active = new Map<string, string>();
  // Bulk reads may take minutes; don't activate off the earlier snapshot.
  async function freshOffers(){
    const latestRows = await fetchStockV7Rows();
    if (latestRows.length < 4700) throw new Error('Supplier changed during stock preflight; no writes');
    return new Map(planStockV7(latestRows,[],[],mediaHosts).candidates.map(row=>[row.item.stockRef,row]));
  }
  let latest=await freshOffers();
  let latestSold=await allocations(shop, conflict);
  let attempted=0;
  const findPublication = `query($id:ID!){product(id:$id){status onlineStoreUrl
    resourcePublicationsV2(first:35,onlyPublished:true){nodes{publication{id}}pageInfo{hasNextPage}}}}`;
  async function verifyUnpublished(id:string):Promise<boolean>{
    const r=await shop.gql<{product:{status:string;resourcePublicationsV2:{nodes:unknown[];pageInfo:{hasNextPage:boolean}}}|null}>(findPublication,{id});
    return r.product?.status==='DRAFT' && r.product.resourcePublicationsV2.pageInfo.hasNextPage===false &&
      r.product.resourcePublicationsV2.nodes.length===0;
  }
  async function verifyPublication(id:string):Promise<boolean>{
    const r=await shop.gql<{product:{status:string;onlineStoreUrl:string|null;resourcePublicationsV2:{
      nodes:{publication:{id:string}}[];pageInfo:{hasNextPage:boolean}}}|null}>(findPublication,{id});
    const p=r.product, published=p?.resourcePublicationsV2;
    return p?.status==='ACTIVE'&&!!p.onlineStoreUrl&&published?.pageInfo.hasNextPage===false&&
      stockChannelsOk(published.nodes.map(n=>n.publication.id),online!,pointOfSale);
  }
  async function activePhoto(id:string):Promise<string> {
    const confirmed=await readProduct(shop,id);
    const url=confirmed.media.nodes.find(m=>m.status==='READY'&&m.mediaContentType==='IMAGE')?.image?.url;
    if (!url || new URL(url).hostname !== 'cdn.shopify.com') throw new Error('Pilot image did not resolve to the Shopify CDN');
    return url;
  }
  async function reprice(id:string,offer:PilotCandidate,fresh:PilotProduct):Promise<void>{
    const result=await shop.gql<{productVariantsBulkUpdate:{userErrors:unknown[]}}>(
      'mutation($id:ID!,$variants:[ProductVariantsBulkInput!]!){productVariantsBulkUpdate(productId:$id,variants:$variants,allowPartialUpdates:false){userErrors{field message}}}',
      {id,variants:[repriceVariant(offer,fresh)]});
    if(result.productVariantsBulkUpdate.userErrors.length)throw new Error('Stock repricing failed');
    const errors=await shop.setMetafields([{ownerId:id,namespace:'$app',key:'cost_cents',type:'number_integer',value:String(Math.round(offer.item.costUsd*100))}]);
    if(errors.length)throw new Error('Stock private cost readback update failed');
  }
  async function publishAndVerify(id:string):Promise<string>{
    let published = false;
    for (let attempt = 0; attempt < 3 && !published; attempt++) {
      if ((await shop.publishToChannels(id,[online!])).length) throw new Error('Pilot Online Store publication not verified');
      published = await verifyPublication(id);
      if (!published) await sleep(2000);
    }
    if (!published) throw new Error('Pilot Online Store publication not verified');
    for (let attempt = 0; ; attempt++) {
      try { return await activePhoto(id); }
      catch (error) {
        if (attempt === 2) throw error;
        await sleep(2000);
      }
    }
  }
  const wrongChannel:string[]=[];
  let restored=0;
  for(const p of plan){
    if (full ? !fullModeAllows(mode,p.action) : (mode==='cycle'||p.action==='reprice'||p.action==='restore'||!pilotModeAllows(mode,p.action))) continue;
    // Full-catalog dispatches may run for minutes. Refresh inventory and allocation
    // evidence at bounded write intervals; never use yesterday's dry-run results.
    if (full) {
      attempted += 1;
      if (attempted % 100 === 0) {
        console.log(JSON.stringify({ stockWritesAttempted: attempted }));
        latest = await freshOffers();
        latestSold = await allocations(shop, conflict);
      }
    }
    if(latestSold.refs.has(p.ref)||latestSold.reports.has(p.expected)){
      if(p.product?.status==='ACTIVE'&&pilotReport(p.product)===p.expected){
        if((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length||
          (await readProduct(shop,p.product.id)).status!=='ARCHIVED')throw new Error('Stock allocation withdrawal not verified');
      }
      continue;
    }
    const postRead = latest.get(p.ref);
    if (p.offer && (!postRead || contentHashFor(p.offer.item,p.offer.priced)!==contentHashFor(postRead.item,postRead.priced))) {
      // Indeterminate drift never writes a draft or activates; immediately take a now-missing active SKU off sale.
      if (p.product?.status === 'ACTIVE' && pilotReport(p.product) === p.expected) {
        if ((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length ||
            (await readProduct(shop,p.product.id)).status!=='ARCHIVED') throw new Error('Pilot withdrawal not verified');
      }
      continue;
    }
    if(full && (p.action==='draft'||p.action==='activate'||p.action==='reprice'||p.action==='restore') && !await imageReadable(postRead?.item.imageUrls[0])){
      if(p.product?.status==='ACTIVE'&&pilotReport(p.product)===p.expected){
        if((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length||
          (await readProduct(shop,p.product.id)).status!=='ARCHIVED')throw new Error('Stock image withdrawal not verified');
      }
      continue;
    }
    if(p.action==='draft'&&p.offer){
      const write=await shop.productSet(pilotDraft(p.offer,supplier,location));
      if(write.errors.length||!write.id) throw new Error('Pilot draft write failed');
      const fresh=await readProduct(shop,write.id);
      const variant=fresh.variants.nodes[0];
      if(fresh.status!=='DRAFT'||!ownedPilot(fresh,supplier)||pilotReport(fresh)!==p.expected||
          !variant?.inventoryItem.tracked||variant.inventoryPolicy!=='DENY'||variant.inventoryQuantity!==1||
          Number(variant.price)!==p.offer.priced.retailUsd||!await verifyUnpublished(write.id)) throw new Error('Stock draft readback failed');
    }else if(p.action==='activate'&&p.offer&&p.product){
      const id=p.product.id;
      // Re-read exact inventory and ownership before status-only activation. Never replenish an existing pilot SKU.
      const fresh=await readProduct(shop,id);
      if(pilotAction(p.offer,fresh,p.expected,supplier,p.blocked)!=='activate'||!await verifyUnpublished(id)) throw new Error('Stock draft changed before activation');
      const activation=await shop.gql<{productUpdate:{userErrors:unknown[]}}>(
        'mutation($input:ProductUpdateInput!){productUpdate(product:$input){userErrors{field message}}}',{input:{id,status:'ACTIVE'}});
      if(activation.productUpdate.userErrors.length) throw new Error('Pilot activation failed');
      try{
        active.set(p.ref, await publishAndVerify(id));
      }catch(error){
        const reason = error instanceof Error && /^Pilot |^Stock /.test(error.message)
          ? error.message.replace(/https?:\/\/\S+/g, '[url]')
          : 'Pilot activation check failed';
        if((await shop.draftProduct(id)).length) throw new Error('Pilot publication and rollback failed: inspect the product now');
        throw new Error(`${reason}; reverted to draft`);
      }
    }else if(p.action==='restore'&&p.offer&&p.product){
      const id=p.product.id;
      const check=(row:PilotProduct)=>restoreAction(p.offer,row,p.expected,supplier,p.blocked,startedAt);
      let fresh=await readProduct(shop,id);
      const first=check(fresh);
      if(first==='hold')continue;
      if(first==='reprice'){
        await reprice(id,p.offer,fresh);
        // The price write moved it out of the restore window; keep the approved time.
        fresh={...await readProduct(shop,id),updatedAt:fresh.updatedAt};
        if(check(fresh)!=='activate')throw new Error('Stock restore reprice readback failed');
      }
      const activation=await shop.gql<{productUpdate:{userErrors:unknown[]}}>(
        'mutation($input:ProductUpdateInput!){productUpdate(product:$input){userErrors{field message}}}',{input:{id,status:'ACTIVE',
          metafields:[{namespace:'$app',key:'stone_availability',type:'single_line_text_field',value:'confirmed'}]}});
      if(activation.productUpdate.userErrors.length)throw new Error('Stock restore failed');
      try{
        active.set(p.ref,await publishAndVerify(id));
        restored++;
      }catch{
        if((await shop.archiveProduct(id,'temporarily_unavailable')).length)throw new Error('Stock restore and rollback failed: inspect the product now');
        throw new Error('Stock restore not verified; archived again');
      }
    }else if(p.action==='reprice'&&p.product&&p.offer){
      const id=p.product.id;
      const fresh=await readProduct(shop,id);
      if(fullStockAction(p.offer,fresh,p.expected,supplier,p.blocked)!=='reprice') continue;
      if(fresh.status==='ACTIVE'&&!await verifyPublication(id))throw new Error('Stock channel mismatch before repricing');
      if(fresh.status==='DRAFT'&&!await verifyUnpublished(id))throw new Error('Published draft before repricing');
      await reprice(id,p.offer,fresh);
      const verified=await readProduct(shop,id);
      const expectedAction=fresh.status==='ACTIVE'?'maintain':'activate';
      if(fullStockAction(p.offer,verified,p.expected,supplier,false)!==expectedAction)throw new Error('Reprice readback failed');
      if(fresh.status==='ACTIVE'&&await verifyPublication(id))active.set(p.ref,await activePhoto(id));
    }else if(p.action==='archive'&&p.product){
      if((await shop.archiveProduct(p.product.id,'temporarily_unavailable')).length||
         (await readProduct(shop,p.product.id)).status!=='ARCHIVED') throw new Error('Pilot withdrawal not verified');
    }else if(p.action==='maintain'&&p.product){
      if(await verifyPublication(p.product.id))active.set(p.ref,await activePhoto(p.product.id));
      else if(full){
        wrongChannel.push(p.product.id);
        if(wrongChannel.length>STOCK_V7_MAX_CHANNEL_WITHDRAWALS)
          throw new Error('Stock channel mismatch on many stones: a store channel setting changed; none archived for it');
      }
    }
  }
  // Channel mismatch cannot remain available in this source.
  for(const id of wrongChannel){
    if((await shop.archiveProduct(id,'temporarily_unavailable')).length||
      (await readProduct(shop,id)).status!=='ARCHIVED')throw new Error('Stock channel withdrawal not verified');
  }
  // White catalog search uses existing Supabase stones; fancy uses its Shopify collection.
  // Restrict all Supabase writes to exact pilot refs. No writes for other sources.
  const publishable = plan.flatMap(p=>active.has(p.ref)&&p.offer?.collection==='white'?[{item:{...p.offer.item,supplier,imageUrls:[active.get(p.ref)!]},priced:p.offer.priced}]:[]);
  const status=new Map(publishable.map(p=>[handleForRef('lab',p.item.stockRef),'ACTIVE']));
  await dualWriteStones(publishable,new Map(publishable.map(p=>[p.item.stockRef, contentHashFor(p.item,p.priced)])),new Date().toISOString(), {...sb,shopifyStatusByHandle:status});
  for(const ref of (full ? own.keys() : target.keys())){
    if(status.has(handleForRef('lab',ref)))continue;
    const body=await fetch(`${sb.url}/rest/v1/stones?stock_ref=eq.${encodeURIComponent(ref)}`,{
      method:'PATCH',headers:{apikey:sb.key,Authorization:`Bearer ${sb.key}`,'Content-Type':'application/json'},
      body:JSON.stringify({available:false}),signal:AbortSignal.timeout(15000),
    });
    if(!body.ok)throw new Error('Pilot search availability withdrawal failed');
  }
  console.log(JSON.stringify({verifiedOnlineStore:active.size,whiteSearchRows:publishable.length,restored,restoresLeft,channelWithdrawals:wrongChannel.length}));
}

main().catch((error: unknown)=>{
  // Network/client errors may embed signed URLs or source data; never print them to public Actions logs.
  const message = error instanceof Error ? error.message : '';
  const safe = /^(Stock |New lab |Invalid |Pilot |Full stock |Missing |Unexpected |Supplier |Catalog |Owned |Shopify feed |A pilot )/.test(message)
    ? message.replace(/https?:\/\/\S+/g, '[url]').slice(0, 200)
    : 'Stock v7 pilot stopped. Check private deployment configuration and readback.';
  console.error(safe);
  process.exitCode=1;
});
