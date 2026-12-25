import { describe, expect, it } from 'vitest';
import { pilotAction, pilotAllowlist, fullStockScope, protectedReportKeys, fullStockAction, fullModeAllows, orderConflictCheck, repriceVariant, restorable, restoreAction, stockChannelsOk, pilotDraft, pilotHandle, pilotModeAllows, type PilotCandidate, type PilotProduct } from '../src/stockV7Pilot.js';
import { sourceHealthy } from '../src/labListingContinuity.js';
import { missingChannelQuery } from '../src/channelCatchUp.js';
import { ownsLgd } from '../src/lgd-color/catalog.mjs';

const supplier='Test Partner';
const expected='IGI:123456789';
const candidate:PilotCandidate = {
  item:{kind:'lab',stockRef:'VA7-SAMPLE-1',shape:'Oval',carat:2,color:'E',clarity:'VS1',lab:'IGI',
    certNumber:'LG123456789',costUsd:250,imageUrls:['https://example.com/stone.jpg'],videoUrls:[]},
  priced:{retailUsd:563,marginPct:0.55},collection:'white',memo:true,
};
const product=(status='DRAFT',quantity=1):PilotProduct=>({
  id:'fake-product',handle:'lg-va7-sample-1',status,tags:['stock-v7-pilot'],supplier:{value:supplier},
  lab:{value:'IGI'},report:{value:'LG123456789'},media:{nodes:[{status:'READY',mediaContentType:'IMAGE'}]},
  variants:{nodes:[{id:'variant',sku:'VA7-SAMPLE-1',inventoryPolicy:'DENY',inventoryQuantity:quantity,price:'563.00',inventoryItem:{tracked:true}}]},
});

describe('stock v7 storefront pilot',()=>{
  it('never creates or activates drafts during scheduled maintenance',()=>{
    expect(pilotModeAllows('maintain','draft')).toBe(false);
    expect(pilotModeAllows('maintain','activate')).toBe(false);
    expect(pilotModeAllows('maintain','archive')).toBe(true);
    expect(pilotModeAllows('draft','activate')).toBe(false);
    expect(pilotModeAllows('activate','draft')).toBe(false);
    expect(pilotModeAllows('activate','activate')).toBe(true);
  });
  it('binds draft and activation to an exact report and in-scope stock',()=>{
    expect(pilotAllowlist('VA7-SAMPLE-1=IGI:123456789').get('VA7-SAMPLE-1')).toBe(expected);
    expect(()=>pilotAllowlist('VA7-SAMPLE-1=IGI:123456789,VA7-SAMPLE-2=IGI:123456789')).toThrow();
    expect(pilotAction(candidate,undefined,expected,supplier,false)).toBe('draft');
    expect(pilotAction(candidate,product(),expected,supplier,false)).toBe('activate');
    expect(pilotAction({...candidate,item:{...candidate.item,certNumber:'999999999'}},product(),expected,supplier,false)).toBe('hold');
  });
  it('starts unpublished with one tracked unit and the private supplier',()=>{
    const input=pilotDraft(candidate,supplier,'location');
    expect(input.status).toBe('DRAFT');
    expect(input.variants).toMatchObject([{inventoryPolicy:'DENY',inventoryItem:{tracked:true},
      inventoryQuantities:[{locationId:'location',name:'available',quantity:1}]}]);
    expect(input.metafields).toEqual(expect.arrayContaining([expect.objectContaining({namespace:'$app',key:'supplier',value:supplier})]));
    expect(JSON.stringify({...input,metafields:[]}).includes(supplier)).toBe(false);
  });
  it('never revives sold or archived units; paid and pickup both block',()=>{
    expect(pilotAction(candidate,product('ACTIVE',0),expected,supplier,false)).toBe('archive');
    expect(pilotAction(candidate,product('ARCHIVED'),expected,supplier,false)).toBe('hold');
    expect(pilotAction(candidate,undefined,expected,supplier,true)).toBe('hold');
    expect(pilotAction(candidate,product('ACTIVE'),expected,supplier,true)).toBe('archive');
    expect(pilotAction(undefined,product('ACTIVE'),expected,supplier,false)).toBe('archive');
    expect(pilotAction(candidate,product(),expected,'Other supplier',false)).toBe('hold');
  });
  it('requires READY image and keeps pilot ownership out of other jobs and channels',()=>{
    const draft=product();
    draft.media.nodes[0]!.status='PROCESSING';
    expect(pilotAction(candidate,draft,expected,supplier,false)).toBe('hold');
    const colored={...candidate,collection:'fancy' as const,item:{...candidate.item,color:'Fancy Pink',fancy:{hue:'Pink',intensity:'Fancy'}}};
    expect(pilotHandle(colored)).toBe('lg-color-va7-sample-1');
    expect(pilotDraft(colored,supplier,'location').tags).toContain('colored-stone-feed');
    expect(ownsLgd({tags:['colored-stone-feed'],handle:pilotHandle(colored)})).toBe(false);
    expect(sourceHealthy({handle:pilotHandle(candidate)},{lab:true,natural:true,lgd:true,srd:true})).toBe(false);
    expect(missingChannelQuery('gid://shopify/Publication/123')).toContain("-tag:'stock-v7-pilot'");
  });
});

describe('full stock v7 intake',()=>{
  it('uses every verified candidate without an allowlist or 16-stone ceiling',()=>{
    const candidates=Array.from({length:40},(_,i)=>({...candidate,item:{...candidate.item,stockRef:'VA7-SAMPLE-'+(i+2),certNumber:String(123456790+i)}}));
    const target=fullStockScope(candidates,[product('ACTIVE')]);
    expect(target.size).toBe(41);
    expect(target.get('VA7-SAMPLE-1')).toBe(expected);
  });
  it('retains the owned report even if a supplier stock reference changes report',()=>{
    const changed={...candidate,item:{...candidate.item,certNumber:'999999999'}};
    const prior=product('ACTIVE');
    expect(fullStockScope([changed],[prior]).get(candidate.item.stockRef)).toBe(expected);
    expect(pilotAction(changed,prior,expected,supplier,false)).toBe('archive');
  });
  it('requires explicit protected-report confirmation for full intake',()=>{
    expect(()=>protectedReportKeys('',true)).toThrow();
    expect(protectedReportKeys('NONE',true)).toEqual([]);
    expect(protectedReportKeys(expected,true)).toEqual([expected]);
    expect(()=>protectedReportKeys('NONE,'+expected,true)).toThrow();
  });
});

describe('store channels',()=>{
  it('accepts Point of Sale beside the Online Store and nothing else',()=>{
    expect(stockChannelsOk(['web'],'web','pos')).toBe(true);
    expect(stockChannelsOk(['web','pos'],'web','pos')).toBe(true);
    expect(stockChannelsOk(['pos'],'web','pos')).toBe(false);
    expect(stockChannelsOk([],'web','pos')).toBe(false);
    expect(stockChannelsOk(['web','google'],'web','pos')).toBe(false);
    expect(stockChannelsOk(['web','pos'],'web',undefined)).toBe(false);
  });
});

describe('restore of the stones archived on 2026-12-25',()=>{
  const now=new Date('2026-12-25T20:00:00Z');
  const archived=(updatedAt='2026-12-25T14:39:27Z',quantity=1)=>{
    const p={...product('ARCHIVED',quantity),updatedAt};
    p.variants.nodes[0]!.inventoryItem.unitCost={amount:'250.00',currencyCode:'USD'};
    return p;
  };
  it('restores only products archived in the approved window, until it expires',()=>{
    expect(restorable(archived(),now)).toBe(true);
    expect(restorable(archived('2026-12-25T10:27:02Z'),now)).toBe(false);
    expect(restorable(archived('2026-12-25T19:30:00Z'),now)).toBe(false);
    expect(restorable({...archived(),status:'ACTIVE'},now)).toBe(false);
    expect(restorable(archived(),new Date('2026-12-29T00:00:00Z'))).toBe(false);
  });
  it('needs current stock, report, price and no sale or duplicate',()=>{
    expect(restoreAction(candidate,archived(),expected,supplier,false,now)).toBe('activate');
    expect(restoreAction(candidate,archived(),expected,supplier,true,now)).toBe('hold');
    expect(restoreAction(undefined,archived(),expected,supplier,false,now)).toBe('hold');
    expect(restoreAction(candidate,archived(undefined,0),expected,supplier,false,now)).toBe('hold');
    expect(restoreAction(candidate,archived(),expected,'Other supplier',false,now)).toBe('hold');
    const stale=archived();stale.variants.nodes[0]!.price='500.00';
    expect(restoreAction(candidate,stale,expected,supplier,false,now)).toBe('reprice');
  });
  it('runs only in the recurring full mode',()=>{
    expect(fullModeAllows('cycle','restore')).toBe(true);
    expect(fullModeAllows('maintain','restore')).toBe(false);
    expect(fullModeAllows('activate','restore')).toBe(false);
  });
});

describe('full stock price maintenance and recurring intake',()=>{
  it('updates price and private cost without resetting available stock',()=>{
    const p=product('ACTIVE');p.variants.nodes[0]!.inventoryItem.unitCost={amount:'200',currencyCode:'USD'};
    expect(fullStockAction(candidate,p,expected,supplier,false)).toBe('reprice');
    expect(repriceVariant(candidate,p)).toEqual({id:'variant',price:'563.00',inventoryItem:{cost:'250.00'}});
    expect(fullStockAction(candidate,product('ACTIVE',0),expected,supplier,false)).toBe('archive');
    expect(fullStockAction(candidate,p,expected,supplier,true)).toBe('archive');
  });
  it('skips order and draft-order conflict reads when those scopes are absent',()=>{
    expect(orderConflictCheck(['read_orders','read_draft_orders'])).toBe('read');
    expect(orderConflictCheck(['write_orders','write_draft_orders'])).toBe('read');
    expect(orderConflictCheck(['read_products','write_products','read_inventory'])).toBe('skip');
    expect(orderConflictCheck(['read_orders'])).toBe('skip');
    expect(orderConflictCheck(['read_draft_orders'])).toBe('skip');
  });
  it('keeps draft intake separate until the verified full recurring flag is enabled',()=>{
    expect(fullModeAllows('maintain','draft')).toBe(false);
    expect(fullModeAllows('maintain','activate')).toBe(false);
    expect(fullModeAllows('maintain','reprice')).toBe(true);
    expect(fullModeAllows('cycle','draft')).toBe(true);
    expect(fullModeAllows('cycle','activate')).toBe(true);
  });
});
