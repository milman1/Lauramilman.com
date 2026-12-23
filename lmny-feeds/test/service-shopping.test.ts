import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { Liquid } from 'liquidjs';
import { expect, it } from 'vitest';

const root = new URL('../../snippets/', import.meta.url).pathname;
const liquid = new Liquid({ root, extname: '.liquid' });
const render = (name: string, args: object) => liquid.renderFileSync(name, args);

it('links to six distinct shape filters and an assisted search', () => {
  const html = render('uncommon-diamonds',{routes:{collections_url:'/collections',root_url:'/'}});
  const cuts = Array.from(String(html).matchAll(/lab-grown-diamonds\?shape=([^"]+)/g),
    m => decodeURIComponent(m[1]!.replace(/\+/g,' ')));
  expect(cuts).toEqual(['Old Miner','Dutch Marquise','Ashoka','Portuguese','Moval','Trilliant']);
  expect(html).toContain('private-clients?interest=diamond#LmConsultContact');
});

it('uses the exception terms before the standard cart message', () => {
  const terms = (type: string, tags: string[]=[], Engraving='') =>
    render('cart-piece-terms',{item:{product:{type,tags},properties:{Engraving}}});
  expect(terms('Bracelet')).toContain('30-day returns');
  expect(terms('Lab-Grown Diamond')).toContain('30-day returns');
  expect(terms('Vintage jewelry')).toContain('7 days · 5%');
  expect(terms('Watch',['vintage'])).toContain('Final sale');
  expect(terms('High Jewelry')).toContain('Final sale');
  expect(terms('Ring',[],'Initials')).toContain('Final sale');
  expect(terms('Natural Diamond',['specially-sourced'])).toContain('Final sale');
});

it('tailors fit requests to the piece', () => {
  const fit = (title: string) => render('piece-fit',{product:{id:23,title}});
  expect(fit('Tennis bracelet')).toContain('wrist');
  expect(fit('Gold necklace')).toContain('string');
  expect(fit('Stud earrings')).toContain('diameter');
  expect(fit('Wedding band')).toContain('sit flush');
  expect(fit('Drop earrings')).not.toContain('Size and fit');
  expect(fit('Bracelet')).toContain('aria-controls="PdpAsk-23"');
});

it('respects an explicit gemstone label on a legacy diamond URL', () => {
  const product = {handle:'lab-grown-diamond-ring',metafields:{custom:{
    jewelry_specifications:{value:{stone_label:'Lab-Grown Pink Sapphire'}}}}};
  const html = render('lab-grown-tag',{product});
  expect(html).toContain('Lab-Grown Pink Sapphire');
  expect(html).not.toContain('Lab Grown Diamond');
});

it('derives face-up ratio only from two valid dimensions', () => {
  const src = readFileSync(new URL('../../sections/main-product-diamond.liquid',import.meta.url),'utf8');
  const script = src.split('data-proportions=')[1]!.split('<script>')[1]!.split('</script>')[0]!;
  function ratio(proportions: string) {
    const line = {dataset:{proportions},hidden:true,textContent:''};
    runInNewContext(script,{document:{currentScript:{previousElementSibling:line}}});
    return line;
  }
  expect(ratio('7.1 x 10.65 x 4.2 mm').textContent).toContain('10.65 × 7.10 mm face up · 1.50');
  expect(ratio('10.65 × 7.1').hidden).toBe(false);
  for (const invalid of ['','6.5','0 x 8','see report','10 x 7 inches']) expect(ratio(invalid).hidden).toBe(true);
});

it('shows discount restrictions only on diamond carts and preserves checkout', () => {
  const template = readFileSync(new URL('../../templates/cart.liquid',import.meta.url),'utf8');
  const cart = (type: string) => liquid.parseAndRenderSync(template,{
    routes:{cart_url:'/cart', root_url:'/'},cart:{item_count:1,currency:{iso_code:'USD'},
      items:[{quantity:1,properties:{},product:{title:'Sample',type,tags:[],images:[]}}]},
  });
  const diamond = cart('Natural Diamond');
  expect(diamond).toContain('HOLIDAY10');
  expect(diamond).toContain('data-holiday-diamonds hidden');
  expect(diamond).toContain('type="submit" name="checkout"');
  expect(diamond).toContain('Free insured shipping within the U.S., with a signature required on delivery.');
  expect(diamond).toContain('more than 30 years of experience');
  expect(diamond).toContain('Watches, high jewelry, bespoke and engraved pieces, and specially sourced stones are final sale.');
  expect(cart('Bracelet')).not.toContain('HOLIDAY10');
});

it('surfaces reviews about similar pieces without ranking by rating or hiding any', () => {
  const reviews = [{rating:5,text:'A lovely bracelet'},{rating:5,text:'Earrings arrived'},
    {rating:2,text:'My ring was late'}];
  const shop = {name:'Sample',metafields:{lmny:{store_reviews:{value:{rating:4,count:3,reviews}}}}};
  const html = render('store-reviews',{product:{title:'Oval ring'},shop,mode:'section'});
  expect(html.indexOf('My ring was late')).toBeGreaterThan(0);
  expect(html.indexOf('My ring was late')).toBeLessThan(html.indexOf('A lovely bracelet'));
  expect(html.indexOf('My ring was late')).toBeLessThan(html.indexOf('Earrings arrived'));
  expect(html).toContain('Google reviews of our store');
});

it('distinguishes price, weight and clarity, skipping unavailable or unrelated stones', async () => {
  const script = readFileSync(new URL('../../assets/diamond-comparison.js',import.meta.url),'utf8');
  const data = {price:'100000',carat:'2',root:'/',shape:'Oval',kind:'lab',currency:'USD',clarity:'VS2',color:'F'};
  const stone = {kind:'lab',shape:'Oval',carat:2,clarity:'VS2',retail_usd:1000};
  const stones = [ {...stone,stock_ref:'1'}, {...stone,stock_ref:'2',carat:2.12},
    {...stone,stock_ref:'3',clarity:'VVS1'}, {...stone,stock_ref:'4',shape:'Pear'},
    {...stone,stock_ref:'5',kind:'natural'}, {...stone,stock_ref:'6',clarity:'IF'} ];
  const choose = runInNewContext(script.slice(script.indexOf('function productHandle'),script.indexOf('function initialize')) + 'alternativesFor',{
    window:{LMNYDiamondQuery:{DIAMOND_API:'/fixture'}},URLSearchParams,AbortSignal,
    fetch: async (url:string) => ({ok:true,json:async () => url.startsWith('/fixture') ? {stones} :
      {handle:url.split('/').pop()!.split('.')[0],variants:[{available:!url.includes('lg-6'),price:url.includes('lg-1')?95000:100000}]}}),
  });
  const picks = await choose(data);
  expect(picks.map((s:{reason:string})=>s.reason)).toEqual(['Lower price','Higher carat weight','Higher clarity']);
  expect(picks.map((s:{stock_ref:string})=>s.stock_ref)).toEqual(['1','2','3']);
});
