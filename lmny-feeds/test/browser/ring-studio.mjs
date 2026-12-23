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
export async function testStudio(browser){
 for(const [width,height] of [[390,844],[1440,960]]){
  const page=await browser.newPage({viewport:{width,height},isMobile:width<600,hasTouch:width<600});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(6500);
  await page.route('**/*',route=>{
   const {pathname,searchParams:q}=new URL(route.request().url());
   if(pathname==='/studio')return route.fulfill({contentType:'text/html',body:html});
   if(pathname==='/pages/ring-builder')return route.fulfill({body:'<script data-flow-config>'+JSON.stringify({currency:'USD',catalogPages:1,settings,apiBase:'/stones'})+'</script>'});
   if(pathname==='/stones'){
    const carat=Number(q.get('min_carat')||1);
    return route.fulfill({json:{total_pages:1,stones:carat>=5?[]:[{shape:q.get('shape'),kind:q.get('kind'),color:'E',clarity:'VS1',lab:'IGI',stock_ref:'demo'+carat,retail_usd:carat*300,carat}]}});
   }
   if(pathname.startsWith('/assets/lmny-')&&!pathname.endsWith('ga4.js'))return route.fulfill({body:read(pathname.slice(1)),contentType:pathname.endsWith('js')?'application/javascript':pathname.endsWith('png')?'image/png':'image/webp'});
   return route.abort();
  });
  await page.goto('https://studio.test/studio');
  const fit=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const total=async value=>page.locator('#ref').filter({hasText:value}).waitFor();
  await total('$2,076');await fit();
  await page.locator('.portrait').waitFor();
  await page.evaluate(async()=>{const i=new Image();i.src=document.querySelector('#visual').dataset.metals;await i.decode()});
  const shot=await page.screenshot({type:'jpeg',quality:45});
  console.log('STUDIO-'+width+' '+shot.toString('base64').match(/.{1,6000}/g).join('\n')+'\nEND-STUDIO');
  assert.equal(await page.isVisible('#list'),false);
  await page.selectOption('#finger',{label:'6.25'});
  await page.click('#swatches button[value^="18K"]');await total('$2,326');
  await page.click('#swatches button[value="Platinum"]');await total('$2,576');
  assert.equal(await page.inputValue('#finger'),'6.25 / Platinum');
  assert.match(await page.locator('.portrait').evaluate(e=>e.style.backgroundPosition),/^100%/);
  await page.click('#weights button[value="3"]');await total('$2,876');
  await page.click('#nextAngle');
  assert.match(await page.locator('.spin').evaluate(e=>e.style.backgroundPosition),/^33/);
  await page.click('#save');
  const u=new URL(await page.getAttribute('#reopen','href'));
  assert.equal(u.href,await page.getAttribute('#check','href'));
  const build=JSON.parse(decodeURIComponent(u.hash.slice(7)));
  assert.deepEqual([build.size,build.options[1],build.diamond,build.setting],['6.25','Platinum','lg-demo3',settings[1].handle]);
  await page.selectOption('#cut','Oval');await total('3 ct Oval');await fit();
  await page.selectOption('#origin','Natural');
  await page.locator('#check[href*="nd-demo3"]').waitFor();
  await page.click('#weights button[value="5"]');
  await page.locator('#warning').filter({hasText:'No matching'}).waitFor();
  assert.equal(await page.isVisible('#check'),false);
  await page.click('#backlist');await fit();
  await page.fill('#term','other-round');
  await page.click('#cards button');
  await page.locator('#visual img').waitFor();
  assert.equal(await page.inputValue('#design'),'other-round');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS Ring Studio '+width+'x'+height);
 }
}
