import { plainDocumentationText } from './documentation.js';
import { containsBackVaultReference } from './scrub.js';

const STONE = 'diamonds?|sapphires?|emeralds?|rub(?:y|ies)|aquamarines?|amethysts?|tourmalines?|topaz|opals?|garnets?|peridots?|citrines?|tanzanites?|turquoise|coral|jade|onyx|lapis(?: lazuli)?|pearls?|moonstones?|spinels?|morganites?|alexandrites?|chrysoprase|quartz|hematite|tsavorite|agate|malachite|chrysoberyl|beryl|tiger.?eye';
const CORE = /^(?:stock(?:\s*(?:no\.?|number|#))?|sku|(?:center |total |toral )?diamond (?:carat )?weight|metal(?: type| weight)?|gram weight|measurements|signed|signature|condition|hallmarks)\s*:/i;
const TECH = /\b(?:diamonds?|sapphires?|emeralds?|rub(?:y|ies)|aquamarines?|amethysts?|gemstones?|turquoise|coral|jade|onyx|lapis|pearls?|quartz|enamel|ceramic|gold|platinum|silver|steel|crystal|clasp|closure|hinge|clip(?:-on)?|posts?|pierced|motif|setting|set|cabochon|round|princess|baguette|marquise|cushion|bezel|pav[eé]|carved|hammered|textured|fluted|polished|beads?|links?|strands?|signed|stamp(?:ed)?|hallmark|numbered|serial|maker|condition|wear|scratch|loss|chip|repair|engraving|missing|size|length|width|diameter|depth|weight|carats?|cttw|ctw|cts?|grams?|dwt|mm|cm|inch(?:es)?|wrist|eyes?|circa|dated|movement|case|dial|reference|buckle|convertible|detachable|removable|France|Italy|New York)\b/i;
const DETAIL = /\d|\b(?:channel[- ]set|pav[eé]|prong[- ]set|bezel[- ]set|cabochon|carved|hammered|textured|fluted|hinged|clip[- ]on|clip backs?|screw[- ]back|post backs?|box clasp|closure|clasp|detachable|removable|convertible|double[- ]sided|hallmarks?|maker.s mark|signed|stamped|enamel|engraving|wear|scratch|loss|missing|chip|repair|cultured|pearls?|motif|interlocking|articulated|guilloch[eé]|brilliant[- ]cut|single[- ]cut|old mine|rose[- ]cut|baguette|marquise|princess[- ]cut|beaded|fluted|eyes?|sculptural|emeralds?|rub(?:y|ies)|sapphires?|wrist|fits?|color|clarity|round|oval|pear|ring size)\b/i;
const POLICY = /\b(?:retails?|retailing|retail price|retail value|list price|sale price|buy now|purchase price|for less|discount|deal|contact us|our (?:store|closet|inventory|collection)|shipping|returns|refunds|checkout|click here|call us|available separately|all (?:our|of our)|guarantee (?:all|every))\b|https?:\/\/|@[\w.-]+\.|\$\s*\d/i;
const GENERAL = /\b(?:celebrity|celebrities|celebrated by|founded (?:his|her|the|David Webb)|was born|among his clients|red carpet|must.have|stop the traffic|collector.s jewelry box|favorite for any collector|perfect (?:gift|addition|accessory)|can be purchased)\b/i;
const DOCUMENT = /\b(?:box(?:es)?(?!\s*(?:clasp|chain|setting|link|lock|cut|design|shaped|style))|paperwork|papers|certificat(?:e|ion)|grading report|receipt|service\s*receipt|warranty card|authenticity card|pouch|dust bag|screw\s*driver)\b/i;

export function sourceLines(html: string): string[] {
  return plainDocumentationText(html).split(/\n+/).map(l=>l.replace(/\s+/g,' ').trim()).filter(Boolean);
}
function prose(html: string): string {
  return sourceLines(html).filter(l=>!CORE.test(l)).join('\n');
}
type Weight = { stone: string; amount: string; bound: boolean; perStone: boolean; perUnit?: string; approximate?: boolean };
const DIAMOND_LABEL = /^(?:(center|total|toral)\s+)?diamond (?:carat )?weight\s*:\s*(.+)$/i;
const DECIMAL = '(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const CARAT = '(?:cttw|tcw|ctw|cts|ct|carats?)';
const RANGE = '(?:-|—|–|to)';
// Capture a range in one match (never quietly turn its upper endpoint into a total).
const WEIGHT = new RegExp('(?<![\\w.])('+DECIMAL+')(?:\\s*'+CARAT+'\\s*)?(?:\\s*'+RANGE+'\\s*('+DECIMAL+'))?\\s*'+CARAT+'\\b(?!\\s*(?:yellow |white |rose |pink )?gold)', 'gi');
const GRADE = '(?:VVS[12]?|VS[12]?|SI[12]?|I[123]|IF|FL|[D-Z])(?:\\s*(?:-|—|/|to)\\s*(?:VVS[12]?|VS[12]?|SI[12]?|I[123]|IF|FL|[D-Z]))*';
const LEFT = new RegExp('\\b('+STONE+')\\b(?:-set platinum stripes)?\\s*[,:=\\[(]?\\s*(?:(?:'+GRADE+'|ap|approx(?:imate(?:ly)?)?|est(?:imated)?|weigh(?:ing|s|t)?|total(?:l?ing|led|s)?|weight|carat|of|about|around|over|under|at|are|is|together|combined|with|an|a|the|more than|less than|each|in|which|collective|shimmering|boasting|impressive|altogether|overall|colou?r|clarity|w/)(?![a-z0-9])\\.?\\s*[,:=&\\[(\\])]?\\s*){0,16}$','i');
const RIGHT = new RegExp('^\\s*(?:(?:total\\s+(?:diamond\\s+)?weight\\s+)?(?:of|in)\\s+)?(?:(?:'+GRADE+'|colou?r|clarity|and|round|brilliant|princess|marquise|oval|pear|emerald|cushion|baguette|rose|single|old|European|mine|cut|blue|green|red|white|yellow|fancy|natural|pink|black|colorless|cabochon|calibrated|full|shape|shaped|sparkling)[\\s-]+){0,10}('+STONE+')(?!\\w)','i');
const unitPattern = 'diamond|stone|elephant|earring|stud|cuff ?link|pendant|ring|bracelet|gem|piece';
function normalizedDecimal(n: string): string { return n.startsWith('.') ? '0'+n : n; }
function amount(a: string, b?: string): string | undefined {
  if (!(Number(a)>0) || (b!==undefined && (!(Number(b)>0)||Number(a)>Number(b)))) return undefined;
  return normalizedDecimal(a)+(b===undefined?'':'–'+normalizedDecimal(b));
}
function amountKey(s: string): string {return s.split('–').map(Number).join('–');}
function stoneName(s:string):string {
  if (/^rub/i.test(s)) return 'ruby';
  if (/^lapis/i.test(s)) return 'lapis';
  return s.toLowerCase().replace(/s$/,'');
}
function perUnitFor(before:string, after:string, stone:string, bridge:string):string|undefined {
  // A new sentence beginning "Each diamond..." describes the stones, not
  // the preceding total. Only a local explicit per-item qualifier counts.
  const trailing=after.match(new RegExp('^\\s*(?:of\\s+(?:(?:round|brilliant|cut|natural|white|blue|green|red)\\s+)*'+STONE+'\\s*)?(?:each\\b|per\\s+('+unitPattern+')\\b)','i'));
  if(trailing)return trailing[1]?.toLowerCase()??stone;
  const explicit=before.match(new RegExp('\\b(?:each\\s+('+unitPattern+')|per\\s+('+unitPattern+'))\\b[^.;!?]{0,120}$','i'));
  if(explicit&&!/\b(?:combined|aggregate|together|both)\b/i.test(bridge))return (explicit[1]??explicit[2])!.toLowerCase();
  if(/\baverage(?:\s+weight)?(?:\s+of)?(?:\s+the)?(?:\s+diamonds?)?(?:\s+is)?\s*(?:approx(?:imate(?:ly)?)?\.?\s*)?$/i.test(before)||/\beach\s*(?:approx(?:imate(?:ly)?)?\.?\s*)?$/i.test(before))return stone;
  return undefined;
}
/** Associate weights only with an explicitly adjacent gemstone. No title-only
 * carat inference for mixed-stone jewelry, and no aggregate/combined weights.
 * Supplier grade notation and qualifiers may separate the stone from its weight. */
export function statedStoneWeights(html:string):Weight[] {
  const out:Weight[]=[];
  for(const rawLine of prose(html).split('\n')){
    const line=rawLine.replace(/\bdimaonds?\b/gi,m=>m.toLowerCase().endsWith('s')?'diamonds':'diamond');
    // Two named stones and two amounts joined by "respectively" explicitly
    // associate the weights by order, not by whichever gemstone is closest.
    const pairedPattern=new RegExp('\\b('+STONE+')\\s+and\\s+('+STONE+')\\s+(?:together\\s+)?weigh(?:ing|s)?\\s+(?:approximately\\s+)?('+DECIMAL+')\\s*'+CARAT+'\\s+and\\s+('+DECIMAL+')\\s*'+CARAT+'\\s+respectively','gi');
    const pairs=[...line.matchAll(pairedPattern)];
    for(const pair of pairs){
      for(const [stone,raw] of [[pair[1]!,pair[3]!],[pair[2]!,pair[4]!]]){
        const n=amount(raw);
        if(n)out.push({stone:stoneName(stone),amount:n,bound:false,perStone:false,approximate:/approximately/i.test(pair[0])});
      }
    }
    for(const m of line.matchAll(WEIGHT)){
      const i=m.index!, n=amount(m[1]!,m[2]), before=line.slice(Math.max(0,i-140),i), after=line.slice(i+m[0].length,i+m[0].length+100);
      if (pairs.some(p=>i>=p.index!&&i<p.index!+p[0].length))continue;
      if (!n || /(?:^|\s)[-−]$/.test(before) || /(?:combined|total|aggregate)\s+(?:gemstone|gem|stone)\s+weight\s*(?:of\s*)?(?:approx(?:imate(?:ly)?)?\.?\s*)?$/i.test(before)) continue;
      const left=before.match(LEFT);
      const right=after.match(RIGHT);
      const explicitRight=/^\s*(?:of|in)\s+/i.test(after);
      // Two named stones sharing one amount are a combined gemstone weight,
      // not an amount attributable to either kind of stone.
      if(left && new RegExp('\\b('+STONE+')\\s+(?:and|&)\\s+(?:(?:round|blue|green|natural|cut|brilliant)\\s+)*$','i').test(before.slice(0,left.index)))continue;
      if(explicitRight && right && new RegExp('^\\s*(?:,\\s*)?(?:and|&)\\s+(?:(?:round|blue|green|natural|cut|brilliant)\\s+)*(?:'+STONE+')\\b(?!\\s+eyes?)','i').test(after.slice(right[0].length)))continue;
      if(left && right && stoneName(left[1]!)!==stoneName(right[1]!) && !explicitRight)continue;
      const kind = explicitRight ? (right?.[1] ?? left?.[1]) : (left?.[1] ?? right?.[1]);
      if(!kind)continue;
      const stone=stoneName(kind);
      const bound=/(?:\bover|\bunder|\bmore than|\bless than|\bat least|\bup to)\s*$/i.test(before);
      const bridge=left?.[0]??'';
      const perUnit=perUnitFor(before,after,stone,bridge);
      const perStone=perUnit!==undefined;
      const approximate=/\b(?:approx(?:imate(?:ly)?)?|estimated|about)\.?\s*(?:total\s+weight\s+of\s*)?$/i.test(before);
      if(!out.some(x=>x.stone===stone&&amountKey(x.amount)===amountKey(n)&&x.bound===bound&&x.perUnit===perUnit))out.push({stone,amount:n,bound,perStone,perUnit,approximate});
    }
  }
  return out;
}
type LabeledWeight={scope:'center'|'total'; amount:string; perUnit?:string; approximate?:boolean};
function diamondLabels(html:string):LabeledWeight[]{
  const out:LabeledWeight[]=[];
  for(const line of sourceLines(html)){
    const label=line.match(DIAMOND_LABEL);
    if(!label)continue;
    // Labeled numeric values imply carats, including unitless supplier fields.
    // A decimal must be consumed in full; only known suffixes are accepted.
    const value=label[2]!.match(new RegExp('^((?:approx(?:imate(?:ly)?)?\\.?\\s*|estimated\\s*|about\\s*)?)('+DECIMAL+')(?:\\s*'+CARAT+'\\b)?(?:\\s*'+RANGE+'\\s*('+DECIMAL+')(?:\\s*'+CARAT+'\\b)?)?(?![0-9]|\\.[0-9])(.*)$','i'));
    if(!value)continue;
    const suffix=value[4]!.trim();
    const per=suffix.match(new RegExp('^(?:[,;]\\s*)?(?:\\(?approx(?:imate(?:ly)?)?\\.?\\)?\\s*)?(?:each\\b|per\\s+('+unitPattern+')\\b)','i'));
    if(!per && suffix && !new RegExp('^(?:\\(?approx(?:imate(?:ly)?)?\\.?\\)?|total\\b|[.;,]|'+GRADE+'\\s+(?:colou?r|clarity)|[A-Z][a-z]+(?: [A-Za-z]+)?\\s*:)','i').test(suffix))continue;
    // Punctuation cannot turn an explicitly qualified weight into a total.
    if(!per && /\b(?:each|per|average|over|under|at least|up to|more than|less than)\b/i.test(suffix))continue;
    const n=amount(value[2]!,value[3]);
    if(n)out.push({scope:label[1]?.toLowerCase()==='center'?'center':'total',amount:n,perUnit:per?(per[1]?.toLowerCase()??'diamond'):undefined,approximate:Boolean(value[1])||/approx/i.test(suffix)});
  }
  return out;
}
function oneAmount(weights:{amount:string}[]): string|undefined {
  return new Set(weights.map(w=>amountKey(w.amount))).size===1?weights[0]?.amount:undefined;
}
function interval(s:string):[number,number] {const a=s.split('–').map(Number);return [a[0]!,a[1]??a[0]!];}
function compatible(a:string,b:string):boolean{
  const [al,ah]=interval(a),[bl,bh]=interval(b);
  const tolerance=Math.max(.1,Math.max(ah,bh)*.05);
  return al<=bh+tolerance && bl<=ah+tolerance;
}
export function explicitDiamondWeight(html:string):string|undefined {
  const labels=diamondLabels(html), totals=labels.filter(x=>x.scope==='total'&&!x.perUnit), centers=labels.filter(x=>x.scope==='center'&&!x.perUnit);
  const weights=[...statedStoneWeights(html),...labels.filter(x=>x.perUnit).map(x=>({stone:'diamond',amount:x.amount,bound:false,perStone:true,perUnit:x.perUnit,approximate:x.approximate}))].filter(w=>w.stone==='diamond'&&!w.bound);
  const absolute=weights.filter(w=>!w.perStone), per=weights.filter(w=>w.perStone);
  if(totals.length) {const total=oneAmount(totals);return total?total+'ct':undefined;}
  const center=oneAmount(centers);
  const absoluteTotal=oneAmount(absolute);
  if(absoluteTotal){
    // Precise labeled values stay intact when prose rounds them. Explicit
    // ranges retain both stated endpoints rather than becoming a single number.
    if(absoluteTotal.includes('–')||!center)return absoluteTotal+'ct';
    if(compatible(center,absoluteTotal))return center+'ct';
  }
  // A center field equal to a clearly itemized weight is not a set total.
  if(per.length && !absolute.length && new Set(per.map(w=>amountKey(w.amount)+':'+w.perUnit)).size===1){
    const w=per[0]!;
    if(!center || compatible(center,w.amount))return (w.approximate?'Approx. ':'')+w.amount+' ct per '+w.perUnit;
  }
  if(center) return center+'ct';
  return undefined;
}
/** Render a qualifier after the noun, never "per elephant of diamonds". */
export function diamondWeightPhrase(weight:string):string{
  const match=weight.match(/^(.+?)\s+per\s+(.+)$/i);
  return match?match[1]+' of diamonds per '+match[2]:weight+' of diamonds';
}
function number(s:string|undefined):number {return Number(s?.match(/(?:\d+(?:\.\d+)?|\.\d+)/)?.[0] ?? 0);}
export function sourceConflicts(title:string, html:string):string[] {
  const lines=sourceLines(html), body=prose(html), out:string[]=[];
  const signs='aries taurus gemini cancer leo virgo libra scorpio sagittarius capricorn aquarius pisces'.split(' ');
  const sign=(s:string)=>signs.find(x=>new RegExp('\\b'+x+'\\b','i').test(s));
  if(sign(title)&&sign(body)&&sign(title)!==sign(body))out.push('Zodiac identity disagrees with source description');
  const labels=diamondLabels(html), totals=labels.filter(x=>x.scope==='total'&&!x.perUnit), centers=labels.filter(x=>x.scope==='center'&&!x.perUnit);
  const preferred=totals.length?totals:centers;
  const vals=statedStoneWeights(html).filter(w=>w.stone==='diamond'&&!w.bound&&!w.perStone).map(w=>w.amount);
  const stated=oneAmount(preferred);
  const sum=vals.every(v=>!v.includes('–'))?String(vals.reduce((a,b)=>a+Number(b),0)):undefined;
  const center=oneAmount(centers), total=oneAmount(totals);
  const exceedsTotal=Boolean(center&&total&&interval(center)[0]>interval(total)[1]+Math.max(.1,interval(total)[1]*.01));
  const per=statedStoneWeights(html).filter(w=>w.stone==='diamond'&&!w.bound&&w.perStone);
  const perMismatch=Boolean(center&&!totals.length&&!vals.length&&per.length&&!per.some(w=>compatible(center,w.amount)));
  if(exceedsTotal||perMismatch||(preferred.length>1&&!stated)||(stated&&vals.length&&!vals.some(v=>compatible(v,stated))&&!(sum&&compatible(sum,stated))))out.push('Diamond weight claims disagree');
  const grams=number(lines.find(l=>/^(?:metal weight|gram weight)\s*:/i.test(l))?.split(':').slice(1).join(':'));
  const proseGrams=[...body.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:grams?|gr\.?|g)\b/gi)].map(m=>Number(m[1]));
  if(grams && proseGrams.length===1 && Math.abs(proseGrams[0]!-grams)>Math.max(.2,grams*.015))out.push('Metal weight claims disagree');
  const metal=lines.find(l=>/^metal(?: type)?\s*:/i.test(l))?.split(':').slice(1).join(':') ?? '';
  const colors=(s:string)=>[...new Set([...s.matchAll(/\b(yellow|white|rose|pink)\s+gold\b/gi)].map(m=>m[1]!.toLowerCase()))];
  const t=colors(title), l=colors(metal), b=colors(body);
  if(l.length===1 && t.length===1 && b.length===1 && t[0]===b[0] && t[0]!==l[0])out.push('Metal type claims disagree');
  return out;
}
function sentences(line:string):string[] {
  return line.replace(/\b(Co|St|No|Mr|Mrs|Dr|ap|approx|est|in|gr|ct|cts|mm|cm|vs|dwt|c)\.(?=\s)/gi,'$1\u0001')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/).map(x=>x.replace(/\u0001/g,'.').trim()).filter(Boolean);
}
function factualClause(s:string):string {
  // Restructure common promotional source lead-ins; retain technical clauses
  // and exact values. Never infer, translate or calculate stone totals.
  s=s.replace(/^(?:Indulge in|Discover|Experience|Embrace)\b[^.!?]+$/i,'');
  s=s.replace(/^(?:An icon of timeless design|An icon of design),\s*/i,'');
  s=s.replace(/^(?:A|An)\s+(?:striking|stunning|beautiful|rare|exceptional|elegant|impressive|timeless|classic|remarkable|exquisite|iconic|lovely|fabulous|fantastic|unique|collectible)(?:\s+and\s+\w+)?\s+(?:expression|example|interpretation|display)\s+of[^,]+,\s*/i,'');
  s=s.replace(/^(?:A|An)\s+(?:striking|stunning|beautiful|rare|exceptional|elegant|impressive|timeless|classic|remarkable|exquisite|iconic|lovely|fabulous|fantastic|unique|collectible)(?:\s+and\s+(?:whimsical|rare|unique|beautiful|exceptional))?\s+/i,'');
  s=s.replace(/\b(?:masterfully|beautifully|exquisitely|expertly|luxuriously|impressively|richly)\s+(?=(?:crafted|made|set|detailed|textured|accented|adorned|decorated|engraved))/gi,'');
  s=s.replace(/\b(?:vivid|vibrant|rich|luxurious|striking|stunning|sparkling|shimmering|impressive|beautiful)\s+(?=(?:gold|diamonds?|sapphires?|emeralds?|rubies|gemstones?|turquoise|coral|pearls?|links?|cabochons?|18K))/gi,'');
  s=s.replace(/,\s*(?:this (?:rare |refined |distinguished )?(?:creation|piece|bracelet|ring|necklace|set) (?:perfectly |beautifully )?(?:embodies|showcases)|bringing [^,]* to life|reflecting (?:exceptional |timeless )?[^.;]*craftsmanship|creating a (?:bold|refined|captivating|striking) [^.;]*)(?=[.!?]?$)/i,'');
  s=s.replace(/\s+(?:lending|adding|offering)\s+(?:a |an )?(?:captivating|elegant|timeless|refined|beautiful|sophisticated)\s+(?:touch|look|appeal|presence|contrast)[^.;]*(?=[.!?]?$)/i,'');
  s=s.replace(/,\s*this (?:rare |refined |distinguished )?(?:creation|piece|bracelet|ring|necklace|set) (?:perfectly |beautifully )?(?:embodies|showcases)[^.!?]*/i,'');
  s=s.replace(/,\s*reflecting [^.!?]*(?:craftsmanship|elegance)[^.!?]*/i,'');
  s=s.replace(/\s*[-–—]\s*a harmonious symbol[^.!?]*/i,'');
  s=s.replace(/^(?:This exquisite statement piece|This exquisite piece|This stunning piece)\s+(?:features|marries)/i,'Features');
  s=s.replace(/\b(?:sapphiers)\b/gi,'sapphires').replace(/\bdimaonds\b/gi,'diamonds').replace(/\s+/g,' ').replace(/^[,;:\-\s]+|[,;:\-\s]+$/g,'').trim();
  s=s.replace(/, their (emerald|ruby|sapphire|diamond) eyes[.!]?$/i,' and have $1 eyes.');
  s=s.replace(/^Weighing (.+?)\.$/i,'Weight: $1.');
  return s ? s[0]!.toUpperCase()+s.slice(1) : '';
}
/** Use only item-specific technical clauses, not raw vendor HTML or general
 * catalog/marketing copy. All document assertions are handled separately. */
export function estateFactLines(title:string, html:string):string[] {
  const out:string[]=[], seen=new Set<string>();
  const titleKey=title.toLowerCase().replace(/[^a-z0-9]+/g,'');
  for(const line of sourceLines(html)){
    // Some labeled weights are the only place the source states grading.
    if(CORE.test(line)&&!(DIAMOND_LABEL.test(line)&&/\b(?:colou?r|clarity)\b/i.test(line)))continue;
    for(const raw of sentences(line)){
      if(!(TECH.test(raw)||/\b\d+(?:\.\d+)?\s*(?:mm|cm|cttw|ctw|cts?|g|gr|dwt)\b/i.test(raw))||!DETAIL.test(raw)||POLICY.test(raw)||GENERAL.test(raw)||containsBackVaultReference(raw))continue;
      if(DOCUMENT.test(raw)&&!/(?:clasp|chain|setting|link|lock|cut|design|shaped|style|weight|carats?|grams?|mm|inches?|signed)/i.test(raw))continue;
      if(/[<>]|(?:^|\s)(?:https?|www)\b/i.test(raw))continue;
      const s=factualClause(raw);
      const key=s.toLowerCase().replace(/[^a-z0-9]+/g,'');
      if(!s || !key || key===titleKey || seen.has(key) || POLICY.test(s))continue;
      seen.add(key);out.push(s);
    }
  }
  return out;
}
