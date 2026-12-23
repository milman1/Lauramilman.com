import { assertScrubbed, scrubText } from './scrub.js';

export const ESTATE_DOCUMENT_KEYS = ['box', 'papers', 'authentication_document', 'grading_report', 'accessories'] as const;
export type EstateDocumentKey = typeof ESTATE_DOCUMENT_KEYS[number];
export type EstateDocumentation = Partial<Record<EstateDocumentKey, { type: string; value: string }>>;
export type DocumentationEvidence = { key: EstateDocumentKey; value: string; source: 'title' | 'description'; excerpt: string };

export function plainDocumentationText(html: string): string {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(?:\/?(?:p|div|li|tr|ul|ol|h[1-6])|br)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:nbsp|#160);/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&(?:quot|#34);/gi, '"').replace(/&(?:apos|rsquo|#39|#8217);/gi, "'")
    .replace(/&(?:ndash|mdash|#8211|#8212);/gi, ' — ')
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u2013\u2014]/g, ' — ')
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
}

type Kind = 'box' | 'papers' | 'service' | 'certificate' | 'report' | 'pouch' | 'screwdriver' | 'receipt';
const kinds: Array<{ kind: Kind; key: EstateDocumentKey; pattern: RegExp }> = [
  { kind: 'box', key: 'box', pattern: /\b(?:presentation |jewelry |gift |original |vintage |signed |(?:Cartier|Tiffany(?: & Co\.?)?|David Webb|Van Cleef(?: & Arpels)?|Schlumberger Paris|Bvlgari|Bulgari|Herm[eè]s|Chopard|Chanel|Buccellati|Boucheron) )*(?:necklace |ring |bracelet |earring )?box(?:es)?\b(?!\s*(?:clasp|chain|setting|link|lock|cut|design|shaped|style))/gi },
  { kind: 'service', key: 'papers', pattern: /\b(?:official\s+)?(?:[a-z]+\s+)?service\s+(?:papers|paperwork|documents|documentation|records|card|certificate)\b/gi },
  { kind: 'papers', key: 'papers', pattern: /\b(?:original |archive |authenticity |official |Cartier |Tiffany |designer )*(?:papers|paperwork)\b/gi },
  { kind: 'report', key: 'grading_report', pattern: /\b(?:(?:GIA|IGI|AGL|SSEF|G[üu]belin|GCAL|HRD)\s+)(?:(?:diamond|gemstone|grading|laboratory|lab)\s+)?(?:report|certificate|certification)\b|\b(?:grading|gemological|gemmological|laboratory)\s+report\b/gi },
  { kind: 'certificate', key: 'authentication_document', pattern: /\b(?:original |official |red |signed |Cartier |David Webb |WEBB |VCA |Van Cleef & Arpels |Tiffany |designer )*(?:certificate(?: of authenticity)?(?: card)?|authenticity card|warranty card|guarantee card|cert)\b(?!\s*(?:number|no\.|of grading))/gi },
  { kind: 'pouch', key: 'accessories', pattern: /\b(?:original |vintage |black |red |Cartier |Tiffany |David Webb |designer |travel |protective )*(?:pouch|dust bag)\b/gi },
  { kind: 'screwdriver', key: 'accessories', pattern: /\b(?:original |Cartier )*screw\s*driver\b/gi },
  { kind: 'receipt', key: 'papers', pattern: /\b(?:original |official |Cartier )*(?:service\s*|purchase |sales )receipt\b|\breceipt of purchase\b|\b(?:copy of )?(?:valuation|appraisal) report\b/gi },
];

const uncertain = /\b(?:may|might|possibly|potentially|if available|subject to availability|not (?:confirmed|specified|known|verified|guaranteed)|cannot confirm|whether|(?:available|provided|issued|supplied) (?:on|upon|by) request|can be (?:provided|issued|supplied)|optional|additional fee|upon request|on request|for (?:display|illustration|reference) only|not part of)\b/i;
const includedBefore = /\b(?:accompanied by|(?:comes?|will come) (?:complete )?(?:with|in)|(?:presented|preserved) in|complete with|includes?|including|supplied with|provided with|delivered with|sold with|together with|along with|ships? with|offered with|with|w\/)\s+(?:its |the |an? |both )?/i;
const includedAfter = /^\s*(?:(?:is|are|was|were)\s+)?(?:included|provided|supplied|accompany|accompanies|come with)\b/i;
const negativeBefore = /\b(?:without|lacks?|missing|no|does not include|doesn't include|not accompanied by|not supplied with|not include|not have)\s+(?:its |the |an? |both )?[^.;:]{0,45}$/i;
const negativeAfter = /^\s*(?:(?:is|are|was|were)\s+)?(?:not included|not available|not present|missing|lost|unavailable|absent|not supplied|not provided)\b/i;
const brandPattern = /\b(Cartier|David Webb|Van Cleef & Arpels|VCA|Tiffany(?: & Co\.?)?|Schlumberger Paris|Olivier Bachet|WEBB|Bvlgari|Bulgari|Herm[eè]s|Chopard|Chanel|Buccellati|Boucheron|Harry Winston|Graff|Audemars Piguet|GIA|IGI|AGL|SSEF|G[üu]belin|GCAL|HRD)\b/i;

function label(kind: Kind, mention: string, sentence: string, offset: number): string {
  const pair = kind === 'papers' ? sentence.slice(Math.max(0, offset - 65), offset).match(/\boriginal\s+(?:[A-Za-z&èé]+\s+){0,5}box\s*(?:&|and|\/)\s*$/i)?.[0] : undefined;
  const original = /\boriginal\b/i.test(mention) || Boolean(pair);
  const qualifier = original ? 'Original' : /\bvintage\b/i.test(mention) ? 'Vintage' : /\bofficial\b/i.test(mention) ? 'Official' : /\bsigned\b/i.test(mention) ? 'Signed' : '';
  // Only attribute an issuer from the mention or an immediately following explicit "from/by" phrase.
  const issuerText = (pair || '') + mention + (sentence.slice(offset + mention.length).match(/^\s+(?:from|by|issued by)\s+[^,.;]{1,65}/i)?.[0] || '');
  let issuer = issuerText.match(brandPattern)?.[1];
  if (!issuer && kind === 'service') issuer = sentence.match(/\bserviced by\s+([^,.;]{1,35})/i)?.[1]?.match(brandPattern)?.[1];
  if (issuer && /^(vca|van cleef & arpels)$/i.test(issuer) && /heritage department/i.test(issuerText)) issuer = 'Van Cleef & Arpels Heritage Department';
  else if (issuer && /^vca$/i.test(issuer)) issuer = 'Van Cleef & Arpels';
  else if (issuer && /^webb$/i.test(issuer)) issuer = 'David Webb';
  const names: Record<Kind, string> = {
    box: 'box', papers: /\barchive\b/i.test(mention) ? 'archive paperwork' : 'papers', service: 'service papers', certificate: /\b(?:warranty|guarantee|authenticity) card\b/i.test(mention) ? mention.match(/\b(?:warranty|guarantee|authenticity) card\b/i)![0].toLowerCase() : /\bcertificate of authenticity\b/i.test(mention) ? 'certificate of authenticity' : /red certificate card/i.test(mention) ? 'red certificate card' : /red certificate/i.test(mention) ? 'red certificate' : 'certificate',
    report: 'grading report', pouch: /dust bag/i.test(mention) ? 'dust bag' : /\bred\b/i.test(mention) ? 'red pouch' : 'pouch', screwdriver: 'screwdriver', receipt: /valuation|appraisal/i.test(mention) ? (/copy/i.test(mention) ? 'copy of valuation report' : 'valuation report') : /service/i.test(mention) ? 'service receipt' : /purchase|sales/i.test(mention) ? 'purchase receipt' : 'receipt',
  };
  return [qualifier, issuer || '', names[kind]].filter(Boolean).join(' ').replace(/^./, c => c.toUpperCase());
}

/** Source assertions only. A styling phrase ("box clasp"), policy, or
 * mention of authentication without an included document establishes nothing.
 * Prefer the specific target's explicit negative over broad "with" language. */
export function extractEstateDocumentation(title: string, bodyHtml: string): { fields: EstateDocumentation; evidence: DocumentationEvidence[] } {
  const result = new Map<Kind, DocumentationEvidence[]>();
  const titleText = plainDocumentationText(title);
  const body = plainDocumentationText(bodyHtml).replace(/& Co\./gi, '& Co');
  const chunks = [
    { source: 'title' as const, text: titleText },
    ...body.split(/[\n;]+|(?<=[.!?])\s+(?=[A-Z])|(?<=\.)\s*(?=(?:Stock|Condition|Signed|Metal Type|Measurements):)/).map(text => ({ source: 'description' as const, text })),
  ];
  for (const { source, text } of chunks) {
    if (!text || /\b(?:return policy|shipping policy|all (?:our |of our )?(?:products|items|pieces)|please (?:ask|contact)|authentication process)\b/i.test(text)) continue;
    for (const { kind, key, pattern } of kinds) {
      for (const match of text.matchAll(pattern)) {
        const mention = match[0], offset = match.index!;
        const before = text.slice(0, offset);
        const after = text.slice(offset + mention.length);
        if (kind === 'papers' && /service\s*$/i.test(before)) continue;
        if (kind === 'certificate' && /(?:service|GIA|IGI|AGL|SSEF|G[üu]belin|GCAL|HRD)\s*$/i.test(before)) continue;
        // An exact local negation dominates. A later contrast may affirm other documents.
        const localBefore = before.split(/\b(?:although|however|but|while|whereas)\b|[,—]/i).pop() || '';
        const pairedTail = (kind === 'box' || kind === 'papers') ? after.replace(/^\s*(?:&|and|or|\/)\s*(?:original\s+)?(?:box|papers|paperwork)\b/i, '') : after;
        const negated = negativeBefore.test(localBefore) || negativeAfter.test(after) || (pairedTail !== after && negativeAfter.test(pairedTail));
        const recent = before.slice(-180);
        const assertion = includedBefore.test(recent) && !/\b(?:without|does not include|doesn't include|not included|not available|not provided|missing|lost)\b/i.test(localBefore);
        const explicitLabel = /(?:^|(?:condition|includes?|accessories|documentation|box|papers|certificate)\s*:\s*)$/i.test(before.trim())
          || /(?:^|[.!?]\s*)with\s*$/i.test(before.trim());
        const titlePair = source === 'title' && /\bbox\s*(?:&|and|\/)\s*papers\b/i.test(text);
        const statedPair = /\b(?:box\s*(?:&|and|\/)\s*papers|papers\s*(?:&|and|\/)\s*box)\b/i.test(text) && (source === 'title' || /\b(?:with|included|comes|includes|accompanied)\b/i.test(text) || text.length < 65);
        const shortFact = source === 'description' && (explicitLabel || /^\s*in\s*$/i.test(before)) && text.length < 100 &&
          !/\b(?:clasp|chain|style|paperclip|available separately|photograph|pictured|illustration|for reference|may be)\b/i.test(text);
        if (!negated && (uncertain.test(localBefore + mention + after.slice(0, 35)) || !(assertion || includedAfter.test(after) || shortFact || (titlePair || statedPair) && (kind === 'box' || kind === 'papers')))) continue;
        if (!negated && /\b(?:separately|replacement available|for an additional|available upon request|available on request)\b/i.test(after.slice(0, 65))) continue;
        const value = label(kind, mention, text, offset) + (negated ? ' not included' : ' included');
        const excerpt = scrubText(text.slice(Math.max(0, offset - 100), offset + mention.length + 100).trim());
        const row = { key, value, source, excerpt };
        const entries = result.get(kind) || [];
        entries.push(row);
        result.set(kind, entries);
      }
    }
  }
  const evidence: DocumentationEvidence[] = [];
  const fields: EstateDocumentation = {};
  for (const entries of result.values()) {
    // Description is authoritative over the title. Explicit negation is safer
    // than inferring inclusion. Preserve distinct service vs original records.
    const described = entries.filter(x => x.source === 'description');
    const candidates = described.length ? described : entries;
    const negative = candidates.filter(x => / not included$/.test(x.value));
    const pool = negative.length ? negative : candidates;
    const best = [...pool].sort((a, b) => b.value.length - a.value.length)[0];
    if (!best) continue;
    evidence.push(best);
    const existing = fields[best.key]?.value;
    fields[best.key] = { type: 'single_line_text_field', value: existing ? existing + '. ' + best.value : best.value };
  }
  for (const key of ESTATE_DOCUMENT_KEYS) assertScrubbed({ [key]: fields[key]?.value });
  return { fields, evidence };
}

export function mergeEstateDocumentation(source: EstateDocumentation, previous: EstateDocumentation = {}): EstateDocumentation {
  const merged: EstateDocumentation = {};
  for (const key of ESTATE_DOCUMENT_KEYS) {
    // Retain independent confirmed records when the source is silent, but
    // overwrite with the current exact-item assertion (including explicit absence).
    const field = source[key] ?? previous[key];
    if (!field?.value) continue;
    assertScrubbed({ [key]: field.value });
    merged[key] = { type: previous[key]?.type || field.type, value: field.value };
  }
  return merged;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function documentationParagraph(fields: EstateDocumentation): string {
  const values = ESTATE_DOCUMENT_KEYS.flatMap(key => fields[key]?.value ? [fields[key]!.value.trim().replace(/\.+$/, '') + '.'] : []);
  return '<p><strong>Packaging and documentation</strong> ' + (values.length
    ? values.map(escapeHtml).join(' ')
    : 'Original packaging and accompanying documents are not specified for this piece.') + '</p>';
}

/** A one-time content-only repair preserves the existing unique product copy. */
export function replaceEstateDocumentation(descriptionHtml: string, fields: EstateDocumentation): string {
  const body = descriptionHtml.replace(/<p[^>]*>\s*<strong>Packaging and documentation<\/strong>[\s\S]*?<\/p>/gi, '').trim();
  if (!/<strong>Authenticity<\/strong>/i.test(body)) throw new Error('Existing estate description is missing the authentication section');
  return body + ' ' + documentationParagraph(fields);
}
