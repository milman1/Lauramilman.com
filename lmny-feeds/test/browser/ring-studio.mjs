import fs from 'node:fs';
import assert from 'node:assert/strict';

const read=path=>fs.readFileSync(new URL('../../../'+path,import.meta.url));
const html=read('templates/page.ring-studio.liquid').toString()
 .replace(/\{\{ '([^']+)' \| asset_url( \| json)? \}\}/g,(_,file,json)=>json?JSON.stringify('/assets/'+file):'/assets/'+file)
 .replace(/\{\{.*?\}\}|\{%.*?%\}/g,'');
const settings=['oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-09-ct','setting-for-9209736626247-rg7551','other-round'].map((handle,i)=>({
 handle,shape:i?'Round':'Oval',title:i?'Round Solitaire Engagement Ring Setting in 14K Yellow Gold':'Oval Hidden Halo',
 image:'/assets/lmny-studio-metals.png',setting:true,available:true,
 variants:['14K Yellow Gold','Platinum','18K Yellow Gold'].map((metal,k)=>({
  options:['6.25',metal],price:[147600,197600,172600][k],available:true
 }))
}));
// Keep the solitaire fallback fixture separate from the full metal selection.
settings[2].title='Round Halo Engagement Ring Setting in 14K Yellow Gold';
for(const karat of ['14K','18K']) for(const color of ['White','Rose']) {
 settings[2].variants.push({options:['Made to order',karat+' '+color+' Gold'],price:karat==='14K'?147600:172600,available:true});
}
export async function testStudio(browser,flow){
 await checkStudioEntry(browser);
 for(const [width,height] of [[390,844],[1440,960]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:width<600,hasTouch:width<600});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6500);
  await page.route('**/*',route=>{
   const {pathname,searchParams:q}=new URL(route.request().url());
   if(pathname==='/assets/ring-builder-flow.js')return route.fulfill({contentType:'text/javascript',body:read(pathname.slice(1))});
   if(pathname==='/products/lg-pinned')return route.fulfill({json:{handle:'lg-pinned',title:'2.77 ct Round E VS1',shape:'Round',type:'Lab-Grown Diamond',available:true,variants:[{available:true,price:123400}]}});
   if(pathname==='/pages/ring-builder'&&route.request().isNavigationRequest()&&q.get('view')!=='ring-studio')
    return route.fulfill({contentType:'text/html',body:q.get('step')==='review'?'<p>review</p>':flow});
   if(q.get('view')==='ring-studio')return route.fulfill({contentType:'text/html',body:html});
   if(pathname==='/pages/ring-builder')return route.fulfill({body:'<script data-flow-config>'+JSON.stringify({currency:'USD',catalogPages:width===390?2:1,catalogPath:'/collections/ring-settings',settings:width===390?settings.slice(0,2):settings,apiBase:'/stones'})+'</script>'});
   if(pathname==='/collections/ring-settings'){
    const page=Number(q.get('page'));
    return route.fulfill({json:q.get('view')==='studio-settings'?{page,pages:2,items:page===1?settings.slice(0,2):settings.slice(2)}:{page,pages:1,clips:{}}});
   }
   if(pathname==='/stones'){
    const carat=Number(q.get('min_carat')||1);
    return route.fulfill({json:{total_pages:1,stones:carat>=5?[]:[{shape:q.get('shape'),kind:q.get('kind'),color:'E',clarity:'VS1',lab:'IGI',stock_ref:'demo'+carat,retail_usd:carat*300,carat}]}});
   }
   if(pathname.startsWith('/assets/lmny-')&&!pathname.endsWith('ga4.js'))return route.fulfill({body:read(pathname.slice(1)),contentType:pathname.endsWith('js')?'application/javascript':pathname.endsWith('png')?'image/png':'image/webp'});
   return route.abort();
  });
  const base='https://studio.test/pages/ring-builder';
  const visit=async query=>{await page.goto(base+query,{waitUntil:'commit'});await page.waitForURL(/view=ring-studio/)};
  await visit('');
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const total=async value=>page.locator('#price').filter({hasText:value}).waitFor();
  const press=async(id,text)=>page.locator('#'+id).getByRole('button',{name:text,exact:true}).click();
  await total('$2,076');await fit();
  await page.locator('#model').waitFor();
  const frame=()=>page.locator('#model').evaluate(c=>c.toDataURL());
  const initial=await frame();
  assert.ok(initial.length>20000);
  const shot=await page.screenshot({type:'jpeg',quality:45});
  console.log('STUDIO-'+width+' '+shot.toString('base64').match(/.{1,6000}/g).join('\n')+'\nEND-STUDIO');
  assert.equal(await page.isVisible('#list'),false);
  await press('sizes','6.25');
  await press('purity','18K Gold');await total('$2,326');
  await press('purity','Platinum');await total('$2,576');
  assert.equal(await page.inputValue('#finger'),'6.25 / Platinum');
  assert.ok(initial!==await frame());
  await press('weights','3 ct');await total('$2,876');
  const angle=await frame();await press('views','Side');assert.ok(angle!==await frame());
  await press('views','Top');await press('views','Toggle zoom');
  await press('views','Angle');
  const full=await frame();
  await page.click('#turn');
  await page.locator('#turn[aria-pressed="true"]').waitFor();
  await page.waitForFunction(()=>document.querySelector('#model').width===320);
  assert.notEqual(await frame(),full);
  await page.locator('#turn[aria-pressed="false"]').waitFor({timeout:30000});
  assert.equal(await frame(),full);
  await page.locator('#model').press('ArrowRight');
  await page.waitForFunction(before=>{
   const c=document.querySelector('#model');
   return c.width>320&&c.toDataURL()!==before;
  },full);
  assert.notEqual(await frame(),full);
  await page.click('#save');
  const u=new URL(await page.getAttribute('#reopen','href'));
  assert.equal(u.href,await page.getAttribute('#check','href'));
  const build=JSON.parse(decodeURIComponent(u.hash.slice(7)));
  assert.deepEqual([build.size,build.options[1],build.diamond,build.setting],['6.25','Platinum','lg-demo3',settings[1].handle]);
  await page.locator('#cuts button').filter({hasText:'Oval'}).click();
  await page.locator('#ct').filter({hasText:'3 ct Oval'}).waitFor();await fit();
  await press('origins','Natural');
  await page.locator('#check[href*="nd-demo3"]').waitFor({state:'attached'});
  await press('weights','5+ ct');
  await page.locator('#warning').filter({hasText:'No matching'}).waitFor();
  assert.equal(await page.getAttribute('#check','href'),null);
  await page.click('#backlist');await fit();
  await page.fill('#term','other-round');
  await page.click('#cards button');
  await page.click('#turn');
  await page.click('#photo');
  assert.equal(await page.getAttribute('#turn','aria-pressed'),'false');
  await page.click('#spin');await page.locator('#model').waitFor();
  await page.click('#photo');await page.locator('#visual img').waitFor();
  assert.match(await page.getAttribute('#product','href'),/other-round$/);
  await visit('?start=setting');await page.locator('#cards button').first().waitFor();
  assert.equal(await page.locator('#cards button').count(),3);
  assert.equal(await page.locator('#cards button').filter({hasText:'360° Preview'}).count(),3);
  await visit('?setting=other-round');await total('$2,076');
  await press('sizes','6.25');
  for(const k of ['14K','18K']){
   if(k==='18K')await press('purity','18K Gold');
   for(const color of ['White','Rose','Yellow']){
    await press('swatches',color);
    await total(k==='14K'?'$2,076':'$2,326');
    assert.equal(await page.inputValue('#finger'),'6.25 / '+k+' '+color+' Gold');
   }
  }
  await press('purity','Platinum');await total('$2,576');await fit();

  assert.match(await page.getAttribute('#product','href'),/other-round$/);
  await visit('?diamond=lg-pinned');await page.locator('#cards button').first().waitFor();
  assert.equal(await page.locator('#cards button').count(),2);
  await page.locator('#cards button').first().click();await total('$2,710');
  await press('purity','Platinum');await press('sizes','6.25');await total('$3,210');await fit();
  assert.equal(await page.isVisible('#weights'),false);
  await page.click('#cart');await page.waitForURL(/step=review/);
  const review=JSON.parse(decodeURIComponent(new URL(page.url()).hash.slice(7)));
  assert.deepEqual([review.diamond,review.size,review.options[1]],['lg-pinned','6.25','Platinum']);
  await visit('?view=ring-studio&preview=solitaire&shape=Round&weight=3&alloy=Platinum');
  await total('$2,876');
  assert.equal(await page.inputValue('#weight'),'3');
  assert.equal(await page.inputValue('#metal'),'Platinum');
  await visit('?view=ring-studio&preview=solitaire&shape=Round&weight=4&alloy=14K+Rose+Gold');
  await page.locator('#metalNote').filter({hasText:'14K Rose Gold'}).waitFor();
  assert.equal(await page.inputValue('#metal'),'@request');
  assert.equal(await page.textContent('#cart'),'Request a quote');
  assert.equal(await page.getAttribute('#check','href'),null);
  await visit('?diamond=lg-missing');
  await page.locator('#source').filter({hasText:'could not confirm'}).waitFor();
  assert.equal(await page.locator('#cards button').count(),0);
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Ring Studio '+width+'x'+height);
 }
}

async function checkStudioEntry(browser){
 const page=await browser.newPage();
 const css=['lmny-home.css','lmn-home.css'].map(name=>read('assets/'+name).toString()).join('\n');
 const index=read('templates/index.json').toString();
 const {sections,order}=JSON.parse(index.slice(index.indexOf('{')));
 const at=order.indexOf('cuts');
 assert.deepEqual(order.slice(at,at+3),['cuts','studio','house']);
 assert.equal(order.filter(id=>id==='studio').length,1);
 const picks=sections.edit.block_order.map(key=>sections.edit.blocks[key].settings).filter(s=>s.group==='high');
 assert.ok(!picks.some(p=>p.product.includes('bc14ybgmq400bew')));
 assert.equal(picks[3].product,'marquise-and-pear-shape-lab-grown-diamond-drop-earrings');
 const panel=(name)=>read('sections/lmn-'+name+'.liquid').toString()
  .split('<section ')[1].split('<div class="lmn-head')[0].split('</section>')[0]
  .replace(/\{%[- ]*render 'lmh-img'.*?%\}/g,()=>'<img alt="" src="data:image/'+('jpeg')+';base64,'+read('assets/'+(name==='studio'?sections.studio.settings.image_asset:'fine-jewelry-model-earrings.jpg')).toString('base64')+'">')
  .replace(/\{\{ st\.(\w+)[^}]*\}\}/g,(_,key)=>sections[name].settings[key]||'')
  .replace(/\{%.*?%\}|\{\{.*?\}\}/g,'');
 await page.route('https://studio.test/',route=>route.fulfill({contentType:'text/html',body:'<p>home</p>'}));
 await page.goto('https://studio.test/');
 await page.setContent('<!doctype html><style>body{margin:0}'+css+'</style><div class="shopify-section"><section '+panel('studio')+'</section></div><div class="shopify-section"><section '+panel('edit')+'</div></section></div>');
 let loads=0;
 await page.route('**/model.js',r=>{loads++;return r.fulfill({contentType:'text/javascript',body:read('assets/lmny-ring-model.js')})});
 await page.locator('.lmn-try__stage').evaluate(el=>el.dataset.renderer='/model.js');
 await page.addScriptTag({content:read('assets/lmn-studio-preview.js').toString()});
 assert.equal(loads,0);
 for(const width of [320,390,768,900,990,1466,1920]){
  await page.setViewportSize({width,height:900});
  const [studio,edit]=await page.locator('.lmn-high').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
  const gap=edit.top-studio.bottom;
  if(width>=990){
   assert.equal(studio.width,width);assert.equal(edit.width,width);assert.equal(gap,24);
   assert.equal((await page.locator('.lmn-studio .lmn-high__photo').boundingBox()).width,width/2);
  }else{
   assert.equal(studio.width,width);assert.equal(gap,20);
  }
  const links=page.locator('.lmn-studio__paths a');
  assert.deepEqual(await links.evaluateAll(as=>as.map(a=>a.getAttribute('href'))),['/pages/ring-builder?start=diamond&from=home','/pages/ring-builder?start=setting&from=home']);
  for(const link of await links.all())assert.ok((await link.boundingBox()).height>=44);
  await page.locator('.lmn-studio img').evaluate(img=>img.decode());
  assert.equal(await page.locator('.lmn-studio img').evaluate(img=>img.naturalWidth),632);
  assert.equal(await page.locator('.lmn-studio').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(242, 241, 237)');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===390||width===1466){
   await page.evaluate(()=>scrollTo(0,0));
   const shot=await page.screenshot({type:'jpeg',quality:55});
   console.log('ENTRY-'+width+' '+shot.toString('base64').match(/.{1,6000}/g).join('\n')+'\nEND-ENTRY');
  }
  await page.click('.lmn-try__start');
  await page.locator('.lmn-try__stage canvas').waitFor({timeout:5000});
  await page.selectOption('[data-shape]','Round');
  await page.selectOption('[data-weight]','3');
  await page.click('.lmn-try__metals button[value="Platinum"]');
  const target=new URL(await page.getAttribute('[data-continue]','href'));
  assert.equal(target.pathname,'/pages/ring-builder');
  assert.deepEqual(['view','preview','shape','weight','alloy'].map(k=>target.searchParams.get(k)),['ring-studio','solitaire','Round','3','Platinum']);
  await page.click('[data-turn]');
  assert.equal(await page.getAttribute('[data-turn]','aria-pressed'),'true');
  await page.click('[data-reset]');
  assert.equal(await page.getAttribute('[data-turn]','aria-pressed'),'false');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  if(width===390||width===1466){
   await page.evaluate(()=>scrollTo(0,0));
   const image=await page.screenshot({type:'jpeg',quality:60});
   console.log('TRY-'+width+' '+image.toString('base64').match(/.{1,6000}/g).join('\n')+'\nEND-TRY');
  }
  await page.click('[data-close]');
  assert.equal(loads,1);
  console.log('PASS homepage Studio',width,studio.width,gap);
 }
 // Check the transition from the six Uncommon Cuts tiles to the Studio.
 const {Liquid}=await import(process.env.LMNY_TEST_LIQUIDJS||'liquidjs');
 const liquid=new Liquid();
 const cuts=sections.cuts;
 const tiles=read('sections/lmn-tiles.liquid').toString().split('{% schema %}')[0].replace(/^.*stylesheet_tag.*$/gm,'')
   .replace(/{% render 'lmh-img'.*?%}/g,'<img alt="" src="{{ b.image_asset | tileImage }}">');
 liquid.registerFilter('tileImage',name=>'data:image/svg+xml;base64,'+read('assets/'+name).toString('base64'));
 const markup=await liquid.parseAndRender(tiles,{section:{id:'cuts',settings:cuts.settings,blocks:cuts.block_order.map(key=>cuts.blocks[key])}});
 await page.locator('.shopify-section').first().evaluate((el,html)=>el.insertAdjacentHTML('beforebegin',html),'<div class="shopify-section">'+markup+'</div>');
 assert.equal(await page.locator('#uncommon-diamonds .lmn-cut').count(),6);
 for(const width of [390,1466]){
  await page.setViewportSize({width,height:900});
  const cutsBox=await page.locator('#uncommon-diamonds').boundingBox();
  const studioBox=await page.locator('#ring-studio').boundingBox();
  assert.ok(Math.abs(cutsBox.y+cutsBox.height-studioBox.y)<1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.evaluate(()=>scrollTo(0,document.querySelector('#ring-studio').getBoundingClientRect().top+scrollY-320));
  const preview=await page.screenshot({type:'jpeg',quality:50});
  console.log('CUTS-'+width+' '+preview.toString('base64').match(/.{1,6000}/g).join('\n')+'\nEND-CUTS');
 }
 await page.close();
}
