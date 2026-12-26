import { chromium } from 'playwright';
import { Liquid } from 'liquidjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../../../', import.meta.url).pathname;
const read = p => fs.readFileSync(root+p,'utf8');
const copy = JSON.parse(read('locales/en.default.json').replace(/^\s*\/\*[\s\S]*?\*\//,''));
const liquid = new Liquid({root:root+'snippets',extname:'.liquid'});
for (const tag of ['doc','schema']) liquid.registerTag(tag,{parse(token,tokens){while(tokens.length && tokens.shift().name!=='end'+tag){}},render(){return '';}});
liquid.registerTag('stylesheet', {
 parse(token, tokens) {
  this.css = [];
  while (tokens.length) {
   const next = tokens.shift();
   if (next.name === 'endstylesheet') break;
   this.css.push(next.getText());
  }
 },
 render() { return '<style>' + this.css.join('') + '</style>'; }
});
liquid.registerTag('form', {
 parse(token,tokens) {
  this.product = token.args.startsWith("'product'"); this.templates=[];
  this.formId = token.args.match(/\bid:\s*'([^']+)'/)?.[1] || '';
  const stream=this.liquid.parser.parseStream(tokens).on('tag:endform',()=>stream.stop()).on('template',t=>this.templates.push(t));stream.start();
 },
 *render(ctx,emitter) {
  emitter.write(this.product ? '<form id="diamond-form-test" action="/cart/add" method="post" data-product-form>' : '<form id="'+this.formId+'" class="'+(this.formId === "DiamondReserveForm" ? "lm-reserve__form" : "")+'" action="/contact" method="post">');
  yield this.liquid.renderer.renderTemplates(this.templates,ctx,emitter);emitter.write('</form>');
 }
});
liquid.registerFilter('t',(key,...args)=>{let s=key.split('.').reduce((o,k)=>o?.[k],copy)||key;for(const [k,v] of args) s=s.replaceAll('{{ '+k+' }}',v);return s;});
liquid.registerFilter('money_without_trailing_zeros',v=>'$'+Number(v/100).toLocaleString('en-US',{maximumFractionDigits:2}));
liquid.registerFilter('money',v=>'$'+Number(v/100).toLocaleString('en-US',{minimumFractionDigits:2}));
liquid.registerFilter('image_url',(image)=>typeof image==='string'?image:image.src);
liquid.registerFilter('asset_url',v=>'/assets/'+v);
liquid.registerFilter('stylesheet_tag',v=>'<link rel="stylesheet" href="'+v+'">');
liquid.registerFilter('json',v=>JSON.stringify(v));
const image = name=>({src:'https://lmny.test/images/'+name+'.jpg',alt:name});
const variant={id:123456,price:21700,sku:'TEST-DIAMOND',available:true};
const product={id:1,handle:'lg-test',url:'/products/lg-test',title:'1.01 ct Round Lab-Grown Diamond',type:'Lab-Grown Diamond',available:true,selected_or_first_available_variant:variant,variants:[variant],featured_media:image('diamond'),featured_image:image('diamond'),media:[image('diamond')],tags:[],metafields:{custom:{diamond_shape:{value:'Round'},carat_weight:{value:1.01},color:'D',clarity:'VS2',cut:'Ideal'},lmny_feed:{stock_ref:'TEST-DIAMOND',cert_url:'https://certificate.test/report',video_url:'https://media.test/stone.mp4',lab:'IGI'}}};
const setting=(id,title,prices,shape='Round',available=true,tags=['ring-setting'])=>({id,handle:'setting-'+id,title,available,tags,featured_image:image('setting-'+id),metafields:{custom:{diamond_shape:{value:shape}}},variants:prices.map(([price,available])=>({price,available}))});
const settings=[setting(2,'Round Solitaire Setting in White Gold',[[110000,false],[120000,true],[145000,true]]),setting(3,'Round Hidden Halo in Yellow Gold',[[135000,true]]),setting(4,'Petite Solitaire in Yellow Gold',[[120000,true]]),setting(5,'Unavailable setting',[[90000,false]],'Round',false),setting(6,'Oval setting',[[100000,true]],'Oval'),setting(7,'Finished ring',[[200000,true]],'Round',true,[])];
async function render({available=true,matches=true}={}) {
 const p=structuredClone(product);p.available=available;p.selected_or_first_available_variant.available=available;
 liquid.options.globals={collections:{'ring-settings':{products:matches?settings:[]}},routes:{root_url:'/',collections_url:'/collections'},shop:{url:'https://lmny.test'},request:{origin:'https://lmny.test'}};
 const html=await liquid.parseAndRender(read('sections/main-product-diamond.liquid'),{product:p,section:{id:'test',settings:{}},collections:{'ring-settings':{products:matches?settings:[]}},routes:{root_url:'/',collections_url:'/collections'},shop:{url:'https://lmny.test'},request:{origin:'https://lmny.test'},canonical_url:'https://lmny.test/products/lg-test'});
 return '<!doctype html><html><head><meta charset="utf-8"><script src="/assets/lmny-ga4.js"></script><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/theme.css"></head><body><header style="padding:18px;text-align:center;font-family:var(--font-heading);font-size:30px">Laura Milman <small style="display:block;font:10px var(--font-body);letter-spacing:5px">NEW YORK</small></header>'+html+'<div id="cart-notification" hidden>Added to cart</div><script src="/assets/ring-checkout-guard.js"></script><script src="/assets/theme.js"></script><footer style="height:160px;padding:50px">Laura Milman New York</footer></body></html>';
}
const browser=await chromium.launch({executablePath:process.env.LMNY_TEST_CHROMIUM || undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
async function pageFor(options={},width=1440,javascript=true) {
 const html=await render(options);const page=await browser.newPage({viewport:{width,height:1000},javaScriptEnabled:javascript});const posts=[];page.setDefaultTimeout(10000);
 if(options.tracking) await page.addInitScript(({allowed})=>{ window.tracked=[]; window.gtag=(command,name,data,callback)=>{if(command==='get')callback('fixture-client');else if(command==='event'){window.tracked.push({name,data});data.event_callback?.();}}; window.allowed=allowed; window.Shopify={customerPrivacy:{analyticsProcessingAllowed:()=>window.allowed},analytics:{publish:(name,data)=>{window.tracked.push({name,data});return true;}}}; },{allowed:options.allowed!==false});
 page.on('pageerror',e=>{throw e;});
 await page.route('**/*',route=>{
  const req=route.request(),url=new URL(req.url());
  if (url.hostname === 'calendly.com') return route.fulfill({contentType:'text/html',body:'<h1>Calendly booking</h1>'});
  if(req.method()==='POST'){posts.push({path:url.pathname,body:req.postDataJSON()});return route.fulfill({status:options.failCart?422:200,contentType:'application/json',body:options.failCart?'{"description":"Sold out"}':'{"id":123456,"quantity":1}'});}
  if(url.pathname==='/cart.js')return route.fulfill({contentType:'application/json',body:'{"items":[],"item_count":1}'});
  if(url.pathname.startsWith('/assets/'))return route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:read(url.pathname.slice(1))});
  if(req.resourceType()==='image') {
   const path=process.env.LMNY_DIAMOND_PREVIEW+'/'+url.pathname.split('/').pop();
   return route.fulfill({contentType:'image/jpeg',body:process.env.LMNY_DIAMOND_PREVIEW && fs.existsSync(path)?fs.readFileSync(path):pixel});
  }
  if(url.pathname==='/checkout')return route.fulfill({contentType:'text/html',body:'<h1>Checkout test</h1>'});
  if(url.hostname!=='lmny.test')return route.abort();
  return route.fulfill({contentType:'text/html',body:html});
 });
 await page.goto('https://lmny.test/products/lg-test');return {page,posts};
}
for(const width of [1440,390,320]) {
 const {page:p,posts}=await pageFor({},width);
 assert.equal(await p.locator('[data-diamond-choice]').isVisible(),true);
 assert.equal(await p.locator('[data-diamond-choice] input:checked').inputValue(),'diamond','Diamond only is chosen first');
 assert.deepEqual(await p.locator('[data-diamond-choice] input').evaluateAll(i=>i.map(x=>x.value)),['diamond','ring']);
 assert.equal(await p.locator('[data-diamond-buy] .atc-btn').first().isVisible(),true,'Add diamond to cart shows without a click');
 assert.equal(await p.locator('[data-diamond-build]').isVisible(),false);
 assert.equal(await p.locator('[data-diamond-settings]').isVisible(),true,'matching settings stay on show');
 const bookingLinks = p.locator('.product-appointment-links a');
 assert.equal(await bookingLinks.count(), 1);
 assert.equal((await bookingLinks.innerText()).trim(), 'Book a Private Viewing');
 assert.equal(await bookingLinks.evaluate(link => link.origin + link.pathname), 'https://calendly.com/hello-lauramilman/virtual-meeting');
 assert.match(await p.locator('.dpdp-service__meet > p').innerText(), /in New York City or by video call/);
 const askBox = await p.locator('.dpdp-service__meet').getByRole('link', { name: 'Ask about this diamond' }).boundingBox();
 const bookingBox = await bookingLinks.boundingBox();
 if (width >= 600) assert.ok(Math.abs(bookingBox.y - askBox.y) < 2, 'booking and question sit on one row');
 else assert.ok(askBox.y > bookingBox.y + 20, 'booking and question stack on a narrow screen');
 assert.equal(await p.locator('.dsp__card').count(),3);
 const first=p.locator('.dsp__card').first();assert.match(await first.innerText(),/Setting from \$1,200/);assert.match(await first.innerText(),/With this diamond from \$1,417/);
 for(const link of await p.locator('.dsp__link, .dsp__all, [data-diamond-build] a').evaluateAll(links=>links.map(a=>a.href))) {const u=new URL(link);assert.equal(u.pathname,'/pages/ring-builder');assert.equal(u.searchParams.get('diamond'),'lg-test');}
 const cardURL=new URL(await first.locator('a').getAttribute('href'),'https://lmny.test');assert.equal(cardURL.searchParams.get('setting'),'setting-2');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 const tops=await p.locator('.dpdp__stat').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().top));assert.equal(new Set(tops).size,1);
 if(process.env.LMNY_DIAMOND_PREVIEW && width!==320){await p.locator('.dsp').scrollIntoViewIfNeeded();await p.evaluate(()=>window.scrollTo(0,0));await p.screenshot({path:process.env.LMNY_DIAMOND_PREVIEW+'/build-'+width+'.png',fullPage:true});await p.locator('.dpdp-service__meet').screenshot({path:process.env.LMNY_DIAMOND_PREVIEW+'/viewing-'+width+'.png'});}
 await p.locator('[data-diamond-choice] input[value="diamond"]').focus();await p.keyboard.press('ArrowRight');
 assert.equal(await p.locator('[data-diamond-build]').isVisible(),true);assert.equal(await p.locator('[data-diamond-buy]').isVisible(),false);
 await p.keyboard.press('ArrowLeft');
 assert.equal(await p.locator('[data-diamond-buy]').isVisible(),true);assert.equal(await p.locator('[data-diamond-settings]').isVisible(),true);
 await p.locator('[data-diamond-buy] .atc-btn').first().click();await p.waitForFunction(()=>document.querySelector('[data-diamond-buy] .atc-btn').textContent.includes('Added'));
 assert.deepEqual(posts,[{path:'/cart/add.js',body:{id:123456,quantity:1}}]);
 if(width<600) {
  await p.locator('.dpdp__specifications').scrollIntoViewIfNeeded();await p.locator('[data-diamond-dock]').waitFor({state:'visible'});
  assert.equal(await p.locator('[data-diamond-dock-buy]').isDisabled(),true);
  await p.waitForFunction(()=>!document.querySelector('[data-diamond-dock-buy]').disabled);
  await p.locator('[data-diamond-dock-buy]').click();await p.waitForFunction(()=>document.querySelector('[data-diamond-buy] .atc-btn').textContent.includes('Added'));assert.equal(posts.length,2);
 }
 await p.locator('[data-diamond-choice] input[value="ring"]').check();assert.equal(await p.locator('[data-diamond-buy]').isVisible(),false);
 await p.locator('.dsp').evaluate(el=>el.scrollIntoView({block:'start'}));if(width<600){await p.locator('[data-diamond-dock-build]').waitFor({state:'visible'});assert.equal(await p.locator('[data-diamond-dock-buy]').isVisible(),false);}
 await p.close();
}
console.log('PASS desktop/390px/320px choice, keyboard, compact stats, current available prices, matching active settings, diamond handoff, native cart payload and sticky action state.');
for(const options of [{available:false},{matches:false}]) {
 const {page:p}=await pageFor(options,390);assert.equal(await p.locator('[data-diamond-choice]').count(),0);assert.equal(await p.locator('[data-diamond-build]').count(),0);assert.equal(await p.locator('[data-diamond-buy]').isVisible(),true);
 assert.equal(await p.locator('.product-appointment-links').count(), options.available === false ? 0 : 1);
 assert.equal(await p.locator('[data-diamond-buy] .atc-btn').first().isDisabled(),options.available===false);await p.close();
}
{const {page:p,posts}=await pageFor();await p.locator('[data-diamond-choice] input[value="diamond"]').check();await p.locator('[data-buy-now]').click();await p.waitForURL('**/checkout');assert.equal(posts.length,1);assert.equal(posts[0].body.id,123456);await p.close();}
{const {page:p}=await pageFor({},390,false);assert.equal(await p.locator('[data-diamond-choice]').isVisible(),false);assert.equal(await p.locator('[data-diamond-buy]').isVisible(),true);assert.equal(await p.locator('[data-diamond-build] a').isVisible(),true);await p.close();}
console.log('PASS unavailable/no-matching-setting fallback, native Buy now checkout, no-JavaScript purchase paths.');
{
 const {page:p}=await pageFor({},390);
 const bookingLinks = p.locator('.product-appointment-links a');
 const booking = p.locator('.pdp-dialog--booking');
 const frame = booking.locator('iframe');
 assert.equal(await frame.getAttribute('src'), null);
 for (const link of await bookingLinks.all()) {
  const title = await link.textContent();
  await link.click();
  assert.equal(await booking.isVisible(), true);
  assert.equal(await booking.getByRole('heading').textContent(), title);
  const bookingUrl = new URL(await frame.getAttribute('src'));
  const directUrl = new URL(await link.getAttribute('href'));
  assert.equal(bookingUrl.origin + bookingUrl.pathname, directUrl.origin + directUrl.pathname);
  const productNote = product.title + '\nhttps://lmny.test' + product.url;
  assert.equal(directUrl.searchParams.get('a1'), productNote);
  assert.equal(bookingUrl.searchParams.get('a1'), productNote);
  assert.equal(bookingUrl.searchParams.get('embed_domain'), 'lmny.test');
  await frame.contentFrame().getByRole('heading', { name: 'Calendly booking' }).waitFor();
  if (process.env.LMNY_DIAMOND_PREVIEW) await booking.screenshot({ path: process.env.LMNY_DIAMOND_PREVIEW + '/booking-dialog.png' });
  assert.equal(p.url(), 'https://lmny.test/products/lg-test');
  await booking.getByRole('button', { name: 'Close' }).click();
  assert.equal(await booking.isVisible(), false);
  assert.equal(await link.evaluate(element => element === document.activeElement), true);
 }
 const ask = p.locator('.dpdp-service__meet').getByRole('link', { name: 'Ask about this diamond' });
 assert.equal(await p.locator('#PdpAskForm').count(), 1);
 await ask.click();
 const question = p.getByRole('dialog', { name: 'Ask about this diamond' });
 assert.equal(await question.isVisible(), true);
 assert.equal(await question.locator('[name="contact[stock_number]"]').getAttribute('value'), 'TEST-DIAMOND');
 assert.equal(await question.getByLabel('Your question').isVisible(), true);
 await p.keyboard.press('Escape');
 assert.equal(await question.isVisible(), false);
 const compare = p.getByRole('link', { name: 'Ask Laura to compare three diamonds for your budget' });
 const video = p.getByRole('link', { name: 'Request a personal video' });
 await video.click();
 assert.equal(await question.locator('[data-piece-intent]').inputValue(), 'video');
 await p.keyboard.press('Escape');
 assert.equal(await video.evaluate(element => element === document.activeElement), true);
 await compare.click();
 assert.equal(await question.locator('[data-piece-intent]').inputValue(), 'compare');
 assert.equal(await question.isVisible(), true);
 assert.equal(await question.getByText(/tell us your budget, preferred shape and size/).isVisible(), true);
 await p.keyboard.press('Escape');
 assert.equal(await compare.evaluate(element => element === document.activeElement), true);
 await p.close();
}
console.log('PASS popup booking, focus restoration, and the email form for diamond questions and comparisons.');
for (const allowed of [true,false]) {
 const {page:p}=await pageFor({tracking:true,allowed});
 assert.equal(await p.evaluate(()=>tracked.length),allowed?1:0);
 await p.locator('[data-diamond-choice] input[value="diamond"]').check();
 await p.locator('[data-diamond-buy] .atc-btn').first().click();
 await p.waitForFunction(()=>document.querySelector('[data-diamond-buy] .atc-btn').textContent.includes('Added'));
 let events=await p.evaluate(()=>tracked);
 assert.deepEqual(events.map(e=>e.name),allowed?['lmny_diamond_purchase_viewed','lmny_diamond_cart_attempted','lmny_diamond_added_to_cart']:[],'Diamond only is already chosen, so adding needs no mode switch');
 if(!allowed){await p.evaluate(()=>{window.allowed=true;document.dispatchEvent(new Event('visitorConsentCollected'));});assert.deepEqual(await p.evaluate(()=>tracked.map(e=>e.name)),['lmny_diamond_purchase_viewed']);}
 await p.evaluate(()=>{window.allowed=false;document.dispatchEvent(new Event('visitorConsentCollected'));});
 const count=await p.evaluate(()=>tracked.length);
 await p.locator('[data-diamond-choice] input[value="ring"]').check();
 assert.equal(await p.evaluate(()=>tracked.length),count);
 await p.close();
}
{
 const {page:p}=await pageFor({tracking:true});
 await p.evaluate(()=>document.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault();}));
 for(const selector of ['.dsp__all','.dsp__link']) await p.locator(selector).first().click();
 assert.equal((await p.evaluate(()=>tracked)).some(e=>e.name==='lmny_purchase_mode_selected'),false,'setting cards start a ring without switching mode');
 await p.locator('[data-diamond-choice] input[value="ring"]').check();
 await p.locator('[data-diamond-build] a').first().click();
 const events=await p.evaluate(()=>tracked);
 assert.deepEqual(events.filter(e=>e.name==='lmny_ring_builder_started').map(e=>e.data.entry_point),['all_settings','setting_card','main_cta']);
 assert.equal(events.filter(e=>e.name==='lmny_setting_selected').length,1);
 assert.equal(events.filter(e=>e.name==='lmny_purchase_mode_selected').length,1);
 await p.close();
}
for (const [selector,entryPoint] of [['[data-diamond-buy] .atc-btn','add_to_cart'],['[data-buy-now]','buy_now']]) {
 const {page:p}=await pageFor({tracking:true,failCart:true});
 await p.locator('[data-diamond-choice] input[value="diamond"]').check();
 await p.locator(selector).first().click();
 await p.waitForFunction(()=>tracked.some(e=>e.name==='lmny_diamond_cart_failed'));
 const [,attempt,failure]=await p.evaluate(()=>tracked);
 assert.equal(attempt.name,'lmny_diamond_cart_attempted');
 assert.equal(attempt.data.entry_point,entryPoint);
 assert.equal(failure.name,'lmny_diamond_cart_failed');
 assert.equal(failure.data.entry_point,entryPoint);
 assert.equal(failure.data.failure_reason,'inventory_unavailable');
 assert.equal(await p.evaluate(()=>tracked.some(e=>e.name==='lmny_diamond_added_to_cart')),false);
 await p.close();
}
console.log('PASS choice tracking, successful/failed cart, builder entry points, consent grant/revocation and no action replay.');
// Use synthetic search results and Shopify responses. Never touch a real cart.
for (const width of [390, 1440]) {
 const page = await browser.newPage({viewport:{width,height:840}});
 page.setDefaultTimeout(5000);
 const kind = width === 390 ? 'lab' : 'natural';
 const prefix = kind === 'lab' ? 'lg-' : 'nd-';
 const stones = ['Oval','Round','Pear','Emerald'].map((shape,i) => ({
  kind, shape, stock_ref:String(i+1), carat:2+i/10, color:'F', clarity:'VS1',
  cut:'Excellent', lab:'IGI', cert_number:'12345678900'+i, retail_usd:900, image_urls:[],
 }));
 const reserve = await liquid.parseAndRender(read('snippets/diamond-reserve-form.liquid'), {form:{}});
 const section = read('sections/diamond-filter.liquid');
 const tools = section.slice(section.indexOf('<div class="lm-priorities"'),section.indexOf('<div id="lm-diamond-results"'));
 const scales = await Promise.all(['color','clarity'].map(name=>liquid.parseAndRender(
  read('snippets/diamond-api-scale.liquid'),{name,title:name,order:name==='color'?['I','H','G','F','E','D']:['SI1','VS2','VS1','VVS2','VVS1','IF','FL']})));
 const requests = [];
 let recommending = false;
 const checks = [];
 await page.route('**/*', async route => {
  const path = new URL(route.request().url()).pathname;
  if (path === '/inventory') requests.push(new URL(route.request().url()).searchParams);
  if (path === '/inventory') return route.fulfill({json:{total:4,total_pages:1,stones}});
  if (path.startsWith('/products/')) {
   const handle = path.split('/').pop().replace(/\.js$/, '');
   checks.push(handle);
   return route.fulfill({json:{
    handle:handle === prefix+'3' ? 'another-stone' : handle,
    variants:[{id:123,price:recommending ? 90000 : 112345,available:handle !== prefix+'2'}],
   }});
  }
  return route.fulfill({contentType:'text/html',body:`
   <meta name="viewport" content="width=device-width, initial-scale=1">
   <div class="lm-dfilter" id="lm-diamond-api" data-kind="${kind}" data-api-base="https://lmny.test/inventory">
    <form id="DiamondFilterForm"><div hidden><label class="lm-shape"><input type="checkbox" value="Oval" checked></label><div data-range-key="price"><input data-range-min value="0"><input data-range-max value="2500"></div>${scales.join("")}</div><button type="submit">Search</button></form>${tools}
    <div id="lm-diamond-results" class="lm-dfilter__results-host"></div>${reserve}
   </div>`});
 });
 await page.goto('https://lmny.test/collections/diamonds?colors=I');
 await page.addStyleTag({content:read('assets/theme.css')});
 await page.addStyleTag({content:read('assets/diamond-filter.css')});
 await page.addScriptTag({content:read('assets/diamond-storefront.js')});
 const boxes = page.locator('[data-pick]');
 const open = page.locator('[data-compare]');
 const dialog = page.locator('dialog.lm-compare');
 await boxes.nth(0).check();
 assert.ok(await open.isDisabled());
 const choose = async key => {
  await page.locator('[data-priority="'+key+'"]').click();
  await page.waitForSelector('[data-pick]:checked',{state:'attached'});
  return new URL(page.url()).searchParams;
 };
 const count = requests.length;
 await page.locator('[data-layout="list"]').click();
 assert.equal(requests.length,count);
 assert.ok(await boxes.first().isChecked());
 const value = await choose('value');
 assert.equal(value.get('colors'),'H,G');
 assert.equal(value.get('clarities'),'VS2,VS1');
 assert.equal(value.get('max_price'),'2500');
 assert.equal(value.get('shapes'),'Oval');
 assert.equal(requests.at(-1).get('sort'),'price_asc');
 assert.equal(requests.at(-1).get('colors'),'H,G');
 assert.ok(await page.locator('#lm-diamond-results').evaluate(el=>el.classList.contains('lm-list-mode')));
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 const best = await choose('quality');
 assert.equal(best.get('colors'),'F,E,D');
 assert.equal(best.get('clarities'),'VVS2,VVS1,IF,FL');
 const largest = await choose('size');
 assert.equal(largest.get('sort'),'carat_desc');
 assert.equal(largest.get('colors'),'I');
 assert.equal(largest.get('max_price'),'2500');
 assert.equal((await choose('size')).get('sort'),null);
 await page.locator('[data-layout="grid"]').click();
 assert.ok(await boxes.first().isChecked());
 assert.equal(await page.evaluate(()=>localStorage.getItem('lmny.diamonds.layout')),'grid');
 const old = await boxes.first().elementHandle();
 await page.getByText('Search',{exact:true}).click();
 await page.waitForFunction(el => !el.isConnected, old);
 assert.ok(await boxes.first().isChecked());
 await boxes.nth(1).check();
 await boxes.nth(2).check();
 assert.ok(await boxes.nth(3).isDisabled());
 assert.equal(checks.length,0);
 await open.click();
 await dialog.getByText('Unavailable',{exact:true}).waitFor();
 await dialog.getByText('Unable to verify',{exact:true}).waitFor();
 await dialog.locator('td').filter({hasText:'$1,123.45'}).waitFor();
 assert.equal(await dialog.locator('a').count(),1);
 assert.equal(await dialog.locator('a').getAttribute('href'),'/products/'+prefix+'1?variant=123');
 assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().width <= innerWidth));
 await dialog.getByRole('button',{name:'Remove diamond C'}).click();
 assert.ok(await boxes.nth(3).isEnabled());
 await open.click();
 assert.equal(await dialog.locator('thead th').count(),3);
 await dialog.locator('[data-review-picks]').click();
 const inquiry = page.locator('#DiamondReserveDialog');
 await inquiry.waitFor();
 const bounds = await inquiry.boundingBox();
 assert.ok(Math.abs(bounds.x + bounds.width/2 - width/2) <= 1);
 assert.ok(Math.abs(bounds.y + bounds.height/2 - 420) <= 1);
 assert.ok(await inquiry.evaluate(el=>el.scrollWidth <= el.clientWidth));
 assert.equal(await inquiry.locator('li').count(),2);
 assert.equal(await inquiry.locator('[data-reserve-url-field]').inputValue(),
  [1,2].map(i=>'https://lmny.test/products/'+prefix+i).join('\n'));
 assert.equal(await inquiry.locator('[data-reserve-stock-field]').inputValue(),'1, 2');
 assert.equal(await inquiry.locator('[name="contact[request_type]"]').inputValue(),'Diamond comparison');
 await inquiry.locator('[data-reserve-close]').click();
 await page.locator('.lm-stone-card__reserve').first().click();
 assert.equal(await inquiry.locator('li').count(),0);
 assert.equal(await inquiry.locator('[name="contact[request_type]"]').inputValue(),'Diamond question');
 await page.keyboard.press('Escape');
 await inquiry.waitFor({state:'hidden'});
 await open.click();
 await page.keyboard.press('Escape');
 await dialog.waitFor({state:'hidden'});
 await page.locator('[data-clear]').click();
 assert.equal(await page.locator('[data-pick]:checked').count(),0);
 // Stale price, sold stone and wrong handle must all fail closed.
 const recommend = page.getByRole('button',{name:'Recommend diamonds'});
 await recommend.click();
 await page.getByText(/couldn’t confirm these prices/).waitFor();
 assert.equal(await page.locator('[data-pick]:visible').count(),4);
 recommending = true;
 await boxes.first().check();
 await page.getByLabel('My diamond priority').selectOption('size');
 await recommend.click();
 const restore = page.getByRole('button',{name:'Show all results'});
 await restore.waitFor();
 const visible = () => page.locator('[data-pick]:visible').evaluateAll(items=>items.map(el=>el.dataset.pick));
 assert.deepEqual(await visible(),[prefix+'4',prefix+'1']);
 assert.ok(await page.locator('[data-pick="'+prefix+'1"]').isChecked());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await restore.click();
 assert.deepEqual(await visible(),[1,2,3,4].map(i=>prefix+i));
 await page.getByLabel('My diamond priority').selectOption('unit');
 await recommend.click();
 await restore.waitFor();
 assert.match(await page.locator('.lm-shortlist-reason').first().innerText(),/391\.30 per carat/);
 await page.getByLabel('My diamond priority').selectOption('price');
 await recommend.click();
 await restore.waitFor();
 assert.deepEqual(await visible(),[prefix+'1',prefix+'4']);
 await page.getByText('Search',{exact:true}).click();
 await page.waitForSelector('[data-pick]:visible');
 assert.equal(await page.locator('.lm-shortlist-reason').count(),0);
 await page.close();
}
console.log('PASS mobile and desktop diamond selection, comparison, current prices and unavailable offers.');
// Render the actual header menu markup, including Shopify's global collections.
{
 const source = read('sections/header.liquid');
 const pillars = source.slice(source.indexOf('{%- capture caret'),source.indexOf('<div class="lmhh__mextra">'));
 const collections = Object.fromEntries(['engagement-rings','lab-grown-engagement-rings','finished-engagement-rings',
  'ring-settings','wedding-bands','mens-wedding-bands','solitaire-engagement-rings'].map(handle =>
   [handle,{url:'/collections/'+handle,products_count:1}]));
 const menu = await liquid.parseAndRender(pillars, {}, {globals:{collections}});
 const styles = await liquid.parseAndRender(source.match(/<style>[\s\S]*?<\/style>/)[0],{section:{settings:{}}});
 for (const width of [390,1200,1440]) {
  const page = await browser.newPage({viewport:{width,height:850}});
  await page.setContent('<!DOCTYPE html>'+styles+
   '<header class="header"><nav class="nav nav--open">'+menu+'</nav></header>');
  const buttons = page.locator('.nav__item-link');
  const labels = (await buttons.allTextContents()).map(s=>s.trim().toLowerCase());
  assert.deepEqual(labels.slice(0,3),['loose diamonds','engagement rings','wedding']);
  const rings = page.locator('[data-engagement-menu]');
  if (width < 1200) await rings.evaluate(el=>el.parentElement.classList.add('open'));
  await buttons.nth(1).focus();
  await rings.waitFor({state:'visible', timeout:5000});
  const urls = await rings.locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href')));
  for (const path of ['/collections/engagement-rings','/collections/finished-engagement-rings',
   '/collections/solitaire-engagement-rings','/collections/engagement-rings/halo',
   '/pages/ring-builder?start=diamond','/pages/ring-builder?start=setting']) assert.ok(urls.includes(path),path);
  assert.ok(urls.every(url=>url && !url.includes('wedding-bands')));
  assert.equal(await page.locator('[data-wedding-menu] a[href="/collections/wedding-bands"]').count(),1);
  assert.ok(await buttons.evaluateAll(items=>items.every(el=>el.getBoundingClientRect().left>=0 && el.getBoundingClientRect().right<=innerWidth)));
  await page.close();
 }
}
console.log('PASS separate engagement and wedding navigation on mobile and desktop.');
// Exercise the collection toolbar with the real card markup, independent of the filter drawer.
{
 const source = read('sections/main-collection.liquid');
 const toolbar = source.slice(source.indexOf('<div class="lm-collection__toolbar'), source.indexOf('<!-- Active filter pills -->'));
 const grid = source.slice(source.indexOf('<div class="products-grid lm-collection__grid'), source.indexOf('<div class="lm-collection__empty lm-collection__empty--filtered'));
 const script = source.split('<script>')[1].split('var noResultsEl')[0];
 const styles = source.split('<style>')[1].split('</style>')[0];
 const products = [1,2,3,4].map(i => ({
  title:'3.01ct Emerald Lab-Grown Diamond — F VVS2, IGI Certified',
  url:'/products/stone-'+i, price:135000+i, type:'Lab-Grown Diamond', tags:[], images:[],
 }));
 const render = suffix => liquid.parseAndRender(
  '<style>'+styles+'</style>'+toolbar+grid+'<script>'+script+'})();</script>',
  {template:{suffix}, collection:{products, products_count:100, sort_by:'price-ascending'}, paginate:{pages:5,current_page:2,current_offset:4}}
 );
 assert.ok(!(await render('jewelry')).includes('StoneViews'));
 const html = '<style>'+read('assets/theme.css')+'</style>'+await render('diamond-seo');
 for (const width of [320,390,820,1280]) {
  const page = await browser.newPage({viewport:{width,height:800}});
  if (width===320) await page.addInitScript(()=>{
   Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked');}});
  });
  const url = 'https://store.test/collections/diamonds?page=2&sort_by=price-ascending';
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}));
  await page.goto(url);
  const columns = () => page.locator('#productsGrid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
  const list = page.getByRole('button',{name:'List',exact:true});
  assert.ok(await columns()>1);
  await list.press('Space');
  assert.equal(await columns(),1);
  assert.equal(await list.getAttribute('aria-pressed'),'true');
  assert.equal(page.url(),url);
  assert.equal(await page.locator('.product-card__title a').first().getAttribute('href'),products[0].url);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.reload();
  assert.equal(await columns()===1,width!==320);
  await page.getByRole('button',{name:'Grid',exact:true}).click();
  assert.ok(await columns()>1);
  await page.close();
 }
}
console.log('PASS permanent diamond grid/list layout, keyboard, persistence and blocked storage.');
await browser.close();

