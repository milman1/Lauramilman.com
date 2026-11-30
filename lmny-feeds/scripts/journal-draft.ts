/**
 * Weekly Journal drafting job (AGENTS.md recipe F,
 * docs/audits/2026-09-09-site-audit.md section 3).
 *
 *   npx tsx scripts/journal-draft.ts               # live: creates UNPUBLISHED articles
 *   npx tsx scripts/journal-draft.ts --dry-run     # writes out/journal-draft-N.md, no Shopify writes
 *   npx tsx scripts/journal-draft.ts --count=3     # how many drafts to write (default 2)
 *
 * What it does, in order:
 *   0. Preflight: resolves the Shopify token and runs one cheap query that
 *      touches the blog. On failure — most likely the token missing
 *      read_content / write_content — throws a plain-language error and
 *      writes out/journal-report.md recording that the run stopped here, all
 *      before the Anthropic client exists. See recipe F backlog note,
 *      2026-09-11: a run that reached this failure only after gathering
 *      hooks spent real Anthropic money for nothing.
 *   1. Every Shopify read the rest of the job depends on: the store's live
 *      ACTIVE products (estate, watch, fine, lab-grown) and every collection,
 *      so a draft can only link to handles that exist, and the blog's own
 *      published articles as the voice reference.
 *   2. Gathers this week's hooks (red carpet and premiere jewelry, watch
 *      sightings on athletes and musicians, auction results, brand launches,
 *      nightlife openings in New York, Miami, Los Angeles, Las Vegas) with
 *      Claude Sonnet 5 and the web_search server tool, falling back to a fixed
 *      list of public RSS feeds read with plain fetch when web search is not
 *      available to the API key. Shortlists ten with a why and a source URL
 *      and writes out/journal-hooks.md. This is the first Anthropic spend of
 *      the run — everything above it is a Shopify read.
 *   3. Writes `count` drafts with Claude Opus 5 in the Journal voice, using the
 *      products, collections and voice reference read in step 1.
 *   4. Runs the guardrails in `checkDraft` (below) over every draft and
 *      regenerates once with the violations fed back. A draft that fails twice
 *      is rejected and never reaches Shopify.
 *   5. Creates each surviving draft as an UNPUBLISHED article on blog `journal`
 *      (`articleCreate`, `isPublished: false`, author "Laura Milman New York",
 *      tag `journal-draft`, featured image taken from the featured product).
 *      A person publishes. This job never publishes.
 *   6. Lists, in the run report, unpublished articles on that blog that are
 *      older than 21 days and carry the `journal-draft` tag, so the merchant
 *      can clear them out. The job never deletes an article.
 *
 * Env: SHOPIFY_STORE_DOMAIN, SHOPIFY_ADMIN_TOKEN (or SHOPIFY_CLIENT_ID +
 * SHOPIFY_CLIENT_SECRET), ANTHROPIC_API_KEY.
 * Output: out/journal-hooks.md, out/journal-report.md, and in a dry run
 * out/journal-draft-N.md.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { containsBackVaultReference, scrubText } from '../src/backvault/scrub.js';
import { exchangeClientCredentials, ShopifyClient } from '../src/shopify.js';

const OUT_DIR = 'out';
const BLOG_HANDLE = 'journal';
const AUTHOR_NAME = 'Laura Milman New York';

/** Model routing, AGENTS.md section 3. */
const HOOK_MODEL = 'claude-sonnet-5';
const ARTICLE_MODEL = 'claude-opus-5';

// ---------------------------------------------------------------- constants

/** Tag added to every draft this job creates; housekeeping only ever touches these. */
export const JOURNAL_DRAFT_TAG = 'journal-draft';

/** Unpublished drafts older than this are deleted by the next run. */
export const DRAFT_MAX_AGE_DAYS = 21;

/**
 * The tag set already in use on the nine live Journal articles. A draft may
 * only use tags from this list (AGENTS.md recipe I item 6: no new tag without
 * a reason). `journal-draft` is added by the job, not chosen by the model.
 */
export const JOURNAL_TAGS = [
  'Buying Guide',
  'Vintage Watches',
  'Watches',
  'Estate Jewelry',
  'Jewelry Styling',
  'Style & Trends',
  'Vintage Jewelry',
  'Cartier',
  'Estate & Signed Jewelry',
  'Tiffany',
  'Van Cleef & Arpels',
  'Date Night',
  'Style',
  'Certification',
  'Diamond Education',
  'Lab Grown Diamonds',
  'How To',
  'Engagement Rings',
  'NYC',
  'Diamond Guide',
  'Rolex',
] as const;

/** lmny-feeds/docs/seo-title-formulas.md. */
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;

/** Audit section 3 item 2. */
export const WORD_COUNT_MIN = 900;
export const WORD_COUNT_MAX = 1400;
export const MIN_STORE_LINKS = 3;
export const FAQ_QUESTIONS = 3;

/** How many products the prompt is allowed to see (the whole fetch is still validated against). */
const MAX_PRODUCTS_IN_PROMPT = 400;

/**
 * Public feeds used only when the web_search server tool is unavailable to the
 * API key. Read with plain `fetch`; a feed that fails is skipped, never fatal.
 */
export const FALLBACK_HOOK_FEEDS = [
  'https://www.hollywoodreporter.com/c/fashion/feed/',
  'https://wwd.com/feed/',
  'https://www.thefashionlaw.com/feed/',
  'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml',
  'https://www.timeout.com/newyork/feed.rss',
] as const;

// ---------------------------------------------------------------- types

export interface DraftFaqItem {
  question: string;
  answer: string;
}

/** What the article model must return, one per draft. */
export interface JournalDraft {
  title: string;
  seoTitle: string;
  seoDescription: string;
  summary: string;
  bodyHtml: string;
  faq: DraftFaqItem[];
  tags: string[];
  featuredProductHandle: string;
  hook: string;
}

export interface StoreCatalog {
  /** Product handles that exist and are ACTIVE. */
  productHandles: Set<string>;
  /** Collection handles that exist. */
  collectionHandles: Set<string>;
  /**
   * Handles of published Journal articles. When present, a `/blogs/journal/…`
   * link must point at one of them; when absent, any well-formed Journal link
   * passes.
   */
  articleHandles?: Set<string>;
}

export type ViolationKind =
  | 'celebrity-claim'
  | 'supplier-name'
  | 'price'
  | 'unknown-handle'
  | 'external-link'
  | 'unknown-tag'
  | 'seo-title-length'
  | 'seo-description-length'
  | 'too-few-links'
  | 'word-count'
  | 'faq-count'
  | 'featured-handle'
  | 'html-not-allowed'
  | 'model-error';

export interface Violation {
  kind: ViolationKind;
  detail: string;
}

export interface StoreLink {
  kind: 'product' | 'collection';
  handle: string;
}

export interface JournalArticle {
  id: string;
  title: string;
  handle: string;
  tags: string[];
  isPublished: boolean;
  createdAt: string;
  publishedAt: string | null;
  blog: { id: string };
}

export interface HookItem {
  headline: string;
  why: string;
  sourceUrl: string;
}

export interface ProductRow {
  handle: string;
  title: string;
  productType: string;
  vendor: string;
  tags: string[];
  imageUrl: string | null;
  imageAlt: string | null;
  segment: string;
}

export interface CollectionRow {
  handle: string;
  title: string;
}

// ---------------------------------------------------------------- pure helpers

/** Strip HTML tags and collapse entities enough to count words. */
export function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function wordCount(html: string): number {
  const text = stripHtml(html);
  return text.length === 0 ? 0 : text.split(/\s+/).length;
}

/** Every `href` in the HTML, in document order. */
export function extractHrefs(html: string): string[] {
  const out: string[] = [];
  const re = /href\s*=\s*("([^"]*)"|'([^']*)')/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    out.push((m[2] ?? m[3] ?? '').trim());
  }
  return out;
}

/**
 * Parse a store link out of an href. Returns null for anything that is not a
 * product or collection URL on our own store — including absolute links to
 * other sites, which the guardrails reject outright.
 */
export function parseStoreLink(href: string): StoreLink | null {
  if (href.length === 0) return null;
  let path = href;
  const absolute = /^https?:\/\/([^/]+)(\/.*)?$/i.exec(href);
  if (absolute) {
    const host = (absolute[1] ?? '').toLowerCase().replace(/^www\./, '');
    if (host !== 'lauramilman.com') return null;
    path = absolute[2] ?? '/';
  } else if (!href.startsWith('/')) {
    return null;
  }
  const m = /^\/(products|collections)\/([A-Za-z0-9][A-Za-z0-9_-]*)\/?(?:[?#].*)?$/.exec(path);
  if (!m) return null;
  return { kind: m[1] === 'products' ? 'product' : 'collection', handle: (m[2] ?? '').toLowerCase() };
}

/** All product and collection links in the body, deduplicated. */
export function extractStoreLinks(html: string): StoreLink[] {
  const seen = new Set<string>();
  const out: StoreLink[] = [];
  for (const href of extractHrefs(html)) {
    const link = parseStoreLink(href);
    if (!link) continue;
    const key = `${link.kind}:${link.handle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
  }
  return out;
}

/**
 * Handle of a link to another Journal article on our own store, or null.
 * Journal links are internal but are neither products nor collections, so they
 * do not count toward the store-link minimum.
 */
export function parseJournalLink(href: string): string | null {
  const m = /^(?:https?:\/\/(?:www\.)?lauramilman\.com)?\/blogs\/journal\/([A-Za-z0-9][A-Za-z0-9_-]*)\/?(?:[?#].*)?$/i.exec(href);
  return m ? (m[1] ?? '').toLowerCase() : null;
}

/** Hrefs that are not links to a product, collection or Journal article on our own store. */
export function findExternalLinks(html: string): string[] {
  return extractHrefs(html).filter((href) => parseStoreLink(href) === null && parseJournalLink(href) === null);
}

// --- prices ---------------------------------------------------------------
//
// Prices change, so the Journal never states one. The three literal patterns
// below cover symbol-first ($4,500, EUR5,000, GBP5,000), code-first (USD 5,000,
// USD5000) and number-first ("2,400 dollars", "a 5,000-dollar watch") forms.
// Spelled-out amounts ("around five thousand") are handled separately because a
// magnitude word on its own is usually not a price ("a hundred years of Tank").

const LITERAL_PRICE_PATTERNS: RegExp[] = [
  // Symbol first: $1,200 / $ 950 / US$4,500 / EUR5,000 / GBP5,000 / $12.5k
  /(?:US|CA|AU|NZ)?\s?[$€£¥₹]\s?\d[\d,.]*\s*(?:k|K|m|M|bn|million|billion)?/g,
  // Code first: USD 5,000 / USD5000 / EUR 4.500 / CHF 9,000
  /\b(?:USD|EUR|GBP|CHF|CAD|AUD|JPY)\s*\d[\d,.]*\s*(?:k|K|m|M|million)?/gi,
  // Number first, including the hyphenated attributive form "5,000-dollar":
  /\b\d[\d,.]*\s*(?:-\s*)?(?:dollars?|euros?|pounds?|USD|EUR|GBP|CHF|CAD|AUD)\b/gi,
];

/** "five thousand", "a hundred", "twenty thousand" — a magnitude, not yet a price. */
const SPELLED_MAGNITUDE =
  /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a|couple|few|several)\s+(?:hundred|thousand|million)\b/gi;

/** Words that turn a magnitude into a price when they sit just before it. */
const PRICE_CONTEXT =
  /\b(?:priced?|prices|pricing|cost|costs|costing|retails?|sells? for|sold for|worth|budget|spend|spent|under|over|around|about|roughly|nearly|near|from|starting at|between|up to|less than|more than|north of|fetched|hammered|paid|pay)\b/i;

/** Nouns that make a following magnitude a count or a span rather than a price. */
const NON_PRICE_NOUN =
  /^[\s,]*(?:years?|months?|weeks?|days?|hours?|minutes?|pieces?|stones?|carats?|times?|ways?|people|customers?|clients?|collectors?|watches|watch|rings?|examples?|listings?|words?|miles?|kilometres?|kilometers?|hands?|links?)\b/i;

/** A currency word straight after a magnitude makes it a price outright. */
const TRAILING_CURRENCY = /^[\s-]*(?:dollars?|euros?|pounds?|USD|EUR|GBP|CHF)\b/i;

/**
 * Any stated price in the copy, in any of the forms a writer reaches for.
 * Reference numbers, years, carat weights, metal marks ("18K") and plain counts
 * ("five stones") are deliberately not prices.
 */
export function findPrices(text: string): string[] {
  const plain = stripHtml(text);
  const hits: string[] = [];

  for (const pattern of LITERAL_PRICE_PATTERNS) {
    const re = new RegExp(pattern.source, pattern.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(plain)) !== null) {
      hits.push(m[0].trim());
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
  }

  const magnitude = new RegExp(SPELLED_MAGNITUDE.source, SPELLED_MAGNITUDE.flags);
  let m: RegExpExecArray | null;
  while ((m = magnitude.exec(plain)) !== null) {
    const before = plain.slice(Math.max(0, m.index - 40), m.index);
    const after = plain.slice(m.index + m[0].length);
    if (TRAILING_CURRENCY.test(after)) {
      hits.push(`${m[0].trim()}${after.slice(0, 12).replace(/[^A-Za-z\s-].*$/, '').trimEnd()}`.trim());
      continue;
    }
    if (NON_PRICE_NOUN.test(after)) continue;
    if (PRICE_CONTEXT.test(before)) hits.push(m[0].trim());
  }

  return hits;
}

// --- HTML allow-list ------------------------------------------------------

/** The only tags a Journal body may use. */
export const ALLOWED_HTML_TAGS = new Set([
  'p',
  'h2',
  'h3',
  'ul',
  'ol',
  'li',
  'a',
  'strong',
  'em',
  'blockquote',
  'section',
]);

/** The only attributes any of those tags may carry. */
const ALLOWED_HTML_ATTRIBUTES: Record<string, Set<string>> = {
  a: new Set(['href']),
  section: new Set(['class']),
};

/**
 * Enforce the markup contract in code rather than trusting the prompt. Anything
 * outside the tag allow-list (an <img>, a <script>, a bare <div>), any attribute
 * that is not `href` on an anchor or `class` on the FAQ section, and any `src`
 * anywhere is a violation.
 */
export function findHtmlViolations(html: string): string[] {
  const problems: string[] = [];
  const tagRe = /<\s*(\/?)\s*([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)\/?\s*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const closing = m[1] === '/';
    const tag = (m[2] ?? '').toLowerCase();
    const rawAttrs = m[3] ?? '';
    if (!ALLOWED_HTML_TAGS.has(tag)) {
      problems.push(`tag <${closing ? '/' : ''}${tag}>`);
      continue;
    }
    if (closing) continue;
    const allowed = ALLOWED_HTML_ATTRIBUTES[tag] ?? new Set<string>();
    const attrRe = /([A-Za-z_:][-A-Za-z0-9_:.]*)\s*(?:=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(rawAttrs)) !== null) {
      const name = (a[1] ?? '').toLowerCase();
      if (name.length === 0) continue;
      if (!allowed.has(name)) problems.push(`attribute ${name} on <${tag}>`);
    }
  }
  // Belt and braces: a src must never survive, whatever tag carries it.
  if (/\bsrc\s*=/i.test(html)) problems.push('attribute src');
  return Array.from(new Set(problems));
}

// --- celebrity ownership claims -------------------------------------------

/**
 * Verbs that put a specific actor together with a specific object. Strong verbs
 * assert wearing or owning on their own; weak verbs ("picked", "is the one")
 * are ordinary editorial words that only matter next to a named person, so they
 * are kept in a separate tier. No bare infinitive: "you can wear our Tank" is
 * styling copy, "she wears our Tank" is a claim.
 */
const STRONG_OWNERSHIP_VERBS =
  'owns|owned|wears|wore|wearing|bought|buys|purchased|picked up|sported|sporting|was gifted|received|photographed in|photographed wearing|seen in|seen wearing|spotted in|spotted wearing';
const WEAK_OWNERSHIP_VERBS = 'picked|picks|chose|chooses|choosing|is the one|are the ones|was the one';
const ANY_OWNERSHIP_VERBS = `${STRONG_OWNERSHIP_VERBS}|${WEAK_OWNERSHIP_VERBS}`;

function verbPattern(source: string): RegExp {
  return new RegExp(`(?<![\\w-])(?:${source})(?![\\w-])`, 'i');
}

const STRONG_VERB = verbPattern(STRONG_OWNERSHIP_VERBS);
const ANY_VERB = verbPattern(ANY_OWNERSHIP_VERBS);

/**
 * A reference that ties the text to our own inventory: a link to a product or
 * collection, a first-person possessive, or an availability phrase.
 */
const OUR_INVENTORY_REFERENCE =
  /(href\s*=\s*["']\s*(?:https?:\/\/(?:www\.)?lauramilman\.com)?\/(?:products|collections)\/)|\b(our|we sell|we carry|we stock|this exact piece|the piece below|in our vault|available here|shop (?:it|the piece|this))\b/i;

/**
 * A reference to *this specific object* rather than to the category. These are
 * what make a paragraph-level pairing a claim: "the exact piece", "the same
 * reference we have listed", "the one you can see in our estate edit".
 */
const SPECIFIC_PIECE_REFERENCE =
  /\b(the exact (?:piece|watch|ring|one)|this exact (?:piece|watch|ring|one)|the same (?:reference|piece|watch|ring)|the very (?:piece|one)|the piece below|the one (?:you can see|shown|below|here|we)|we have listed|listed here|listed below|available here|in our vault|shop (?:it|the piece|this piece|this))\b/i;

/** Third-person pronouns — the cheapest signal that a person is the subject. */
const THIRD_PERSON_PRONOUN = /(?<![\w-])(he|she|they|him|her|his|their|hers)(?![\w-])/i;

/**
 * Capitalized openers that are not names, so "We picked ..." and "The exact
 * piece is ..." never read as a celebrity mention.
 */
const NAME_STOPWORDS = new Set([
  'we', 'i', 'you', 'our', 'ours', 'your', 'the', 'a', 'an', 'this', 'that', 'these', 'those',
  'it', 'and', 'but', 'when', 'if', 'here', 'there', 'now', 'then', 'every', 'each', 'both',
  'many', 'most', 'some', 'no', 'new', 'one', 'two', 'three', 'shop', 'read', 'browse',
]);

/** True when a capitalized name sits directly in front of an ownership verb. */
function hasNamedActor(plain: string): boolean {
  const re = new RegExp(
    `([A-Z][A-Za-z'’.-]+)(?:\\s+[A-Z][A-Za-z'’.-]+){0,2}\\s+(?:was\\s+|were\\s+|has\\s+|have\\s+|had\\s+|is\\s+|are\\s+|also\\s+|later\\s+)*(?:${ANY_OWNERSHIP_VERBS})(?![\\w-])`,
    'g',
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(plain)) !== null) {
    if (!NAME_STOPWORDS.has((m[1] ?? '').toLowerCase())) return true;
  }
  return false;
}

/** A person is the subject: a third-person pronoun, or a name before the verb. */
export function hasPersonSignal(plain: string): boolean {
  return THIRD_PERSON_PRONOUN.test(plain) || hasNamedActor(plain);
}

/** Sentinel used to cut the body into block-level chunks before sentence splitting. */
const BLOCK_SEPARATOR = '\u0000';

/**
 * Reject copy that ties a named person to a piece we sell (AGENTS.md recipe F;
 * audit section 3 item 4). Two passes, because the claim can be split across a
 * full stop:
 *
 *   Sentence pass — an ownership verb plus any reference to our inventory in
 *   one sentence. "Zendaya wore our Cartier Tank" fails here.
 *
 *   Paragraph pass — a person, an ownership verb, and a reference to *this
 *   specific object* anywhere in the same block. "Zendaya wore a Cartier Tank.
 *   The exact piece is in our vault." fails here.
 *
 * Reporting what somebody wore in public and then writing about the category is
 * still allowed: "Zendaya wore a Cartier Tank on the red carpet. Our estate edit
 * has several Tanks from the same era." passes both passes.
 */
export function findCelebrityOwnershipClaims(html: string): string[] {
  const hits: string[] = [];
  const blocks = html
    .replace(/<\/(?:p|li|h[1-6]|div|blockquote|section)>/gi, BLOCK_SEPARATOR)
    .split(BLOCK_SEPARATOR);

  for (const block of blocks) {
    if (block.trim().length === 0) continue;
    const blockPlain = stripHtml(block);

    // Sentence pass.
    let sentenceHit = false;
    for (const sentence of block.split(/(?<=[.!?])\s+/)) {
      const text = sentence.trim();
      if (text.length === 0) continue;
      const plain = stripHtml(text);
      const strong = STRONG_VERB.test(plain);
      const weak = !strong && ANY_VERB.test(plain);
      if (!strong && !weak) continue;
      if (weak && !hasPersonSignal(plain)) continue;
      if (!OUR_INVENTORY_REFERENCE.test(text)) continue;
      hits.push(plain.slice(0, 160));
      sentenceHit = true;
    }
    if (sentenceHit) continue;

    // Paragraph pass.
    if (!ANY_VERB.test(blockPlain)) continue;
    if (!hasPersonSignal(blockPlain)) continue;
    if (!SPECIFIC_PIECE_REFERENCE.test(blockPlain)) continue;
    hits.push(blockPlain.slice(0, 160));
  }

  return hits;
}

/** Tags not in the existing Journal tag set (`journal-draft` is allowed). */
export function findUnknownTags(tags: string[]): string[] {
  const allowed = new Set<string>([...JOURNAL_TAGS, JOURNAL_DRAFT_TAG].map((t) => t.toLowerCase()));
  return tags.filter((t) => !allowed.has(t.trim().toLowerCase()));
}

/**
 * Every guardrail, run in code rather than trusted to the prompt. A draft with
 * any violation is regenerated once and then rejected.
 */
export function checkDraft(draft: JournalDraft, catalog: StoreCatalog): Violation[] {
  const violations: Violation[] = [];
  const faqText = draft.faq.map((f) => `${f.question} ${f.answer}`).join(' ');
  const allCopy = [draft.title, draft.seoTitle, draft.seoDescription, draft.summary, draft.bodyHtml, faqText]
    .join('\n');

  // 1. Celebrity ownership claims.
  for (const hit of findCelebrityOwnershipClaims(`${draft.bodyHtml}\n${faqText}`)) {
    violations.push({ kind: 'celebrity-claim', detail: hit });
  }

  // 2. Supplier names (src/backvault/scrub.ts, AGENTS.md rule 1).
  const scrubFields: Record<string, string> = {
    title: draft.title,
    seoTitle: draft.seoTitle,
    seoDescription: draft.seoDescription,
    summary: draft.summary,
    body: draft.bodyHtml,
    faq: faqText,
    tags: draft.tags.join(', '),
  };
  for (const [field, value] of Object.entries(scrubFields)) {
    if (containsBackVaultReference(value)) {
      violations.push({ kind: 'supplier-name', detail: `supplier reference in ${field}` });
    }
  }

  // 3. Prices.
  for (const price of findPrices(allCopy)) {
    violations.push({ kind: 'price', detail: price });
  }

  // 4. Markup: allow-list enforced here, not just asked for in the prompt.
  for (const problem of findHtmlViolations(draft.bodyHtml)) {
    violations.push({ kind: 'html-not-allowed', detail: problem });
  }

  // 5. Links: internal only, every handle known, at least three.
  for (const href of findExternalLinks(draft.bodyHtml)) {
    violations.push({ kind: 'external-link', detail: href });
  }
  const links = extractStoreLinks(draft.bodyHtml);
  for (const link of links) {
    const known = link.kind === 'product' ? catalog.productHandles : catalog.collectionHandles;
    if (!known.has(link.handle)) {
      violations.push({ kind: 'unknown-handle', detail: `/${link.kind}s/${link.handle}` });
    }
  }
  if (catalog.articleHandles) {
    for (const href of extractHrefs(draft.bodyHtml)) {
      const handle = parseJournalLink(href);
      if (handle !== null && !catalog.articleHandles.has(handle)) {
        violations.push({ kind: 'unknown-handle', detail: `/blogs/journal/${handle}` });
      }
    }
  }
  if (links.length < MIN_STORE_LINKS) {
    violations.push({ kind: 'too-few-links', detail: `${links.length} store links, need ${MIN_STORE_LINKS}` });
  }

  // 6. Tags.
  for (const tag of findUnknownTags(draft.tags)) {
    violations.push({ kind: 'unknown-tag', detail: tag });
  }

  // 7. SEO lengths (docs/seo-title-formulas.md).
  if (draft.seoTitle.length > SEO_TITLE_MAX) {
    violations.push({ kind: 'seo-title-length', detail: `${draft.seoTitle.length} > ${SEO_TITLE_MAX}` });
  }
  if (draft.seoDescription.length > SEO_DESCRIPTION_MAX) {
    violations.push({
      kind: 'seo-description-length',
      detail: `${draft.seoDescription.length} > ${SEO_DESCRIPTION_MAX}`,
    });
  }

  // 8. Shape: length and FAQ block.
  const words = wordCount(draft.bodyHtml) + wordCount(faqText);
  if (words < WORD_COUNT_MIN || words > WORD_COUNT_MAX) {
    violations.push({ kind: 'word-count', detail: `${words} words, need ${WORD_COUNT_MIN}-${WORD_COUNT_MAX}` });
  }
  if (draft.faq.length !== FAQ_QUESTIONS) {
    violations.push({ kind: 'faq-count', detail: `${draft.faq.length} FAQ questions, need ${FAQ_QUESTIONS}` });
  }

  // 9. Featured product must be a real, live handle.
  const featured = draft.featuredProductHandle.trim().toLowerCase();
  if (!catalog.productHandles.has(featured)) {
    violations.push({ kind: 'featured-handle', detail: featured || '(empty)' });
  }

  return violations;
}

/**
 * Housekeeping filter — report only. The job never deletes anything; this picks
 * the drafts the run report asks the merchant to clear out. Only unpublished
 * articles on the expected blog that carry `journal-draft` and are older than
 * `maxAgeDays` qualify. A published article, an article on another blog, or a
 * draft somebody else made without the tag is never returned.
 */
export function selectStaleDrafts(
  articles: JournalArticle[],
  now: Date,
  blogId: string | null = null,
  maxAgeDays: number = DRAFT_MAX_AGE_DAYS,
): JournalArticle[] {
  const cutoff = now.getTime() - maxAgeDays * 24 * 60 * 60 * 1000;
  return articles.filter((a) => {
    if (blogId !== null && a.blog?.id !== blogId) return false;
    if (a.isPublished) return false;
    if (a.publishedAt !== null) return false;
    if (!a.tags.some((t) => t.trim().toLowerCase() === JOURNAL_DRAFT_TAG)) return false;
    const created = Date.parse(a.createdAt);
    if (Number.isNaN(created)) return false;
    return created < cutoff;
  });
}

/**
 * Admin deep link for a stale draft, so the merchant can open and delete it
 * from the run report without hunting for it.
 */
export function adminArticleUrl(domain: string, articleGid: string): string {
  const host = domain.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const numericId = /(\d+)\s*$/.exec(articleGid)?.[1] ?? '';
  const storeHandle = /^(.+)\.myshopify\.com$/i.exec(host)?.[1];
  return storeHandle
    ? `https://admin.shopify.com/store/${storeHandle}/articles/${numericId}`
    : `https://${host}/admin/articles/${numericId}`;
}

/**
 * Fold a tag onto the spelling the Journal already uses, so "van cleef &
 * arpels" and "VAN CLEEF & ARPELS" both land on the one live tag rather than
 * creating a third. An unrecognised tag is left alone; `checkDraft` has already
 * rejected the draft by then.
 */
export function canonicalizeTags(tags: string[]): string[] {
  const canonical = new Map<string, string>(
    [...JOURNAL_TAGS, JOURNAL_DRAFT_TAG].map((t) => [t.toLowerCase(), t]),
  );
  const out: string[] = [];
  for (const raw of tags) {
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    const resolved = canonical.get(trimmed.toLowerCase()) ?? trimmed;
    if (!out.includes(resolved)) out.push(resolved);
  }
  return out;
}

// --- in-body photos -------------------------------------------------------

/** Photos placed in one article body. */
export const MAX_BODY_PHOTOS = 3;

/**
 * Add product photos to a validated body. The model never writes an <img>
 * (findHtmlViolations rejects it); this runs afterwards, in code, and the only
 * image it can emit is the catalogue photo of a product the article already
 * links to, served from the Shopify CDN. Each photo is wrapped in a link to that
 * product and placed after the paragraph or list that first links to it, in
 * link order, at most `max` and never two in a row.
 */
export function insertProductPhotos(
  bodyHtml: string,
  productsById: Map<string, ProductRow>,
  max: number = MAX_BODY_PHOTOS,
  excludeHandle: string | null = null,
): string {
  const skip = (excludeHandle ?? '').trim().toLowerCase();
  const blockRe = /<(p|ul|ol)\b[^>]*>[\s\S]*?<\/\1>/gi;
  const blocks: Array<{ start: number; end: number; handles: string[] }> = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(bodyHtml)) !== null) {
    const handles = extractStoreLinks(m[0])
      .filter((l) => l.kind === 'product')
      .map((l) => l.handle);
    blocks.push({ start: m.index, end: m.index + m[0].length, handles });
  }

  const used = new Set<string>();
  const inserts: Array<{ at: number; html: string }> = [];
  let lastIndex = -2;
  let lastEnd = 0;
  blocks.forEach((block, index) => {
    if (inserts.length >= max) return;
    // Two photos may not sit back to back, but a heading between them is a break.
    if (index === lastIndex + 1 && !/<h[23]\b/i.test(bodyHtml.slice(lastEnd, block.start))) return;
    for (const handle of block.handles) {
      const product = productsById.get(handle);
      if (used.has(handle) || handle === skip || !product?.imageUrl) continue;
      if (!/^https:\/\/cdn\.shopify\.com\//.test(product.imageUrl)) continue;
      const scrubbed = scrubText(product.imageAlt ?? '');
      const alt = scrubbed.length > 0 && scrubbed === (product.imageAlt ?? '').trim() ? scrubbed : scrubText(product.title);
      if (alt.length === 0) continue;
      const src = `${product.imageUrl}${product.imageUrl.includes('?') ? '&' : '?'}width=900`.replace(/&/g, '&amp;');
      used.add(handle);
      lastIndex = index;
      lastEnd = block.end;
      inserts.push({
        at: block.end,
        html: `\n<p><a href="/products/${handle}"><img src="${src}" alt="${escapeHtml(alt).replace(/"/g, '&quot;')}" width="900" loading="lazy"></a></p>`,
      });
      return;
    }
  });

  let out = bodyHtml;
  for (const { at, html } of inserts.reverse()) out = out.slice(0, at) + html + out.slice(at);
  return out;
}

/** The exact `articleCreate` input, `isPublished: false`, never a publish date. */
export function buildArticleCreateInput(
  draft: JournalDraft,
  blogId: string,
  image: { url: string; altText: string; fallbackAltText: string } | null,
  productsById: Map<string, ProductRow> | null = null,
): Record<string, unknown> {
  const tags = canonicalizeTags([...draft.tags, JOURNAL_DRAFT_TAG]);
  const withPhotos = productsById ? { ...draft, bodyHtml: insertProductPhotos(draft.bodyHtml, productsById, MAX_BODY_PHOTOS, draft.featuredProductHandle) } : draft;
  const input: Record<string, unknown> = {
    blogId,
    title: draft.title,
    author: { name: AUTHOR_NAME },
    body: renderBodyHtml(withPhotos),
    summary: draft.summary,
    isPublished: false,
    tags,
    metafields: [
      {
        namespace: 'global',
        key: 'title_tag',
        type: 'single_line_text_field',
        value: draft.seoTitle,
      },
      {
        namespace: 'global',
        key: 'description_tag',
        type: 'single_line_text_field',
        value: draft.seoDescription,
      },
      // The theme builds FAQPage markup from this field, and only for a
      // question whose text still appears in the body (sections/main-article.liquid).
      {
        namespace: 'custom',
        key: 'guide_faq',
        type: 'json',
        value: JSON.stringify(draft.faq.map((f) => ({ question: f.question, answer: f.answer }))),
      },
    ],
  };
  if (image) {
    // Rule 1 applies to alt text like any other field. The product's alt text
    // comes from the catalogue, so scrub it; if the scrub changed anything, the
    // alt is not trustworthy and the product title stands in instead.
    const scrubbed = scrubText(image.altText);
    const clean = scrubbed === image.altText.trim() && scrubbed.length > 0;
    const altText = clean ? scrubbed : scrubText(image.fallbackAltText) || draft.title;
    input.image = { url: image.url, altText };
  }
  return input;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Body plus the FAQ block, which the model returns as structured items. */
export function renderBodyHtml(draft: JournalDraft): string {
  const faq = draft.faq
    .map((f) => `  <h3>${escapeHtml(f.question)}</h3>\n  <p>${escapeHtml(f.answer)}</p>`)
    .join('\n');
  return `${draft.bodyHtml.trim()}\n<section class="journal-faq">\n  <h2>Frequently asked</h2>\n${faq}\n</section>\n`;
}

export function renderDraftMarkdown(
  draft: JournalDraft,
  violations: Violation[],
  productsById: Map<string, ProductRow> | null = null,
): string {
  const lines = [
    `# ${draft.title}`,
    '',
    `- Hook: ${draft.hook}`,
    `- SEO title (${draft.seoTitle.length}/${SEO_TITLE_MAX}): ${draft.seoTitle}`,
    `- SEO description (${draft.seoDescription.length}/${SEO_DESCRIPTION_MAX}): ${draft.seoDescription}`,
    `- Tags: ${[...draft.tags, JOURNAL_DRAFT_TAG].join(', ')}`,
    `- Featured product: ${draft.featuredProductHandle}`,
    `- Words: ${wordCount(draft.bodyHtml) + wordCount(draft.faq.map((f) => `${f.question} ${f.answer}`).join(' '))}`,
    `- Store links: ${extractStoreLinks(draft.bodyHtml).map((l) => `/${l.kind}s/${l.handle}`).join(', ')}`,
    `- Guardrails: ${violations.length === 0 ? 'pass' : violations.map((v) => `${v.kind} (${v.detail})`).join('; ')}`,
    '',
    '## Summary',
    '',
    draft.summary,
    '',
    '## Body',
    '',
    renderBodyHtml(
      productsById
        ? {
            ...draft,
            bodyHtml: insertProductPhotos(draft.bodyHtml, productsById, MAX_BODY_PHOTOS, draft.featuredProductHandle),
          }
        : draft,
    ),
    '',
  ];
  return lines.join('\n');
}

export function renderHooksMarkdown(hooks: HookItem[], source: string, generatedAt: string): string {
  const rows = hooks.map((h, i) => `${i + 1}. **${h.headline}** — ${h.why}\n   ${h.sourceUrl}`);
  return [
    '# Journal hooks',
    '',
    `Generated ${generatedAt} — gathered by ${source}.`,
    '',
    ...(rows.length > 0 ? rows : ['_No hooks gathered._']),
    '',
  ].join('\n');
}

// ---------------------------------------------------------------- Shopify reads

async function resolveToken(): Promise<{ domain: string; token: string }> {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  if (!domain) throw new Error('SHOPIFY_STORE_DOMAIN is not set');
  const staticToken = process.env.SHOPIFY_ADMIN_TOKEN;
  if (staticToken) return { domain, token: staticToken };
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;
  if (clientId && clientSecret) {
    const { token } = await exchangeClientCredentials(domain, clientId, clientSecret);
    return { domain, token };
  }
  throw new Error('Set SHOPIFY_ADMIN_TOKEN, or SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET');
}

const BLOG_QUERY = `query JournalBlog($handle: String!) {
  blogs(first: 10, query: $handle) {
    nodes { id handle title }
  }
}`;

const ARTICLES_QUERY = `query JournalArticles($cursor: String, $q: String!) {
  articles(first: 50, after: $cursor, query: $q) {
    pageInfo { hasNextPage endCursor }
    nodes { id title handle tags isPublished createdAt publishedAt blog { id } }
  }
}`;

const ARTICLE_BODY_QUERY = `query JournalArticleBodies($cursor: String, $q: String!) {
  articles(first: 10, after: $cursor, query: $q, sortKey: PUBLISHED_AT, reverse: true) {
    nodes { id title summary body tags }
  }
}`;

const PRODUCTS_QUERY = `query JournalProducts($cursor: String, $q: String!) {
  products(first: 100, after: $cursor, query: $q) {
    pageInfo { hasNextPage endCursor }
    nodes {
      handle
      title
      status
      productType
      vendor
      tags
      featuredMedia { mediaContentType preview { image { url altText } } }
      stillImages: media(first: 1, query: "media_type:IMAGE") {
        nodes { ... on MediaImage { image { url altText } } }
      }
    }
  }
}`;

export const COLLECTIONS_QUERY = `query JournalCollections($cursor: String, $q: String!) {
  collections(first: 100, after: $cursor, query: $q) {
    pageInfo { hasNextPage endCursor }
    nodes { handle title }
  }
}`;

export const ARTICLE_CREATE_MUTATION = `mutation JournalArticleCreate($article: ArticleCreateInput!) {
  articleCreate(article: $article) {
    article { id title handle isPublished tags image { url altText } }
    userErrors { code field message }
  }
}`;

/**
 * Product segments the Journal is allowed to link to. Loose stones are excluded.
 *
 * Both halves matter: `status:ACTIVE` is the product's own status, and
 * `published_status:published` is whether it is actually live on the online
 * store. An ACTIVE product that is unpublished 404s for a reader, so a link to
 * it would be a broken link in a published article. The code re-checks
 * `status === 'ACTIVE'` on every row afterwards, because a filter field Shopify
 * does not recognise is silently ignored and returns everything.
 */
const LIVE_FILTER = 'status:ACTIVE AND published_status:published';

/** Collections must be live on the online store for the same reason. */
export const COLLECTIONS_FILTER = 'published_status:published';

export const PRODUCT_SEGMENTS: Array<{ segment: string; query: string }> = [
  { segment: 'watch', query: `${LIVE_FILTER} AND (product_type:Watch OR product_type:Watches)` },
  {
    segment: 'estate',
    query: `${LIVE_FILTER} AND (tag:estate-feed OR tag:backvault-feed OR tag:antique-estate OR tag:designer-jewelry)`,
  },
  { segment: 'lab-grown', query: `${LIVE_FILTER} AND tag:lab-grown` },
  {
    segment: 'fine',
    query: `${LIVE_FILTER} AND (vendor:'Laura Milman New York' OR vendor:'Milman New York' OR vendor:"Laura's Gems")`,
  },
];

/** Loose stones never appear in the Journal's product links. */
const LOOSE_STONE_TYPES = new Set(['natural diamond', 'lab-grown diamond', 'lab grown diamond']);

async function fetchBlogId(client: ShopifyClient): Promise<string> {
  const data = await client.gql<{ blogs: { nodes: Array<{ id: string; handle: string }> } }>(BLOG_QUERY, {
    handle: `handle:${BLOG_HANDLE}`,
  });
  const blog = data.blogs.nodes.find((b) => b.handle === BLOG_HANDLE);
  if (!blog) throw new Error(`Blog "${BLOG_HANDLE}" not found on the store`);
  return blog.id;
}

/**
 * What the preflight tells the merchant when the token cannot read the blog:
 * the actual capability that is missing and what fixes it, not just the raw
 * GraphQL "access denied" the API returns.
 */
const CONTENT_SCOPES_MESSAGE =
  "Shopify GraphQL: access denied for blogs. The Journal job needs the read_content and write_content scopes " +
  "on the app's access token; the sync scopes alone are not enough.";

/**
 * Preflight, run before anything else in `run()` — including before the
 * Anthropic client is created. 2026-09-11: a dry run spent six minutes and
 * real Anthropic spend gathering hooks, then died on this same query because
 * the token lacked content scopes. Reuses `fetchBlogId`, the cheapest query
 * that actually touches the field the job depends on, so a success here
 * doubles as the blog lookup the rest of the run needs (its return value is
 * reused, not re-fetched).
 *
 * Only the specific "access denied" failure is turned into the friendlier
 * message; any other failure (the blog genuinely missing, a network error)
 * is rethrown as-is; it is not this job's access scopes.
 */
async function preflightBlogAccess(client: ShopifyClient): Promise<string> {
  try {
    return await fetchBlogId(client);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/access denied/i.test(message)) throw err;
    let scopesClause = '';
    try {
      const scopes = await client.grantedScopes();
      scopesClause = ` Granted scopes: ${scopes.join(', ') || 'none'}.`;
    } catch {
      // The scope check itself needs no special access, but if it still
      // fails the access-denied message above already says enough.
    }
    throw new Error(`${CONTENT_SCOPES_MESSAGE}${scopesClause} No Anthropic API calls were made.`);
  }
}

function blogNumericId(blogGid: string): string {
  const m = /(\d+)\s*$/.exec(blogGid);
  if (!m) throw new Error(`Unrecognised blog id: ${blogGid}`);
  return m[1] as string;
}

async function fetchArticles(client: ShopifyClient, query: string): Promise<JournalArticle[]> {
  const out: JournalArticle[] = [];
  let cursor: string | null = null;
  for (;;) {
    const data: {
      articles: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: JournalArticle[];
      };
    } = await client.gql(ARTICLES_QUERY, { cursor, q: query });
    out.push(...data.articles.nodes);
    if (!data.articles.pageInfo.hasNextPage) break;
    cursor = data.articles.pageInfo.endCursor;
    if (!cursor) break;
  }
  return out;
}

async function fetchVoiceSamples(
  client: ShopifyClient,
  blogId: string,
): Promise<Array<{ title: string; summary: string; body: string; tags: string[] }>> {
  const data = await client.gql<{
    articles: { nodes: Array<{ title: string; summary: string | null; body: string; tags: string[] }> };
  }>(ARTICLE_BODY_QUERY, {
    cursor: null,
    q: `blog_id:${blogNumericId(blogId)} AND published_status:published`,
  });
  return data.articles.nodes.map((a) => ({
    title: a.title,
    summary: a.summary ?? '',
    body: a.body,
    tags: a.tags,
  }));
}

interface MediaImageRef {
  url: string;
  altText: string | null;
}

/** The media fields `PRODUCTS_QUERY` asks for on each product. */
export interface ProductMediaNode {
  featuredMedia: {
    mediaContentType?: string | null;
    preview: { image: MediaImageRef | null } | null;
  } | null;
  stillImages?: { nodes: Array<{ image?: MediaImageRef | null }> } | null;
}

/**
 * The product photo a Journal article may use. A product whose first media is a
 * video has a `featuredMedia.preview` that is the video's first frame — often
 * solid black (seen 2026-11-15 on the lab-grown tennis necklaces). So: the
 * featured media only when it is an IMAGE, else the first image in the gallery,
 * and never a video preview frame (Shopify serves those from `/preview_images/`).
 */
export function pickStillImage(node: ProductMediaNode): MediaImageRef | null {
  const isFrame = (url: string) => /\/preview_images\//.test(url);
  const featured = node.featuredMedia;
  const candidates: Array<MediaImageRef | null | undefined> = [
    featured?.mediaContentType === 'IMAGE' ? featured.preview?.image : null,
    ...(node.stillImages?.nodes ?? []).map((m) => m.image),
  ];
  for (const c of candidates) {
    if (c?.url && !isFrame(c.url)) return { url: c.url, altText: c.altText ?? null };
  }
  return null;
}

async function fetchProducts(client: ShopifyClient): Promise<ProductRow[]> {
  const bySegment: ProductRow[] = [];
  const seen = new Set<string>();
  for (const { segment, query } of PRODUCT_SEGMENTS) {
    let cursor: string | null = null;
    for (;;) {
      const data: {
        products: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Array<{
            handle: string;
            title: string;
            status: string;
            productType: string | null;
            vendor: string | null;
            tags: string[];
          } & ProductMediaNode>;
        };
      } = await client.gql(PRODUCTS_QUERY, { cursor, q: query });
      for (const n of data.products.nodes) {
        if (n.status !== 'ACTIVE') continue;
        if (LOOSE_STONE_TYPES.has((n.productType ?? '').toLowerCase())) continue;
        if (seen.has(n.handle)) continue;
        seen.add(n.handle);
        const image = pickStillImage(n);
        bySegment.push({
          handle: n.handle,
          title: n.title,
          productType: n.productType ?? '',
          vendor: n.vendor ?? '',
          tags: n.tags,
          imageUrl: image?.url ?? null,
          imageAlt: image?.altText ?? null,
          segment,
        });
      }
      if (!data.products.pageInfo.hasNextPage) break;
      cursor = data.products.pageInfo.endCursor;
      if (!cursor) break;
    }
  }
  return bySegment;
}

async function fetchCollections(client: ShopifyClient): Promise<CollectionRow[]> {
  const out: CollectionRow[] = [];
  let cursor: string | null = null;
  for (;;) {
    const data: {
      collections: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: CollectionRow[];
      };
    } = await client.gql(COLLECTIONS_QUERY, { cursor, q: COLLECTIONS_FILTER });
    out.push(...data.collections.nodes);
    if (!data.collections.pageInfo.hasNextPage) break;
    cursor = data.collections.pageInfo.endCursor;
    if (!cursor) break;
  }
  return out;
}

/**
 * Evenly sample across segments so the prompt sees watches, estate, fine, and
 * lab-grown pieces even when one segment dominates the catalogue. Validation
 * still runs against every handle fetched, not this sample.
 */
export function sampleProductsForPrompt(rows: ProductRow[], limit = MAX_PRODUCTS_IN_PROMPT): ProductRow[] {
  const bySegment = new Map<string, ProductRow[]>();
  for (const row of rows) {
    const list = bySegment.get(row.segment) ?? [];
    list.push(row);
    bySegment.set(row.segment, list);
  }
  const out: ProductRow[] = [];
  const queues = [...bySegment.values()];
  let index = 0;
  while (out.length < limit && queues.some((q) => q.length > index)) {
    for (const q of queues) {
      const row = q[index];
      if (row && out.length < limit) out.push(row);
    }
    index += 1;
  }
  return out;
}

// ---------------------------------------------------------------- Anthropic

function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim();
}

/** Pull the first JSON object or array out of a response that may be fenced. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1]?.trim() ?? text.trim();
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.search(/[[{]/);
    const end = Math.max(candidate.lastIndexOf(']'), candidate.lastIndexOf('}'));
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new Error(`Model response was not JSON: ${text.slice(0, 300)}`);
  }
}

export function normalizeHooks(value: unknown): HookItem[] {
  const list = Array.isArray(value)
    ? value
    : Array.isArray((value as { hooks?: unknown } | null)?.hooks)
      ? ((value as { hooks: unknown[] }).hooks)
      : [];
  const out: HookItem[] = [];
  for (const raw of list) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    const headline = typeof r.headline === 'string' ? r.headline.trim() : '';
    const why = typeof r.why === 'string' ? r.why.trim() : '';
    const sourceUrl = typeof r.sourceUrl === 'string' ? r.sourceUrl.trim() : '';
    if (headline && why && sourceUrl) out.push({ headline, why, sourceUrl });
  }
  return out.slice(0, 10);
}

const HOOK_INSTRUCTIONS = `You are the research half of a jewelry and watch editorial desk for Laura Milman New York, a New York estate, fine, and lab-grown jewelry and pre-owned watch store.

Find what happened in the LAST SEVEN DAYS in these areas, and only these:
- red carpet, premiere, and award-show jewelry
- watch sightings on athletes and musicians
- jewelry and watch auction results
- brand launches and new collections from the maisons (Cartier, Tiffany, Van Cleef & Arpels, Rolex, Patek Philippe, and peers)
- notable nightlife and restaurant openings in New York, Miami, Los Angeles, and Las Vegas
- engagement and wedding news: celebrity engagements and weddings, bridal and engagement ring trends, proposal-season timing
- gifting and self-purchase moments: holidays, Valentine's Day, anniversaries, milestone birthdays, women buying jewelry for themselves, men shopping for her

Our customers are mostly women buying for themselves, couples buying engagement and wedding jewelry, and men buying gifts. Watches are a smaller part of the audience: of the ten items, no more than two may be watch-led.

Shortlist exactly ten items. Each must be real, dated in the last seven days, and carry a source URL you actually retrieved. Never invent a headline, a date, or a URL.

Return ONLY a JSON array, no prose around it, of ten objects:
[{"headline": "...", "why": "one line on why it is a hook for a jewelry or watch article", "sourceUrl": "https://..."}]`;

/**
 * Gather the week's hooks. Preferred path is the `web_search` server tool on
 * Claude Sonnet 5; when the API key cannot use it, the tool result comes back
 * as an error block rather than throwing, so we fall back to public RSS feeds
 * read with plain fetch and hand those headlines to the same model.
 */
/** How many times a `pause_turn` may be continued before we give up on search. */
export const MAX_PAUSE_TURN_CONTINUATIONS = 3;

/**
 * Time limits for the hook step (the 2026-11-23 run was cancelled at the
 * workflow's 30-minute limit while web search was still going: the SDK's
 * default is a 10-minute timeout per request with two retries, and up to three
 * pause_turn continuations). Web search now gets 10 minutes in total, each
 * request at most 4 minutes with one retry; when the time is used up the run
 * falls back to the public RSS feeds, so a draft is still written.
 */
export const HOOK_SEARCH_BUDGET_MS = 10 * 60_000;
export const HOOK_REQUEST_TIMEOUT_MS = 4 * 60_000;
/** Below this much budget left, another search request is not started. */
export const HOOK_MIN_REQUEST_MS = 30_000;
/** Every Claude call: one retry, and a request never waits longer than this. */
export const ANTHROPIC_CLIENT_OPTIONS = { maxRetries: 1, timeout: 6 * 60_000 } as const;

/** Per-request options for a web-search call, or null when the budget is spent. */
export function hookRequestOptions(
  deadlineMs: number,
  nowMs: number,
  signal?: AbortSignal,
): { timeout: number; maxRetries: number; signal?: AbortSignal } | null {
  const left = deadlineMs - nowMs;
  if (left < HOOK_MIN_REQUEST_MS) return null;
  return { timeout: Math.min(HOOK_REQUEST_TIMEOUT_MS, left), maxRetries: 1, ...(signal ? { signal } : {}) };
}

/**
 * Messages for a `pause_turn` continuation: exactly the original user turn plus
 * the paused assistant turn. Each continuation *replaces* the assistant entry
 * rather than appending, so roles always alternate — two assistant entries in a
 * row is a 400 from the API.
 */
export function continuationMessages(
  userContent: string,
  assistantContent: Anthropic.ContentBlock[],
): Anthropic.MessageParam[] {
  return [
    { role: 'user', content: userContent },
    { role: 'assistant', content: assistantContent as unknown as Anthropic.ContentBlockParam[] },
  ];
}

async function gatherHooks(
  anthropic: Anthropic,
): Promise<{ hooks: HookItem[]; source: string; note: string | null }> {
  let searchNote: string | null = null;
  let message: Anthropic.Message | null = null;
  let messages: Anthropic.MessageParam[] = [{ role: 'user', content: HOOK_INSTRUCTIONS }];
  const deadline = Date.now() + HOOK_SEARCH_BUDGET_MS;
  // A retry inside the SDK would restart the per-request timeout, so the whole
  // budget is also enforced with an abort signal.
  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), HOOK_SEARCH_BUDGET_MS);
  budgetTimer.unref?.();

  try {
    // A long web_search turn can come back as `pause_turn`: the model is not
    // finished, it is asking to continue. Send the paused assistant turn back
    // and let it carry on, a bounded number of times. The array is rebuilt to
    // [user, assistant] every round so the roles keep alternating.
    for (let attempt = 0; ; attempt++) {
      const options = hookRequestOptions(deadline, Date.now(), budget.signal);
      if (!options) {
        searchNote = `web_search ran out of its ${HOOK_SEARCH_BUDGET_MS / 60_000}-minute budget`;
        message = null;
        break;
      }
      const next = await anthropic.messages
        .stream(
          {
            model: HOOK_MODEL,
            max_tokens: 16000,
            tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 12 }],
            messages,
          },
          options,
        )
        .finalMessage();
      message = next;
      if (next.stop_reason !== 'pause_turn') break;
      if (attempt >= MAX_PAUSE_TURN_CONTINUATIONS - 1) {
        searchNote = `web_search paused ${MAX_PAUSE_TURN_CONTINUATIONS} times without finishing`;
        message = null;
        break;
      }
      messages = continuationMessages(HOOK_INSTRUCTIONS, next.content);
    }
  } catch (err) {
    const errMessage = err instanceof Error ? err.message : String(err);
    // "Server tool use limit exceeded" is an org-level cap on the web_search
    // server tool, not a network failure — the 2026-09-11 run hit it on every
    // call and the RSS fallback correctly took over. Called out by name here
    // so a reader of the report does not have to guess which kind of outage
    // this was from a generic "call failed" line.
    searchNote = budget.signal.aborted
      ? `web_search ran out of its ${HOOK_SEARCH_BUDGET_MS / 60_000}-minute budget (${errMessage})`
      : /server tool use limit exceeded/i.test(errMessage)
      ? `web_search unavailable: Server tool use limit exceeded — an org-level limit on the web_search server tool, not a network failure (${errMessage})`
      : `web_search call failed: ${errMessage}`;
    message = null;
  } finally {
    clearTimeout(budgetTimer);
  }

  if (message !== null) {
    // "too_many_requests" / "max_uses_exceeded" is the same org-level web_search
    // limit as the thrown-error case above, just surfaced as a tool result
    // instead of an exception; called out the same way so the report reads
    // the same regardless of which shape the API used.
    let searchErrorCode: string | undefined;
    const searchFailed = message.content.some((b) => {
      if (b.type !== 'web_search_tool_result' || Array.isArray(b.content)) return false;
      searchErrorCode = b.content.error_code;
      return true;
    });
    const searchRan = message.content.some((b) => b.type === 'server_tool_use');
    if (searchFailed) {
      searchNote =
        searchErrorCode === 'too_many_requests' || searchErrorCode === 'max_uses_exceeded'
          ? `web_search unavailable: Server tool use limit exceeded — an org-level limit on the web_search server tool, not a network failure (error_code: ${searchErrorCode})`
          : `web_search returned an error result${searchErrorCode ? ` (error_code: ${searchErrorCode})` : ''}`;
    }
    if (!searchRan) searchNote = searchNote ?? 'web_search did not run';

    if (!searchFailed && searchRan) {
      // A malformed answer is a reason to fall through to RSS, not to crash.
      try {
        const hooks = normalizeHooks(extractJson(textOf(message)));
        if (hooks.length > 0) {
          return { hooks, source: 'the web_search server tool (Claude Sonnet 5)', note: null };
        }
        searchNote = 'web_search returned no usable hooks';
      } catch (err) {
        searchNote = `web_search answer was not parseable JSON: ${
          err instanceof Error ? err.message : String(err)
        }`;
      }
    }
  }

  const headlines = await fetchFallbackHeadlines();
  const note = `${searchNote ?? 'web_search was unavailable'}; hooks were gathered from public RSS feeds fetched directly.`;
  console.warn(`Hook gathering: ${note}`);
  if (headlines.length === 0) {
    return { hooks: [], source: 'no source (web search unavailable, every RSS feed failed)', note };
  }
  // The shortlist call is the last thing between here and a report. An API
  // error must not abort the run before out/journal-report.md is written, so it
  // is recorded in the note and the run carries on with no hooks.
  let fallbackHooks: HookItem[] = [];
  try {
    const fallback = await anthropic.messages
      .stream({
        model: HOOK_MODEL,
        max_tokens: 16000,
        messages: [
          {
            role: 'user',
            content: `${HOOK_INSTRUCTIONS}\n\nWeb search is unavailable. Use ONLY the feed items below; do not invent anything that is not in this list, and reuse each item's own link as sourceUrl.\n\n${headlines
              .map((h) => `- ${h.title} — ${h.link}`)
              .join('\n')}`,
          },
        ],
      }, { timeout: HOOK_REQUEST_TIMEOUT_MS, maxRetries: 1 })
      .finalMessage();
    fallbackHooks = normalizeHooks(extractJson(textOf(fallback)));
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.warn(`RSS shortlist failed: ${reason}`);
    return {
      hooks: [],
      source: 'no source (web search unavailable, RSS shortlist failed)',
      note: `${note} The RSS shortlist call then failed: ${reason}`,
    };
  }
  return {
    hooks: fallbackHooks,
    source: 'public RSS feeds fetched directly (Claude Sonnet 5 shortlisted)',
    note,
  };
}

/** Minimal RSS/Atom title+link scrape; a feed that fails is skipped. */
export function parseFeedItems(xml: string): Array<{ title: string; link: string }> {
  const items: Array<{ title: string; link: string }> = [];
  const blocks = xml.split(/<(?:item|entry)[\s>]/i).slice(1);
  for (const block of blocks) {
    const title = /<title[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i.exec(block)?.[1]?.trim();
    const link =
      /<link[^>]*href=["']([^"']+)["']/i.exec(block)?.[1] ??
      /<link[^>]*>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/link>/i.exec(block)?.[1]?.trim();
    if (title && link) items.push({ title: stripHtml(title), link: link.trim() });
  }
  return items;
}

async function fetchFallbackHeadlines(): Promise<Array<{ title: string; link: string }>> {
  const out: Array<{ title: string; link: string }> = [];
  for (const url of FALLBACK_HOOK_FEEDS) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'LMNY-JournalDraft/1.0 (+https://lauramilman.com)' },
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) {
        console.warn(`Feed ${url}: HTTP ${res.status}`);
        continue;
      }
      out.push(...parseFeedItems(await res.text()).slice(0, 15));
    } catch (err) {
      console.warn(`Feed ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}

// Structured output rejects array minItems other than 0 or 1 (the API
// answers 400 with "got: [2, 5]" even when the value is 3). Exact FAQ
// length stays in the prompt and in checkDraft.
export const DRAFT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title',
    'seoTitle',
    'seoDescription',
    'summary',
    'bodyHtml',
    'faq',
    'tags',
    'featuredProductHandle',
    'hook',
  ],
  properties: {
    title: { type: 'string' },
    seoTitle: { type: 'string' },
    seoDescription: { type: 'string' },
    summary: { type: 'string' },
    bodyHtml: { type: 'string' },
    faq: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['question', 'answer'],
        properties: {
          question: { type: 'string', minLength: 1 },
          answer: { type: 'string', minLength: 1 },
        },
      },
    },
    tags: { type: 'array', items: { type: 'string' } },
    featuredProductHandle: { type: 'string' },
    hook: { type: 'string' },
  },
} as const;

function articleSystemPrompt(
  voiceSamples: Array<{ title: string; summary: string; body: string; tags: string[] }>,
): string {
  const samples = voiceSamples
    .slice(0, 4)
    .map(
      (s, i) =>
        `--- Live article ${i + 1}: ${s.title} (tags: ${s.tags.join(', ')})\n${stripHtml(s.body).slice(0, 1800)}`,
    )
    .join('\n\n');
  return `You write the Journal for Laura Milman New York, a New York store selling estate and signed jewelry, fine jewelry made in house, lab-grown jewelry, and pre-owned watches.

Audience: women buying jewelry for themselves, couples choosing engagement and wedding jewelry, and men buying gifts for her. Write for them first. Watches are a smaller part of the store, so write a watch-led piece only when the hook is clearly about a watch.

Voice: the live articles below are the reference. Match their register — informed, specific, unhurried, no hype words ("stunning", "must-have"), no exclamation marks, no second-person sales patter, no invented provenance.

${samples || '(No published articles were readable; write in a plain, factual editorial register.)'}

Hard rules, checked in code after you answer. A draft that breaks one is thrown away:
1. Never claim that a named person owns, wore, bought, or was given a piece we sell. Report what a person wore in public and write about the category, never about our specific object being theirs.
2. Never name a supplier, wholesaler, or source. Write only as Laura Milman New York.
3. Never state a price, a price range, or a dollar figure of any kind, in the body, the FAQ, the summary, or the SEO fields.
4. Every link must be a relative link on our own store: <a href="/products/HANDLE"> or <a href="/collections/HANDLE">, using only handles from the list you are given. No external links, no http links, no invented handles. At least three links to products or collections. You may also link to a published Journal article as <a href="/blogs/journal/HANDLE"> using only the article handles you are given; those do not count toward the three.
5. SEO title at or below ${SEO_TITLE_MAX} characters. SEO description at or below ${SEO_DESCRIPTION_MAX} characters. Neither repeats "Laura Milman New York" (the theme adds the store name).
6. Body between ${WORD_COUNT_MIN} and ${WORD_COUNT_MAX} words including the FAQ answers.
7. Exactly ${FAQ_QUESTIONS} FAQ questions, returned in the "faq" field. Do not also write a FAQ section inside bodyHtml.
8. Tags only from this list, two to four of them: ${JOURNAL_TAGS.join(', ')}.
9. bodyHtml uses only these tags: <p>, <h2>, <h3>, <ul>, <ol>, <li>, <a>, <strong>, <em>, <blockquote>. The only attribute allowed anywhere is href on an anchor. No <img>, no <script>, no <div>, no src, no class, no style, no id, no target. Do not add photos: the job inserts the photo of each product you link, after your text is checked.
10. "featuredProductHandle" is one product handle from the list; its photo becomes the article image, so pick a piece the article actually discusses.`;
}

function catalogPrompt(
  products: ProductRow[],
  collections: CollectionRow[],
  articles: JournalArticle[] = [],
): string {
  const productLines = products.map((p) => `${p.handle} :: ${p.title} :: ${p.productType || 'n/a'} :: ${p.segment}`);
  const collectionLines = collections.map((c) => `${c.handle} :: ${c.title}`);
  const articleLines = articles.map((a) => `${a.handle} :: ${a.title}`);
  const articleBlock =
    articleLines.length > 0
      ? `\n\nPUBLISHED JOURNAL ARTICLE HANDLES (handle :: title) — link as /blogs/journal/HANDLE, only to these:\n${articleLines.join('\n')}`
      : '';
  return `LIVE PRODUCT HANDLES (handle :: title :: type :: segment) — link only to these:\n${productLines.join('\n')}\n\nLIVE COLLECTION HANDLES (handle :: title) — link only to these:\n${collectionLines.join('\n')}${articleBlock}`;
}

/**
 * System prompt as two blocks: the voice and rules, then the catalogue. The
 * cache breakpoint sits after the catalogue, so the second draft of a run (and
 * the repair pass) reads the whole 400-product list from cache instead of
 * paying for it again. Everything volatile — the hooks, the repair feedback —
 * stays in the user turn, after the breakpoint.
 */
function systemBlocks(system: string, catalogText: string): Anthropic.TextBlockParam[] {
  return [
    { type: 'text', text: system },
    { type: 'text', text: catalogText, cache_control: { type: 'ephemeral' } },
  ];
}

async function writeDraft(
  anthropic: Anthropic,
  system: string,
  catalogText: string,
  hooks: HookItem[],
  alreadyWritten: string[],
  repair: { draft: JournalDraft; violations: Violation[] } | null,
): Promise<JournalDraft> {
  const task = repair
    ? `The draft below failed these code-enforced checks:\n${repair.violations
        .map((v) => `- ${v.kind}: ${v.detail}`)
        .join('\n')}\n\nRewrite it so every check passes. Keep the same hook and subject. Return the complete corrected draft.\n\nPrevious draft:\n${JSON.stringify(repair.draft, null, 2)}`
    : `This week's hooks:\n${hooks.map((h, i) => `${i + 1}. ${h.headline} — ${h.why} (${h.sourceUrl})`).join('\n')}

${alreadyWritten.length > 0 ? `Already written this run, pick a different hook and a different angle:\n${alreadyWritten.map((t) => `- ${t}`).join('\n')}\n` : ''}
Pick one hook and write one Journal article from it, tying it back to watches or jewelry we actually stock.`;

  const message = await anthropic.messages
    .stream({
      model: ARTICLE_MODEL,
      max_tokens: 32000,
      system: systemBlocks(system, catalogText),
      output_config: {
        effort: 'high',
        format: { type: 'json_schema', schema: DRAFT_SCHEMA as unknown as Record<string, unknown> },
      },
      messages: [{ role: 'user', content: task }],
    })
    .finalMessage();

  if (message.stop_reason === 'refusal') {
    throw new Error(`Article model declined the request: ${JSON.stringify(message.stop_details)}`);
  }
  return normalizeDraft(extractJson(textOf(message)));
}

export function normalizeDraft(value: unknown): JournalDraft {
  if (typeof value !== 'object' || value === null) throw new Error('Draft response was not an object');
  const r = value as Record<string, unknown>;
  const str = (key: string): string => (typeof r[key] === 'string' ? (r[key] as string).trim() : '');
  const faqRaw = Array.isArray(r.faq) ? r.faq : [];
  const faq: DraftFaqItem[] = [];
  for (const item of faqRaw) {
    if (typeof item !== 'object' || item === null) continue;
    const f = item as Record<string, unknown>;
    faq.push({
      question: typeof f.question === 'string' ? f.question.trim() : '',
      answer: typeof f.answer === 'string' ? f.answer.trim() : '',
    });
  }
  return {
    title: str('title'),
    seoTitle: str('seoTitle'),
    seoDescription: str('seoDescription'),
    summary: str('summary'),
    bodyHtml: typeof r.bodyHtml === 'string' ? r.bodyHtml : '',
    faq,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [],
    featuredProductHandle: str('featuredProductHandle').toLowerCase(),
    hook: str('hook'),
  };
}

// ---------------------------------------------------------------- run

interface RunOptions {
  dryRun: boolean;
  count: number;
}

export function parseArgs(argv: string[]): RunOptions {
  const dryRun = argv.includes('--dry-run');
  const countArg = argv.find((a) => a.startsWith('--count='));
  const parsed = countArg ? Number(countArg.slice('--count='.length)) : 2;
  const count = Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 5) : 2;
  return { dryRun, count };
}

interface DraftOutcome {
  index: number;
  title: string;
  hook: string;
  accepted: boolean;
  attempts: number;
  violations: Violation[];
  articleId: string | null;
  featuredImage: string | null;
}

export async function run(argv: string[] = process.argv.slice(2)): Promise<void> {
  const opts = parseArgs(argv);
  const startedAt = new Date();
  const errors: string[] = [];
  console.log(`Journal drafting job starting (${opts.dryRun ? 'DRY RUN' : 'LIVE'}, count=${opts.count})`);

  // out/ must exist before the preflight can write a report on failure, so
  // this comes before anything that can fail.
  await mkdir(OUT_DIR, { recursive: true });

  // 0. Preflight — before the Anthropic client even exists. 2026-09-11: a dry
  //    run spent six minutes and real Anthropic spend on hooks, then died on
  //    this same query because the token lacked content scopes. Doubles as
  //    the blog lookup the rest of the run needs: its id is reused below,
  //    never re-fetched.
  const { domain, token } = await resolveToken();
  const shopify = new ShopifyClient(domain, token);
  let blogId: string;
  try {
    blogId = await preflightBlogAccess(shopify);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await writeFile(
      `${OUT_DIR}/journal-report.md`,
      renderPreflightFailureReport({
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        dryRun: opts.dryRun,
        message,
      }),
    );
    console.error(message);
    throw err instanceof Error ? err : new Error(message);
  }
  const { shop } = await shopify.verifyAuth();
  console.log(`Shopify: ${shop} — preflight OK, blog "${BLOG_HANDLE}" is readable`);

  // 1. Catalogue and voice reference — every Shopify read the job depends on,
  //    ahead of any Anthropic call: the blog lookup above, the existing
  //    articles read for voice reference, and the product and collection
  //    catalogue.
  const [products, collections, voiceSamples, publishedArticles] = await Promise.all([
    fetchProducts(shopify),
    fetchCollections(shopify),
    fetchVoiceSamples(shopify, blogId),
    fetchArticles(shopify, `blog_id:${blogNumericId(blogId)} AND published_status:published`),
  ]);
  const catalog: StoreCatalog = {
    articleHandles: new Set(publishedArticles.map((a) => a.handle.toLowerCase())),
    productHandles: new Set(products.map((p) => p.handle.toLowerCase())),
    collectionHandles: new Set(collections.map((c) => c.handle.toLowerCase())),
  };
  const productsById = new Map(products.map((p) => [p.handle.toLowerCase(), p]));
  console.log(
    `Catalogue: ${products.length} ACTIVE products, ${collections.length} collections, ${voiceSamples.length} published articles for voice`,
  );

  const system = articleSystemPrompt(voiceSamples);
  const promptProducts = sampleProductsForPrompt(products);
  const catalogText = catalogPrompt(promptProducts, collections, publishedArticles);

  // 2. Hooks — the first Anthropic spend of the run, only after every
  //    Shopify read above has succeeded.
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const anthropic = new Anthropic(ANTHROPIC_CLIENT_OPTIONS);
  const { hooks, source: hookSource, note: hookNote } = await gatherHooks(anthropic);
  await writeFile(`${OUT_DIR}/journal-hooks.md`, renderHooksMarkdown(hooks, hookSource, startedAt.toISOString()));
  console.log(`Hooks: ${hooks.length} shortlisted via ${hookSource}`);

  // 3. Drafts.
  const outcomes: DraftOutcome[] = [];
  const written: string[] = [];
  if (hooks.length === 0) {
    errors.push('No hooks were gathered; no drafts were written.');
  }
  for (let i = 0; hooks.length > 0 && i < opts.count; i++) {
    let attempts = 0;
    let draft: JournalDraft | null = null;
    let violations: Violation[] = [];
    try {
      draft = await writeDraft(anthropic, system, catalogText, hooks, written, null);
      attempts = 1;
      violations = checkDraft(draft, catalog);
      if (violations.length > 0) {
        console.warn(`Draft ${i + 1} failed ${violations.length} check(s); regenerating once`);
        draft = await writeDraft(anthropic, system, catalogText, hooks, written, { draft, violations });
        attempts = 2;
        violations = checkDraft(draft, catalog);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`Draft ${i + 1}: ${message}`);
      outcomes.push({
        index: i + 1,
        title: draft?.title ?? '(not written)',
        hook: draft?.hook ?? '',
        accepted: false,
        attempts,
        violations: [{ kind: 'model-error', detail: message }],
        articleId: null,
        featuredImage: null,
      });
      continue;
    }

    const accepted = violations.length === 0;
    written.push(draft.title);

    const featured = productsById.get(draft.featuredProductHandle) ?? null;
    let image: { url: string; altText: string; fallbackAltText: string } | null = null;
    if (featured?.imageUrl) {
      image = {
        url: featured.imageUrl,
        altText: featured.imageAlt ?? featured.title,
        fallbackAltText: featured.title,
      };
    } else if (accepted) {
      for (const link of extractStoreLinks(draft.bodyHtml)) {
        const candidate = link.kind === 'product' ? productsById.get(link.handle) : undefined;
        if (candidate?.imageUrl) {
          image = {
            url: candidate.imageUrl,
            altText: candidate.imageAlt ?? candidate.title,
            fallbackAltText: candidate.title,
          };
          break;
        }
      }
    }

    let articleId: string | null = null;
    if (!accepted) {
      console.warn(`Draft ${i + 1} rejected: ${violations.map((v) => v.kind).join(', ')}`);
    } else if (opts.dryRun) {
      await writeFile(`${OUT_DIR}/journal-draft-${i + 1}.md`, renderDraftMarkdown(draft, violations, productsById));
      console.log(`Draft ${i + 1} written to out/journal-draft-${i + 1}.md (dry run, nothing created)`);
    } else {
      const input = buildArticleCreateInput(draft, blogId, image, productsById);
      const res = await shopify.gql<{
        articleCreate: {
          article: { id: string; isPublished: boolean } | null;
          userErrors: Array<{ code: string | null; field: string[] | null; message: string }>;
        };
      }>(ARTICLE_CREATE_MUTATION, { article: input });
      const userErrors = res.articleCreate.userErrors;
      if (userErrors.length > 0) {
        const message = userErrors.map((e) => `${(e.field ?? []).join('.')}: ${e.message}`).join('; ');
        errors.push(`Draft ${i + 1} articleCreate: ${message}`);
      } else if (res.articleCreate.article) {
        articleId = res.articleCreate.article.id;
        if (res.articleCreate.article.isPublished) {
          errors.push(`Draft ${i + 1} came back PUBLISHED (${articleId}); unpublish it by hand`);
        }
        console.log(`Draft ${i + 1} created unpublished: ${articleId}`);
      }
    }

    outcomes.push({
      index: i + 1,
      title: draft.title,
      hook: draft.hook,
      accepted,
      attempts,
      violations,
      articleId,
      featuredImage: image?.url ?? null,
    });
  }

  // 4. Housekeeping is report-only. The job lists stale drafts for the merchant
  //    and deletes nothing — no articleDelete anywhere in this file.
  const candidates = await fetchArticles(
    shopify,
    `blog_id:${blogNumericId(blogId)} AND published_status:unpublished AND tag:'${JOURNAL_DRAFT_TAG}'`,
  );
  const stale = selectStaleDrafts(candidates, startedAt, blogId).map((article) => ({
    title: article.title,
    createdAt: article.createdAt,
    adminUrl: adminArticleUrl(domain, article.id),
  }));
  for (const item of stale) {
    console.log(`Stale draft for review: ${item.title} (created ${item.createdAt}) ${item.adminUrl}`);
  }

  // 5. Report.
  const report = renderReport({
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    dryRun: opts.dryRun,
    hooks,
    hookSource,
    hookNote,
    productCount: products.length,
    collectionCount: collections.length,
    outcomes,
    stale,
    candidatesScanned: candidates.length,
    errors,
  });
  await writeFile(`${OUT_DIR}/journal-report.md`, report);
  console.log(`Wrote out/journal-report.md`);
  if (errors.length > 0) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
}

interface ReportInput {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  hooks: HookItem[];
  hookSource: string;
  hookNote: string | null;
  productCount: number;
  collectionCount: number;
  outcomes: DraftOutcome[];
  stale: StaleDraft[];
  candidatesScanned: number;
  errors: string[];
}

/** A draft the merchant may want to clear out. The job never deletes it. */
export interface StaleDraft {
  title: string;
  createdAt: string;
  adminUrl: string;
}

export interface PreflightFailureReportInput {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  /** The preflight error message, already worded for a human. */
  message: string;
}

/**
 * Written instead of `renderReport` when the preflight fails: no hooks were
 * gathered, no catalogue was read, no drafts were attempted, so a normal
 * report full of zeros would read as "the run did nothing" rather than "the
 * run correctly refused to spend money before checking access". This is what
 * the workflow's summary step shows instead of "No report generated".
 */
export function renderPreflightFailureReport(input: PreflightFailureReportInput): string {
  return [
    '# Journal drafting run',
    '',
    `- Mode: ${input.dryRun ? 'DRY RUN' : 'LIVE'} — stopped at preflight, before any work started`,
    `- Started: ${input.startedAt}`,
    `- Finished: ${input.finishedAt}`,
    '',
    '## Preflight',
    '',
    `Stopped before hook gathering or drafting: ${input.message}`,
    '',
    'Nothing was spent: no Anthropic API calls were made, no hooks were gathered, no drafts were ' +
      'written, and no Shopify writes were attempted. Fix the access token and rerun.',
    '',
    '## Errors',
    '',
    `- ${input.message}`,
    '',
  ].join('\n');
}

export function renderReport(input: ReportInput): string {
  const accepted = input.outcomes.filter((o) => o.accepted);
  const rejected = input.outcomes.filter((o) => !o.accepted);
  const lines = [
    '# Journal drafting run',
    '',
    `- Mode: ${input.dryRun ? 'DRY RUN (no articleCreate, no delete)' : 'LIVE (unpublished articles created)'}`,
    `- Started: ${input.startedAt}`,
    `- Finished: ${input.finishedAt}`,
    `- Hooks gathered: ${input.hooks.length} via ${input.hookSource}`,
    ...(input.hookNote ? [`- Hook note: ${input.hookNote}`] : []),
    `- Catalogue read: ${input.productCount} ACTIVE products, ${input.collectionCount} collections`,
    `- Drafts accepted: ${accepted.length}`,
    `- Drafts rejected: ${rejected.length}`,
    `- Stale drafts scanned / older than ${DRAFT_MAX_AGE_DAYS} days: ${input.candidatesScanned} / ${input.stale.length} (nothing is ever deleted by this job)`,
    '',
    '## Hooks',
    '',
    ...(input.hooks.length > 0
      ? input.hooks.map((h, i) => `${i + 1}. ${h.headline} — ${h.why} (${h.sourceUrl})`)
      : ['_none_']),
    '',
    '## Drafts',
    '',
    '| # | Title | Attempts | Result | Article | Image |',
    '|---|---|---|---|---|---|',
    ...(input.outcomes.length > 0
      ? input.outcomes.map(
          (o) =>
            `| ${o.index} | ${o.title.replace(/\|/g, '\\|')} | ${o.attempts} | ${
              o.accepted ? 'accepted' : `rejected: ${o.violations.map((v) => v.kind).join(', ')}`
            } | ${o.articleId ?? (input.dryRun ? 'dry run' : '—')} | ${o.featuredImage ? 'yes' : 'none'} |`,
        )
      : ['| — | _no drafts_ | 0 | — | — | — |']),
    '',
    ...(rejected.length > 0
      ? [
          '## Rejections in detail',
          '',
          ...rejected.flatMap((o) => [
            `### Draft ${o.index}: ${o.title}`,
            '',
            ...o.violations.map((v) => `- ${v.kind}: ${v.detail}`),
            '',
          ]),
        ]
      : []),
    `## Stale drafts for the merchant to delete`,
    '',
    `Unpublished articles on \`${BLOG_HANDLE}\` tagged \`${JOURNAL_DRAFT_TAG}\` and older than ${DRAFT_MAX_AGE_DAYS} days. This job never deletes an article; delete these by hand if they are no longer wanted.`,
    '',
    ...(input.stale.length > 0
      ? [
          '| Title | Created | Admin |',
          '|---|---|---|',
          ...input.stale.map(
            (d) => `| ${d.title.replace(/\|/g, '\\|')} | ${d.createdAt.slice(0, 10)} | ${d.adminUrl} |`,
          ),
        ]
      : ['_none_']),
    '',
    '## Errors',
    '',
    ...(input.errors.length > 0 ? input.errors.map((e) => `- ${e}`) : ['_none_']),
    '',
    'Nothing in this run was published and nothing was deleted. A person publishes, and a person deletes, from Shopify admin.',
    '',
  ];
  return lines.join('\n');
}

const isMain = process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  run().catch((err) => {
    console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
    process.exitCode = 1;
  });
}
