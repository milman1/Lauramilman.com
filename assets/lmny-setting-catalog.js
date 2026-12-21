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
$('catalog').hidden=false;$('source').textContent='Loading settings…';
 try{
  const source=await fetch('/pages/ring-builder',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const doc=new DOMParser().parseFromString(await source.text(),'text/html');
  config=JSON.parse(doc.querySelector('[data-flow-config]').textContent);
  if(config.currency!=='USD')throw Error('USD required');
  const items=config.catalogPages>1?await fullSettings(config.catalogPath):config.settings.filter(x=>x.image&&x.setting&&x.available&&x.variants.some(v=>v.available&&v.price>0));
  sets=items.map(s=>({handle:s.handle,title:s.title,shape:s.shape,image:s.image,video:s.videos?.[0],variants:s.variants.filter(v=>v.available&&v.price>0).map(v=>[v.options.join(' / '),v.price/100])}));
  $('source').textContent='Setting prices exclude the center diamond.';
 }catch{$('source').textContent='The USD setting collection could not load. Please return to the current builder.';return}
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
  el.onclick=()=>pick(s);$('cards').append(el)
 }
}
for(let id of ['term','shape','order'])$(id).oninput=()=>{page=0;draw()};
$('before').onclick=()=>{page--;draw();scrollTo(0,0)};$('after').onclick=()=>{page++;draw();scrollTo(0,0)};
$('backlist').onclick=()=>{generation++;$('visual').replaceChildren();$('item').hidden=true;$('list').hidden=false;scrollTo(0,previousPosition)};
function pick(s){
 selected=s;previousPosition=scrollY;$('list').hidden=true;$('item').hidden=false;scrollTo(0,0);
 let v=document.createElement(s.video?'video':'img');if(s.video){v.controls=true;v.playsInline=true;v.preload='none';v.poster=s.image}v.src=s.video||s.image;v.alt=s.title;$('visual').replaceChildren(v);
 $('name').textContent=s.title;$('ref').textContent=s.shape+' · Setting only from '+fmt(low(s));$('product').href=shop+'/products/'+s.handle;
 options('metal',[...new Set(s.variants.map(([t])=>t.split(' / ')[1]||''))].map(m=>[m,m||s.title.split(' in ').pop()]));
 changeMetal();load(1)
}
function changeMetal(){options('finger',[['','Choose ring size'],...selected.variants.filter(([t])=>(t.split(' / ')[1]||'')===$('metal').value).map(([t])=>[t,t.split(' / ')[0]])]);quote()}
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
$('retry').onclick=()=>load(dp);
async function load(n){
 $('retry').hidden=true;
 const id=++generation,origin=$('origin').value,s=selected;dp=n;diamonds=[];options('stone',[['','Loading…']]);$('paging').hidden=true;quote();
 try{
 {
 const kind=origin==='Natural'?'natural':'lab',q=new URLSearchParams({kind,shape:s.shape,page:n,per_page:12,sort:'price_asc'});
 const weight=$('weight').value;
 if(weight!==''){
   if(+weight>0) q.set('min_carat',weight);
   if(+weight<5) q.set('max_carat',String(+weight+0.99));
 }
 const result=await diamondPage(q,id);
 if(generation!==id)return;
 diamonds=result.stones.filter(x=>x.shape===s.shape&&(x.kind===kind || (kind==='lab'&&x.kind==='lab-grown'))&&Number(x.retail_usd)>0).map(x=>({title:[x.carat+' ct',x.color,x.clarity,x.lab].join(' · '),price:+x.retail_usd,handle:x.handle||(kind==='natural'?'nd-':'lg-')+String(x.stock_ref).toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'')}));
 $('paging').hidden=result.total_pages<=1;$('less').disabled=n<=1;$('more').disabled=n>=result.total_pages
 }
 options('stone',diamonds.length?diamonds.map((x,k)=>[k,fmt(x.price)+' · '+x.title]):[['','No matching diamonds']]);
 }catch{if(generation!==id)return;options('stone',[['','Unable to load diamonds']]);$('retry').hidden=false}
 quote()
}
function quote(){
 const s=selected,a=diamonds[$('stone').value],v=s.variants.find(([t])=>t===$('finger').value),price=v?v[1]:Math.min(...s.variants.filter(([t])=>(t.split(' / ')[1]||'')===$('metal').value).map(t=>t[1]));
 $('quote').innerHTML='<div class="spec">Setting <span>'+fmt(price)+'</span></div>'+(a?'<div class="spec">Center diamond <span>'+fmt(a.price)+'</span></div><div class="spec"><strong>Estimated ring total</strong><strong>'+fmt(price+a.price)+'</strong></div>':'');
 $('loose').hidden=!a;if(a)$('loose').href=shop+'/products/'+a.handle;
 const manual=s.handle==='oval-hidden-halo-engagement-ring-setting-in-18k-yellow-gold-0-11-ct';
 $('check').hidden=!a||!v||manual;
 $('warning').textContent=manual?'Contact Laura to confirm fit before proceeding.':!a?'':!v?'Choose a ring size to review.':'';
 if(a&&v&&!manual){const u=new URL(shop+'/pages/ring-builder');u.search=new URLSearchParams({setting:s.handle,diamond:a.handle,step:'review'});u.hash='build='+encodeURIComponent(JSON.stringify({v:1,setting:s.handle,diamond:a.handle,size:v[0].split(' / ')[0],options:$('metal').value?['',$('metal').value]:[''],engraving:'',font:'block',date:'',bands:[]}));$('check').href=u}
}
$('weight').onchange=()=>load(1);$('metal').onchange=changeMetal;$('origin').onchange=()=>load(1);$('less').onclick=()=>load(dp-1);$('more').onclick=()=>load(dp+1);$('finger').onchange=$('stone').onchange=quote;
draw()
})();
