import { chromium } from 'playwright';
import fs from 'node:fs';import assert from 'node:assert/strict';
const repo = new URL('../../../', import.meta.url).pathname.replace(/\/$/, '');
const fixtures=JSON.parse(fs.readFileSync(new URL('./ring-flow-fixtures.json',import.meta.url),'utf8'));
const settings=fixtures.settings,baseStones=fixtures.stones,raw=fixtures.diamonds;
{const round=fixtures.settings.find(p=>p.shape==='Round');const white=structuredClone(round);white.handle='round-white-setting';white.title='Round setting in White Gold';white.options[1].values=['14K White Gold'];white.variants=white.variants.filter(v=>v.options[1]==='14K Yellow Gold').map(v=>({...v,id:v.id+500000,price:v.price+5000,options:[v.options[0],'14K White Gold']}));white.videos=['https://media.example/setting.mp4'];settings.push(white);}
baseStones.forEach(s=>{s.measurements='8.25 X 5.60 X 3.54';});
const cfg={settings,copy:JSON.parse(fs.readFileSync(repo+'/locales/en.default.json','utf8').replace(/^\s*\/\*[\s\S]*?\*\//, '')).ring_flow,apiBase:'https://fixtures.supabase.co/functions/v1/diamonds',apiKey:'',root:'/',cartUrl:'/cart',contact:'/pages/contact',appointment:'/pages/private-clients',meeting:'https://calendly.com/hello-lauramilman/30min',virtualMeeting:'https://calendly.com/hello-lauramilman/virtual-meeting',sizeGuide:'/pages/ring-size-guide',currency:'USD'};
const pixel='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const fixtureImages={setting:[{image:pixel}],diamond:[{image:pixel},{image:pixel},{image:pixel}]};
cfg.copy.tax_shipping = 'Tax &amp; shipping calculated at checkout.';
const diamonds=raw.map((p,i)=>({handle:p.handle,title:p.title,type:p.type,shape:'Oval',available:true,setting:false,url:'/products/'+p.handle,image:"https://images.test/diamond-"+i+".jpg",images:["https://images.test/diamond-"+i+".jpg","https://images.test/diamond-alt.jpg"],videos:['https://media.example/video.mp4'],options:p.options,variants:p.variants.map(v=>({id:v.id,price:v.price,available:v.available,options:v.options}))}));
const round={...structuredClone(diamonds[0]),handle:'lg-round-test',shape:'Round',title:'Round lab-grown diamond'};round.variants[0].id=100001;const stoneRound={...baseStones[0],stock_ref:'round-test',shape:'Round',measurements:'6.43 X 6.48 X 3.86'};
const band={handle:'test-wedding-band',title:'Round lab-grown diamond wedding band',type:'Rings',band:true,setting:false,available:true,image:'https://images.test/band.jpg',url:'/products/test-wedding-band',options:[{name:'Size',values:['6.25','7']},{name:'Metal',values:['14K White Gold','18K White Gold']}],variants:[{id:80001,price:90000,available:true,options:['6.25','14K White Gold']},{id:80002,price:115000,available:true,options:['6.25','18K White Gold']},{id:80003,price:90000,available:false,options:['7','14K White Gold']}]};
cfg.bands=[{handle:band.handle,title:band.title,image:band.image,price:90000,price_varies:true},{handle:'white-band',title:'Round band in White Gold',image:band.image,price:90000,price_varies:true},{handle:'rose-band',title:'Round band in Rose Gold',image:band.image,price:130000,price_varies:false}];
const mensBand={...structuredClone(band),handle:'mens-gold-band',title:'Satin Wedding Band in 14K or 18K Gold',options:[{name:'Ring size',values:['9','10']},{name:'Jewelry material',values:['14K','18K']}],variants:[{id:81001,price:150000,available:true,options:['9','14K']},{id:81002,price:190000,available:true,options:['10','18K']}]};
cfg.bands.push({handle:mensBand.handle,title:mensBand.title,image:mensBand.image,price:150000,price_varies:true,category:'mens'});
const products=new Map([...settings,...diamonds,round,band,mensBand].map(p=>[p.handle,structuredClone(p)]));
const b=await chromium.launch({executablePath:process.env.LMNY_TEST_CHROMIUM || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
let contactPosts=[];let mode='normal',cartItems=[],posts=[],searches=[],failSearch=false,transientFailures=0,priceBump=false,productUnavailable=false;
const { Liquid } = await import(process.env.LMNY_TEST_LIQUIDJS || 'liquidjs');
const liquid = new Liquid({root:repo+'/snippets',extname:'.liquid'});
liquid.registerTag('doc',{parse(tag,remain){let token;while((token=remain.shift()))if(token.name==='enddoc')break;},render(){return '';}});
const filterSource = fs.readFileSync(repo+'/sections/ring-builder-flow.liquid','utf8').match(/<template data-diamond-filter-template>[\s\S]*?<\/template>/)[0];
const filterTemplate = await liquid.parseAndRender(filterSource,{request:{path:'/pages/ring-builder'},cart:{currency:{symbol:'$'}}});
const html=`<meta charset="utf-8"><link rel="stylesheet" href="/assets/ring-builder-flow.css"><link rel="stylesheet" href="/assets/diamond-filter.css"><div id="lmny-ring-builder"><div class="intro"><h1>${cfg.copy.title}</h1><nav><span data-stage="1">1</span><span data-stage="2">2</span><span data-stage="3">3</span></nav></div><div class="status" data-flow-status role="status"></div><div class="layout solo"><div class="flow-body" data-flow-main><button data-action="start-diamond">${cfg.copy.start_diamond}</button><button data-action="start-setting">${cfg.copy.start_setting}</button></div><aside data-flow-summary hidden></aside><section class="ring-email" data-ring-email hidden><form id="RingEmailForm" method="post" action="/contact"><input type="hidden" name="contact[ring_link]" data-ring-email-field="link"><input type="hidden" name="contact[setting]" data-ring-email-field="setting"><input type="hidden" name="contact[diamond]" data-ring-email-field="diamond"><input type="hidden" name="contact[ring_size]" data-ring-email-field="size"><input type="hidden" name="contact[options]" data-ring-email-field="options"><input type="hidden" name="contact[ring_subtotal]" data-ring-email-field="subtotal"><input type="email" name="contact[email]" required><button type="submit">Send to Laura</button></form></section></div><div class="dock" data-flow-dock hidden></div><footer><button data-action="restart">${cfg.copy.start_again}</button></footer>${filterTemplate}<script type="application/json" data-flow-config>${JSON.stringify(cfg)}</script></div><script src="/assets/lmny-ga4.js"></script><script src="/assets/ring-builder-flow.js" defer></script>`;
async function newPage(){const p=await b.newPage({viewport:{width:1024,height:950}});p.on('pageerror',e=>{throw e;});await p.route('**/*',async r=>{const u=new URL(r.request().url()),method=r.request().method();const json=o=>r.fulfill({contentType:'application/json',body:JSON.stringify(o)});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/lmny-ga4.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/lmny-ga4.js','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/ring-builder-flow.js')return r.fulfill({contentType:'text/javascript',body:fs.readFileSync(repo+'/assets/ring-builder-flow.js','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/diamond-filter.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync(repo+'/assets/diamond-filter.css','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname==='/assets/ring-builder-flow.css')return r.fulfill({contentType:'text/css',body:fs.readFileSync(repo+'/assets/ring-builder-flow.css','utf8')});
 if(u.hostname==='lmny.test'&&u.pathname.startsWith('/products/')){const handle=u.pathname.split('/')[2];let product=structuredClone(products.get(handle));if(product && r.request().headers().accept?.includes('application/json'))return json({product:{id:1,title:product.title}});if(!product)return r.fulfill({status:404,contentType:'application/json',body:'{}'});if(productUnavailable&&product.setting)product.available=false;if(priceBump&&product.setting)product.variants.forEach(v=>v.price+=1000);return json(product);}
 if(u.hostname.endsWith('supabase.co')){if(transientFailures > 0 && !u.searchParams.has('stock_ref')){transientFailures--;return r.fulfill({status:500,contentType:'text/plain',body:'Inventory temporarily unavailable'});}if(failSearch)return r.fulfill({status:503,contentType:'application/json',body:'{}'});if(u.searchParams.has('stock_ref')){const ref=u.searchParams.get('stock_ref');const s=baseStones.find(s=>s.stock_ref===ref)||stoneRound;return json({stone:{...s,polish:'Excellent',symmetry:'Excellent',fluorescence:'None',measurements:'8 × 5 mm',table_pct:59,depth_pct:62}});}searches.push(Object.fromEntries(u.searchParams));const shape=u.searchParams.get('shape');const rows=shape==='Round'?[stoneRound]:shape==='Oval'?baseStones.filter(s=>diamonds.some(p=>p.handle==='lg-'+s.stock_ref)).slice(0,3):[];return json({stones:rows,total:rows.length,total_pages:rows.length?2:1});}
 if(u.pathname==='/contact'&&method==='POST'){contactPosts.push(new URLSearchParams(r.request().postData()));return r.fulfill({contentType:'text/html; charset=utf-8',body:'<p>sent</p>'});}
 if(u.pathname==='/cart.js')return json({items:cartItems});
 if(u.pathname==='/cart/add.js'&&method==='POST'){const payload=r.request().postDataJSON();posts.push(payload);const lines=payload.items.map((item,i)=>({...item,key:'line-'+posts.length+'-'+i,variant_id:item.id,handle:i===0?item.properties._lm_setting_handle:i>=2?item.properties._lm_band_handle:item.properties._lm_diamond_handle}));if(mode==='partial'){cartItems.push(lines[0]);return r.fulfill({status:422,contentType:'application/json',body:JSON.stringify({status:422,description:'Sold out'})});}cartItems.push(...lines);if(mode==='lost_response')return r.abort('failed');return json({items:lines});}
 if(u.pathname==='/cart/update.js'){const {updates}=r.request().postDataJSON();cartItems=cartItems.filter(i=>updates[i.key]!==0);return json({items:cartItems});}
 if(u.hostname==='lmny.test'&&u.pathname==='/cart')return r.fulfill({contentType:'text/html; charset=utf-8',body:'<h1>Native Shopify bag</h1><button>Checkout</button>'});
 if(u.hostname==='lmny.test')return r.fulfill({contentType:'text/html; charset=utf-8',body:html});
 if(r.request().resourceType()==='image')return r.fulfill({contentType:'image/jpeg',body:Buffer.from((u.hostname==='images.test'?fixtureImages.diamond[0].image:fixtureImages.setting[0].image).split(',')[1],'base64')});return r.abort();});return p;}
const shot=async(p,name)=>{if(process.env.LMNY_FLOW_PREVIEW)await p.screenshot({path:process.env.LMNY_FLOW_PREVIEW+'/'+name+'.png',fullPage:true});};
const click=(p,a)=>p.locator('[data-action="'+a+'"]').first().click();
async function choose(p,first='setting',shape='Oval'){await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-'+first);if(shape!=='Oval'){await p.locator('[data-filter="shape"]').selectOption(shape);if(first==='diamond')await p.locator('[data-search-form]').evaluate(f=>f.requestSubmit());}await click(p,'details-0');await click(p,'select');await click(p,'details-0');await click(p,'select');await p.locator('[data-field="size"]').waitFor();}
// The made-to-order setting selection updates the same totals shoppers see on the card.
for (const width of [390, 1024]) {
  const p = await newPage();
  await p.setViewportSize({ width, height: 844 });
  transientFailures = 1;
  await p.goto('https://lmny.test/pages/ring-builder');
  await click(p, 'start-diamond');
  await click(p, 'quick-0');
  const choice = p.locator('[data-design-checkout]').first();
  const card = choice.locator('xpath=ancestor::article');
  const title = await card.locator('h3').textContent();
  const total = await card.locator('p strong').textContent();
  await choice.locator('summary').click();
  const size = choice.locator('select');
  await p.waitForFunction(() => document.activeElement?.matches('[data-buy-design] select'));
  assert.match(await p.locator('[data-flow-summary]').textContent(), new RegExp(title));
  assert.equal(await p.locator('[data-flow-summary] .total').textContent(), total);
  assert.equal(await p.locator('[data-flow-dock] .total').textContent(), total);
  assert.equal(await p.locator('[data-flow-dock] [data-action="advance-design"]').textContent(), 'Choose your ring size');
  await size.selectOption('6.5');
  assert.equal(await p.locator('[data-flow-dock] [data-action="advance-design"]').textContent(), 'Continue to Shopify checkout');
  await p.locator('[data-design-checkout]').nth(1).locator('summary').click();
  assert.equal(await p.locator('[data-design-checkout][open]').count(), 1);
  await p.close();
}
console.log('Passed made-to-order selection and transient inventory recovery at mobile and desktop widths.');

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
 assert.equal(await p.locator('[data-action="'+action+'"]').innerText(),cfg.copy.choose_size);
 const before = posts.length; await click(p,action);
 assert.equal(await p.locator('[data-field="size"]').evaluate(e=>e===document.activeElement),true);
 assert.equal(posts.length,before,'size prompt must not submit a cart');
 await p.locator('[data-field="size"]').selectOption('unsure');
 assert.equal(await p.locator('[data-action="'+action+'"]').innerText(),cfg.copy.add);
 assert.equal(await p.locator('[data-review-purchase] .total').innerText(),await p.locator('[data-flow-summary] .total').innerText());
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await shot(p,'guided-review-'+width);
 await click(p,action); await p.waitForURL('**/cart');
 assert.equal(posts.at(-1).items.length,2,'optional bands are not required');
 assert.equal(posts.at(-1).items[0].properties['Size check'],'Not sure — confirm with Laura');
 cartItems=[]; await p.close();
}
console.log('PASS sizing before bands, guided mobile/inline actions, unsure size and two-item cart.');
for(const first of ['diamond','setting']){const p=await newPage();await choose(p,first);assert.equal((await p.locator('[data-flow-summary]').innerText()).includes('&amp;'),false);assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('<Love & us>');await p.locator('[data-field="font"]').selectOption('script');await p.locator('[data-field="date"]').fill('2027-01-01');await click(p,'change-diamond');await click(p,'details-1');await click(p,'select');assert.equal(await p.locator('[data-field="size"]').inputValue(),'6.5');assert.equal(await p.locator('[data-field="engraving"]').inputValue(),'<Love & us>');await p.reload();await p.locator('[data-field="size"]').waitFor();assert.equal(await p.locator('[data-field="size"]').inputValue(),'6.5');for(const width of [320,390,736,1024]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow '+width);}await click(p,'add');await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items.length,2);assert.equal(payload.items[0].properties.Engraving,'<Love & us>');assert.equal(payload.items[0].properties['Ring size'],'6.5');assert.equal(payload.items[0].properties['Requested date'],'2027-01-01');assert.equal(payload.items[0].properties._lm_ring_id,payload.items[1].properties._lm_ring_id);await p.close();cartItems=[];}
console.log('PASS both paths, filters, media, size, engraving, state restore, shape matching, payload, native cart redirect, responsive 320–1024.');
{const p=await newPage();await choose(p,'setting','Round');await p.locator('[data-field="size"]').selectOption('6.5');const metal=p.locator('[data-option="1"]');const values=await metal.locator('option').evaluateAll(o=>o.map(x=>x.value).filter(Boolean));assert.equal(values.length,2);assert.equal(await metal.inputValue(),'','a metal with more than one choice is not preselected');await metal.selectOption(values[1]);assert.equal(await metal.evaluate(el=>el.classList.contains('is-set')),true);await click(p,'add');await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items[0].properties.Metal,values[1]);await p.close();cartItems=[];}
console.log('PASS live Metal and Size variant combination.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');priceBump=true;const before=posts.length;await click(p,'add');await p.getByRole('alert').filter({hasText:'price has changed'}).waitFor();assert.equal(posts.length,before);await click(p,'add');await p.waitForURL('**/cart');priceBump=false;cartItems=[];await p.close();}
console.log('PASS changed price requires explicit confirmation before cart mutation.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('unsure');productUnavailable=true;const before=posts.length;await click(p,'add');await p.getByRole('alert').filter({hasText:'no longer available'}).waitFor();assert.equal(posts.length,before);productUnavailable=false;await p.close();}
for(const failure of ['partial','lost_response']){const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('unsure');cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];mode=failure;await click(p,'add');if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);assert.equal(await p.locator('[data-action="add"]').isDisabled(),false);}else{await p.waitForURL('**/cart');assert.equal(cartItems.length,3);assert.equal(posts.at(-1).items[0].properties['Size check'],'Not sure — confirm with Laura');}mode='normal';cartItems=[];await p.close();}
console.log('PASS availability guard, unsure sizing, partial rollback preserving unrelated cart lines, lost-response idempotence.');
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-diamond');await click(p,'more-filters');await p.locator('[data-scale="color"] [data-grade="D"]').click();await p.locator('[data-scale="color"] [data-grade="E"]').click();await p.locator('[data-scale="clarity"] [data-grade="VS1"]').click();await p.locator('[data-filter="min_carat"]').fill('2');await p.locator('[data-filter="max_carat"]').fill('3');await p.locator('[data-search-form]').evaluate(f=>f.requestSubmit());await p.waitForTimeout(50);assert.equal(searches.at(-1).colors,'E,D');assert.equal(searches.at(-1).clarities,'VS1');assert.equal(searches.at(-1).min_carat,'2');await click(p,'next');await p.waitForTimeout(50);assert.equal(searches.at(-1).page,'2');failSearch=true;await click(p,'previous');await p.getByText('We could not load these products.',{exact:false}).waitFor();failSearch=false;await click(p,'retry');await click(p,'details-0');await p.getByText('Symmetry',{exact:true}).waitFor();assert.ok(await p.locator('a').filter({hasText:'View certificate'}).getAttribute('href'));await click(p,'video-0');assert.equal(await p.locator('video').count(),1);await p.close();}
console.log('PASS full API filters, pagination, search recovery, detailed specs/certificate/video.');
{
 const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('Original');await click(p,'add');await p.waitForURL('**/cart');const group=posts.at(-1).items[0].properties._lm_ring_id;const sh=posts.at(-1).items[0].properties._lm_setting_handle;const dh=posts.at(-1).items[0].properties._lm_diamond_handle;await p.close();
 const edit=await newPage();await edit.goto('https://lmny.test/pages/ring-builder?setting='+sh+'&diamond='+dh+'&edit_group='+group);await edit.locator('[data-field="size"]').waitFor();assert.equal(await edit.locator('[data-field="engraving"]').inputValue(),'Original');await edit.locator('[data-field="engraving"]').fill('Edited');await click(edit,'add');await edit.waitForURL('**/cart');assert.equal(cartItems.length,2);assert.equal(cartItems[0].properties.Engraving,'Edited');assert.notEqual(cartItems[0].properties._lm_ring_id,group);await edit.close();cartItems=[];
}
console.log('PASS editing an existing cart ring restores properties and replaces the old pair without duplicate lines.');

{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-setting');await click(p,'details-0');await click(p,'select');
const shapeCount=await p.locator('.lm-shape').count();assert.ok(shapeCount>10);assert.equal(await p.locator('.lm-shape',{hasText:'Ashoka'}).count(),1);assert.equal(await p.locator('.lm-shape input:disabled').count(),shapeCount);assert.equal(await p.locator('.lm-shape input:checked').inputValue(),'Oval');
for(const width of [320,390,736,1024,1440]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'filter overflow '+width);}
await p.locator('[data-origin="natural"]').click();assert.equal(await p.locator('[data-filter="max_price"]').getAttribute('max'),'250000');await p.locator('[data-origin="lab"]').click();
await p.locator('[data-filter="min_carat"]').fill('');await p.locator('[data-filter="min_carat"]').pressSequentially('1.25');assert.equal(await p.locator('[data-filter="min_carat"]').inputValue(),'1.25');await click(p,'more-filters');await p.locator('[data-scale="cut"] [data-grade="Excellent"]').click();await p.locator('[data-scale="cut"] [data-grade="Ideal"]').click();await p.getByRole('button',{name:'View Diamonds',exact:true}).click();await p.waitForTimeout(50);assert.equal(searches.at(-1).cuts,'Excellent,Ideal');
await click(p,'reset');await p.waitForTimeout(50);assert.equal(await p.locator('[data-scale] input:checked').count(),0);assert.equal(await p.locator('.lm-shape input:checked').inputValue(),'Oval');assert.ok((await p.locator('[data-flow-summary]').innerText()).includes(settings[0].title));await p.close();}
console.log('PASS original shared filter controls, multiple grades, origin ranges, locked setting, reset and responsive filter layout.');

for (const failure of ['normal','partial','lost_response']) {
 const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 const oldTotal=await p.locator('[data-flow-summary] .total').innerText();
 assert.equal(await p.locator('.band-card').count(),3);
 assert.equal(await p.locator('.band-card[aria-pressed="true"]').count(),0,'bands are opt-in');
 assert.equal(await p.locator('[data-band-product]').inputValue(),'');
 await p.locator('[data-action="choose-band"][data-band-handle="'+band.handle+'"]').click();await p.locator('[data-band-option="0"]').waitFor();
 assert.equal(await p.locator('[data-action="choose-band"][data-band-handle="'+band.handle+'"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('7');await p.locator('[data-band-option="1"]').selectOption('14K White Gold');
 assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 assert.notEqual(await p.locator('[data-flow-summary] .total').innerText(),oldTotal);
 await p.reload();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'6.25');
 for(const width of [320,390,1024]) {await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);if(width===390&&failure==='normal'&&process.env.LMNY_BAND_MOBILE){await p.locator('.band-upsell').scrollIntoViewIfNeeded();await p.screenshot({path:process.env.LMNY_BAND_MOBILE});}}
 if(failure==='normal' && process.env.LMNY_BAND_PREVIEW) await p.screenshot({path:process.env.LMNY_BAND_PREVIEW,fullPage:true});
 mode=failure;cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];await click(p,'add');
 if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);}
 else {await p.waitForURL('**/cart');const payload=posts.at(-1);assert.equal(payload.items.length,3);assert.equal(payload.items[2].id,80002);assert.equal(cartItems.length,4);
  if(failure==='normal') {const props=payload.items[0].properties;mode='normal';await p.goto('https://lmny.test/pages/ring-builder?setting='+props._lm_setting_handle+'&diamond='+props._lm_diamond_handle+'&edit_group='+props._lm_ring_id);await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-option="1"]').inputValue(),'18K White Gold');await click(p,'remove-band');await click(p,'add');await p.waitForURL('**/cart');assert.equal(cartItems.length,3);assert.equal(posts.at(-1).items.length,2);}
 }
 mode='normal';cartItems=[];await p.close();
}
console.log('PASS optional band size/metal, unavailable combination, subtotal, reload, responsive layout, three-line add, rollback, lost response and editing/removal.');
{const p=await newPage();await p.emulateMedia({reducedMotion:'reduce'});await p.setViewportSize({width:390,height:844});await p.goto('https://lmny.test/pages/ring-builder');
 assert.equal(await p.locator('[data-flow-dock]').isHidden(),true);
 await click(p,'start-diamond');await p.locator('[data-results] .product').first().waitFor();
 assert.equal(await p.locator('.lm-dfilter__origin-btn',{hasText:'Colored'}).isHidden(),true);
 assert.equal(await p.locator('.lm-dfilter__shapes > .lm-shape',{hasText:'Oval'}).first().locator('.lm-shape__fit').innerText(),'1 setting');
 assert.equal(await p.locator('.more-shapes .lm-shape',{hasText:'Ashoka'}).count(),1);assert.equal(await p.locator('.more-shapes .lm-shape__fit').count(),0);
 assert.equal(await p.locator('[data-flow-dock]').isVisible(),true);assert.ok((await p.locator('[data-flow-dock]').innerText()).includes('$0.00'));await shot(p,'mobile-catalog');
 await p.locator('[data-action="details-2"]').scrollIntoViewIfNeeded();await p.evaluate(()=>scrollBy(0,600));
 await click(p,'details-2');await p.locator('.detail').waitFor();
 const top=await p.locator('.layout').evaluate(e=>e.getBoundingClientRect().top);assert.ok(top>=0&&top<200,'detail opens at its top, got '+top);
 assert.equal(await p.evaluate(()=>document.activeElement.tagName),'H2');await shot(p,'mobile-detail');
 await click(p,'catalog');await p.locator('[data-results] .product').first().waitFor();await p.waitForTimeout(50);
 const card=await p.locator('[data-action="details-2"]').evaluate(e=>{const r=e.closest('.product').getBoundingClientRect();return r.bottom>0&&r.top<innerHeight;});assert.ok(card,'back to results returns to the opened stone');
 await click(p,'details-0');await click(p,'select');await p.locator('[data-count]').filter({hasText:'1 setting'}).waitFor();
 assert.deepEqual(await p.locator('[data-filter="shape"] option').allInnerTexts(),['Round','Oval']);
 await click(p,'details-0');await click(p,'select');await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.locator('[data-inscription]').isHidden(),true);await p.locator('[data-field="engraving"]').fill('Always');assert.equal(await p.locator('[data-inscription]').isVisible(),true);
 await p.evaluate(()=>scrollTo(0,0));const before=posts.length;await click(p,'dock-add');await p.getByRole('alert').filter({hasText:'Choose a ring size'}).waitFor();assert.equal(posts.length,before);
 await shot(p,'mobile-review');const sizeTop=await p.locator('[data-field="size"]').evaluate(e=>e.getBoundingClientRect().top);assert.ok(sizeTop>=0&&sizeTop<844,'size field brought into view');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);await p.close();}
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-setting');
 assert.deepEqual(await p.locator('[data-filter="shape"] option').allInnerTexts(),['Round','Oval']);assert.equal(await p.locator('[data-count]').innerText(),'1 setting');await p.close();}
console.log('PASS colored tab hidden, setting counts on shapes, rare shapes folded, singular counts, scroll and focus on screen change, return to opened card, mobile dock, hidden empty inscription.');
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder');await click(p,'start-diamond');await p.locator('[data-results] .product').first().waitFor();
 assert.ok((await p.locator('[data-results] .product').first().innerText()).includes('8.3 × 5.6 mm face-up'));assert.equal(await p.locator('[data-more-filters]').isHidden(),true);await click(p,'more-filters');assert.equal(await p.locator('[data-more-filters]').isVisible(),true);
 const n=searches.length;await p.locator('[data-scale="clarity"] [data-grade="VS2"]').click();await p.waitForTimeout(450);assert.equal(searches.length,n+1,'filters search without a submit');assert.equal(searches.at(-1).clarities,'VS2');
 assert.ok((await p.locator('[data-action="more-filters"]').innerText()).includes('(1)'));
 await click(p,'carat-1');await p.waitForTimeout(50);assert.equal(searches.at(-1).min_carat,'1.5');assert.equal(searches.at(-1).max_carat,'1.99');assert.equal(await p.locator('[data-action="carat-1"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('[data-filter="min_carat"]').inputValue(),'1.5');
 await click(p,'carat-1');await p.waitForTimeout(50);assert.equal(searches.at(-1).min_carat,undefined);
 await click(p,'pick-grades');await p.waitForTimeout(50);assert.equal(searches.at(-1).colors,'G,F,E,D');assert.equal(searches.at(-1).clarities,'VS2,VS1,VVS2,VVS1,IF,FL');assert.equal(await p.locator('[data-action="pick-grades"]').getAttribute('aria-pressed'),'true');assert.equal(await p.locator('[data-scale="color"] input:checked').count(),4);
 await click(p,'pick-grades');await p.waitForTimeout(50);assert.equal(searches.at(-1).colors,undefined);await p.locator('[data-scale="clarity"] [data-grade="VS2"]').click();await p.waitForTimeout(450);
 await p.locator('[data-filter="min_carat"]').fill('3');await p.locator('[data-filter="max_carat"]').fill('2');await p.waitForTimeout(900);assert.notEqual(searches.at(-1).min_carat,'3','an inverted range never searches');
 await p.locator('[data-filter="max_carat"]').fill('');await p.locator('[data-filter="min_carat"]').fill('');await p.waitForTimeout(900);
 await p.locator('.lm-dfilter__group--wide > .lm-dfilter__shapes > .lm-shape',{hasText:'Round'}).first().click();await p.locator('.lm-dfilter__group--wide > .lm-dfilter__shapes > .lm-shape',{hasText:'Oval'}).first().click();await p.waitForTimeout(450);assert.equal(searches.at(-1).shape,'Round');
 await p.locator('[data-results] .product').first().waitFor();assert.ok((await p.locator('[data-results] .product').first().innerText()).includes('6.5 mm across'));await click(p,'details-0');await p.locator('.detail').waitFor();
 assert.ok(await p.locator('.detail [data-action="select"]').evaluate(b=>!!(b.compareDocumentPosition(document.querySelector('.detail .facts'))&Node.DOCUMENT_POSITION_FOLLOWING)),'select sits above the facts');
 assert.equal(await p.locator('.detail-help a').count(),2);assert.equal(await p.locator('[data-action^="video-"]').count(),1);
 await click(p,'catalog');await p.locator('[data-results] .product').first().waitFor();await click(p,'quick-0');await p.locator('[data-count]').filter({hasText:'settings'}).waitFor();
 assert.ok((await p.locator('[data-flow-summary]').innerText()).includes('Round lab-grown diamond'));
 assert.deepEqual(await p.locator('[data-filter="metal"] option').allInnerTexts(),['All metals','Yellow gold','White gold']);
 await p.locator('[data-filter="metal"]').selectOption('white');assert.equal(await p.locator('[data-count]').innerText(),'1 setting');
 await click(p,'quick-0');await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.locator('[data-option="1"]').inputValue(),'14K White Gold');
 assert.equal(await p.locator('a',{hasText:'Ring size guide'}).getAttribute('href'),'/pages/ring-size-guide');
 assert.ok((await p.locator('[data-flow-summary]').innerText()).includes('1-year warranty'));
 assert.equal(await p.locator('optgroup').first().getAttribute('label'),'Matches your white gold setting');
 assert.deepEqual(await p.locator('optgroup').first().locator('option').allInnerTexts(),['Round band in White Gold · From $900.00']);
 await p.locator('[data-field="size"]').selectOption('6.25');await p.locator('[data-band-product]').selectOption(band.handle);await p.locator('[data-band-option="0"]').waitFor();
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'6.25','band size follows the ring size');
 for(const width of [320,390,1024]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'overflow '+width);}
 await p.close();}
console.log('PASS live filtering, mm sizes on cards, carat size and grade chips, more filters, select above specs, quick select, setting metal filter and preset, size guide, matched bands with prices, band size preset.');
{const p=await newPage();await p.goto('https://lmny.test/pages/ring-builder?start=setting');await p.locator('[data-filter="shape"]').waitFor();assert.equal(await p.locator('[data-count]').innerText(),'1 setting');
 await p.goto('https://lmny.test/pages/ring-builder?start=diamond&shape=Round');await p.locator('[data-results] .product').first().waitFor();assert.equal(searches.at(-1).shape,'Round');await p.close();}
{const p=await newPage();await p.addInitScript(()=>{navigator.share=d=>{window.__shared=d;return Promise.resolve();};});
 await p.goto('https://lmny.test/pages/ring-builder?start=setting');await p.locator('[data-filter="shape"]').selectOption('Round');await p.locator('[data-filter="metal"]').selectOption('white');await click(p,'quick-0');await p.locator('[data-results] .product').first().waitFor();await click(p,'quick-0');await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.locator('[data-scale-view] svg .stone *').count(),1);assert.ok((await p.locator('[data-scale-view] figcaption').innerText()).includes('Example on a size 6 finger (16.5 mm across) until you choose a size'));
 await p.locator('[data-field="size"]').selectOption('7');assert.ok((await p.locator('[data-scale-view] figcaption').innerText()).includes('size 7 finger (17.3 mm across)'));assert.equal(await p.locator('[data-scale-view]').count(),1);await shot(p,'review-scale');
 await click(p,'review-video');assert.equal(await p.locator('[data-review-media="setting"] video').getAttribute('src'),'https://media.example/setting.mp4');
 await click(p,'share');await p.waitForFunction(()=>window.__shared);const shared=new URL(await p.evaluate(()=>window.__shared.url));assert.equal(shared.pathname,'/pages/ring-builder');assert.equal(shared.searchParams.get('setting'),'round-white-setting');assert.equal(shared.searchParams.get('diamond'),'lg-round-test');assert.equal(shared.searchParams.has('edit_group'),false);
 const again=p;await again.goto('https://lmny.test/pages/ring-builder');await again.locator('[data-field="size"]').waitFor();assert.equal(await again.locator('[data-field="size"]').inputValue(),'7','a later visit picks up the saved ring');
 await again.evaluate(()=>{const v=JSON.parse(localStorage.getItem('lmRingFlowV1'));v.saved=Date.now()-31*864e5;localStorage.setItem('lmRingFlowV1',JSON.stringify(v));});await again.goto('https://lmny.test/pages/ring-builder');await again.waitForTimeout(200);assert.equal(await again.locator('[data-field="size"]').count(),0,'a ring saved over 30 days ago is not restored');
 await p.close();}
{const p=await newPage();await choose(p);await p.goto('https://lmny.test/pages/ring-builder?setting=round-setting');await p.locator('[data-results] .product').first().waitFor();
 assert.equal(await p.locator('[role="alert"]').count(),0,'a link never pulls in a saved piece');assert.ok((await p.locator('[data-flow-summary]').innerText()).includes('Not yet selected'));assert.equal(searches.at(-1).shape,'Round');
 await p.goto('https://lmny.test/pages/ring-builder?start=setting');await p.locator('[data-filter="shape"]').waitFor();assert.ok((await p.locator('[data-flow-summary]').innerText()).includes('Not yet selected'));await p.close();}
{const p=await newPage();await choose(p);assert.equal(await p.locator('[data-ring-email]').isVisible(),true);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('Yes');
 await click(p,'change-diamond');assert.equal(await p.locator('[data-ring-email]').isHidden(),true);await click(p,'details-0');await click(p,'select');await p.locator('[data-field="size"]').waitFor();
 await p.locator('[name="contact[email]"]').fill('shopper@example.com');await p.getByRole('button',{name:'Send to Laura'}).click();await p.waitForURL('**/contact');
 const sent=contactPosts.at(-1);assert.ok(sent.get('contact[ring_link]').includes('setting=oval-setting'));assert.ok(sent.get('contact[ring_link]').includes('diamond=lg-'));assert.equal(sent.get('contact[ring_size]'),'6.5');assert.ok(sent.get('contact[options]').includes('Engraving (optional): Yes'));assert.equal(sent.get('contact[ring_subtotal]'),'$2,300.00');assert.equal(sent.get('contact[setting]'),'Oval setting');await p.close();}
console.log('PASS email-this-ring form, start links, to-scale outline that follows ring size, setting video, share link, 30-day save and expiry, links load only what they name.');
{const p=await newPage();await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 await click(p,'band-category-mens');assert.equal(await p.locator('.band-card').count(),1);assert.ok((await p.locator('.band-card').innerText()).includes(mensBand.title));
 await p.locator('[data-action="choose-band"]').click();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'','men’s band requires its own size');
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
 await click(p,'band-category-diamond');assert.equal(await p.locator('.band-card').count(),3);assert.ok((await p.locator('[data-flow-summary]').innerText()).includes(mensBand.title),'browsing another category keeps the selection');
 await p.reload();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-action="band-category-mens"]').getAttribute('aria-pressed'),'true');
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');await click(p,'add');await p.waitForURL('**/cart');assert.equal(posts.at(-1).items[2].id,81002);await p.close();cartItems=[];}
console.log('PASS men’s bands category, separate size and material, switching categories, restore and correct cart variant.');
// A pair must remain independent through filtering, restore, validation and cart edits.
async function choosePair(p) {
 await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');
 await p.locator('[data-band-product]').selectOption(band.handle);await p.locator('[data-band-option="0"]').waitFor();
 await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 await click(p,'edit-band-1');await click(p,'band-category-mens');await p.locator('[data-band-product]').selectOption(mensBand.handle);await p.locator('[data-band-option="0"]').waitFor();
 assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'');assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
}
// The optional upsell follows personalization and stays reversible on both layouts.
for (const width of [1440, 390]) {
 const p=await newPage();await p.setViewportSize({width,height:900});await choose(p);
 assert.equal(await p.locator('.band-slots button').first().innerText(),'For this ring\nChoose a band (optional)');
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
 assert.match(await p.getByRole('alert').innerText(),/Choose an available size/);
 await p.locator('[data-band-option="0"]').selectOption('10');await p.locator('[data-band-option="1"]').selectOption('18K');
 await click(p,'finish-bands');assert.equal(await p.locator('[data-band-product]').count(),0);
 assert.equal(await p.locator('[data-band-summary="1"]').count(),1);
 await p.locator('[data-field="size"]').selectOption('6.5');
 await shot(p,'wedding-bands-continued-'+width);
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await click(p,'edit-band-1');assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');
 await click(p,'remove-band');await p.locator('[data-action="finish-bands"]').first().click();
 assert.equal(await p.locator('[data-band-summary]').count(),0);await click(p,'restart');await click(p,'start-setting');await click(p,'details-0');await click(p,'select');await click(p,'details-0');await click(p,'select');await p.locator('[data-band-product]').waitFor();await p.close();
}
console.log('PASS desktop/mobile optional upsell placement, skip, partner defaults, required band options, continue, retained selection, reopen and removal.');
for(const failure of ['normal','partial','lost_response']) {
 const p=await newPage();await choosePair(p);
 assert.equal(await p.locator('[data-band-summary]').count(),2);
 assert.match(await p.locator('[data-band-summary="0"]').innerText(),/Size: 6.25.*Metal: 18K White Gold/s);
 assert.match(await p.locator('[data-band-summary="1"]').innerText(),/Ring size: 10.*Jewelry material: 18K/s);
 const expectedTotal=Number(products.get(new URL(p.url()).searchParams.get('setting')).variants.find(v=>v.available).price)+diamonds[0].variants[0].price+115000+190000;
 assert.ok((await p.locator('[data-flow-summary] .total').innerText()).includes((expectedTotal/100).toLocaleString('en-US',{minimumFractionDigits:2})));
 await click(p,'toggle-all-bands');await p.locator('[data-band-filter="style"]').selectOption('satin');assert.equal(await p.locator('.band-card').count(),1);
 await click(p,'band-category-diamond');await p.locator('[data-band-filter="metal"]').selectOption('rose');assert.equal(await p.locator('.band-card').count(),1);assert.match(await p.locator('.band-card').innerText(),/Rose Gold/);
 for(const width of [320,390,1024]){await p.setViewportSize({width,height:950});assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
 await p.reload();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-summary]').count(),2);assert.equal(await p.locator('[data-band-option="0"]').inputValue(),'10');
 cartItems=[{key:'unrelated',id:999,quantity:1,properties:{}}];mode=failure;await click(p,'add');
 if(failure==='partial'){await p.getByRole('alert').waitFor();assert.deepEqual(cartItems.map(i=>i.key),['unrelated']);}
 else {await p.waitForURL('**/cart');assert.equal(cartItems.length,5);const payload=posts.at(-1);assert.deepEqual(payload.items.slice(2).map(i=>[i.id,i.properties._lm_band_slot]),[[80002,'0'],[81002,'1']]);
  if(failure==='normal'){const props=payload.items[0].properties;await p.goto('https://lmny.test/pages/ring-builder?setting='+props._lm_setting_handle+'&diamond='+props._lm_diamond_handle+'&edit_group='+props._lm_ring_id);await p.locator('[data-band-summary="1"]').waitFor();await click(p,'remove-band-0');assert.equal(await p.locator('[data-band-summary="1"]').count(),1);await click(p,'add');await p.waitForURL('**/cart');assert.equal(cartItems.length,4);assert.equal(posts.at(-1).items[2].id,81002);}
 }
 mode='normal';cartItems=[];await p.close();
}
console.log('PASS two independent bands, summary options, total, photo filters, mobile overflow, restore, four-line cart, partial rollback, lost response and removing first band from edited cart.');
{
 const p=await newPage();await choosePair(p);const postCount=posts.length;
 products.get(mensBand.handle).variants[1].available=false;await click(p,'add');await p.getByRole('alert').waitFor();assert.equal(posts.length,postCount);products.get(mensBand.handle).variants[1].available=true;
 await p.reload();await p.locator('[data-band-option="0"]').waitFor();products.get(mensBand.handle).variants[1].price+=1000;await click(p,'add');await p.getByRole('alert').waitFor();assert.equal(posts.length,postCount);products.get(mensBand.handle).variants[1].price-=1000;
 await click(p,'remove-band-1');assert.equal(await p.locator('[data-band-summary="0"]').count(),1);
 // Legacy saved single-band selections remain valid.
 await p.evaluate(()=>{const key='lmRingFlowV1';const saved=JSON.parse(localStorage.getItem(key));saved.band=saved.bands[0].handle;saved.bandOptions=saved.bands[0].options;delete saved.bands;delete saved.bandSlot;localStorage.setItem(key,JSON.stringify(saved));});
 await p.reload();await p.locator('[data-band-option="0"]').waitFor();assert.equal(await p.locator('[data-band-summary]').count(),1);assert.equal(await p.locator('[data-band-option="1"]').inputValue(),'18K White Gold');
 // Identical variants are distinguished by slot rather than merged into quantity two.
 await click(p,'edit-band-1');await p.locator('[data-band-product]').selectOption(band.handle);await p.locator('[data-band-option="0"]').waitFor();await p.locator('[data-band-option="0"]').selectOption('6.25');await p.locator('[data-band-option="1"]').selectOption('18K White Gold');
 await click(p,'add');await p.waitForURL('**/cart');assert.equal(cartItems.length,4);assert.deepEqual(posts.at(-1).items.slice(2).map(i=>i.id),[80002,80002]);assert.notDeepEqual(posts.at(-1).items[2].properties,posts.at(-1).items[3].properties);await p.close();cartItems=[];
}
console.log('PASS second-band availability and price guards, independent removal, legacy restore and identical variants in distinct slots.');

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
 const recipient=await newPage();await recipient.goto(url);await recipient.waitForFunction(()=>!location.hash && document.querySelectorAll('[data-band-summary]').length===2);await recipient.locator('[data-band-summary="1"]').waitFor();assert.equal(await recipient.locator('[data-field="size"]').inputValue(),'6.5');assert.equal(await recipient.locator('[data-field="engraving"]').inputValue(),'A & B ♥ <3');assert.equal(await recipient.locator('[data-field="font"]').inputValue(),'script');assert.equal(await recipient.locator('[data-field="date"]').inputValue(),'2027-06-15');assert.match(await recipient.locator('[data-band-summary="0"]').innerText(),/Size: 6.25.*18K White Gold/s);assert.match(await recipient.locator('[data-band-summary="1"]').innerText(),/Ring size: 10.*18K/s);assert.equal(new URL(recipient.url()).hash,'');
 const saved=await recipient.evaluate(()=>JSON.parse(localStorage.getItem('lmRingFlowV1')));assert.deepEqual(saved.options,payload.options);assert.equal(saved.group,'');assert.equal(saved.editGroup,'');
 await recipient.locator('[data-field="engraving"]').fill('Recipient edit');await recipient.reload();await recipient.locator('[data-field="size"]').waitFor();assert.equal(await recipient.locator('[data-field="engraving"]').inputValue(),'Recipient edit');assert.equal(await sender.locator('[data-field="engraving"]').inputValue(),'A & B ♥ <3');
 // An explicit shared build wins over a saved build with the same products, including old cart editing state.
 await recipient.evaluate(()=>{const saved=JSON.parse(localStorage.getItem('lmRingFlowV1'));saved.group='lmny-old';saved.editGroup='lmny-old';localStorage.setItem('lmRingFlowV1',JSON.stringify(saved));});await recipient.goto(url);await recipient.waitForFunction(()=>!location.hash && document.querySelectorAll('[data-band-summary]').length===2);await recipient.locator('[data-band-summary="1"]').waitFor();assert.equal(await recipient.locator('[data-field="engraving"]').inputValue(),'A & B ♥ <3');assert.equal((await recipient.evaluate(()=>JSON.parse(localStorage.getItem('lmRingFlowV1')))).editGroup,'');
 // Current catalog prices are loaded; inactive/unknown bands cannot be introduced by a link.
 products.get(mensBand.handle).variants[1].price+=1000;const pricePage=await newPage();await pricePage.goto(url);await pricePage.locator('[data-band-summary="1"]').waitFor();assert.match(await pricePage.locator('[data-band-summary="1"]').innerText(),/1,910.00/);products.get(mensBand.handle).variants[1].price-=1000;await pricePage.close();
 const blocked={...payload,bands:[{handle:'unpublished-band',options:[]},payload.bands[1]]};const blockedUrl=new URL(url);blockedUrl.hash='build='+encodeURIComponent(JSON.stringify(blocked));await recipient.goto(blockedUrl.href);await recipient.waitForFunction(()=>!location.hash);await recipient.getByRole('alert').waitFor();assert.equal(await recipient.locator('[data-band-summary="0"]').count(),0);assert.equal(await recipient.locator('[data-band-summary="1"]').count(),1);
 for(const value of ['%not-json',encodeURIComponent(JSON.stringify({...payload,v:99})),encodeURIComponent(JSON.stringify({...payload,options:['x'.repeat(101)]}))]){const invalid=new URL(url);invalid.hash='build='+value;await recipient.goto(invalid.href);await recipient.waitForFunction(()=>!location.hash);await recipient.getByRole('alert').waitFor();assert.equal(await recipient.locator('[data-band-summary]').count(),0);assert.equal(await recipient.locator('[data-field="engraving"]').inputValue(),'');}
 // Copy-link fallback carries the same full snapshot.
 await sender.addInitScript(()=>{Object.defineProperty(navigator,'share',{value:undefined,configurable:true});Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.__copied=text;return Promise.resolve();}},configurable:true});});await sender.reload();await sender.locator('[data-band-summary="1"]').waitFor();await click(sender,'share');await sender.waitForFunction(()=>window.__copied);assert.deepEqual(JSON.parse(decodeURIComponent(new URL(await sender.evaluate(()=>window.__copied)).hash.slice(7))),payload);
 await sender.close();await recipient.close();
}
console.log('PASS full build share across isolated browsers, Unicode engraving, sizes/metals/bands/date, independent edits, saved-state precedence, current prices, unpublished band rejection, malformed links and clipboard fallback.');

for (const allowed of [false,true]) {
 const p=await newPage();
 await p.addInitScript(allowed=>{window.__events=[];window.gtag=(command,name,data,callback)=>{if(command==='get')callback('fixture-client');else if(command==='event'){window.__events.push({event:name,data});data.event_callback?.();}};window.Shopify={customerPrivacy:{analyticsProcessingAllowed:()=>allowed},analytics:{publish:(event,data)=>window.__events.push({event,data})}};navigator.share=()=>Promise.resolve();},allowed);
 await choose(p);await p.locator('[data-field="size"]').selectOption('6.5');await p.locator('[data-field="engraving"]').fill('PRIVATE INSCRIPTION');await click(p,'share');
 const events=await p.evaluate(()=>window.__events);
 if(!allowed) assert.deepEqual(events,[]);
 else {assert.ok(events.some(e=>e.event==='lmny_build_shared'));assert.ok(events.some(e=>e.event==='lmny_setting_selected'));assert.ok(events.some(e=>e.event==='lmny_diamond_selected'));assert.equal(JSON.stringify(events).includes('PRIVATE INSCRIPTION'),false);assert.ok(events.every(e=>!('url' in e.data)&&!('engraving' in e.data)));}
 const inPerson=p.getByRole('link',{name:/Book an in-person meeting/}).first();
 const virtual=p.getByRole('link',{name:/Book a virtual meeting/}).first();
 assert.equal(await inPerson.getAttribute('href'),'https://calendly.com/hello-lauramilman/30min');
 assert.equal(await virtual.getAttribute('href'),'https://calendly.com/hello-lauramilman/virtual-meeting');
 for (const link of [inPerson, virtual]) {
  assert.equal(await link.getAttribute('target'),'_blank');
  assert.match(await link.getAttribute('rel')||'','noopener');
 }
 assert.match(await p.locator('.meeting-note').innerText(),/FaceTime or Google Meet/);
 await p.close();
}
console.log('PASS consent-aware funnel events omit private personalization; Make it yours opens the Calendly viewing page.');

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
   await click(p,'start-setting');await click(p,'details-0');
   await p.locator('[data-action="select"]').first().waitFor();
   assert.deepEqual(await p.evaluate(()=>window.__events),[]);
   await p.evaluate(()=>{window.__allowed=true;document.dispatchEvent(new CustomEvent('visitorConsentCollected'));document.dispatchEvent(new CustomEvent('visitorConsentCollected'));});
   await p.waitForFunction(()=>window.__events.length===1);
   assert.equal((await p.evaluate(()=>window.__events))[0].event,'lmny_builder_opened');
   await click(p,'select');await p.waitForFunction(()=>window.__events.some(e=>e.event==='lmny_setting_selected'));
   await p.evaluate(()=>{window.__allowed=false;document.dispatchEvent(new CustomEvent('visitorConsentCollected'));});
   const count=await p.evaluate(()=>window.__events.length);await click(p,'details-0');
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
 await p.goto('https://lmny.test/pages/ring-builder?start=setting');
 await p.locator('[data-filter="shape"]').waitFor();
 await click(p,'quick-0');
 await p.locator('[data-results] .product').first().waitFor();
 await click(p,'quick-0');
 await p.locator('[data-field="size"]').waitFor();
 assert.equal(await p.locator('[data-field="size"]').inputValue(),'','a fresh start does not keep a saved size');
 assert.equal(await p.locator('[data-action="add"]').isDisabled(),true);
 await click(p,'back-step');
 await p.locator('[data-filter="shape"]').waitFor();
 assert.equal(await p.locator('h2').first().innerText(),cfg.copy.choose_setting+'.');
 await p.close();
}
console.log('PASS explicit size, price filter display and URL, setting-first back.');

await b.close();

