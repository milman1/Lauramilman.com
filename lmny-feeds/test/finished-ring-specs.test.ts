import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { finishedRingIssues } from '../src/finishedRingSpecs.js';
import { validateDraftInput } from '../src/jewelryGate.js';
import { validateJewelryCsv } from '../src/jewelryCsv.js';

const html = readFileSync(new URL('../docs/skylab-stock-checker.html', import.meta.url), 'utf8');
const breakdown = runInNewContext(html.slice(html.indexOf('const text ='), html.indexOf('const usd =')) +
  html.slice(html.indexOf('function ringBreakdown'), html.indexOf('function candidateIssues')) + 'ringBreakdown');
const lot = {lotId:'A1', treatment:'Lab Grown', colored:'0', style:'3 Stones', main:'Main Stone : OV E VS1 1pcs 1.58 cts', side:'Side Stone : HM E VS1 2pcs 0.73 cts', average:'1.58', count:'3', weight:'2.31', color:'E', clarity:'VS1'};
describe('finished ring intake', () => {
  it('reads both groups even when a sheet repeats the column name', () => {
    const records = runInNewContext(html.slice(html.indexOf('const text ='), html.indexOf('const usd =')) +
      html.slice(html.indexOf('function records'), html.indexOf('const required=')) + 'records');
    for (const heading of ['Stone Details', 'Stone Details_1']) {
      const rows = records([['Stone Details', heading], [lot.main,lot.side]], {main:['Stone Details'],side:['Stone Details_1']}, 'ring');
      expect(rows[0]).toEqual({main:lot.main,side:lot.side});
    }
  });
  it('rejects a supplier CTW claim with missing or conflicting fields', () => {
    const title='Three Stone Diamond Ring 2.31 CTW';
    expect(finishedRingIssues(title,{},['RG14WABC']).join()).toContain('numeric total');
    const fields={carat_weight:'2.31',carat_weight_basis:'total'};
    expect(finishedRingIssues(title,fields,['RG123']).join()).toContain('principal diamond');
    expect(finishedRingIssues(title,{...fields,diamond_weight:'1.58'},['RG123']).join()).toContain('Conflicting');
  });
  it('exports distinct verified weights', () => {
    expect(breakdown(lot)).toMatchObject({basis:'total', center:'1.58', sideTotal:0.73});
    expect(breakdown({...lot,style:'Toi et Moi', count:'2', side:'HM E VS1 1pcs 0.73 cts'})).toMatchObject({center:'',pair:'1.58 + 0.73'});
  });
  it.each([{treatment:'Lab Gemstone'}, {colored:'1'}, {colored:''}, {average:'8.78'}, {color:'Pink Sapphire Medium'}, {color:'D'}, {weight:'2.32'}, {count:'4'}, {main:''}, {side:'unknown'}])('requires review for %o', changes => {
    expect(breakdown({...lot,...changes}).issue).toBeTruthy();
  });
  it('checks draft input, CSV and saved field semantics', () => {
    const title='Three Stone Lab-Grown Diamond Ring, 2.31 CTW';
    const facts={carat_weight:'2.31',carat_weight_basis:'total',center_diamond_weight:'1.58',side_diamond_weight:'0.73'};
    expect(finishedRingIssues(title, facts, ['RG123'])).toEqual([]);
    expect(finishedRingIssues(title,{...facts,center_diamond_weight:'2.31'}, ['RG123'])).not.toEqual([]);
    expect(validateDraftInput({title,variants:[{sku:'RG123'}],metafields:[{namespace:'custom',key:'color',value:'Pink Sapphire Medium'}]}).join()).toContain('gemstone');
    const keys='Handle,Title,Type,Product Category,Variant SKU,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Status,Published,Body (HTML),SEO Title,SEO Description,Variant Price,Image Src,Image Alt Text,Option1 Value,Tags,custom.carat_weight';
    expect(validateJewelryCsv(keys+'\nring,Three Stone Diamond Ring 2.31 CTW,Rings,Rings,RG123,shopify,1,deny,draft,false,body,title,description,10,image,alt,6,ring,2.31').map(i=>i.message).join()).toContain('carat_weight_basis');
  });
});
