import { plainDocumentationText } from './documentation.js';
import { containsBackVaultReference } from './scrub.js';

const STONE = 'diamonds?|sapphires?|emeralds?|rub(?:y|ies)|aquamarines?|amethysts?|tourmalines?|topaz|opals?|garnets?|peridots?|citrines?|tanzanites?|turquoise|coral|jade|onyx|lapis(?: lazuli)?|pearls?|moonstones?|spinels?|morganites?|alexandrites?|chrysoprase|quartz|hematite|tsavorite|agate|malachite|chrysoberyl|beryl|tiger.?eye';
const CORE = /^(?:stock(?:\s*(?:no\.?|number|#))?|sku|(?:center |total |toral )?diamond weight|metal(?: type| weight)?|gram weight|measurements|signed|signature|condition|hallmarks)\s*:/i;
const WEIGHT = /(?<![\w.])(\d+(?:\.\d+)?)\s*(?:-\s*)?(?:cttw|tcw|ctw|cts|ct|carats?)\b(?!\s*(?:yellow |white |rose |pink )?gold)/gi;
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
type Weight = { stone: string; amount: string; bound: boolean; perStone: boolean };
function stoneName(s:string):string {
  if (/^rub/i.test(s)) return 'ruby';
  if (/^lapis/i.test(s)) return 'lapis';
  return s.toLowerCase().replace(/s$/,'');
}
/** Associate weights only with an explicitly adjacent gemstone. No title-only
 * carat inference for mixed-stone jewelry, and no aggregate/combined weights. */
export function statedStoneWeights(html:string):Weight[] {
  const body=prose(html), out:Weight[]=[];
  for(const line of body.split('\n')){
    for(const m of line.matchAll(WEIGHT)){
      const i=m.index!, n=m[1]!, before=line.slice(Math.max(0,i-120),i), after=line.slice(i+m[0].length,i+m[0].length+85);
      if (!(Number(n)>0) || /(?:combined|total|aggregate)\s+(?:gemstone|gem|stone)\s+weight\s*(?:of\s*)?(?:approx(?:imately)?\.?\s*)?$/i.test(before)) continue;
      const left=before.match(new RegExp('\\b('+STONE+')\\b\\s*[:=,]?\\s*(?:(?:ap|approx(?:imately)?|est(?:imated)?|weigh(?:ing|s|t)?|total(?:l?ing|led|s)?|weight|carat|of|about|over|under|at|and|are|is|together|combined|with|a|the|more than|less than|each)\\.?\\s*[:=,]?\\s*){0,10}$','i'));
      const right=after.match(new RegExp('^\\s*(?:(?:total\\s+weight\\s+)?of\\s+)?(?:(?:round|brilliant|princess|marquise|oval|pear|emerald|cushion|baguette|rose|single|old|European|mine|cut|blue|green|red|white|yellow|fancy|natural|pink|black|colorless|cabochon|calibrated|full|shape|shaped)[\\s-]+){0,6}('+STONE+')(?!\\w)','i'));
      if(left && right && stoneName(left[1]!)!==stoneName(right[1]!) && !/^\s*of\s+/i.test(after))continue;
      const kind = /^\s*of\s+/i.test(after) ? (right?.[1] ?? left?.[1]) : (left?.[1] ?? right?.[1]);
      if(!kind)continue;
      const stone=stoneName(kind);
      const bound=/(?:\bover|\bunder|\bmore than|\bless than|\bat least)\s*$/i.test(before);
      const perStone=/\b(?:each|average|per stone|per diamond)\b/i.test(before.slice(-70)+' '+after.slice(0,35));
      if(!out.some(x=>x.stone===stone&&x.amount===n&&x.bound===bound&&x.perStone===perStone))out.push({stone,amount:n,bound,perStone});
    }
  }
  return out;
}
export function explicitDiamondWeight(html:string):string|undefined {
  const vals=statedStoneWeights(html).filter(w=>w.stone==='diamond'&&!w.bound&&!w.perStone);
  const unique=[...new Set(vals.map(w=>Number(w.amount)))];
  return unique.length===1 ? vals[0]!.amount+'ct' : undefined;
}
function number(s:string|undefined):number {return Number(s?.match(/\d+(?:\.\d+)?/)?.[0] ?? 0);}
export function sourceConflicts(title:string, html:string):string[] {
  const lines=sourceLines(html), body=prose(html), out:string[]=[];
  const signs='aries taurus gemini cancer leo virgo libra scorpio sagittarius capricorn aquarius pisces'.split(' ');
  const sign=(s:string)=>signs.find(x=>new RegExp('\\b'+x+'\\b','i').test(s));
  if(sign(title)&&sign(body)&&sign(title)!==sign(body))out.push('Zodiac identity disagrees with source description');
  const label=lines.find(l=>/^(?:center |total |toral )?diamond weight\s*:/i.test(l));
  const labeled=number(label?.split(':').slice(1).join(':'));
  const vals=statedStoneWeights(html).filter(w=>w.stone==='diamond'&&!w.bound&&!w.perStone).map(w=>Number(w.amount));
  if(labeled && vals.length && !vals.some(v=>Math.abs(v-labeled)<=Math.max(.1,labeled*.05)) && Math.abs(vals.reduce((a,b)=>a+b,0)-labeled)>Math.max(.1,labeled*.05))out.push('Diamond weight claims disagree');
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
  s=s.replace(/\b(?:sapphiers)\b/gi,'sapphires').replace(/\s+/g,' ').replace(/^[,;:\-\s]+|[,;:\-\s]+$/g,'').trim();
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
    if(CORE.test(line))continue;
    for(const raw of sentences(line)){
      if(!TECH.test(raw)||!DETAIL.test(raw)||POLICY.test(raw)||GENERAL.test(raw)||containsBackVaultReference(raw))continue;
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
