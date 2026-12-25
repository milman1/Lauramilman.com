import { chromium } from 'playwright';
import fs from 'node:fs';import assert from 'node:assert/strict';
const repo = new URL('../../../', import.meta.url).pathname.replace(/\/$/, '');
const fixtures=JSON.parse(fs.readFileSync(new URL('./ring-flow-fixtures.json',import.meta.url),'utf8'));
const settings=fixtures.settings,baseStones=fixtures.stones,raw=fixtures.diamonds;
{const round=fixtures.settings.find(p=>p.shape==='Round');const white=structuredClone(round);white.handle='round-white-setting';white.title='Round setting in White Gold';white.options[1].values=['14K White Gold'];white.variants=white.variants.filter(v=>v.options[1]==='14K Yellow Gold').map(v=>({...v,id:v.id+500000,price:v.price+5000,options:[v.options[0],'14K White Gold']}));white.options[1].values.push('18K Rose Gold');white.options[0].values.push('Made to order');white.variants.push({id:88774455,available:true,price:172600,options:['Made to order','18K Rose Gold']});white.videos=['https://media.example/setting.mp4'];settings.push(white);}
baseStones.forEach(s=>{s.measurements='8.25 X 5.60 X 3.54';});
const cfg={settings,copy:JSON.parse(fs.readFileSync(repo+'/locales/en.default.json','utf8').replace(/^\s*\/\*[\s\S]*?\*\//, '')).ring_flow,apiBase:'https://fixtures.supabase.co/functions/v1/diamonds',apiKey:'',root:'/',cartUrl:'/cart',contact:'/pages/contact',appointment:'/pages/private-clients',virtualMeeting:'https://calendly.com/hello-lauramilman/virtual-meeting',sizeGuide:'/pages/ring-size-guide',currency:'USD'};
cfg.inspiration=Object.fromEntries(['oval','round','emerald','pear'].map(name=>[name,'/assets/lmny-inspiration-'+name+'.webp']));
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const fixtureImages={setting:[{image:pixel}],diamond:[{image:pixel},{image:pixel},{image:pixel}]};
cfg.copy.tax_shipping = 'Tax &amp; shipping calculated at checkout.';
const diamonds=raw.map((p,i)=>({handle:p.handle,title:p.title,type:p.type,shape:'Oval',available:true,setting:false,url:'/products/'+p.handle,image:"https://images.test/diamond-"+i+".jpg",images:["https://images.test/diamond-"+i+".jpg","https://images.test/diamond-alt.jpg"],videos:['https://media.example/video.mp4'],options:p.options,variants:p.variants.map(v=>({id:v.id,price:v.price,available:v.available,options:v.options}))}));
const round={...structuredClone(diamonds[0]),handle:'lg-round-test',shape:'Round',title:'Round lab-grown diamond'};round.variants[0].id=100001;const stoneRound={...baseStones[0],stock_ref:'round-test',shape:'Round',measurements:'6.43 X 6.48 X 3.86'};
const band={handle:'test-wedding-band',title:'Round lab-grown diamond wedding band',type:'Rings',band:true,setting:false,available:true,image:'https://images.test/band.jpg',url:'/products/test-wedding-band',options:[{name:'Size',values:['6.25','7']},{name:'Metal',values:['14K White Gold','18K White Gold']}],variants:[{id:80001,price:90000,available:true,options:['6.25','14K White Gold']},{id:80002,price:115000,available:true,options:['6.25','18K White Gold']},{id:80003,price:90000,available:false,options:['7','14K White Gold']}]};
cfg.bands=[{handle:band.handle,title:band.title,image:band.image,price:90000,price_varies:true},{handle:'white-band',title:'Round band in White Gold',image:band.image,price:90000,price_varies:true},{handle:'rose-band',title:'Round band in Rose Gold',image:band.image,price:130000,price_varies:false}];
const mensBand={...structuredClone(band),handle:'mens-gold-band',title:'Satin Wedding Band in 14K or 18K Gold',options:[{name:'Ring size',values:['9','10']},{name:'Jewelry material',values:['14K','18K']}],variants:[{id:81001,price:150000,available:true,options:['9','14K']},{id:81002,price:190000,available:true,options:['10','18K']}]};
cfg.bands.push({handle:mensBand.handle,title:mensBand.title,image:mensBand.image,price:150000,price_varies:true,category:'mens'});
const labColor={...structuredClone(round),handle:'lg-color-pink-fixture',title:'1.50 ct Round Fancy Pink Lab-Grown Diamond'};
const naturalColor={...structuredClone(round),handle:'nd-sx-yellow-fixture',type:'Natural Diamond',title:'1.50 ct Round Fancy Yellow Natural Diamond'};
const products=new Map([...settings,...diamonds,round,band,mensBand,labColor,naturalColor].map(p=>[p.handle,structuredClone(p)]));
const b=await chromium.launch({executablePath:process.env.LMNY_TEST_CHROMIUM || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
let madeToOrderVariant;
let colorPages=[];let contactPosts=[];let mode='normal',cartItems=[],posts=[],searches=[],failSearch=false,transientFailures=0,priceBump=false,productUnavailable=false;
const { Liquid } = await import(process.env.LMNY_TEST_LIQUIDJS || 'liquidjs');
const liquid = new Liquid({root:repo+'/snippets',extname:'.liquid',globals:{collections:{'colored-natural-diamonds':{handle:'colored-natural-diamonds'}}}});
liquid.registerFilter('t', key=>cfg.copy[key.split('.').at(-1)] || key);
liquid.registerTag('form',{
 parse(token,tokens){this.templates=[];const stream=this.liquid.parser.parseStream(tokens).on('tag:endform',()=>stream.stop()).on('template',t=>this.templates.push(t));stream.start();},
 *render(ctx,emitter){emitter.write('<form id="RingDesignHelpForm" class="ring-design-help" method="post" action="/contact">');yield this.liquid.renderer.renderTemplates(this.templates,ctx,emitter);emitter.write('</form>');}
});
liquid.registerTag('doc',{parse(tag,remain){let token;while((token=remain.shift()))if(token.name==='enddoc')break;},render(){return '';}});
const filterSource = fs.readFileSync(repo+'/sections/ring-builder-flow.liquid','utf8').match(/<template data-diamond-filter-template>[\s\S]*?<\/template>/)[0];
const filterTemplate = await liquid.parseAndRender(filterSource,{request:{path:'/pages/ring-builder'},cart:{currency:{symbol:'$'}}});
const ideaSource=fs.readFileSync(repo+'/sections/ring-builder-flow.liquid','utf8').match(/\{%- form 'contact', id: 'RingDesignHelpForm'[\s\S]*?\{%- endform -%\}/)[0];
const ideaForm=await liquid.parseAndRender(ideaSource,{canonical_url:'https://lmny.test/pages/ring-builder'});
const html=`<meta charset="utf-8"><link rel="stylesheet" href="/assets/ring-builder-flow.css"><link rel="stylesheet" href="/assets/diamond-filter.css"><div id="lmny-ring-builder"><div class="intro"><h1>${cfg.copy.title}</h1><nav><span data-stage="1">1</span><span data-stage="2">2</span><span data-stage="3">3</span></nav></div><div class="status" data-flow-status role="status"></div><div class="layout solo"><div class="flow-body" data-flow-main><button data-action="start-diamond">${cfg.copy.start_diamond}</button><button data-action="start-setting">${cfg.copy.start_setting}</button></div><aside data-flow-summary hidden></aside>${ideaForm}<section class="ring-email" data-ring-email hidden><form id="RingEmailForm" method="post" action="/contact"><input type="hidden" name="contact[ring_link]" data-ring-email-field="link"><input type="hidden" name="contact[setting]" data-ring-email-field="setting"><input type="hidden" name="contact[diamond]" data-ring-email-field="diamond"><input type="hidden" name="contact[ring_size]" data-ring-email-field="size"><input type="hidden" name="contact[options]" data-ring-email-field="options"><input type="hidden" name="contact[ring_subtotal]" data-ring-email-field="subtotal"><input type="email" name="contact[email]" required><button type="submit">Send to Laura</button></form></section></div><div class="dock" data-flow-dock hidden></div><footer><button data-action="restart">${cfg.copy.start_again}</button></footer>${filterTemplate}<script type="application/json" data-flow-config>${JSON.stringify(cfg)}</script></div><script src="/assets/lmny-ga4.js"></script><script src="/assets/ring-checkout-guard.js"></script><script src="/assets/colored-diamond-filter.js" defer></script><script src="/assets/ring-builder-flow.js" defer></script>`;
async function newPage(){const p=await b.newPage({viewport:{width:1024,height:950}});p.setDefaultTimeout(5000);p.on('pageerror',e=>{throw e;});await p.route('**/*',async r=>{const u=new URL(r.request().url()),method=r.request().method();const json=o=>r.fulfill({contentType:'application/json',body:JSON.stringify(o)});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/lmny-ga4.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/lmny-ga4.js','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/colored-diamond-filter.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/colored-diamond-filter.js','utf8')});
 if(u.pathname.startsWith('/collections/colored-')){
  const natural=u.pathname.endsWith('colored-natural-diamonds'), page=Number(u.searchParams.get('page')||1);
  colorPages.push([natural,page]);
  const url='/products/'+(natural?naturalColor:labColor).handle;
  const stone={id:2,available:true,title:natural?naturalColor.title:labColor.title,url,shape:'Round',carat:1.5,price:350,clarity:'VS1',image:pixel,video:'https://media.example/video.mp4',certificate:'IGI-test',color:natural?'Fancy Yellow':'Fancy Pink',tags:natural?['colored-natural-feed','Yellow']:['colored-stone-feed','Pink']};
  const data={page,pages:2,stones:page===1?[{...stone,id:1,available:false}]:[stone]};
  return r.fulfill({contentType:'text/html',body:'<section data-colored-diamonds data-currency="USD" data-section="colors"><script type="application/json" data-colored-data>'+JSON.stringify(data)+'</script></section>'});
 }
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/ring-checkout-guard.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/ring-checkout-guard.js','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/ring-builder-flow.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/ring-builder-flow.js','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/diamond-filter.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync(repo+'/assets/diamond-filter.css','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/ring-builder-flow.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync(repo+'/assets/ring-builder-flow.css','utf8')});
 if(u.pathname==='/products/made-to-order-ring-setting.js')return json({handle:'made-to-order-ring-setting',variants:[madeToOrderVariant].filter(Boolean)});
 if(u.hostname==='lmny.test'&&u.pathname.startsWith('/products/')&&u.pathname.endsWith('.js')){const handle=u.pathname.slice(10,-3);const product=products.get(handle);return product?json(product):r.fulfill({status:404,contentType:'application/json',body:'{}'});}
 if(u.hostname==='lmny.test'&&u.pathname.startsWith('/products/')){const handle=u.pathname.split('/')[2];let product=structuredClone(products.get(handle));if(product && r.request().headers().accept?.includes('application/json'))return json({product:{id:1,title:product.title}});if(!product)return r.fulfill({status:404,contentType:'application/json',body:'{}'});if(productUnavailable&&product.setting)product.available=false;if(priceBump&&product.setting)product.variants.forEach(v=>v.price+=1000);return json(product);}
 if(u.hostname.endsWith('supabase.co')){if(transientFailures > 0 && !u.searchParams.has('stock_ref')){transientFailures--;return r.fulfill({status:500,contentType:'text/plain',body:'Inventory temporarily unavailable'});}if(failSearch)return r.fulfill({status:503,contentType:'application/json',body:'{}'});if(u.searchParams.has('stock_ref')){const ref=u.searchParams.get('stock_ref');const s=baseStones.find(s=>s.stock_ref===ref)||stoneRound;return json({stone:{...s,polish:'Excellent',symmetry:'Excellent',fluorescence:'None',measurements:'8 × 5 mm',table_pct:59,depth_pct:62}});}searches.push(Object.fromEntries(u.searchParams));const shape=u.searchParams.get('shape');const rows=shape==='Round'?[stoneRound]:shape==='Oval'?baseStones.filter(s=>diamonds.some(p=>p.handle==='lg-'+s.stock_ref)).slice(0,3):[];return json({stones:rows,total:rows.length,total_pages:rows.length?2:1});}
 if(u.pathname==='/contact'&&method==='POST'){contactPosts.push(new URLSearchParams(r.request().postData()));return r.fulfill({contentType:'text/html; charset=utf-8',body:'<p>sent</p>'});}
 if(u.pathname==='/cart.js')return json({items:cartItems});
 if(u.pathname==='/cart/add.js'&&method==='POST'){const payload=r.request().postDataJSON();posts.push(payload);const lines=payload.items.map((item,i)=>({...item,key:'line-'+posts.length+'-'+i,variant_id:item.id,handle:i===0?item.properties._lm_setting_handle:i>=2?item.properties._lm_band_handle:item.properties._lm_diamond_handle}));if(mode==='partial'){cartItems.push(lines[0]);return r.fulfill({status:422,contentType:'application/json',body:JSON.stringify({status:422,description:'Sold out'})});}cartItems.push(...lines);if(mode==='lost_response')return r.abort('failed');return json({items:lines});}
 if(u.pathname==='/cart/update.js'){const {updates}=r.request().postDataJSON();cartItems=cartItems.filter(i=>updates[i.key]!==0);return json({items:cartItems});}
 if(u.hostname==='lmny.test'&&u.pathname==='/cart')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>Native Shopify bag</h1><form class="cart-form"><div data-ring-group></div><div role="alert" data-ring-preflight tabindex="-1" hidden data-missing-diamond="This diamond is unavailable." data-replace="Choose a replacement diamond"></div><button type="button" data-ring-checkout name="checkout">Checkout</button></form><script src="/assets/ring-checkout-guard.js"></script>'});
 if(u.hostname==='lmny.test'&&/^\/assets\/lmny-inspiration-(oval|round|emerald|pear)\.webp$/.test(u.pathname))return r.fulfill({contentType:'image/webp',body:fs.readFileSync(repo+u.pathname)});
 if(u.hostname==='lmny.test')return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
 if(r.request().resourceType()==='image')return r.fulfill({contentType:'image/jpeg',body:Buffer.from((u.hostname==='images.test'?fixtureImages.diamond[0].image:fixtureImages.setting[0].image).split(',')[1],'base64')});return r.abort();});return p;}
const shot=async(p,name)=>{if(process.env.LMNY_FLOW_PREVIEW)await p.screenshot({path:process.env.LMNY_FLOW_PREVIEW+'/'+name+'.png',fullPage:true});};
const click=(p,a)=>p.locator('[data-action="'+a+'"]:visible').first().click();
// The shared site filter searches as soon as the diamond step opens.
async function findDiamonds(p) {
 await p.locator('.studio-row').first().waitFor({state:'attached'});
 if (await p.locator('[data-diamond-matches]').isHidden()) await p.locator('.lm-dfilter__apply').click();
 await p.locator('[data-results] .product').first().waitFor();
}
async function openDiamondStep(p) {
 const url = new URL(p.url());
 url.searchParams.set('step', 'diamond');
 await p.goto(url.href);
 await findDiamonds(p);
}
// Catalog settings are only restored in the existing cart editor.
async function openSettingEditor(p, shape = 'Oval', entry = 'setting', diamondHandle = '', settingHandle = '') {
 const setting = settings.find(product => settingHandle ? product.handle === settingHandle : product.shape === shape);
 const params = new URLSearchParams({ setting: setting.handle, edit_group: 'lmny-fixture', start: entry });
 if (diamondHandle) params.set('diamond', diamondHandle);
 await p.goto('https://lmny.test/pages/ring-builder?' + params);
 if (diamondHandle) await p.locator('[data-field="size"]').waitFor();
 else await findDiamonds(p);
}
async function choose(p, first = 'setting', shape = 'Oval') {
 if (first === 'diamond') {
  await openSettingEditor(p, shape, first, diamonds[0].handle);
 } else {
  await openSettingEditor(p, shape, first);
  await click(p, 'details-0');
  await click(p, 'select');
 }
 await p.locator('[data-field="size"]').waitFor();
}
// Exercise both public entry points through the current made-to-order checkout.
for (const { width, entry } of [{ width: 390, entry: 'diamond' }, { width: 1024, entry: 'setting' }]) {
  const p = await newPage();
  await p.setViewportSize({ width, height: 844 });
  await p.goto('https://lmny.test/pages/ring-builder');
  if (entry === 'setting') await click(p, 'start-setting');
  if (entry === 'setting') {
    await p.locator('[data-filter="shape"]').selectOption('Oval');
    const matching = p.getByRole('link', { name: 'Choose a matching diamond' }).first();
    const designLink = new URL(await matching.getAttribute('href'));
    assert.equal(designLink.searchParams.get('shape'), 'Oval');
    assert.ok(designLink.searchParams.get('design'));
    transientFailures = 1;
    await matching.click();
  } else {
    transientFailures = 1;
  }
  await findDiamonds(p);
  await click(p, 'quick-0');
  const choice = p.locator('[data-design-checkout]').first();
  const card = choice.locator('xpath=ancestor::article');
  const title = await card.locator('.setting-card-body > h3').textContent();
  const total = await card.locator('.setting-card-body > p strong').textContent();
  const reference = await choice.locator('form').getAttribute('data-buy-design');
  const price = Math.round(Number((await card.locator('.setting-card-body > .price').textContent()).replace(/[^0-9.]/g, '')) * 100);
  madeToOrderVariant = { id: 991001, price, sku: 'LMNY-BUILDER-' + reference.toUpperCase(), available: true };
  if (entry === 'diamond') await choice.locator('summary').click();
  else await p.locator('[data-design-checkout][open]').waitFor();
  const size = choice.locator('select[name="size"]');
  await p.waitForFunction(() => document.activeElement?.matches('[data-buy-design] select'));
  assert.match(await p.locator('[data-flow-summary]').textContent(), new RegExp(title));
  assert.equal(await p.locator('[data-flow-summary] .total').textContent(), total);
  assert.equal(await p.locator('[data-flow-dock] .total').textContent(), total);
  assert.equal(await p.locator('[data-flow-dock] [data-action="advance-design"]').textContent(), 'Choose your ring size');
  await size.selectOption('6.5');
  assert.equal(await p.locator('[data-flow-dock] [data-action="advance-design"]').textContent(), 'Continue to Shopify checkout');
  if (entry === 'setting') {
    await choice.locator('[data-band-product]').selectOption(band.handle);
    await choice.locator('[data-band-option="0"]').selectOption('6.25');
    await choice.locator('[data-band-option="1"]').selectOption('14K White Gold');
    await click(p, 'edit-band-1');
    await choice.locator('[data-band-product]').selectOption(mensBand.handle);
    await choice.locator('[data-band-option="0"]').selectOption('10');
    await choice.locator('[data-band-option="1"]').selectOption('18K');
    assert.equal(await size.inputValue(), '6.5');
    assert.equal(await p.locator('[data-band-summary]').count(), 2);
    assert.notEqual(await p.locator('[data-flow-summary] .total').textContent(), total);
  }
  await choice.getByRole('button', { name: 'Continue to Shopify checkout' }).click();
  await p.waitForURL('**/checkout');
  const payload = posts.at(-1).items;
  assert.deepEqual(payload.slice(0, 2).map(item => item.properties['Ring size']), ['6.5', '6.5']);
  assert.deepEqual(payload.slice(2).map(item => item.id), entry === 'setting' ? [80001, 81002] : []);
  assert.ok(payload.every(item => item.properties._lm_design_order === payload[0].properties._lm_design_order));
  assert.equal(payload[0].id, madeToOrderVariant.id);
  assert.equal(payload[0].properties.Design, title);
  assert.equal(payload[0].properties._lm_design_order, payload[1].properties._lm_design_order);
  cartItems = [];
  await p.close();
}
console.log('PASS mobile diamond-first and desktop setting-first checkout, current variants, required size, and matching cart lines.');

// Save the checkout flow shoppers reach from a public setting link.
{
 const page = await newPage();
 await page.setViewportSize({ width: 390, height: 844 });
 await page.emulateMedia({ reducedMotion: 'reduce' });
 await page.addInitScript(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async url => { window.copiedBuild = url; } }, configurable: true });
 });
 const url = new URL('https://lmny.test/pages/ring-builder?start=diamond&step=setting&shape=Oval&style=three-stone');
 url.searchParams.set('diamond', diamonds[0].handle);
 await page.goto(url.href);
 const choice = page.locator('[data-design-checkout]').first();
 await choice.locator('summary').click();
 await page.waitForFunction(() => document.activeElement?.matches('[data-buy-design] select'));
 const design = await choice.locator('form').getAttribute('data-buy-design');
 await choice.locator('select[name="size"]').selectOption('6.5');
 const save = choice.getByRole('button', { name: 'Save this build' });
 await save.click();
 await page.waitForFunction(() => window.copiedBuild);
 const link = await page.evaluate(() => window.copiedBuild);
 const reopened = await newPage();
 await reopened.goto(link);
 const restored = reopened.locator('[data-design-checkout][open] form');
 await restored.waitFor();
 assert.equal(await restored.getAttribute('data-buy-design'), design);
 assert.equal(await restored.locator('select[name="size"]').inputValue(), '6.5');
 assert.equal(new URL(reopened.url()).searchParams.get('diamond'), diamonds[0].handle);
 await page.goto('https://lmny.test/pages/ring-builder');
 const local = page.locator('[data-design-checkout][open] form');
 await local.waitFor();
 assert.equal(await local.getAttribute('data-buy-design'), design);
 assert.equal(await local.locator('select[name="size"]').inputValue(), '6.5');
 await reopened.evaluate(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('unavailable'); } }, configurable: true });
 });
 await restored.getByRole('button', { name: 'Save this build' }).click();
 const fallback = restored.getByRole('textbox', { name: 'Copy this link to reopen your build' });
 await fallback.waitFor();
 assert.equal(await fallback.inputValue(), link);
 await page.close();
 await reopened.close();
}
console.log('PASS public made-to-order builds resume from local storage or a copied link in a fresh browser context.');

// Required sizing and purchase stay ahead of optional bands on both layouts.
for (const width of [390, 1024]) {
 const p = await newPage(); await p.setViewportSize({width, height:844});
 await p.emulateMedia({reducedMotion:'reduce'}); await choose(p);
 const order = await p.evaluate(() => {
  const size = document.querySelector('[data-field="size"]');
  const purchase = document.querySelector('[data-review-purchase]');
  const bands = document.querySelector('.band-upsell');
  return !!(size.compareDocumentPosition(purchase) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(purchase.compareDocumentPosition(bands) & Node.DOCUMENT_POSITION_FOLLOWING);
 });
 assert.ok(order, 'size, purchase, then optional bands');
 const action = width < 769 ? 'dock-add' : 'review-add';
 assert.equal(await p.locator('[data-action="'+action+'"]').textContent(),cfg.copy.choose_size);
 const before = posts.length; await click(p,action);
 assert.equal(await p.locator('[data-field="size"]').evaluate(e=>e===document.activeElement),true);
 assert.equal(posts.length,before,'size prompt must not submit a cart');
 await p.locator('[data-field="size"]').selectOption('unsure');
 assert.equal(await p.locator('[data-action="'+action+'"]').textContent(),cfg.copy.add);
 assert.equal(await p.locator('[data-review-purchase] .total').textContent(),await p.locator('[data-flow-summary] .total').textContent());
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await shot(p,'guided-review-'+width);
 await click(p,action); await p.waitForURL('**/cart');
 assert.equal(posts.at(-1).items.length,2,'optional bands are not required');
 assert.equal(posts.at(-1).items[0].properties['Size check'],'Not sure — confirm with Laura');
 cartItems=[]; await p.close();
}
console.log('PASS sizing before bands, guided mobile/inline actions, unsure size and two-item cart.');
for(const first of ['diamond','setting']){const p=await newPage();await choose(p,first);assert.equal((await p.locator('[data-flow-summary]').textContent()).includes('&amp;'),false);assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('<Love & us>');await p.locator('[data-field="font"]').selectOption('script');await p.locator('[data-field="date"]').fill('2027-01-01');await openDiamondStep(p);await click(p,'details-1');await click(p,'select');assert.equal(await p.locator('[data-field="size"]').inputValue(),'6.5');assert.equal(await p.locator('[data-field="engraving"]').inputValue(),'<Love & us>');await p.reload();await p.locator('[data-field="size"]').waitFor();assert.equal(await p.locator('[data-field="size"]').inputValue(),'6.5');for(const width of [320,390,736,1024]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow '+width);}await click(p,'review-add');await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items.length,2);assert.equal(payload.items[0].properties.Engraving,'<Love & us>');assert.equal(payload.items[0].properties['Ring size'],'6.5');assert.equal(payload.items[0].properties['Requested date'],'2027-01-01');assert.equal(payload.items[0].properties._lm_ring_id,payload.items[1].properties._lm_ring_id);await p.close();cartItems=[];}
console.log('PASS both paths, filters, media, size, engraving, state restore, shape matching, payload, native cart redirect, responsive 320–1024.');
{const p=await newPage();await choose(p,'setting','Round');await p.locator('[data-field="size"]').selectOption('6.5');const metal=p.locator('[data-option="1"]');const values=await metal.locator('option').evaluateAll(o=>o.map(x=>x.value).filter(Boolean));assert.equal(values.length,2);assert.equal(await metal.inputValue(),'','a metal with more than one choice is not preselected');await metal.selectOption(values[1]);assert.equal(await metal.evaluate(el=>el.classList.contains('is-set')),true);await click(p,'review-add');await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items[0].properties.Metal,values[1]);await p.close();cartItems=[];}
console.log('PASS live Metal and Size variant combination.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');priceBump=true;const before=posts.length;await click(p,'review-add');await p.getByRole('alert').filter({hasText:'price has changed'}).waitFor();assert.equal(posts.length,before);await click(p,'review-add');await p.waitForURL('**/cart');priceBump=false;cartItems=[];await p.close();}
console.log('PASS changed price requires explicit confirmation before cart mutation.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('unsure');productUnavailable=true;const before=posts.length;await click(p,'review-add');await p.getByRole('alert').filter({hasText:'no longer available'}).waitFor();assert.equal(posts.length,before);productUnavailable=false;await p.close();}
for(const failure of ['partial','lost_response']){const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('unsure');cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];mode=failure;await click(p,'review-add');if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);assert.equal(await p.locator('[data-action="add"]').isDisabled(),false);}else{await p.waitForURL('**/cart');assert.equal(cartItems.length,3);assert.equal(posts.at(-1).items[0].properties['Size check'],'Not sure — confirm with Laura');}mode='normal';cartItems=[];await p.close();}
console.log('PASS availability guard, unsure sizing, partial rollback preserving unrelated cart lines, lost-response idempotence.');
{
 const p=await newPage();await p.setViewportSize({width:390,height:844});
 await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 await p.locator('[data-field="engraving"]').fill('Keep this');
 await click(p,'review-add');await p.waitForURL('**/cart');
 const group=cartItems[0].properties._lm_ring_id;
 for (const line of cartItems) {
  if (line.handle===line.properties._lm_diamond_handle) line.handle='lg-archived-fixture';
  line.properties._lm_diamond_handle='lg-archived-fixture';
 }
 await p.reload();await p.getByRole('button',{name:'Checkout',exact:true}).click();
 const recovery=p.getByRole('link',{name:'Choose a replacement diamond'});
 await recovery.waitFor();assert.equal(new URL(p.url()).pathname,'/cart');
 assert.ok(cartItems.every(line=>line.properties._lm_ring_id===group));
 await recovery.click();await findDiamonds(p);
 await click(p,'details-0');await click(p,'select');
 assert.equal(await p.locator('[data-field="size"]').inputValue(),'6.5');
 assert.equal(await p.locator('[data-field="engraving"]').inputValue(),'Keep this');
 await click(p,'review-add');await p.waitForURL('**/cart');
 assert.equal(cartItems.length,2);
 assert.ok(cartItems.every(line=>line.properties._lm_ring_id!==group));
 assert.ok(cartItems.every(line=>line.properties._lm_diamond_handle!=='lg-archived-fixture'));
 await p.getByRole('button',{name:'Checkout',exact:true}).click();await p.waitForURL('**/checkout');
 await p.close();cartItems=[];
}
console.log('PASS mobile stale diamond is blocked at checkout and replaced without losing ring size or engraving.');

{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await p.locator('[data-scale="color"] [data-grade="D"]').click();await p.locator('[data-scale="color"] [data-grade="E"]').click();await p.locator('[data-scale="clarity"] [data-grade="VS1"]').click();await p.locator('[data-filter="min_carat"]').fill('2');await p.locator('[data-filter="max_carat"]').fill('3');await p.locator('[data-search-form]').evaluate(f=>f.requestSubmit());await p.waitForTimeout(50);assert.equal(searches.at(-1).colors,'E,D');assert.equal(searches.at(-1).clarities,'VS1');assert.equal(searches.at(-1).min_carat,'2');await click(p,'next');await p.waitForTimeout(50);assert.equal(searches.at(-1).page,'2');failSearch=true;await click(p,'previous');await p.getByText(cfg.copy.cached_inventory,{exact:false}).waitFor();failSearch=false;await click(p,'retry');await click(p,'details-0');await p.getByText('Symmetry',{exact:true}).waitFor({state:'attached'});assert.ok(await p.locator('a').filter({hasText:'View certificate'}).getAttribute('href'));await click(p,'video-0');assert.equal(await p.locator('video').count(),1);await p.close();}
console.log('PASS full API filters, pagination, search recovery, detailed specs/certificate/video.');
{
 const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('Original');await click(p,'review-add');await p.waitForURL('**/cart');const group=posts.at(-1).items[0].properties._lm_ring_id;const sh=posts.at(-1).items[0].properties._lm_setting_handle;const dh=posts.at(-1).items[0].properties._lm_diamond_handle;await p.close();
 const edit=await newPage();await edit.goto('https://lmny.test/pages/ring-builder?setting='+sh+'&diamond='+dh+'&edit_group='+group);await edit.locator('[data-field="size"]').waitFor();assert.equal(await edit.locator('[data-field="engraving"]').inputValue(),'Original');await edit.locator('[data-field="engraving"]').fill('Edited');await click(edit,'review-add');await edit.waitForURL('**/cart');assert.equal(cartItems.length,2);assert.equal(cartItems[0].properties.Engraving,'Edited');assert.notEqual(cartItems[0].properties._lm_ring_id,group);await edit.close();cartItems=[];
}
console.log('PASS editing an existing cart ring restores properties and replaces the old pair without duplicate lines.');


console.log('PASS editing an existing cart ring restores properties and replaces the old pair without duplicate lines.');

{const p=await newPage();await openSettingEditor(p);
const shapeCount=await p.locator('.lm-shape').count();assert.ok(shapeCount>10);assert.equal(await p.locator('.lm-shape',{hasText:'Ashoka'}).count(),1);assert.equal(await p.locator('.lm-shape input:disabled').count(),shapeCount);assert.equal(await p.locator('.lm-shape input:checked').inputValue(),'Oval');
for(const width of [320,390,736,1024,1440]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'filter overflow '+width);}
await p.locator('[data-origin="natural"]').click();assert.equal(await p.locator('[data-filter="max_price"]').getAttribute('max'),'250000');await p.locator('[data-origin="lab"]').click();
await p.locator('[data-filter="min_carat"]').fill('1.25');assert.equal(await p.locator('[data-filter="min_carat"]').inputValue(),'1.25');await p.locator('[data-scale="cut"] [data-grade="Excellent"]').click();await p.locator('[data-scale="cut"] [data-grade="Ideal"]').click();await p.locator('.lm-dfilter__apply').click();await p.waitForTimeout(50);assert.equal(searches.at(-1).cuts,'Excellent,Ideal');
await click(p,'reset');await p.waitForTimeout(50);assert.equal(await p.locator('[data-scale] input:checked').count(),0);assert.equal(await p.locator('.lm-shape input:checked').inputValue(),'Oval');assert.ok((await p.locator('.studio-search').textContent()).includes(settings[0].title));await p.close();}
console.log('PASS original shared filter controls, multiple grades, origin ranges, locked setting, reset and responsive filter layout.');

for (const failure of ['normal','partial','lost_response']) {
 const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 const oldTotal=await p.locator('[data-flow-summary] .total').textContent();
 assert.equal(await p.locator('.band-card').count(),3);
 assert.equal(await p.locator('.band-card[aria-pressed="true"]').count(),0,'bands are opt-in');
 assert.equal(await p.locator('[data-band-product]').inputValue(),'');
 await p.locator('[data-action="choose-band"][data-band-handle="'+band.handle+'"]').click();await p.locator('[data-band-option="0"]').waitFor();
 assert.equal(await p.locator('[data-action="choose-band"][data-band-handle="'+band.handle+'"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('7');await p.locator('[data-band-option="1"]').selectOption('14K White Gold');
 assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 assert.notEqual(await p.locator('[data-flow-summary] .total').textContent(),oldTotal);
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'6.25');
 for(const width of [320,390,1024]) {await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width===390&&failure==='normal'&&process.env.LMNY_BAND_MOBILE){await p.locator('.band-upsell').scrollIntoViewIfNeeded();await p.screenshot({path:process.env.LMNY_BAND_MOBILE});}}
 if(failure==='normal' && process.env.LMNY_BAND_PREVIEW) await p.screenshot({path:process.env.LMNY_BAND_PREVIEW,fullPage:true});
 mode=failure;cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];await click(p,'review-add');
 if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);}
 else {await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items.length,3);assert.equal(payload.items[2].id,80002);assert.equal(cartItems.length,4);
  if(failure==='normal') {const props=payload.items[0].properties;mode='normal';await p.goto('https://lmny.test/pages/ring-builder?setting='+props._lm_setting_handle+'&diamond='+props._lm_diamond_handle+'&edit_group='+props._lm_ring_id);await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-option="1"]').inputValue(),'18K White Gold');await click(p,'remove-band');await click(p,'review-add');await p.waitForURL('**/cart');assert.equal(cartItems.length,3);assert.equal(posts.at(-1).items.length,2);}
 }
 mode='normal';cartItems=[];await p.close();
}
console.log('PASS optional band variants, subtotal, responsive layout, checkout, rollback, lost response and cart editing.');
{const p=await newPage();await p.emulateMedia({reducedMotion:'reduce'});await p.setViewportSize({width:390,height:844});await p.goto('https://lmny.test/pages/ring-builder');
 assert.equal(await p.locator('[data-flow-dock]').isHidden(),true);
 await p.locator('.lm-dfilter__apply').waitFor();
 assert.equal(await p.locator('.lm-dfilter__origin-btn',{hasText:'Colored'}).count(),2);
 assert.match(await p.locator('.lm-dfilter__shapes > .lm-shape',{hasText:'Oval'}).first().locator('.lm-shape__fit').textContent(),/^[1-9]\d* settings?$/);
 assert.equal(await p.locator('.more-shapes .lm-shape',{hasText:'Ashoka'}).count(),1);assert.equal(await p.locator('.more-shapes .lm-shape__fit').count(),0);
 assert.equal(await p.locator('[data-flow-dock]').isHidden(),true);await shot(p,'mobile-catalog');
 await findDiamonds(p);
 assert.equal(await p.locator('.studio-refine').isVisible(), true);
 assert.equal(await p.locator('.studio-image').isVisible(), true);
 assert.match(await p.locator('.studio-image').getAttribute('src'), /diamond\.jpg/);
 assert.equal(await p.locator('.studio-media-bar small').textContent(), 'Diamond only');
 await click(p,'studio-ring');
 assert.match(await p.locator('.studio-image').getAttribute('src'), /lmny-inspiration-oval\.webp/);
 assert.equal(await p.locator('.studio-media-bar small').textContent(), 'Setting inspiration');
 assert.equal(await p.locator('.studio-media-bar strong').textContent(), 'Oval solitaire');
 assert.equal(await p.locator('[data-studio-buy] .quiet').textContent(), 'Diamond only');
 assert.ok(await p.locator('.studio-row').evaluateAll(cards => cards.every(card => card.scrollWidth <= card.clientWidth + 1)));
 await click(p,'studio-diamond');
 assert.match(await p.locator('.studio-image').getAttribute('src'), /diamond\.jpg/);
 await click(p,'studio-ring');
 assert.match(await p.locator('.studio-image').getAttribute('src'), /lmny-inspiration-oval\.webp/);
 await click(p,'studio-refine');await p.locator('#DiamondFilterForm').waitFor();await findDiamonds(p);
 await p.locator('[data-action="details-2"]').scrollIntoViewIfNeeded();await p.evaluate(()=>scrollBy(0,600));
 await click(p,'details-2');await p.locator('.detail').waitFor();
 const top=await p.locator('.layout').evaluate(e=>e.getBoundingClientRect().top);assert.ok(top>=0&&top<200,'detail opens at its top, got '+top);
 assert.equal(await p.evaluate(()=>document.activeElement.tagName),'H2');await shot(p,'mobile-detail');
 await click(p,'catalog');await p.locator('[data-results] .product').first().waitFor();await p.waitForTimeout(50);
 const card=await p.locator('[data-action="details-2"]').evaluate(e=>{const r=e.closest('.product').getBoundingClientRect();return r.bottom>0&&r.top<innerHeight;});assert.ok(card,'back to results returns to the opened stone');
 await click(p,'details-0');await click(p,'select');
 const settingChoice=p.locator('[data-design-checkout]').first();
 await settingChoice.locator('summary').click();
 const size=settingChoice.locator('select[name="size"]');
 await size.waitFor();
 assert.equal(await size.inputValue(),'');
 await p.waitForFunction(()=>document.activeElement?.matches('[data-buy-design] select'));
 await shot(p,'mobile-review');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await p.close();
}
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-setting');
 await p.locator('[data-filter="shape"]').selectOption('Oval');
 assert.match(await p.locator('[data-count]').textContent(),/^[1-9]\d* settings?$/);
 await p.close();}
console.log('PASS colored tabs, setting counts on shapes, rare shapes folded, singular counts, scroll and focus on screen change, return to opened card, mobile dock, hidden empty inscription.');
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await p.locator('[data-results] .product').first().waitFor();
 assert.ok((await p.locator('[data-results] .product').first().textContent()).includes('8.3 × 5.6 mm face-up'));assert.equal(await p.locator('[data-more-filters]').isVisible(),true);
 const n=searches.length;await p.locator('[data-scale="clarity"] [data-grade="VS2"]').click();await p.waitForTimeout(450);assert.equal(searches.length,n+1,'filters search without a submit');assert.equal(searches.at(-1).clarities,'VS2');
 assert.equal(await p.locator('[data-scale="clarity"] input:checked').inputValue(),'VS2');
 assert.equal(await p.locator('.carat-chips, .chip').count(),0,'no bubbles above the carat range');
 await p.locator('[data-filter="min_carat"]').fill('3');await p.locator('[data-filter="max_carat"]').fill('2');await p.waitForTimeout(900);assert.notEqual(searches.at(-1).min_carat,'3','an inverted range never searches');
 await p.locator('[data-filter="max_carat"]').fill('');await p.locator('[data-filter="min_carat"]').fill('');await p.waitForTimeout(900);
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond&step=diamond&shape=Round&style=three-stone');
 await p.locator('[data-results] .product').first().waitFor();await shot(p,'diamond-filter');
 await p.locator('[data-results] .product').first().waitFor();
 assert.equal(searches.at(-1).shape,'Round');
 assert.equal(new URL(p.url()).searchParams.get('style'),'three-stone');
 await p.locator('[data-results] .product').first().waitFor();assert.ok((await p.locator('[data-results] .product').first().textContent()).includes('6.5 mm across'));await click(p,'details-0');await p.locator('.detail').waitFor();
 assert.ok(await p.locator('.detail [data-action="select"]').evaluate(b=>!!(b.compareDocumentPosition(document.querySelector('.detail .facts'))&Node.DOCUMENT_POSITION_FOLLOWING)),'select sits above the facts');
 assert.equal(await p.locator('.detail-help a').count(),2);assert.equal(await p.locator('[data-action^="video-"]').count(),1);
 await click(p,'catalog');await p.locator('[data-results] .product').first().waitFor();await click(p,'quick-0');await p.locator('[data-count]').filter({hasText:'settings'}).waitFor({state:'attached'});
 assert.ok((await p.locator('[data-flow-summary]').textContent()).includes('Round lab-grown diamond'));
 const metal=p.locator('[data-filter="metal"]');
 assert.ok((await metal.locator('option').allTextContents()).includes('White gold'));
 await metal.selectOption('white');
 const cardMetals=await p.locator('.setting-card .setting-metal').allTextContents();
 assert.ok(cardMetals.length>0 && cardMetals.every(label=>/white gold/i.test(label)));
 await p.locator('[data-design-checkout]').first().locator('summary').click();
 await p.locator('[data-design-checkout][open] select[name="size"]').waitFor();
 await p.close();}
console.log('PASS live filters on the shared site filter, style kept in the link, no carat or grade bubbles, face-up dimensions, diamond details, design metal filter, and setting size control.');
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder?start=setting');await p.locator('[data-filter="shape"]').waitFor();assert.match(await p.locator('[data-count]').textContent(),/^[1-9]\d* settings?$/);
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond&shape=Round');await findDiamonds(p);assert.equal(searches.at(-1).shape,'Round');await p.close();}
{const p=await newPage();await p.addInitScript(()=>{navigator.share=d=>{window.__shared=d;return Promise.resolve();};});
 await openSettingEditor(p,'Round','setting','lg-round-test','round-white-setting');await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.locator('[data-scale-view] svg .stone *').count(),1);assert.ok((await p.locator('[data-scale-view] figcaption').textContent()).includes('Example on a size 6 finger (16.5 mm across) until you choose a size'));
 await p.locator('[data-field="size"]').selectOption('7');assert.ok((await p.locator('[data-scale-view] figcaption').textContent()).includes('size 7 finger (17.3 mm across)'));assert.equal(await p.locator('[data-scale-view]').count(),1);await shot(p,'review-scale');
 await click(p,'review-video');assert.equal(await p.locator('[data-review-media="setting"] video').getAttribute('src'),'https://media.example/setting.mp4');
 await click(p,'share');await p.waitForFunction(()=>window.__shared);const shared=new URL(await p.evaluate(()=>window.__shared.url));assert.equal(shared.pathname,'/pages/ring-builder');assert.equal(shared.searchParams.get('setting'),'round-white-setting');assert.equal(shared.searchParams.get('diamond'),'lg-round-test');assert.equal(shared.searchParams.has('edit_group'),false);
 const again=p;await again.goto('https://lmny.test/pages/ring-builder');await again.locator('[data-field="size"]').waitFor();assert.equal(await again.locator('[data-field="size"]').inputValue(),'7','a later visit picks up the saved ring');
 await again.evaluate(()=>{const v=JSON.parse(localStorage.getItem('lmRingFlowV1'));v.saved=Date.now()-31*864e5;localStorage.setItem('lmRingFlowV1',JSON.stringify(v));});await again.goto('https://lmny.test/pages/ring-builder');await again.waitForTimeout(200);assert.equal(await again.locator('[data-field="size"]').count(),0,'a ring saved over 30 days ago is not restored');
 await p.close();}
{const p=await newPage();await choose(p);await p.goto('https://lmny.test/pages/ring-builder?setting=round-setting');await findDiamonds(p);
 assert.equal(await p.locator('[role="alert"]').count(),0,'a link never pulls in a saved piece');assert.equal(await p.locator('[data-flow-summary]').isHidden(),true);assert.equal(searches.at(-1).shape,'Oval','a retired setting in the URL cannot override the active catalog');
 await p.goto('https://lmny.test/pages/ring-builder?start=setting');await p.locator('[data-filter="shape"]').waitFor();assert.equal(await p.locator('[data-flow-summary]').isHidden(),true);await p.close();}
{const p=await newPage();await choose(p);assert.equal(await p.locator('[data-ring-email]').isVisible(),true);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('Yes');
 await openDiamondStep(p);assert.equal(await p.locator('[data-ring-email]').isHidden(),true);await click(p,'details-0');await click(p,'select');await p.locator('[data-field="size"]').waitFor();
 const emailForm = p.locator('#RingEmailForm');
 await emailForm.locator('[name="contact[email]"]').fill('shopper@example.com');await emailForm.getByRole('button',{name:'Send to Laura'}).click();await p.waitForURL('**/contact');
 const sent=contactPosts.at(-1);assert.ok(sent.get('contact[ring_link]').includes('setting=oval-setting'));assert.ok(sent.get('contact[ring_link]').includes('diamond=lg-'));assert.equal(sent.get('contact[ring_size]'),'6.5');assert.ok(sent.get('contact[options]').includes('Engraving (optional): Yes'));assert.equal(sent.get('contact[ring_subtotal]'),'$2,300.00');assert.equal(sent.get('contact[setting]'),'Oval setting');await p.close();}
console.log('PASS email-this-ring form, start links, to-scale outline that follows ring size, setting video, share link, 30-day save and expiry, links load only what they name.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 await click(p,'band-category-mens');assert.equal(await p.locator('.band-card').count(),1);assert.ok((await p.locator('.band-card').textContent()).includes(mensBand.title));
 await p.locator('[data-action="choose-band"]').click();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'','men’s band requires its own size');
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
 await click(p,'band-category-diamond');assert.equal(await p.locator('.band-card').count(),3);assert.ok((await p.locator('[data-flow-summary]').textContent()).includes(mensBand.title),'browsing another category keeps the selection');
 await click(p,'band-category-mens');assert.equal(await p.locator('[data-action="band-category-mens"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');await click(p,'review-add');await p.waitForURL('**/cart');assert.equal(posts.at(-1).items[2].id,81002);await p.close();cartItems=[];}
console.log('PASS men’s bands category, separate size and material, switching categories, restore and correct cart variant.');
// A pair must remain independent through filtering, restore, validation and cart edits.
async function choosePair(p) {
 await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 await click(p,'edit-band-0');
 await p.locator('[data-band-product]').selectOption(band.handle);await p.locator('[data-band-option="0"]').waitFor();
 await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 await click(p,'edit-band-1');await click(p,'band-category-mens');await p.locator('[data-band-product]').selectOption(mensBand.handle);await p.locator('[data-band-option="0"]').waitFor();
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'');assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
}
// The optional upsell follows personalization and stays reversible on both layouts.
for (const width of [1440, 390]) {
 const p=await newPage();await p.setViewportSize({width,height:900});await choose(p);
 assert.equal((await p.locator('.band-slots button').first().locator('strong, span').allTextContents()).join('\n'),'For this ring\nChoose a band (optional)');
 assert.ok(await p.evaluate(()=>document.querySelector('.band-upsell').getBoundingClientRect().top > document.querySelector('[data-review-purchase]').getBoundingClientRect().top));
 await shot(p,'wedding-bands-'+width);
 await p.locator('[data-action="finish-bands"]').first().click();
 assert.equal(await p.locator('[data-band-product]').count(),0);
 assert.equal(await p.locator('[data-field="size"]').evaluate(el=>el===document.activeElement),true);
 assert.equal(await p.locator('[data-band-summary]').count(),0);
 await click(p,'reopen-bands');await click(p,'edit-band-1');
 assert.equal(await p.locator('[data-action="band-category-mens"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('.band-card').count(),1);
 await p.locator('[data-action="choose-band"]').click();await p.locator('[data-band-option="0"]').waitFor();
 await click(p,'finish-bands');assert.equal(await p.locator('[data-band-option="0"]').isVisible(),true);
 assert.match(await p.getByRole('alert').textContent(),/Choose an available size/);
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
 await click(p,'finish-bands');assert.equal(await p.locator('[data-band-product]').count(),0);
 assert.equal(await p.locator('[data-band-summary="1"]').count(),1);
 await p.locator('[data-field="size"]').selectOption('6.5');
 await shot(p,'wedding-bands-continued-'+width);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await click(p,'edit-band-1');assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');
 await click(p,'remove-band');await p.locator('[data-action="finish-bands"]').first().click();
 assert.equal(await p.locator('[data-band-summary]').count(),0);await click(p,'restart');await p.getByRole('button',{name:cfg.copy.start_setting}).waitFor();await p.close();
}
console.log('PASS desktop/mobile optional upsell placement, skip, partner defaults, required band options, continue, retained selection, reopen and removal.');
for(const failure of ['normal','partial','lost_response']) {
 const p=await newPage();await choosePair(p);
 assert.equal(await p.locator('[data-band-summary]').count(),2);
 assert.match(await p.locator('[data-band-summary="0"]').textContent(),/Size: 6.25.*Metal: 18K White Gold/s);
 assert.match(await p.locator('[data-band-summary="1"]').textContent(),/Ring size: 10.*Jewelry material: 18K/s);
 const expectedTotal=Number(products.get(new URL(p.url()).searchParams.get('setting')).variants.find(v=>v.available).price)+diamonds[0].variants[0].price+115000+190000;
 assert.ok((await p.locator('[data-flow-summary] .total').textContent()).includes((expectedTotal/100).toLocaleString('en-US',{minimumFractionDigits:2})));
 await p.locator('[data-band-filter="style"]').selectOption('satin');assert.equal(await p.locator('.band-card').count(),1);
 await click(p,'band-category-diamond');await p.locator('[data-band-filter="metal"]').selectOption('rose');assert.equal(await p.locator('.band-card').count(),1);assert.match(await p.locator('.band-card').textContent(),/Rose Gold/);
 for(const width of [320,390,1024]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 assert.equal(await p.locator('[data-band-summary]').count(),2);assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');
 cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];mode=failure;await click(p,'review-add');
 if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);}
 else {await p.waitForURL('**/cart');assert.equal(cartItems.length,5);const payload=posts.at(-1);assert.deepEqual(payload.items.slice(2).map(i=>[i.id,i.properties._lm_band_slot]),[[80002,'0'],[81002,'1']]);
  if(failure==='normal'){const props=payload.items[0].properties;await p.goto('https://lmny.test/pages/ring-builder?setting='+props._lm_setting_handle+'&diamond='+props._lm_diamond_handle+'&edit_group='+props._lm_ring_id);await p.locator('[data-band-summary="1"]').waitFor();await click(p,'remove-band-0');assert.equal(await p.locator('[data-band-summary="1"]').count(),1);await click(p,'review-add');await p.waitForURL('**/cart');assert.equal(cartItems.length,4);assert.equal(posts.at(-1).items[2].id,81002);}
 }
 mode='normal';cartItems=[];await p.close();
}
console.log('PASS two independent bands, summary options, total, photo filters, mobile overflow, four-line cart, partial rollback, lost response and removing first band from edited cart.');
{
 const p=await newPage();await choosePair(p);const postCount=posts.length;
 products.get(mensBand.handle).variants[1].available=false;await click(p,'review-add');await p.getByRole('alert').waitFor();assert.equal(posts.length,postCount);products.get(mensBand.handle).variants[1].available=true;
 await choosePair(p);products.get(mensBand.handle).variants[1].price+=1000;await click(p,'review-add');await p.getByRole('alert').waitFor();assert.equal(posts.length,postCount);products.get(mensBand.handle).variants[1].price-=1000;
 await click(p,'remove-band-1');assert.equal(await p.locator('[data-band-summary="0"]').count(),1);
 // Identical variants are distinguished by slot rather than merged into quantity two.
 await click(p,'edit-band-1');await p.locator('[data-band-product]').selectOption(band.handle);await p.locator('[data-band-option="0"]').waitFor();await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 await click(p,'review-add');await p.waitForURL('**/cart');assert.equal(cartItems.length,4);assert.deepEqual(posts.at(-1).items.slice(2).map(i=>i.id),[80002,80002]);assert.notDeepEqual(posts.at(-1).items[2].properties,posts.at(-1).items[3].properties);await p.close();cartItems=[];
}
console.log('PASS second-band availability and price guards, independent removal and identical variants in distinct slots.');

// Render the actual cart validation block, including the optional-band count.
{
 const source=fs.readFileSync(repo+'/templates/cart.liquid','utf8');
 const block=source.slice(source.indexOf('{%- assign group_total = 0 -%}'),source.indexOf('<div class="cart-ring-group"'))+'{{ incomplete_ring }}';
 const settingLine={quantity:1,properties:{_lm_ring_id:'test'},product:{handle:'setting',tags:['ring-setting'],type:'Rings'}};
 const diamondLine={quantity:1,properties:{_lm_ring_id:'test'},product:{handle:'diamond',tags:[],type:'Lab-Grown Diamond'}};
 const bandLine={quantity:1,properties:{_lm_ring_id:'test',_lm_band_handle:'band'},product:{handle:'band',tags:[],type:'Wedding Band'}};
 for(const count of [0,1,2]) assert.equal((await liquid.parseAndRender(block,{ring_group:'test',incomplete_ring:false,cart:{items:[settingLine,diamondLine,...Array(count).fill(bandLine)]}})).trim(),'false');
 for(const items of [[settingLine,bandLine],[settingLine,diamondLine,bandLine,bandLine,bandLine],[settingLine,diamondLine,{...bandLine,quantity:2}]]) assert.equal((await liquid.parseAndRender(block,{ring_group:'test',incomplete_ring:false,cart:{items}})).trim(),'true');
}
console.log('PASS actual Liquid cart permits ring plus zero/one/two bands and blocks incomplete or invalid groups.');

{
 const sender=await newPage();await sender.addInitScript(()=>{navigator.share=d=>{window.__shared=d;return Promise.resolve();};});await choosePair(sender);
 await sender.locator('[data-field="engraving"]').fill('A & B ♥ <3');await sender.locator('[data-field="font"]').selectOption('script');await sender.locator('[data-field="date"]').fill('2027-06-15');
 await click(sender,'share');await sender.waitForFunction(()=>window.__shared);const url=await sender.evaluate(()=>window.__shared.url);const parsed=new URL(url),payload=JSON.parse(decodeURIComponent(parsed.hash.slice(7)));
 assert.equal(parsed.searchParams.get('step'),'review');assert.equal(payload.bands.length,2);assert.equal(payload.engraving,'A & B ♥ <3');assert.equal(payload.group,undefined);assert.equal(payload.editGroup,undefined);assert.equal(payload.price,undefined);
 // Public links may restore the stone, while retired settings remain confined to cart edits.
 const recipient=await newPage();
 await recipient.goto(url);
 await recipient.waitForFunction(()=>!location.hash);
 await recipient.locator('[data-design-checkout]').first().waitFor();
 assert.equal(await recipient.locator('[data-field="engraving"]').count(),0);
 assert.ok(!(await recipient.locator('[data-flow-summary]').textContent()).includes(settings[0].title));
 assert.equal(new URL(recipient.url()).searchParams.has('edit_group'),false);
 for(const value of ['%not-json',encodeURIComponent(JSON.stringify({...payload,v:99})),encodeURIComponent(JSON.stringify({...payload,options:['x'.repeat(101)]}))]){
  const invalid=new URL(url);
  invalid.hash='build='+value;
  await recipient.goto(invalid.href);
  await recipient.waitForFunction(()=>!location.hash);
  await recipient.getByRole('alert').waitFor();
  assert.equal(await recipient.locator('[data-band-summary]').count(),0);
 }
 // Copy-link fallback carries the same full snapshot.
 await sender.evaluate(()=>{Object.defineProperty(navigator,'share',{value:undefined,configurable:true});Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.__copied=text;return Promise.resolve();}},configurable:true});});await click(sender,'share');await sender.waitForFunction(()=>window.__copied);assert.deepEqual(JSON.parse(decodeURIComponent(new URL(await sender.evaluate(()=>window.__copied)).hash.slice(7))),payload);
 await sender.close();await recipient.close();
}
console.log('PASS share payload, isolated public links, retired setting protection, malformed links and clipboard fallback.');

for (const allowed of [false,true]) {
 const p=await newPage();
 await p.addInitScript(allowed=>{window.__events=[];window.gtag=(command,name,data,callback)=>{if(command==='get')callback('fixture-client');else if(command==='event'){window.__events.push({event:name,data});data.event_callback?.();}};window.Shopify={customerPrivacy:{analyticsProcessingAllowed:()=>allowed},analytics:{publish:(event,data)=>window.__events.push({event,data})}};navigator.share=()=>Promise.resolve();},allowed);
 await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('PRIVATE INSCRIPTION');await click(p,'share');
 const events=await p.evaluate(()=>window.__events);
 if(!allowed) assert.deepEqual(events,[]);
 else {assert.ok(events.some(e=>e.event==='lmny_build_shared'));assert.ok(events.some(e=>e.event==='lmny_diamond_selected'));assert.equal(JSON.stringify(events).includes('PRIVATE INSCRIPTION'),false);assert.ok(events.every(e=>!('url' in e.data)&&!('engraving' in e.data)));}
 const consult=p.locator('[data-review-purchase]').getByRole('link',{name:cfg.copy.compare_with_laura,exact:true});
 const destination=new URL(await consult.getAttribute('href'),'https://lmny.test');
 assert.equal(destination.pathname,'/pages/private-clients');
 assert.equal(destination.searchParams.get('interest'),'ring');
 assert.match(destination.hash,/^#ring=/);
 await p.close();
}
console.log('PASS consent-aware funnel events omit private personalization; Make it yours opens the private consultation page.');

for (const mode of ['delayed-allow', 'deny-then-allow', 'loader-error']) {
 const p=await newPage();
 await p.addInitScript(mode=>{
   window.__events=[];window.gtag=(command,name,data,callback)=>{if(command==='get')callback('fixture-client');else if(command==='event'){window.__events.push({event:name,data});data.event_callback?.();}};window.__allowed=mode==='delayed-allow';window.__loads=0;
   window.Shopify={analytics:{publish:(event,data)=>{window.__events.push({event,data});return Promise.resolve(true);}},loadFeatures:(features,done)=>{
     window.__loads++;window.__features=features;
     window.__finishPrivacy=()=>{if(mode!=='loader-error')window.Shopify.customerPrivacy={analyticsProcessingAllowed:()=>window.__allowed};done(mode==='loader-error'?new Error('failed'):null);};
   }};
   // Existing storefront destination is ready; only the privacy API is delayed.
 },mode);
 await p.goto('https://lmny.test/pages/ring-builder');
 await p.waitForFunction(()=>window.__finishPrivacy);
 assert.deepEqual(await p.evaluate(()=>window.__events),[]);
 await p.evaluate(()=>window.__finishPrivacy());
 if(mode==='delayed-allow')await p.waitForFunction(()=>window.__events.length===1);
 else assert.deepEqual(await p.evaluate(()=>window.__events),[]);
 if(mode==='deny-then-allow') {
   await findDiamonds(p);await click(p,'quick-0');
   await p.locator('[data-design-checkout]').first().waitFor();
   assert.deepEqual(await p.evaluate(()=>window.__events),[]);
   await p.evaluate(()=>{window.__allowed=true;document.dispatchEvent(new CustomEvent('visitorConsentCollected'));document.dispatchEvent(new CustomEvent('visitorConsentCollected'));});
   await p.waitForFunction(()=>window.__events.length===1);
   assert.equal((await p.evaluate(()=>window.__events))[0].event,'lmny_builder_opened');
   await p.locator('[data-design-checkout] summary').first().click();await p.waitForFunction(()=>window.__events.some(e=>e.event==='lmny_setting_selected'));
   await p.evaluate(()=>{window.__allowed=false;document.dispatchEvent(new CustomEvent('visitorConsentCollected'));});
   const count=await p.evaluate(()=>window.__events.length);await p.locator('[data-design-checkout][open] summary').first().click();await p.locator('[data-design-checkout] summary').nth(1).click();
   assert.equal(await p.evaluate(()=>window.__events.length),count);
 }
 assert.equal(await p.evaluate(()=>window.__loads),1);
 assert.deepEqual(await p.evaluate(()=>window.__features),[{name:'consent-tracking-api',version:'0.2'}]);
 await p.close();
}
console.log('PASS delayed privacy API, later consent without replay, duplicate consent, revocation and loader failure.');

{
 const p=await newPage();
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond');
 await p.locator('[data-filter="max_price"]').waitFor();
 assert.equal(await p.evaluate(()=>window.scrollY<40),true,'diamond step opens at the top');
 await p.locator('[data-filter="max_price"]').fill('15000');
 await p.locator('[data-search-form]').evaluate(f=>f.requestSubmit());
 await p.waitForTimeout(50);
 assert.equal(searches.at(-1).max_price,'15000');
 assert.equal(await p.locator('[data-filter="max_price"]').inputValue(),'15000');
 assert.ok(new URL(p.url()).searchParams.get('max_price')==='15000','applied price filter is in the URL');
 await p.evaluate(()=>localStorage.setItem('lmRingFlowV1',JSON.stringify({saved:Date.now(),size:'6',setting:'oval-setting',diamond:'lg-1',filters:{origin:'natural',shape:'Oval',max_price:'999',style:'',metal:'',color:'',clarity:'',cut:'',min_carat:'',max_carat:'',min_price:'',sort:'price_asc'}})));
 await p.goto('https://lmny.test/pages/ring-builder?start=setting&shape=Oval');
 const matching=p.getByRole('link',{name:'Choose a matching diamond'}).first();
 await matching.click();
 await findDiamonds(p);
 await click(p,'quick-0');
 const design=p.locator('[data-design-checkout]').first();
 await p.locator('[data-design-checkout][open]').waitFor();
 const size=design.locator('select[name="size"]');
 assert.equal(await size.inputValue(),'','a fresh design does not keep a saved size');
 assert.equal(await size.evaluate(select=>select.validity.valueMissing),true);
 await p.close();
}
console.log('PASS explicit size, price filter display and URL, setting-first back.');

{
 const p=await newPage();
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond&shape=Round');
 const form=p.locator('#RingDesignHelpForm');
 await form.locator('summary').click();
 await form.locator('input[type="email"]').fill('preview@example.com');
 await form.locator('textarea').fill('I would love help finding a round three-stone ring.');
 await Promise.all([p.waitForURL('**/contact'),form.locator('button[type="submit"]').click()]);
 const payload=contactPosts.at(-1);
 assert.equal(payload.get('contact[request_type]'),'Ring design help');
 assert.match(payload.get('contact[body]'),/round three-stone ring/);
 assert.equal(new URL(payload.get('contact[ring_link]')).searchParams.get('shape'),'Round');
 await p.close();
}
console.log('PASS in-page design help posts the shopper’s question and selected preferences.');
for(const [origin,hue,label] of [['colored-lab','Pink','Fancy Pink'],['colored-natural','Yellow','Fancy Yellow']]){
 const p=await newPage(), before=colorPages.length;
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond&step=diamond&shape=Round');
 await findDiamonds(p);
 assert.equal(await p.locator('[data-hue-group]').isHidden(),true,'the hue choice appears only for colored diamonds');
 await p.locator('.lm-dfilter__origin-btn[data-origin="'+origin+'"]').click();
 await p.locator('[data-hue-group]').waitFor();
 assert.equal(await p.locator('[data-scale="cut"]').isHidden(),true,'colored diamonds have no cut grade');
 await p.locator('[data-hue]').selectOption(hue);
 await p.locator('[data-results] .product').filter({hasText:label}).first().waitFor();
 assert.equal(await p.locator('.studio-media-bar small').textContent(),'Diamond only');
 assert.ok(await p.locator('.studio-visual img, .studio-visual video').count());
 assert.deepEqual(colorPages.slice(before),[[origin==='colored-natural',1],[origin==='colored-natural',2]]);
 assert.equal(await p.locator('[data-results] .product').count(),1,'only the available stone appears');
 assert.match(await p.locator('[data-results] .product').textContent(),new RegExp(label));
 await click(p,'quick-0');
 await p.locator('[data-design-checkout]').first().waitFor();
 assert.match(await p.locator('[data-flow-summary]').textContent(),new RegExp(label));
 await p.close();
}
console.log('PASS colored natural and lab-grown matches, collection pagination, availability and matching settings.');

{
 const p=await newPage();
 await p.setViewportSize({ width:390, height:844 });
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond');
 await findDiamonds(p); await click(p,'quick-0');
 const cards=p.locator('.setting-gallery .setting-card');
 await cards.first().waitFor();
 assert.equal(await p.locator('[data-flow-dock]').isHidden(),true,'the gallery remains unobstructed until review');
 assert.deepEqual((await cards.locator('h3').allTextContents()).slice(0,3), ['Oval Solitaire','Oval Hidden Halo','Oval Three-Stone']);
 const budgetSelect=p.locator('[data-ring-budget]');
 const allCards=await cards.count();
 await budgetSelect.selectOption('2-3');
 const totals=await cards.locator('.complete-ring-price strong').allTextContents();
 for(const label of totals) {
   const dollars=Number(label.replace(/[^0-9.]/g,''));
   assert(dollars>=2000 && dollars<3000);
 }
 assert.equal(await cards.count(),totals.length);
 await budgetSelect.selectOption('');
 assert.equal(await cards.count(),allCards);
 const shared=cards.filter({has:p.locator('option[value="design-rg1674"]')});
 assert.equal(await shared.count(),1);
 const options=shared.locator('[data-design-option]');
 assert.equal(await options.locator('option').count(),5);
 assert.equal(await cards.locator('img[src*="RGW3OVHM"]').count(),1);
 assert.equal(await cards.locator('img[src*="NLR_200407"]').count(),1,'other three-stone design remains visible');
 await options.selectOption('design-rg1674');
 assert.equal(await shared.locator('.setting-metal').textContent(),'Platinum');
 const before=await shared.locator('.setting-card-body > p strong').textContent();
 await options.selectOption('design-rg909');
 assert.equal(await shared.locator('.setting-metal').textContent(),'14K White Gold');
 const after=await shared.locator('.setting-card-body > p strong').textContent();
 assert.notEqual(after,before);
 assert.equal(await shared.locator('[data-buy-design]').getAttribute('data-buy-design'),'design-rg909');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await shared.locator('summary').click();
 await p.locator('.studio-selected').waitFor();
 assert.equal(await p.locator('[data-flow-summary] .total').textContent(),after);
 assert.match(await p.locator('[data-flow-summary]').textContent(),/14K White Gold/);
 await p.locator('.studio-selected summary').first().click();
 await p.locator('[data-setting-style="three-stone"]').click();
 await p.locator('[data-filter="metal"]').selectOption('platinum');
 assert.equal(await cards.count(),2);
 assert.deepEqual(await cards.locator('.setting-metal').allTextContents(),['Platinum','Platinum']);
 assert.equal(await cards.locator('[data-buy-design="design-rg2096-pt"]').count(),1);
 assert.equal(await cards.locator('[data-buy-design="design-rg909-pt"]').count(),0);
 assert.equal(await cards.locator('[data-design-option] option').count(),2);
 await p.close();
}
console.log('PASS distinct oval styles, duplicate photography grouped, exact references, totals and filtered metal options.');

{
 const p=await newPage();
 const extra={...structuredClone(mensBand),handle:'extra-partner-band',metalLabel:'14K or 18K Yellow, White or Rose Gold'};
 const special={...structuredClone(band),handle:'custom-sized-band',options:[{name:'Metal',values:['14K']},{name:'Diamond Size',values:['1 ct']},{name:'Gold Purity',values:['14K']}],variants:[{id:900091,price:90000,available:true,options:['14K','1 ct','14K']}]};
 products.set(extra.handle,extra);products.set(special.handle,special);
 const catalog={...cfg,liveCatalog:true,ringReferences:[{title:'Oval cathedral ring',handle:'oval-cathedral',image:band.image,detail:'oval / round'}]};
 await p.route('**/pages/ring-builder*',r=>r.fulfill({contentType:'text/html',body:html.replace(JSON.stringify(cfg),JSON.stringify(catalog))}));
 await p.route('**/collections/rings?*',r=>{
   const page=Number(new URL(r.request().url()).searchParams.get('page'));
   const item=page===1?special:extra;
   return r.fulfill({json:{page,pages:2,bands:[{handle:item.handle,image:item.image,title:item.title,category:page===1?'diamond':'mens',price:item.variants[0].price}]}});
 });
 cartItems=[];mode='normal';
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond');
 await findDiamonds(p);await click(p,'quick-0');
 await p.locator('.reference-rail article').first().waitFor();
 await click(p,'browse-references');
 const quote=new URL(await p.getByRole('link',{name:'Request setting quote',exact:true}).getAttribute('href'));
 assert.match(quote.searchParams.get('quote_design'),/oval-cathedral/);
 assert.ok(quote.searchParams.get('quote_diamond').includes(diamonds[0].handle));
 await p.locator('[data-shop-setting="oval-setting"]').click();
 await p.locator('[data-field="size"]').selectOption('6.5');
 await p.locator('.band-card[data-band-handle="'+special.handle+'"]').waitFor();
 await p.locator('[data-band-product]').selectOption(special.handle);
 await p.locator('[data-band-option="3"]').selectOption('6');
 await click(p,'edit-band-1');
 await p.locator('[data-band-product]').selectOption(extra.handle);
 await p.locator('[data-band-option="0"]').selectOption('10');
 await p.locator('[data-band-option="1"]').selectOption('18K');
 await p.locator('[data-band-option="2"]').selectOption('Rose gold');
 await click(p,'review-add');await p.waitForURL('**/cart');
 const items=posts.at(-1).items;
 assert.equal(items[3].properties['Requested gold color'],'Rose gold');
 assert.equal(items.length,4);assert.equal(items[0].properties._lm_setting_handle,'oval-setting');
 assert.equal(items[2].properties['Ring size'],'6');assert.equal(items[3].id,81002);
 await p.close();cartItems=[];
}
console.log('PASS Shopify setting, separate custom request, paginated partner bands, non-variant ring size and four-item cart.');

const {testStudio}=await import('./ring-studio.mjs');
const studioFlow=html.replace(JSON.stringify(cfg),JSON.stringify({...cfg,liveCatalog:true})).replace('id="lmny-ring-builder"','id="lmny-ring-builder" data-studio-entry');
await testStudio(b,studioFlow);
for(const width of [390,1440]){
 const p=await newPage();await p.setViewportSize({width,height:900});
 await p.route('**/pages/ring-builder*',r=>r.fulfill({contentType:'text/html',body:r.request().url().includes('view=ring-studio')?'<p>Studio</p>':studioFlow}));
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond');
 await findDiamonds(p);await click(p,'quick-0');
 await p.waitForURL(u=>u.searchParams.get('view')==='ring-studio'&&!!u.searchParams.get('diamond'));
 await p.addInitScript({path:repo+'/assets/lmny-ring-model.js'});
 const shared={v:1,setting:'round-white-setting',diamond:'lg-round-test',size:'6.5',options:['','18K Rose Gold'],engraving:'',font:'block',date:'',bands:[]};
 await p.goto('https://lmny.test/pages/ring-builder?setting=round-white-setting&diamond=lg-round-test&step=review#build='+encodeURIComponent(JSON.stringify(shared)));
 await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.inputValue('[data-field="size"]'),'6.5');
 await p.locator('.review-spin summary').click();
 await p.locator('.review-spin button').first().click();
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await click(p,'review-add');await p.waitForURL('**/cart');
 assert.equal(posts.at(-1).items[0].properties['Ring size'],'6.5');
 assert.equal(posts.at(-1).items[0].id,88774455);
 assert.equal(posts.at(-1).items[0].properties.Metal,'18K Rose Gold');
 assert.equal(posts.at(-1).items[1].id,round.variants[0].id);
 cartItems=[];
 await p.close();
}

// A shape example is never a purchase selection, even when another cut
// appears first in a multi-select search.
for (const width of [390,1440]) {
 const p=await newPage();
 await p.setViewportSize({width,height:900});
 await p.route('https://fixtures.supabase.co/**',r=>{
  const q=new URL(r.request().url()).searchParams;
  const shape=q.get('shape').split(',')[0];
  const images=shape==='Asscher'?['https://images.test/broken.jpg','https://images.test/second.jpg']:[];
  const stones=[{...baseStones[0],shape,stock_ref:'missing-media',image_urls:images,video_urls:[]}];
  return r.fulfill({json:{stones,total:1,total_pages:1}});
 });
 await p.route('https://cdn.shopify.com/**',r=>r.fulfill({contentType:'image/png',body:Buffer.from(pixel.split(',')[1],'base64')}));
 await p.route('https://images.test/broken.jpg',r=>r.abort());
 await p.route('**/products/lg-missing-media*',r=>r.fulfill({status:404,body:''}));
 const shapes=fs.readFileSync(repo+'/snippets/diamond-shape-order.liquid','utf8').trim().split('\n').pop().split(';').map(x=>x.split('|').pop().split(',')[0]);
 for(const shape of width===390?shapes.slice(0,10):shapes){
  await p.goto('https://lmny.test/pages/ring-builder?start=diamond&step=diamond&shape='+encodeURIComponent(shape));
  await findDiamonds(p);
  const img=p.locator('.studio-image');
  if(shape==='Asscher'){
   await p.locator('.studio-image[src$="second.jpg"]').waitFor();
   assert.equal(await p.locator('.studio-media-bar small').textContent(),'Diamond only');
  }else{
   assert.equal(await p.locator('.studio-media-bar small').textContent(),'Shape example only',shape);
   assert.equal(await img.count(),1,shape+' '+await p.locator('.studio-preview').innerText());
   assert.match(await img.getAttribute('src'),/^https:\/\/cdn\.shopify\.com\//);
  }
  assert.ok(await img.isVisible(),shape);
  assert.match(await p.locator('[data-studio-buy] a').getAttribute('href'),/lg-missing-media$/);
 }
 await p.close();
 console.log('PASS diamond preview examples, broken image recovery and purchase identity at '+width);
}
await b.close();

