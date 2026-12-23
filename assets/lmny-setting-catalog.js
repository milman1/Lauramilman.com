async function fullSettings(path) {
  const found = new Map();
  const read = async page => {
    const url = new URL(path, location.origin);
    url.searchParams.set('view','studio-settings');
    url.searchParams.set('page',page);
    const res = await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!res.ok) throw Error('Catalog unavailable');
    const data = await res.json();
    if(data.page !== page || !Number.isInteger(data.pages) || !Array.isArray(data.items)) throw Error('Invalid page');
    return data;
  };
  const first = await read(1);
  function add(data) {
    if(data.pages !== first.pages) throw Error('Catalog changed');
    for(const x of data.items) if(x.available && x.setting && x.shape && x.image && x.variants.some(v=>v.available && v.price>0)) found.set(x.handle,x);
  }
  add(first);
  for(let n=2;n<=first.pages;n+=3) {
    const group=await Promise.all(Array.from({length:Math.min(3,first.pages-n+1)},(_,k)=>read(n+k)));
    group.forEach(add);
  }
  return Array.from(found.values());
}
(async function(){
const $=id=>document.getElementById(id), shop=location.origin;
const fmt=n=>n.toLocaleString('en-US',{style:'currency',currency:'USD',minimumFractionDigits:0,maximumFractionDigits:2});
let sets=[],config,page=0,dp=1,selected,diamonds=[],generation=0,previousPosition=0;
function options(id,rows){$(id).replaceChildren(...rows.map(([value,name])=>new Option(name,value)))}
let stage='catalog', opened=false, leaving=false, searchTimer;
const entry=new URLSearchParams(location.search).get('from')||'builder';
function track(action,shape=selected?.shape){
 if(window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.()!==true) return;
 return window.LMNYGa4?.track('studio',{action,stage,entry,shape,
  origin:selected?($('origin').value==='Natural'?'natural':'lab'):undefined,
  quality:selected?$('grade').value:undefined,weight:selected?$('weight').value:undefined});
}
function startAnalytics(){
 if(opened||!window.LMNYGa4||window.Shopify?.customerPrivacy?.analyticsProcessingAllowed?.()!==true)return;
 opened=true;
 track('open')?.then(ok=>{if(!ok)opened=false});
}
document.addEventListener('visitorConsentCollected',startAnalytics);
if(window.Shopify?.customerPrivacy)startAnalytics();
else try{window.Shopify?.loadFeatures?.([{name:'consent-tracking-api',version:'0.2'}],startAnalytics)}catch{}
window.addEventListener('pageshow',()=>{leaving=false;startAnalytics()});
window.addEventListener('pagehide',()=>{if(!leaving&&opened)track('exit')});

$('catalog').hidden=false;$('source').textContent='Loading settings…';
 try{
  const source=await fetch('/pages/ring-builder',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const doc=new DOMParser().parseFromString(await source.text(),'text/html');
  config=JSON.parse(doc.querySelector('[data-flow-config]').textContent);
  if(config.currency!=='USD')throw Error('USD required');
  const items=config.catalogPages>1?await fullSettings(config.catalogPath):config.settings.filter(x=>x.image&&x.setting&&x.available&&x.variants.some(v=>v.available&&v.price>0));
  if(!items.length)throw Error("Empty catalog");
  sets=items.map(s=>({handle:s.handle,title:s.title,shape:s.shape,image:s.image,images:s.images||[],video:s.videos?.[0],variants:s.variants.filter(v=>v.available&&v.price>0).map(v=>[v.options.join(' / '),v.price/100])}));
  $('source').textContent='Setting prices exclude the center diamond.';
 }catch{stage='error';track('error');$('loading').textContent='The USD setting collection could not load. Please return to the current builder.';return}
function low(x){return Math.min(...x.variants.map(v=>v[1]))}
for(let x of [...new Set(sets.map(s=>s.shape))].sort())$('shape').add(new Option(x,x))
function draw(){
 const rows=sets.filter(s=>(!$('shape').value||$('shape').value===s.shape)&&(s.title+' '+s.handle).toLowerCase().includes($('term').value.toLowerCase().trim())).sort((a,b)=>(low(a)-low(b))*($('order').value==='low'?1:-1));
 $('count').textContent=rows.length+(rows.length===1?' setting · ':' settings · ')+sets.length+' in collection';
 $('cards').replaceChildren();$('num').textContent=rows.length?(page+1)+' / '+Math.ceil(rows.length/12):'No matches';
 $('before').disabled=page===0;$('after').disabled=(page+1)*12>=rows.length;
 for(let s of rows.slice(page*12,page*12+12)){
  let el=document.createElement('button');el.innerHTML='<img alt=""><span></span><strong></strong><small></small>';
  let im=el.querySelector('img');im.alt=s.shape+' setting';im.loading='lazy';im.src=s.image;
  el.querySelector('span').textContent=s.title;el.querySelector('strong').textContent='From '+fmt(low(s));el.querySelector('small').textContent=s.shape+(s.video?' · Video':'');
  el.onclick=()=>{stage='setting';track('setting',s.shape);pick(s)};$('cards').append(el)
 }
}
for(let id of ['term','shape','order'])$(id).oninput=()=>{
 page=0;draw();
 if(id==='term'){clearTimeout(searchTimer);searchTimer=setTimeout(()=>track('search'),550)}
 else track(id,$('shape').value)
};
$('before').onclick=()=>{track('page');page--;draw();scrollTo(0,0)};$('after').onclick=()=>{track('page');page++;draw();scrollTo(0,0)};
const signature='setting-for-9209736626247-rg7551';
const rotations=new Map([
 [signature,'B'],
 ['round-solitaire-engagement-ring-setting-in-14k-or-18k-white-gold','B'],
 ['oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-09-ct','O'],
 ['round-hidden-halo-engagement-ring-setting-in-yellow-gold-0-08-ct','Y'],
 ['emerald-pave-hidden-halo-engagement-ring-setting-in-14k-or-18k-white-gold','E'],
 ['radiant-pave-hidden-halo-engagement-ring-setting-in-14k-or-18k-white-gold','R']
]);
const sheets=JSON.parse($('angles').textContent);
let mode,angle=0,lastMedia;
function button(parent,label,click){
 const b=document.createElement('button');
 b.type='button';b.textContent=label;b.onclick=click;$(parent).append(b);
 return b;
}
function rotate(i){
 angle=(i+12)%12;
 const spin=$('visual').querySelector('.spin');
 if(spin)spin.style.backgroundPosition=(angle%4)*100/3+'% '+Math.floor(angle/4)*50+'%';
}
$('prevAngle').onclick=()=>rotate(angle-1);
$('nextAngle').onclick=()=>rotate(angle+1);
function preview(){
 const s=selected,metal=$('metal').value,stone=diamonds[$('stone').value];
 const key=rotations.get(s.handle),weight=Math.max(1,Math.min(4,Math.round(+(stone?.carat||$('weight').value||2))));
 const media=[s.handle,mode,metal,weight].join('|');
 if(media===lastMedia)return;
 lastMedia=media;
 const visual=$('visual');
 visual.replaceChildren();$('views').replaceChildren();
 $('rotation').hidden=mode!=='spin';
 const views=[];
 if(s.handle===signature)views.push(['portrait','Metal preview']);
 if(key)views.push(['spin','360°']);
 views.push(['photo','Photo']);
 if(s.video)views.push(['video','Video']);
 if(views.length>1)for(const [id,label] of views){
  const b=button('views',label,()=>{mode=id;preview();[...$('views').children][views.findIndex(v=>v[0]===id)].focus({preventScroll:true})});
  b.setAttribute('aria-pressed',id===mode);
 }
 if(mode==='photo'||mode==='video'){
  const v=document.createElement(mode==='video'?'video':'img');
  if(s.video&&mode==='video'){v.controls=true;v.playsInline=true;v.preload='metadata';v.poster=s.image}
  v.src=mode==='video'?s.video:s.image;v.alt=s.title;visual.append(v);
  $('caption').textContent='Original setting · Metal and center stone shown may vary.';
  return;
 }
 const art=document.createElement('div');
 art.className=mode;art.setAttribute('role','img');visual.append(art);
 const url=mode==='portrait'?visual.dataset.metals:sheets[key+weight];
 const probe=new Image();
 probe.onerror=()=>{if(art.isConnected){mode='photo';preview()}};
 probe.src=url;
 art.style.backgroundImage='url("'+url+'")';
 if(mode==='portrait'){
  art.style.backgroundPosition=(/platinum/i.test(metal)?100:/18k/i.test(metal)?50:0)+'% 0';
  $('caption').textContent=metal+' · Illustrative preview';
 }else{
  rotate(angle);
  let x,start;
  art.onpointerdown=e=>{x=e.clientX;start=angle;art.setPointerCapture(e.pointerId)};
  art.onpointermove=e=>{if(art.hasPointerCapture(e.pointerId))rotate(start+Math.round((e.clientX-x)*12/art.clientWidth))};
  $('caption').textContent='Illustration · '+weight+' ct example · '+(key==='O'||key==='Y'?'Yellow':'White')+' metal';
 }
 art.setAttribute('aria-label',s.shape+' ring · '+$('caption').textContent);
}
function title(s){return s.title.replace(/ in (?:14k|18k|platinum|yellow gold|white gold|rose gold).*$/i,'').replace(/ engagement ring setting/i,'').replace(/ ring setting/i,'')}
function metalOf(t){return t.split(' / ')[1]||''}
function priceFor(s,m){return Math.min(...s.variants.filter(([t])=>metalOf(t)===m).map(v=>v[1]))}
function choices(input,parent,labels){
 $(parent).replaceChildren();
 for(const opt of $(input).options){
  const b=button(parent,labels?.[opt.index]||opt.text,()=>{
   $(input).value=opt.value;$(input).onchange();
  });
  b.value=opt.value;
  b.setAttribute('aria-label',opt.text);
  if(input==='metal'){
   const swatch=document.createElement('i'),price=document.createElement('small');
   swatch.style.setProperty('--shade',/rose/i.test(opt.text)?'#c57757':/yellow/i.test(opt.text)?(/18/i.test(opt.text)?'#bd8014':'#d1a555'):'#90989f');
   price.textContent=fmt(priceFor(selected,opt.value));b.prepend(swatch);b.append(price);
  }
 }
}
$('backlist').onclick=()=>{
 stage='catalog';track('back');$('visual').querySelector('video')?.pause();
 $('item').hidden=true;$('list').hidden=false;draw();scrollTo(0,previousPosition)
};
$('resume').onclick=()=>{previousPosition=scrollY;$('list').hidden=true;$('item').hidden=false;quote();scrollTo(0,0)};
function pick(s){
 const metal=$('metal').value,size=$('finger').value.split(' / ')[0];
 if(!$('list').hidden)previousPosition=scrollY;
 selected=s;$('list').hidden=true;$('item').hidden=false;scrollTo(0,0);
 mode=s.handle===signature?'portrait':rotations.has(s.handle)?'spin':'photo';
 angle=0;lastMedia=null;
 $('cut').value=s.shape;
 const styles=sets.filter(x=>x.shape===s.shape);
 options('design',styles.map(x=>[x.handle,title(x)+' · '+fmt(low(x))+' · '+x.handle.split('-').pop().toUpperCase()]));
 $('design').value=s.handle;
 $('name').textContent=title(s);$('product').href=shop+'/products/'+s.handle;
 const metals=[...new Set(s.variants.map(([t])=>metalOf(t)))].sort((a,b)=>priceFor(s,a)-priceFor(s,b));
 options('metal',metals.map(m=>[m,m||s.title.split(' in ').pop()]));
 if(metals.includes(metal))$('metal').value=metal;
 choices('metal','swatches');
 changeMetal(size);load(1)
}
function changeMetal(size){
 options('finger',[['','Choose ring size'],...selected.variants.filter(([t])=>metalOf(t)===$('metal').value).map(([t])=>[t,t.split(' / ')[0]])]);
 const same=[...$('finger').options].find(x=>x.text===size);
 if(same)$('finger').value=same.value;
}
options('cut',[...new Set(sets.map(s=>s.shape))].sort().map(x=>[x,x]));
$('cut').onchange=()=>{
 const group=sets.filter(x=>x.shape===$('cut').value);
 pick(group.find(x=>x.handle===signature)||group.find(x=>rotations.has(x.handle))||group[0]);track('shape')
};
$('design').onchange=()=>{pick(sets.find(x=>x.handle===$('design').value));track('setting')};
async function diamondPage(query, id) {
  const key = config.apiKey;
  const headers = key ? { apikey:key, Authorization:'Bearer '+key } : {};
  for(let attempt=0;attempt<2;attempt++) {
    if(id!==generation) return;
    try {
      const res=await fetch(config.apiBase+'?'+query,{headers,signal:AbortSignal.timeout(12000)});
      if(res.ok) return await res.json();
      if(![408,429,500,502,503,504].includes(res.status) || attempt) throw Error('Search unavailable');
      const wait=Number(res.headers.get('Retry-After') || 1);
      if(!Number.isFinite(wait) || wait>3) throw Error('Try again later');
      await new Promise(done=>setTimeout(done,Math.max(500,1000*wait)));
    } catch(error) {
      if(attempt || !['TypeError','TimeoutError'].includes(error.name)) throw error;
      await new Promise(done=>setTimeout(done,600));
    }
  }
}
const colors=['D','E','F','G','H'];
const clarities=['FL','IF','VVS1','VVS2','VS1','VS2'];
function curated(stone){
 return colors.includes(stone.color)&&clarities.includes(stone.clarity);
}
function qualityQuery(q){
 q.set('colors',colors.join(','));
 q.set('clarities',clarities.join(','));
}
function selectRows(result,shape,kind,strict){
 return result.stones.filter(x=>x.shape===shape &&
  (x.kind===kind || (kind==='lab'&&x.kind==='lab-grown')) &&
  Number.isFinite(+x.retail_usd)&&+x.retail_usd>0&&+x.carat>0&&(!strict||curated(x)))
 .map(x=>({...x,title:[x.carat+' ct',x.color,x.clarity,x.lab].join(' · '),
  price:+x.retail_usd,handle:x.handle||(kind==='natural'?'nd-':'lg-')+String(x.stock_ref||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}))
 .filter(x=>/^(lg|nd)-[a-z0-9-]+$/.test(x.handle));
}
function findUpgrade(a,rows){
 return rows.find(b=>b.handle!==a.handle&&+b.carat>+a.carat&&b.price>a.price&&curated(b)&&
  colors.indexOf(b.color)<=colors.indexOf(a.color)&&clarities.indexOf(b.clarity)<=clarities.indexOf(a.clarity));
}
let upgradeId=0;
async function offerUpgrade(){
 const token=++upgradeId,a=diamonds[$('stone').value],id=generation;
 const button=$('upgrade');
 button.hidden=true;
 if(!a||!curated(a)||$('grade').value!=='curated')return;
 const kind=$('origin').value==='Natural'?'natural':'lab',shape=selected.shape;
 const next=Math.floor(+a.carat)+1;
 const q=new URLSearchParams({kind,shape,page:1,per_page:12,sort:'price_asc',min_carat:next,max_carat:next+0.99,
  colors:colors.slice(0,colors.indexOf(a.color)+1).join(','),clarities:clarities.slice(0,clarities.indexOf(a.clarity)+1).join(',')});
 try{
  const result=await diamondPage(q,id);
  if(token!==upgradeId||generation!==id)return;
  const rows=selectRows(result,shape,kind,true);
  const b=findUpgrade(a,rows);
  if(!b)return;
  button.textContent='Upgrade to '+b.title+'  ·  +'+fmt(b.price-a.price)+' →';
  button.onclick=()=>{
   if(token!==upgradeId||id!==generation)return;
   ++generation;
   $('weight').value=String(Math.min(5,next));
   // Keep the previous selection accessible alongside the new recommendation.
   diamonds=[b,a];
   options('stone',diamonds.map((x,k)=>[k,(k?'Previous · ':'')+fmt(x.price)+' · '+x.title]));
   $('paging').hidden=false;
   $('less').disabled=true;
   $('more').disabled=false;
   $('more').onclick=()=>{track('next_stones');load(1)};
   quote();track('upgrade');offerUpgrade();
  };
  button.hidden=false;
 }catch{/* A missing alternative never prevents review. */}
}
$('retry').onclick=()=>{track('retry');load(dp)};
async function load(n){
 $('retry').hidden=true;
 const id=++generation,kind=$('origin').value==='Natural'?'natural':'lab',s=selected;
 const strict=$('grade').value==='curated';
 dp=n;diamonds=[];options('stone',[['','Loading…']]);$('paging').hidden=true;$('upgrade').hidden=true;
 quote();
 try{
  const q=new URLSearchParams({kind,shape:s.shape,page:n,per_page:12,sort:'price_asc'});
  const weight=$('weight').value;
  if(weight!==''){
   if(+weight>0)q.set('min_carat',weight);
   if(+weight<5)q.set('max_carat',String(+weight+0.99));
  }
  if(strict)qualityQuery(q);
  const result=await diamondPage(q,id);
  if(generation!==id)return;
  diamonds=selectRows(result,s.shape,kind,strict);
  $('paging').hidden=result.total_pages<=1;
  $('less').disabled=n<=1;$('more').disabled=n>=result.total_pages;
  $('more').onclick=()=>{track('next_stones');load(dp+1)};
  const choices=diamonds.map((x,k)=>[k,fmt(x.price)+' · '+x.title]);
  if(!strict&&choices.length)choices.unshift(['','Choose a diamond']);
  options('stone',choices.length?choices:[['','No matches · try a different weight or grade']]);
  quote();
  if(!choices.length){track('empty');$('warning').textContent='No matching stones. Try a different weight or choose All grades.'}
  offerUpgrade();
 }catch{
  if(generation!==id)return;
  diamonds=[];options('stone',[['','Unable to load diamonds']]);$('retry').hidden=false;
  quote();stage='error';track('error');
 }
}
const saveKey='lmny_studio_saved_v1';
function savedLink(){
 try{
  const raw=localStorage.getItem(saveKey);
  if(!raw)return;
  const u=new URL(raw);
  if(u.origin===shop&&u.pathname==='/pages/ring-builder'&&u.hash.startsWith('#build=')){
   $('reopen').href=u.href;$('saved').hidden=false;
  }
 }catch{}
}
$('forget').onclick=()=>{try{localStorage.removeItem(saveKey);$('saved').hidden=true}catch{}};
$('reopen').onclick=()=>{leaving=true;track('restore')};
$('save').onclick=()=>{
 try{
  localStorage.setItem(saveKey,$('check').href);
  savedLink();track('save');$('feedback').textContent='Saved on this device. Prices and availability may change.';
 }catch{$('feedback').textContent='Saving is unavailable. Use Share to copy the link.'}
};
$('share').onclick=async()=>{
 const url=$('check').href;
 try{
  if(navigator.share)await navigator.share({title:'My ring from Laura Milman New York',url});
  else{await navigator.clipboard.writeText(url);$('feedback').textContent='Ring link copied.'}
  track('share');
 }catch(e){
  if(e.name==='AbortError')return;
  $('copylink').hidden=false;$('copylink').value=url;$('copylink').select();
  $('feedback').textContent='Copy the selected link to share this ring.';track('share');
 }
};
$('hint').onclick=()=>track('hint');
$('check').onclick=()=>{leaving=true;track('review')};
function quote(){
 const s=selected,a=diamonds[$('stone').value],v=s.variants.find(([t])=>t===$('finger').value);
 const price=v?v[1]:Math.min(...s.variants.filter(([t])=>(t.split(' / ')[1]||'')===$('metal').value).map(t=>t[1]));
 for(const [id,target] of [['metal','swatches'],['weight','weights']]){
  for(const b of $(target).children)b.setAttribute('aria-pressed',b.value===$(id).value);
 }
 preview();
 $('ref').textContent=a?fmt(price+a.price)+' estimated · '+a.carat+' ct '+s.shape:fmt(price)+' setting';
 $('quote').innerHTML='<div class="spec">Setting <span>'+fmt(price)+'</span></div>'+(a?'<div class="spec">Center diamond <span>'+fmt(a.price)+'</span></div><div class="spec"><strong>Estimated ring total</strong><strong>'+fmt(price+a.price)+'</strong></div>':'');
 $('loose').hidden=!a;if(a)$('loose').href=shop+'/products/'+a.handle;
 const manual=s.handle==='oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-11-ct';
 $('check').hidden=!a||!v||manual;
 $('actions').hidden=!a||manual;
 $('feedback').textContent='';$('copylink').hidden=true;
 stage=!a?'diamond':!v?'size':manual?'setting':'ready';
 $('warning').textContent=manual?'Contact Laura to confirm fit before proceeding.':!a?'':!v?'Choose a ring size to review.':'';
 if(a&&!manual){
  const u=new URL(shop+'/pages/ring-builder');
  u.search=new URLSearchParams({setting:s.handle,diamond:a.handle,step:'review'});
  u.hash='build='+encodeURIComponent(JSON.stringify({v:1,setting:s.handle,diamond:a.handle,size:v?v[0].split(' / ')[0]:'',options:$('metal').value?['',$('metal').value]:[''],engraving:'',font:'block',date:'',bands:[]}));
  $('check').href=u.href;
  $('hint').href='mailto:?subject='+encodeURIComponent('A little hint from Laura Milman New York')+'&body='+encodeURIComponent('I found a ring I love and wanted to share it with you.\n\n'+title(s)+' · '+$('metal').selectedOptions[0].text+'\n'+$('origin').value+' · '+a.title+'\n\n'+u.href);
 }
}
for(const k of ['weight','origin','grade'])$(k).onchange=()=>{if(k==='weight'&&rotations.has(selected.handle))mode='spin';load(1);track(k)};
$('metal').onchange=()=>{const size=$('finger').value.split(' / ')[0];changeMetal(size);
 if(selected.handle===signature)mode='portrait';
 quote();track('metal');
 if($('visual').getBoundingClientRect().bottom<100)$('gallery').scrollIntoView()};
$('less').onclick=()=>{track('next_stones');load(dp-1)};
$('finger').onchange=()=>{quote();track('size')};
$('stone').onchange=()=>{
 const stone=diamonds[$('stone').value];
 if(stone&&$('stone').options[1]?.text.startsWith('Previous · ')){
  $('weight').value=String(Math.min(5,Math.floor(+stone.carat)));
 }
 quote();track('diamond');offerUpgrade()
};
choices('weight','weights',['All','<1','1–1.99','2–2.99','3–3.99','4–4.99','5+']);
savedLink();$('loading').hidden=true;
pick(sets.find(s=>s.handle===signature)||sets.find(s=>rotations.has(s.handle))||sets[0])
})();
