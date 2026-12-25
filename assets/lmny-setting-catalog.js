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
let pinned=null;
const params=new URLSearchParams(location.search);
const classic=new URL('/pages/ring-builder',shop);
classic.search=location.search;
classic.searchParams.delete('view');
classic.searchParams.set('classic','1');
$('classic').href=classic.href;
if(params.get('start')==='diamond'&&!params.has('diamond')){
 classic.searchParams.delete('classic');location.replace(classic.href);return
}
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

$('catalog').classList.add('waiting');$('catalog').hidden=false;$('source').textContent='Preparing your ring…';
 try{
  const source=await fetch('/pages/ring-builder',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const doc=new DOMParser().parseFromString(await source.text(),'text/html');
  config=JSON.parse(doc.querySelector('[data-flow-config]').textContent);
  if(config.currency!=='USD')throw Error('USD required');
  const items=config.catalogPages>1?await fullSettings(config.catalogPath):config.settings.filter(x=>x.image&&x.setting&&x.available&&x.variants.some(v=>v.available&&v.price>0));
  items.forEach(window.lmnySettingSizes);
  sets=items.map(s=>({handle:s.handle,title:s.title,shape:s.shape,images:s.images,image:s.image,video:s.videos?.[0],variants:s.variants.filter(v=>v.available&&v.price>0).map(v=>[v.options.join(' / '),v.price/100])}));
  $('source').textContent='Setting prices exclude the center diamond.';
 }catch{$('catalog').classList.remove('waiting');stage='error';track('error');$('source').textContent='The USD setting collection could not load. Please return to the current builder.';return}
async function loadSettingClips(path){
 if(!path||!sets.some(s=>!s.video))return;
 const u=new URL(path,location.origin);
 if(u.origin!==location.origin)return;
 u.searchParams.set('view','atelier-settings');
 let pages=1;
 for(let page=1;page<=pages;page++){
  u.searchParams.set('page',page);
  const r=await fetch(u,{signal:AbortSignal.timeout(10000)});
  if(!r.ok)return;
  const data=await r.json();
  if(data.page!==page||!Number.isInteger(data.pages)||!data.clips)return;
  pages=data.pages;
  for(const s of sets){
   const clip=data.clips[s.handle];
   if(!s.video&&typeof clip==='string'&&/^https:\/\/(?:im\.lgdus\.co\/Jwl\/|lgdus\.co\/RG)[a-z0-9_./%-]+\.mp4$/i.test(clip))s.video=clip;
  }
  if(selected)$('movie').hidden=!selected.video;
  const cards=$('cards').children;
  for(const card of cards){
   if(card.setting?.video)card.querySelector('small').textContent=cardInfo(card.setting);
  }
 }
}
loadSettingClips(config.catalogPath).catch(()=>{});
function low(x){return Math.min(...x.variants.map(v=>v[1]))}
for(let x of [...new Set(sets.map(s=>s.shape))].sort())$('shape').add(new Option(x,x))
function cardInfo(s){return s.shape+(model?' · 360° Preview':'')+(s.video?' · Video':'')}
function draw(){
 const rows=sets.filter(s=>(!$('shape').value||$('shape').value===s.shape)&&(s.title+' '+s.handle).toLowerCase().includes($('term').value.toLowerCase().trim())).sort((a,b)=>(low(a)-low(b))*($('order').value==='low'?1:-1));
 $('count').textContent=rows.length+(rows.length===1?' setting · ':' settings · ')+sets.length+' in collection';
 $('cards').replaceChildren();$('num').textContent=rows.length?(page+1)+' / '+Math.ceil(rows.length/12):'No matches';
 $('before').disabled=page===0;$('after').disabled=(page+1)*12>=rows.length;
 for(let s of rows.slice(page*12,page*12+12)){
  let el=document.createElement('button');el.innerHTML='<img alt=""><span></span><strong></strong><small></small>';
  let im=el.querySelector('img');im.alt=s.shape+' setting';im.loading='lazy';im.src=s.image;
  el.querySelector('span').textContent=s.title;el.querySelector('strong').textContent='From '+fmt(low(s));el.querySelector('small').textContent=cardInfo(s);
  el.setting=s;el.onclick=()=>{stage='setting';track('setting',s.shape);pick(s)};$('cards').append(el)
 }
}
for(let id of ['term','shape','order'])$(id).oninput=()=>{
 page=0;draw();
 if(id==='term'){clearTimeout(searchTimer);searchTimer=setTimeout(()=>track('search'),550)}
 else track(id,$('shape').value)
};
$('before').onclick=()=>{track('page');page--;draw();scrollTo(0,0)};$('after').onclick=()=>{track('page');page++;draw();scrollTo(0,0)};
$('backlist').onclick=()=>{model?.stopTurn();generation++;stage='catalog';selected=null;track('back');$('visual').replaceChildren();$('item').hidden=true;$('list').hidden=false;scrollTo(0,previousPosition)};
const model=window.ringModel?.($('model'));
if(!model)$('spin').hidden=true;
const unique=a=>[...new Set(a)];
const metalOf=(s,t)=>t.split(' / ')[1]||s.title.split(/ in /i).pop().split(/,| · /)[0];
const tone=m=>/platinum/i.test(m)&&!/gold/i.test(m)?'Platinum':/yellow/i.test(m)?'Yellow':/rose/i.test(m)?'Rose':/white/i.test(m)?'White':m;
const karat=m=>m.match(/\d+K/i)?.[0]?.toUpperCase()||(/platinum/i.test(m)?'Platinum':m);
const style=s=>s.title.split(/ in /i)[0].replace(/engagement ring setting|ring setting|setting/ig,'').replace(s.shape,'').trim()||s.shape+' setting';
const family=s=>style(s).toLowerCase().replace(/[^a-zé]/g,'');
function button(to,text,on,fn){
 let b=document.createElement('button');b.textContent=text;b.setAttribute('aria-pressed',String(on));b.onclick=fn;$(to).append(b);return b
}
function choice(id,value){
 const el=$(id);el.value=value;el.onchange()
}
function group(to,id,label=x=>x){
 $(to).replaceChildren();
 for(let o of $(id).options)if(o.value!==''||id==='weight'){
  button(to,label(o.text,o.value),o.selected,()=>choice(id,o.value))
 }
}
let mode='spin',lastModel='';
function media(type,index=0){
 if(type!=='spin')model?.stopTurn();
 if(!model&&type==='spin')type='photo';
 mode=type;
 for(let k of ['spin','photo','movie'])$(k).setAttribute('aria-pressed',String(type===k));
 const prior=$('visual').querySelector('video');
 if(prior){prior.onerror=null;prior.pause();prior.removeAttribute('src');prior.load()}
 $('visual').replaceChildren();$('angles').replaceChildren();
 $('model').hidden=$('views').hidden=$('caption').hidden=type!=='spin';
 $('visual').hidden=type==='spin';
 $('movie').hidden=!selected.video;
 $('note').textContent=type==='spin'?'Drag to rotate · Illustrative design. See photos for exact details.':'Actual setting · The pictured center stone and metal may differ from your selection.';
 if(type==='spin')return;
 const photos=selected.images?.length?selected.images:[selected.image];
 const v=document.createElement(type==='movie'?'video':'img');
 if(type==='movie'){v.controls=true;v.playsInline=true;v.poster=selected.image;v.muted=true;v.autoplay=true;v.loop=true;
  v.setAttribute('aria-label',selected.title+' · Setting video');
  v.onerror=()=>{
   if(mode==='movie'&&v.isConnected){
    media('photo');$('note').textContent='Video unavailable. Showing the setting photo. The center stone and metal may differ.'
   }
  };
  v.src=selected.video}
 else{
  v.src=photos[index];v.alt=selected.title;
  if(photos.length>1)photos.forEach((url,i)=>{
   let b=button('angles','',i===index,()=>media('photo',i));let im=new Image();im.src=url;im.alt='Setting photo '+(i+1);b.append(im)
  })
 }
 $('visual').append(v)
}
for(let k of ['spin','photo','movie'])$(k).onclick=()=>media(k);
for(let b of $('views').children){
 if(b.id==='turn'){
  b.onclick=()=>model.toggleTurn(running=>{
   b.textContent=running?'Stop':'Turn 360°';
   b.setAttribute('aria-pressed',String(running));
  })
 }else b.onclick=()=>model.view(b.textContent==='＋'?'zoom':b.textContent)
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)model?.stopTurn()});
function variants(s){
 return unique(s.variants.map(([t])=>metalOf(s,t)))
}
// Only a priced variant of this exact product can be ordered directly.
// Alternate metals have a separate preview and inquiry path.
const goldParts=m=>/^(14K|18K) (Yellow|White|Rose) Gold$/i.exec(m);
const knownMetal=m=>goldParts(m)||/^Platinum$/i.test(m);
const isCustom=()=>$('metal').value==='@request';
let preferredGold;
function setAlloy(s,target,prev){
 const native=variants(s);
 const m=target||native[0];
 const custom=!native.includes(m);
 const rows=unique(s.variants.map(([t])=>t.split(' / ')[1]||'')).map(v=>[v,v||native[0]]);
 if(custom)rows.push(['@request',m]);
 options('metal',rows);
 $('metal').value=rows.find(([,label])=>label===m)[0];
 const sizes=custom
   ?unique(s.variants.map(([t])=>t.split(' / ')[0])).map(size=>['request-'+size,size])
   :s.variants.filter(([t])=>metalOf(s,t)===m).map(([t])=>[t,t.split(' / ')[0]]);
 options('finger',[['','Choose ring size'],...sizes]);
 const same=sizes.find(([,label])=>label===prev);
 if(same)$('finger').value=same[0];
 $('alloy').textContent=m;
 $('purity').replaceChildren();$('swatches').replaceChildren();
 const gold=goldParts(m);
 if(gold)preferredGold=tone(m);
 const colors=unique([...native.filter(goldParts).map(tone),'Yellow','White',...(gold?[tone(m)]:[])]);
 const preferred=preferredGold||native.filter(goldParts).map(tone)[0]||'White';
 function add(id,label,to,active,swatch){
  const b=button(id,label,active,()=>{
   if(!active){
    switchTo(s,to);
    $(id).querySelector('[aria-pressed="true"]')?.focus({preventScroll:true})
   }
  });
  if(swatch){
   let dot=document.createElement('i');
   dot.style.setProperty('--tone',({White:'#aaa8a5',Yellow:karat(to)==='18K'?'#bf8428':'#d6a044',Rose:'#cf8266',Platinum:'#81929f'})[swatch]||'#c6bba8');
   b.prepend(dot)
  }
  b.title=to;
  if(!native.includes(to)){
   const tag=document.createElement('small');tag.textContent='By request';b.append(tag);
   b.title+=' · By request';
  }
 }
 for(const g of ['14K','18K']){
  if(g==='14K'&&!native.some(v=>goldParts(v)&&karat(v)===g))continue;
  const sameTone=g+' '+preferred+' Gold';
  const to=native.find(v=>goldParts(v)&&karat(v)===g&&tone(v)===preferred)||sameTone;
  add('purity',g+' Gold',to,!!gold&&karat(m)===g)
 }
 const pt=native.find(v=>/^platinum$/i.test(v))||'Platinum';
 add('purity','Platinum',pt,m===pt,'Platinum');
 // Mixed-metal settings stay distinct from pure gold or platinum.
 for(const v of native.filter(v=>!knownMetal(v)))add('purity',v,v,v===m);
 $('swatches').hidden=!gold;
 if(gold)for(const t of colors){
  const to=native.find(v=>goldParts(v)&&karat(v)===karat(m)&&tone(v)===t)||karat(m)+' '+t+' Gold';
  add('swatches',t,to,tone(m)===t,t)
 }
 $('metalNote').hidden=!custom;
 $('metalNote').textContent=custom?'Request availability and pricing for this setting in '+m+'.':'';
 return m
}
function quoteURL(s,a){
 const u=new URL('/pages/private-clients',shop);
 const size=$('finger').value?'US '+$('finger').selectedOptions[0].text:'';
 const design=[$('metal').selectedOptions[0].text,size,s.handle,s.shape+' '+style(s)].filter(Boolean).join(' · ');
 const diamond=a?[$('origin').value,s.shape,a.title,a.handle].join(' · '):
  [$('origin').value,$('weight').selectedOptions[0]?.text,s.shape,'diamond to be selected'].filter(Boolean).join(' · ');
 u.search=new URLSearchParams({interest:'ring',quote_design:design.slice(0,120),quote_diamond:diamond.slice(0,180)});
 return u.href
}
function switchTo(s,m){
 const old=selected,prev=$('finger').value?$('finger').selectedOptions[0].text:'',oldMetal=$('metal').selectedOptions[0].text;
 const target=m||variants(s).find(v=>v===oldMetal)||variants(s).find(v=>tone(v)===tone(oldMetal))||variants(s)[0];
 if(old!==s)preferredGold='';
 const changed=old.shape!==s.shape;
 if(changed){generation++;diamonds=[];$('stone').replaceChildren();$('upgrade').hidden=true}
 selected=s;setControls(s,target,prev);
 $('switch').textContent=(s!==old?'Setting changed to '+s.title+'. ':'')+(prev&&!$('finger').value?'Choose an available size.':'');
 track(changed?'shape':s===old?'metal':'setting');
 if(changed)load(1)
}
function setControls(s,target,prev){
 $('model').setAttribute('aria-label',s.title.split(/ in /i)[0]+'. 360° design illustration. Drag or use left and right arrows to rotate.');
 $('product').href=shop+'/products/'+s.handle;
 $('name').textContent=style(s);
 const m=setAlloy(s,target,prev);
 $('cut').textContent=s.shape;
 $('cuts').replaceChildren();
 const rank=x=>(family(x)===family(s)?100:0)+(variants(x).includes(m)?8:0)+(variants(x).some(v=>tone(v)===tone(m))?3:0)+(/halo/i.test(x.title)&&/halo/i.test(s.title)?12:0);
 const sorted=[...sets].sort((a,b)=>rank(b)-rank(a));
 for(let shape of unique(['Oval','Round','Emerald','Radiant','Pear','Cushion','Princess','Marquise','Asscher','Heart',...sets.map(x=>x.shape)])){
  let best=sorted.find(x=>x.shape===shape);if(!best)continue;
  let b=button('cuts',shape,shape===s.shape,()=>{if(s.shape!==shape)switchTo(best)});
  let icon=$('icon-'+shape);if(icon)b.prepend(icon.content.cloneNode(true));
  b.title=shape===s.shape?s.title:best.title
 }
 $('alt').replaceChildren();
 const others=sorted.filter(x=>x!==s).sort((a,b)=>(b.shape===s.shape)-(a.shape===s.shape));
 for(let x of [...new Map(others.map(x=>[family(x)+tone(variants(x)[0]),x]).reverse()).values()].reverse().slice(0,10)){
  let b=button('alt','',false,()=>{switchTo(x);scrollTo(0,0)}),i=new Image(),t=document.createElement('span');
  i.src=x.image;i.loading='lazy';i.alt=x.title;t.textContent=x.shape+' '+style(x)+' · '+fmt(low(x));b.append(i,t)
 }
 media('spin');quote()
}
function pick(s,initialMetal){
 preferredGold='';selected=s;previousPosition=scrollY;$('list').hidden=true;$('item').hidden=false;scrollTo(0,0);
 $('switch').textContent='';$('grade').value='curated';$('compare').open=false;
 diamonds=[];$('stone').replaceChildren();$('upgrade').hidden=true;
 if(pinned){diamonds=[pinned];options('stone',[['0',pinned.title]])}
 setControls(s,initialMetal);if(!pinned)load(1)
}
function refresh(s,a,v,price,manual){
 const m=$('metal').selectedOptions[0].text;
 const ct=Number(a?.carat)||Number($('weight').value)||($('weight').value==='0'?.75:2);
 let key=[s.handle,ct,m].join('|');
 if(key!==lastModel){model?.build(s,ct,m,!a);lastModel=key}
 const custom=isCustom();
 const total=custom?'Price on request':a?fmt(price+a.price):fmt(price);
 $('price').textContent=total+(a||custom?'':' · setting only');
 $('amount').innerHTML=custom?'<small>SETTING</small>By request':'<small>'+(a?'RING TOTAL':'SETTING')+'</small>'+total;
 const finger=$('finger').value?$('finger').selectedOptions[0].text:'';
 $('ref').textContent=[a?a.title:s.shape,m,finger?'US '+finger:''].filter(Boolean).join(' · ');
 $('ct').textContent=a?a.carat+' ct '+s.shape:$('stone').options[0]?.text||'Finding diamonds…';
 $('sizeVal').textContent=finger||'Select size';
 group('sizes','finger');group('origins','origin');group('weights','weight',(t,w)=>w===''?'Any':w==='0'?'< 1 ct':w==='5'?'5+ ct':w+' ct');
 refine();group('grades','grade',t=>t.startsWith('All')?'All grades':'D–H · VS2 or better');group('stones','stone');
 $('cart').textContent=custom?'Request a quote':manual?'Ask Laura':!a?'Choose a diamond':!v?'Choose your size':'Review your ring';
 $('cartNote').textContent='';
 if(!a&&$('stone').options.length&&$('stone').options[0]?.text!=='Loading…')$('compare').open=true;
}
let colorFilter='',clarityFilter='';
function refine(){
 $('fine').hidden=$('grade').value!=='curated';
 for(let [id,values,active] of [['colorButtons',colors,colorFilter],['clarityButtons',clarities,clarityFilter]]){
  $(id).replaceChildren();
  for(let val of ['',...values])button(id,val||'Any',val===active,()=>{
   if(id==='colorButtons')colorFilter=val;else clarityFilter=val;
   load(1);track('grade')
  })
 }
}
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
  colors:colorFilter||colors.slice(0,colors.indexOf(a.color)+1).join(','),clarities:clarityFilter||clarities.slice(0,clarities.indexOf(a.clarity)+1).join(',')});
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
  if(strict){
   qualityQuery(q);
   if(colorFilter)q.set('colors',colorFilter);
   if(clarityFilter)q.set('clarities',clarityFilter)
  }
  const result=await diamondPage(q,id);
  if(generation!==id)return;
  diamonds=selectRows(result,s.shape,kind,strict).filter(x=>!strict||((!colorFilter||x.color===colorFilter)&&(!clarityFilter||x.clarity===clarityFilter)));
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
 const custom=isCustom();
 const price=custom?null:v?v[1]:Math.min(...s.variants.filter(([t])=>(t.split(' / ')[1]||'')===$('metal').value).map(t=>t[1]));
 $('quote').innerHTML=custom?'<div class="spec">Setting <span>By request</span></div>'+(a?'<div class="spec">Center diamond only <span>'+fmt(a.price)+'</span></div>':''):'<div class="spec">Setting <span>'+fmt(price)+'</span></div>'+(a?'<div class="spec">Center diamond <span>'+fmt(a.price)+'</span></div><div class="spec"><strong>Estimated ring total</strong><strong>'+fmt(price+a.price)+'</strong></div>':'');
 $('loose').hidden=!a;if(a)$('loose').href=shop+'/products/'+a.handle;
 $('terms').hidden=custom;$('product').textContent=custom?'View original setting ↗':'View setting ↗';
 const manual=custom||s.handle==='oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-11-ct';
 refresh(s,a,v,price,manual);$('check').hidden=true;
 $('actions').hidden=!a||manual;
 $('feedback').textContent='';$('copylink').hidden=true;
 stage=custom?'quote':!a?'diamond':!v?'size':manual?'setting':'ready';
 $('check').removeAttribute('href');$('hint').removeAttribute('href');$('copylink').value='';
 $('warning').textContent=custom?'':manual?'Contact Laura to confirm fit before proceeding.':!a?'':!v?'Choose a ring size to review.':'';
 if(a&&!manual){
  const u=new URL(shop+'/pages/ring-builder');
  u.search=new URLSearchParams({setting:s.handle,diamond:a.handle,step:'review'});
  u.hash='build='+encodeURIComponent(JSON.stringify({v:1,setting:s.handle,diamond:a.handle,size:v?v[0].split(' / ')[0]:'',options:$('metal').value?['',$('metal').value]:[''],engraving:'',font:'block',date:'',bands:[]}));
  $('check').href=u.href;
  $('hint').href='mailto:?subject='+encodeURIComponent('A little hint from Laura Milman New York')+'&body='+encodeURIComponent('I found a ring I love and wanted to share it with you.\n\n'+s.title+'\n'+$('origin').value+' · '+a.title+'\n\n'+u.href);
 }
}
for(const k of ['weight','origin','grade'])$(k).onchange=()=>{load(1);track(k)};
$('less').onclick=()=>{track('next_stones');load(dp-1)};
$('finger').onchange=()=>{quote();track('size')};
$('stone').onchange=()=>{
 const stone=diamonds[$('stone').value];
 if(stone&&$('stone').options[1]?.text.startsWith('Previous · ')){
  $('weight').value=String(Math.min(5,Math.floor(+stone.carat)));
 }
 quote();track('diamond');offerUpgrade()
};
$('cart').onclick=()=>{
 const s=selected,a=diamonds[$('stone').value],f=$('finger').value;
 if(isCustom()){
  track('quote');location.assign(quoteURL(s,a));return
 }
 if(s.handle==='oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-11-ct'){location.href='/pages/contact';return}
 if(!a){$('compare').open=true;$('compare').scrollIntoView({block:'start'});return}
 if(!f){$('sizesTitle').scrollIntoView({block:'start'});$('sizes').firstChild.focus({preventScroll:true});return}
 if($('check').hasAttribute('href')){
  leaving=true;track('review');location.assign($('check').href)
 }
};
async function useDiamond(handle){
 if(!/^[a-z0-9-]+$/.test(handle))throw Error();
 const res=await fetch('/products/'+handle+'?view=ring-flow-data',{cache:'no-store',signal:AbortSignal.timeout(14000)});
 if(!res.ok)throw Error();
 const p=await res.json();
 const v=p.variants?.find(x=>x.available);
 if(p.handle!==handle||!p.available||!v||!Number.isFinite(v.price)||v.price<=0||
    !['Natural Diamond','Lab-Grown Diamond'].includes(p.type)||!p.shape)throw Error();
 let carat=Number(p.title.match(/(\d+(?:\.\d+)?)\s*(?:ct\b|carat)/i)?.[1]||p.accent);
 if(!(carat>0)){
  const result=await diamondPage(new URLSearchParams({stock_ref:handle.replace(/^(lg|nd)-/,'')}),generation);
  carat=Number(result?.stone?.carat)
 }
 if(!(carat>0&&carat<100))throw Error();
 pinned={handle,title:p.title,carat,price:v.price/100};
 sets=sets.filter(s=>s.shape===p.shape);
 $('shape').value=p.shape;$('shape').disabled=true;
 $('origin').value=p.type==='Natural Diamond'?'Natural':'Lab-Grown';
 $('listTitle').textContent='Choose a setting for your '+p.shape.toLowerCase()+' diamond';
 $('fixedTitle').textContent=p.title+' · '+fmt(pinned.price);
 $('source').textContent=$('fixedTitle').textContent+' · Setting prices below exclude your diamond.';
 $('fixedDiamond').hidden=false;
 for(const id of ['weights','origins','compare','upgrade'])$(id).hidden=true;
}
async function start(){
 savedLink();
 if(params.has('diamond')){
  try{await useDiamond(params.get('diamond'))}
  catch{
   $('source').textContent='We could not confirm your diamond. Choose another diamond or retry in the classic builder.';
   stage='error';track('error');return
  }
 }else if(sets.some(s=>s.shape===params.get('shape')))$('shape').value=params.get('shape');
 if(!sets.length){
  $('source').textContent='No matching settings are available here. Try the classic builder for more options.';
  return
 }
 draw();
 const wanted=params.get('setting')||params.get('design');
 if(!wanted&&!pinned&&params.get('preview')==='solitaire'){
  const alloy=params.get('alloy'),weight=params.get('weight');
  const choices=sets.filter(s=>s.shape===params.get('shape')&&/solitaire/i.test(s.title)&&s.variants.some(([v])=>v.split(' / ')[1]));
  if(!choices.length||!['14K Yellow Gold','14K White Gold','14K Rose Gold','Platinum'].includes(alloy)||!['1','2','3','4'].includes(weight)){
   $('source').textContent='This preview is unavailable. Choose another setting to continue.';
   return;
  }
  const match=choices.find(s=>variants(s).includes(alloy))||choices[0];
  $('weight').value=weight;
  stage='setting';pick(match,alloy);
  return;
 }
 if(!wanted&&(pinned||params.get('start')==='setting'||params.has('shape')))return;
 const initial=sets.find(s=>s.handle===(wanted||'setting-for-9209736626247-rg7551'))||(!wanted&&sets[0]);
 if(initial){stage='setting';pick(initial)}
 else $('source').textContent+=' The requested setting is unavailable for this selection. Please choose another.';
}
try{await start()}finally{$('catalog').classList.remove('waiting')}
})();
