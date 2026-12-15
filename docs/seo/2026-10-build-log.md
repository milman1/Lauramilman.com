# October SEO build log

Every live store write for the October SEO work, with how it was verified
and how to undo it. Product titles, descriptions and SEO fields are out of
scope (the merchant rewrote them separately; do not touch).

## 2026-10-05 — journal articles, collections, redirects

### Journal articles (13 of 13)

Backup of every article body before the change: Shopify bulk export
`articles-backup-2026-10-05.jsonl` (session scratchpad; the full bodies are
also in Shopify's article history). Verified after the write with a second
bulk export: every changed body matches the intended text byte for byte,
and every SEO field reads back as written. Publish status unchanged (9
published, 4 drafts).

**Contradictions with store policy, fixed.** Published articles promised
things the store doesn't offer. Store policy (`templates/page.shipping-returns.json`):
7-day returns on unworn jewelry, watches exchange only within 7 days,
1-year warranty, one complimentary resizing on most rings.

| Article | Was | Now |
|---|---|---|
| Lab-grown engagement rings under $3,000 | "returns run a full 30 days", "30-day money-back return policy", "lifetime service", "not a dropshipper" | 7-day returns on unworn jewelry, one complimentary resizing on most rings, 1-year warranty, "a written return policy" |
| How to buy pre-owned Cartier, Van Cleef & Tiffany | "30-day return", "lifetime service" (×2) | 7 days to return unworn, 1-year warranty |
| How to buy a vintage luxury watch | "30-day return", "lifetime service" (×2) | exchange within 7 days, 1-year warranty |
| How to wear vintage jewelry in 2026 | "backed by lifetime service" | 1-year warranty |
| How to stack diamond jewelry | "covered by lifetime service" | 1-year warranty |
| Best jewelry for a night out in NYC | "Lifetime service aside, …" | removed |

**Broken links, fixed** (in the article body where it was edited, and by a
redirect so old links and other sites still land):

| Dead link | Fixed to |
|---|---|
| `/collections/watches`, `/collections/vintage-watches` | `/collections/time-pieces` |
| `/collections/audemars-piguet` | `/collections/audemars-piguet-watches` |
| `/blogs/news/how-to-buy-pre-owned-cartier-van-cleef-tiffany` | `/blogs/journal/…` (same handle) |
| `/blogs/news/how-to-wear-vintage-jewelry-in-2026` | `/blogs/journal/…` |
| `/blogs/news/how-to-buy-a-vintage-luxury-watch` | `/blogs/journal/…` |
| `/blogs/news/lab-grown-diamonds-vs-natural-diamonds-2026` (never existed) | `/blogs/journal/are-lab-grown-diamonds-real-diamonds` |

Seven URL redirects were created for the rows above. To undo, delete them in
Online Store → Navigation → URL redirects. Links to `/collections/earrings` and
other `/blogs/news/…` paths that already redirect were repointed to the
final URL where the body was being edited anyway.

**SEO title and description on all 13 articles** (none had one; Shopify was
falling back to the title and an excerpt). Titles end "| Laura Milman" and
stay ≤ 60 characters; descriptions ≤ 160, written from each article's own
content. The engagement-ring article's summary also dropped "stunning".

**Left alone, needs the merchant:**

- "crafted in Italy" closes five lab-grown articles. The September 27 audit
  asks whether that is true for every piece it is attached to.
- Lab-grown savings are given as "40–60%" in four articles and "60 to 85
  percent" in the unpublished comparison draft. Pick one current number.
- "Every Laura Milman New York ring includes an IGI or GIA report with a
  laser-inscribed girdle number" (engagement-ring article) and "every
  timepiece is examined and authenticated before listing" (vintage-watch
  article). Confirm both; `AGENTS.md` keeps the hand-inspected line off feed
  watches until confirmed.
- The four drafts (gold chains, lab vs natural, David Webb, Rolex box and
  papers) are ready to publish once reviewed. Publishing is the merchant's
  call. The David Webb draft says each piece is "examined in person";
  confirm before publishing.
- No article has a featured image.

### Collections: SEO descriptions (34)

`global.description_tag` written with `metafieldsSet`; SEO titles untouched.
Verified with a bulk export: 34 of 34 match.

- 17 house and category collections (chokers, stackable rings, necklaces,
  bangles, trendy rings, bracelets, pendants, wedding bands, men's wedding
  bands ×2, men's rings, stud / drop / chandelier / huggie / hoop earrings,
  chains): dropped the "Authenticated by Laura Milman New York." filler (Sept
  27 audit §2 item 9). Each now ends with the real policy: "Free insured
  shipping and 7-day returns."
- 17 designer estate collections (David Webb, Hermès, Chopard, Bvlgari,
  Verdura, Seaman Schepps, Graff, Buccellati, Boucheron, Marina B, Angela
  Cummings, Harry Winston, Aletto Brothers, Chanel, Ilias Lalaounis,
  Chaumet, Asprey): replaced "authenticated and hand-inspected in New York.
  Authenticated by Laura Milman New York." (the claim twice) with "Pre-owned
  {Brand} jewelry, each listed with its signature, metal, measurements and
  condition. Authenticated by Laura Milman New York."

Before and after for all 34: `docs/seo/2026-10-05-collection-seo-descriptions.csv`.

### Collections: long-form guides (first batch of 4)

New metafield definitions on collections (editable in the collection admin
screen): `custom.guide_html` (multi-line text, HTML) and `custom.guide_faq`
(JSON list of `{question, answer}`).

Written for `david-webb`, `cartier`, `rolex-watches`, `natural-diamonds`:
about 200 words of buying guidance plus four FAQs each, from store policy and
the facts the listings already show. Verified: 8 of 8 fields read back equal.

**Not visible yet.** They render only after the theme PR that adds
`snippets/collection-longform.liquid` is merged and deployed. Until then
these fields do nothing on the storefront.

## 2026-10-05 (later) — merchant decisions applied

Merchant answers to the open questions:

1. Alt text fix: **approved and applied.** 608 media on 335 products,
   verified 608/608. Details in `docs/audits/2026-10-05-alt-text-audit.md`.
2. Collection guide theme PR: **not now.** The PR stays unmerged and no
   further guides get written. The four stored guides stay invisible.
3. Claims: **confirmed** by the merchant: "crafted in Italy", certificates on
   rings, and every watch and estate piece examined before listing. The
   articles keep that wording. Still inconsistent: lab-grown savings are
   "40–60%" in four published articles and "60 to 85 percent" in the
   lab vs natural guide. Resolved 2026-10-06, see below.
4. Journal drafts: **published** 2026-10-05 12:43 UTC: Rolex box and papers,
   David Webb authentication, gold chain guide, lab-grown vs natural
   diamonds. All links checked first. The redirect
   `/blogs/news/lab-grown-diamonds-vs-natural-diamonds-2026` now points at the
   new lab vs natural guide instead of the "are lab-grown diamonds real" article.

## 2026-10-06 — lab-grown savings figure

The merchant picked **60–85%**. The four articles that said "40–60%" (are
lab-grown diamonds real, night out NYC, engagement rings under $3,000, how to
stack) now say "60–85%", verified by a fresh read. Two of them also linked to
the deleted `lab-grown-jewelry` collection; those links now point at
`/collections/lab-grown-diamond-jewelry`. The product-page lab-grown block
(`sections/product-education.liquid`, `templates/product.json`) changed the
same way in PR #208.

These records were split out of theme PR #202 so they could land on `main`.
PR #202 keeps only the unmerged theme code (the collection guide block and
the Hermès meta description fix).

## 2026-10-08 — lab-grown price comparison note

Merchant asked to say on the site that loose lab-grown stones are priced
below the big online sellers. Evidence: `docs/seo/2026-10-08-lab-price-comparison.csv`,
round stones on a leading online diamond marketplace's 1, 1.5 and 2 carat
pages (read 2026-10-08, during their "Anniversary Sale"), matched to our live
catalog by carat (±0.06), color and clarity.

- 1 carat: ours 0.74–0.77 of theirs (about 25% lower), 6 matches.
- 1.5 carat: 0.50–0.65 (35–50% lower), 4 matches; 1.1 ct D VVS1 0.41.
- 2 carat: their cheapest listed was $710 (J VS1); 801 of our 1,042 round
  2.00–2.09 ct D–F VS-or-better stones were under $710.
- Natural (2 carat, 21 matches): ours a median 1.11 of theirs. Not claimed.
- Second seller, same day (`marketplace_b` in the CSV), its lab-grown search
  page: 1.51–1.58 ct D–F VS1 IGI rounds at $1,018–$1,063; ours 0.40–0.55 of
  that (45–60% lower), 8 matches. Its natural rounds: ours a median 0.99, 9
  matches. Not claimed.
- Lab-grown tennis bracelets vs a New York lab-grown jeweler (sale prices,
  E–F VS1, 14K): theirs 2 ct $1,950, 5 ct $3,100, 6 ct $3,700; ours 1.92 ct
  $2,500 and 5.8 ct $4,500, so ours are about 25% higher. Not claimed.

The competitor set is recorded in `docs/seo/weekly/README.md`.

**Wording is for the prices after PR #219** (loose lab-grown × 3 → × 3.5,
every price × 7/6): 1 ct 0.86–0.90 of the first seller (10–15% lower); 1.5 ct
0.58–0.76 of the first and 0.47–0.64 of the second (about 25–50% lower); 463
of 1,042 round 2.00–2.09 ct D–F VS-or-better stones under $710. Merge #219
first. The CSV holds the pre-change prices.

The note names no competitor. It renders from the `diamond-filter` section
settings `price_note` and `price_note_until` on the loose lab-grown search
page only, and hides itself after `price_note_until` (set to 2026-11-08), so
the claim has to be re-checked and the date moved before it can stay up.

## 2026-10-08 — lab-grown stone and setting markups (merchant decision)

Option 1 of the competitor review: loose lab-grown stones × 3 → × 3.5 and
engagement-ring settings × 3 → × 2.25 (`lmny-feeds/config/pricing.ts`). The
lab retail floor scales with it ($216 → $252 at ≥1 ct) so the same invoices
stay held.

Expected effect, from the 2026-10-08 catalog export (19,605 active loose
lab-grown stones): each price rises by one sixth, a median of +$144
(median stone $863 → about $1,007). The hourly feed sync applies it after
merge. Settings are not synced; their 9 products (all variants) are repriced
by hand after merge from Shopify Cost per item:

| Setting | Cost | Now | New |
|---|---:|---:|---:|
| 14K pavé and hidden halo (3 products), 14K variants | $600 | $1,800 | $1,350 |
| Same 3 products, 18K variants (14K + $250) | — | $2,050 | $1,600 |
| Round pavé, 18K white gold (own product, cost $600, priced as 14K + $250) | $600 | $2,050 | $1,600 |
| Oval hidden halo 0.09 ct, 18K | $750 | $2,250 | $1,688 |
| Oval solitaire 18K; oval hidden halo 0.11 ct 18K; oval hidden halo 18K & platinum | $900 | $2,700 | $2,025 |
| Elongated cushion bezel solitaire, 18K | $1,100 | $3,300 | $2,475 |

A 2 ct D–F VS1 lab round in a 14K setting goes from about $2,400 to about
$2,050. The lab-grown search price note (PR #218) must be re-worded to the
post-change ratios before it is merged.

## 2026-10-09 — Ask about this stone (loose lab-grown)

Merchant chose to keep "Reserve this diamond" and "Make an offer" off loose
lab-grown stones (removed 2026-10-05) and to add a plain question form. The
only other way to ask about a lab stone was the Shopify AI chat, which cannot
receive the stone's details.

- Loose lab-grown stone pages (`product.type` Lab-Grown Diamond) show **Ask
  about this stone** in place of the chat "Ask about this piece" pill; Direct
  message stays. It opens a name / email / optional phone / question form that
  posts through Shopify's contact form (`PdpAskForm`), so the question lands in
  the store inbox with `request_type: Stone question`, the stone title, link,
  stock number and listed price.
- It promises no hold and takes no offer. Natural diamonds, watches, vintage
  and jewelry are unchanged. Natural stones keep Make an offer, whose note
  field also reaches the inbox.
- Background found while checking: the old Reserve button wrote requests to the
  `reservations` table and never emailed anyone. Two real natural-stone
  requests (2026-08-30 and 2026-09-12) sat unanswered; they are listed in the
  session notes, not here, because they hold customer contact details.

## Next

- Collection guides are on hold by merchant decision (PR #202 not merged).

## 2026-10-11 — "Not sure which stone?" help line on lab-grown search

- New `snippets/collection-ask-line.liquid`, rendered under the heading of `/collections/lab-grown-diamonds` (both `diamond-filter` header paths, lab only). One line opens a short form (name, email, what are you looking for) through Shopify's contact form; it lands in the store inbox as request type "Stone search help" with the collection link.
- Section setting `show_ask_line` (default on) turns it off without code. No Reserve, no Make an offer.
- Chosen over a button on every tile: 30+ tiles would crowd the grid, and a stone-specific question belongs on the stone page (PR #231), where the certificate and video are.
- Tests added in `theme-pdp-offer.test.ts`; 826/826 pass.

## 2026-10-15 — loose stones: IGI and GIA only (merchant decision)

Merchant: every stone the store lists carries an IGI or GIA report. A check of
the live store found 7 of 19,710 lab-grown stones (4 GCAL, 3 uncertified, the
latter titled "UNCERTIFIED Certified") and 1 of 3,575 natural stones outside
that rule.

- `config/pricing.ts` `STONE_GATES.allowedLabs = ['IGI','GIA']`;
  `src/normalize.ts` `passesLabGate` holds any other lab as
  `lab_not_igi_gia` for both lab-grown and natural feeds, before cost is read.
- On the next live sync those stones are held: archived in Shopify (a held
  stone keeps its URL; it is not deleted) and marked unavailable in Supabase so
  they leave the lab-grown search too. To undo, remove the lab from the gate
  or add it to `allowedLabs`; the next sync reactivates them.
- Natural: HRD is also held (no HRD stones were checked beyond the single live
  one). Add `'HRD'` to `allowedLabs` if HRD-graded stones should be sold.
- Stones outside the rule also in the Supabase table (about 15 lab, 6 natural)
  are marked unavailable by the same sync.
- Guide copy can now say "every stone is graded by IGI or GIA".

## 2026-10-15 — lab-grown guide and 12 shape and size landing pages (merchant approved)

Merchant approved the guide wording, the 12 pages and "all twelve together".
Content: `docs/seo/landing/lab-grown-landing-pages.json` (page text) and
`docs/seo/drafts/2026-10-15-lab-grown-guide-and-landing-pages.md` (the guide,
PR #276). Facts come from the live catalog (Supabase `stones`) and the
shipping and returns page; no prices, no supplier names, no hype words.

**Store writes (Admin API), all invisible until the theme PR merges and, for
the collections, until published:**

- 3 collection metafield definitions: `custom.preset_shape`,
  `custom.preset_min_carat`, `custom.preset_max_carat`.
- 12 smart collections, **unpublished** (0 sales channels), template
  `diamonds-lab`, sorted by price low to high. Rules: product type
  Lab-Grown Diamond + shape tag + carat-band tag. Stone counts read back on
  creation equal the catalog: 2 ct round 1,689; 1.5 ct round 1,391; 1 ct round
  1,214; 2 ct oval 837; 3 ct round 771; 1.5 ct oval 619; 3 ct oval 579;
  3 ct radiant 449; 4 ct round 221; 4 ct oval 352; 5+ ct round 441; 5+ ct oval 340.
  Each has an SEO title (≤ 60) and description (≤ 160), a short description,
  the preset metafields, and a guide plus three FAQs.
- 4 ct = 4.00–4.49 and 5+ = everything from 5.00 up, because stone tags are
  half-carat bands (`4.0-4.5ct`) with one open band (`5.0ct+`).
- `lab-grown-diamonds`: `custom.guide_html` and `custom.guide_faq` set (the
  guide above). Undo any of this by deleting the collections or metafields.

**Theme (PR):** the guide block renders on the lab-grown search page and the
landing pages only (the four guides stored on 2026-10-05 for David Webb,
Cartier, Rolex and natural diamonds stay hidden, as decided then). A collection
with a preset opens the stone search on its shape and size; a link that carries
its own filters wins. Landing pages show their own title and description.
"Popular lab-grown searches" links show only for collections that exist and
have stones.

**Publish order:** merge the IGI and GIA feed rule and let one sync run (the
copy says every stone is graded by IGI or GIA), merge the theme PR, then
publish the 12 collections to the Online Store.

### 2026-10-15 (later) — copy aligned with the 2026-10-13 tile changes

Main had changed since the guide was written (PR #271, 2026-10-13): the lab
search "Not sure which stone?" line and price note were removed, and lab,
colored and natural tiles gained Reserve. "Ask about this stone" on each stone's
page is unchanged. The guide on `lab-grown-diamonds` and the guide text of all
12 landing pages (store metafields `custom.guide_html` and the JSON file) no
longer point to the removed line; they now say "Questions about a stone? Use
Ask about this stone on its page and we will reply by email."

## 2026-10-15: colored-stone sync stuck on its withdrawal limit

- Every scheduled colored sync since Oct 12 stopped at the plan stage: 634 live colored stones, 569 eligible in the supplier feed, so 65+ would move to draft against a limit of 63 (10% of live).
- Failures now print the counts. A full preview (`review-withdrawals`) lists each stone that would move to draft with its title and reason. `sync-with-withdrawals` takes a reviewed maximum (1-500) for one manual run; hourly runs keep the 10% limit. Withdrawn stones become drafts, not deletions.

## 2026-10-18: loose-stone inquiries — natural stones get the ask form; Google Shopping shortlist

- Why no loose-stone inquiries: the stone pages get almost no real visitors.
  Google sent 19 sessions to stone pages in 45 days (216 a month to the whole
  site). URL inspection: a natural stone listed since 2026-07-28 is "unknown
  to Google", another is "crawled, not indexed", the 2 ct oval landing page is
  "discovered, not indexed"; only `lab-grown-diamonds` and `natural-diamonds`
  are indexed. 6,886 of 20,325 active lab stones were created in the last 30
  days. Loose stones are not on Google & YouTube (channel policy). One
  loose-stone order since June, so the late-September price change is not
  what moved inquiries.
- Natural stones (`product.type` Natural Diamond) lost their only form when
  Make an offer became watch-only on 2026-10-13 (#271), leaving the AI chat,
  which cannot receive the stone. They now get the same **Ask about this
  stone** form as lab stones (`snippets/product-inquiry.liquid`). No offer, no
  hold.
- Proposal, not applied: `docs/seo/2026-10-18-google-shopping-lab-shortlist.csv`
  lists 240 lab stones (the 10 lowest-priced per shape and size: Round, Oval,
  Emerald, Pear, Cushion, Radiant at 1.5, 2, 2.5 and 3 ct; D–G, VS2 or
  better, IGI, photo and video, Excellent or Ideal cut for rounds), all
  ACTIVE with the Shopify price matching the stones table on 2026-10-18.
  Publishing them to Google & YouTube reverses the channel policy in
  `lmny-feeds/config/channels.ts` and needs a merchant decision. Stones sell
  out, so the list must be refreshed from the stones table before use.

## 2026-10-22 (evening, New York) — six new Journal articles published

Merchant asked for more relevant articles, released that night. Published
directly on blog `journal` (not as `journal-draft`), author Laura Milman New
York, SEO title and description set, featured image from a linked product.
Each body passed `checkDraft` from `lmny-feeds/scripts/journal-draft.ts`
(prices, supplier names, celebrity claims, HTML allow-list, SEO lengths,
900–1,400 words, three FAQs). Its only remaining flags were links to other
live journal articles, which it counts as external, and the `Rolex` tag that
the live Rolex article already uses. All 18 linked products were ACTIVE and on
the Online Store, and all 25 linked collections were published, on
2026-10-22. Verified afterwards: all six are on the live `/blogs/journal` index,
and SEO fields and images were read back from the Admin API.

| Handle | Topic | Why |
|---|---|---|
| `lab-grown-tennis-bracelet-total-carat-weight` | Total vs per-stone carat weight, with real stone counts | Plan P12 |
| `pre-owned-cartier-love-bracelet-size-condition` | Love bracelet sizing, screws, condition | Plan P12; 303 Cartier pieces |
| `rolex-datejust-buying-guide-reference-numbers` | Reading Datejust references, sizes, metals | Largest watch inventory |
| `engagement-ring-diamond-shapes-guide` | Nine shapes, settings, ring builder | Settings and diamond pairing |
| `fancy-color-diamonds-grading-guide` | Fancy color grades and modifiers, natural vs lab | New colored lab-grown catalog |
| `holiday-jewelry-gift-guide-2026` | Gifts by recipient, sizing, policy timing | Holiday season |

Policy lines used: free insured shipping, 14-day returns on unworn jewelry and
loose diamonds, watch exchanges within 7 days, one complimentary resizing on
house rings, complimentary engraving on engagement rings, the "Not sure" ring
size option, and lab-grown savings of 60–85%. No prices.

Not done: Search Console query data could not be read for topic selection
(the agent proxy rejects the URL-encoded site path). The two job drafts from
the drafting workflow (Bulgari Pink, Sotheby's Italy sapphire necklace) are
still unpublished and were not reviewed.

## 2026-10-22 (late evening, New York) — seven pop-culture Journal articles published

Merchant asked for pop-culture articles (the editorial direction in recipe F),
released that night. Five new articles, plus the two job drafts, reviewed and
published. New articles passed `checkDraft`; the only remaining flags were
links to other live journal articles. Every linked product was ACTIVE and on
the Online Store and every linked collection was published (the pearl,
sapphire, emerald and ruby collections are not, so they are not linked).
Sources were read for each news hook. No article claims a celebrity owns or
wore a piece we sell.

| Handle | Hook | Source checked |
|---|---|---|
| `emmys-2026-red-carpet-jewelry-trends` | 2026 Emmys red carpet jewelry | Glam, Oct 1 2026 |
| `brooch-trend-2026-how-to-wear-a-brooch` | Flower-brooch revival, Olivia Rodrigo at a Liberty game | Harper's Bazaar, Oct 10 2026 |
| `knicks-championship-ring-2026` | Knicks ring unveiled at MSG | INSTORE, Oct 22 2026 |
| `watches-worn-as-jewelry-2026` | Tyla's Chopard ankle watch at the VMAs | INSTORE, Sep 29 2026 |
| `art-basel-miami-beach-2026-what-jewelry-to-wear` | Art Basel Miami Beach, Dec 4–6 | artbasel.com |
| `the-1965-sapphire-ribbon-necklace-at-sothebys-italy-...` (job draft) | Sotheby's Milan, Oct 28 | Rapaport |
| `the-bulgari-pink-and-what-makes-a-pink-diamond-rare` (job draft) | Christie's Geneva, Nov 10 | Christie's press release, JCK |

Job drafts: `journal-draft` tag removed, SEO titles given the "| Laura Milman"
suffix, featured images added. The Bulgari opening now states the confirmed
grade (24.00 ct Fancy Intense Pink, emerald cut, set by Bulgari in the 1950s)
and links the fancy color guide.

Time-sensitive: the Sotheby's piece is about an Oct 28 sale and the Bulgari
piece about a Nov 10 sale. Both read as previews and will need a results line
after those dates.

## 2026-10-23 (early morning, New York) — six audience articles, and photos in every article

Merchant asked for more articles for the core customer (women buying for
themselves, engagement and bridal, men buying for her) and fewer on watches,
then asked for photos. Six new articles published; all 19 articles from
2026-10-22 and 2026-10-23 (including the two auction pieces) now carry in-article product photos.

| Handle | Audience |
|---|---|
| `right-hand-ring-buying-diamonds-for-yourself` | Women buying for themselves |
| `milestone-jewelry-what-to-buy-yourself` | Women buying for themselves |
| `proposal-season-engagement-ring-timeline` | Engagement (December is the most popular month to propose, The Knot) |
| `how-to-match-a-wedding-band-to-an-engagement-ring` | Bridal |
| `how-to-buy-jewelry-for-her-a-guide-for-men` | Men buying for her |
| `anniversary-jewelry-gifts-by-year` | Gifting |

**Photos.** Each article has a featured image plus 2 or 3 product photos in
the body (`<img>` inside a link to the product, `width=900`, `loading="lazy"`,
descriptive alt text). All images are the products' own Shopify CDN photos,
chosen from products the article links to; no generated images. Eight articles
also gained a product link or two so every article reaches at least two photos.
Applied with `articleUpdate` on the published articles; nothing else changed.
The holiday gift guide's closing line and two other small wording fixes made at
publish time are in the live copies (for example, the guide no longer calls the
first-gold-piece edit "solid").

Notes for next time:
- `lmny-feeds/scripts/journal-draft.ts` allows no `<img>` in a body
  (`ALLOWED_HTML_TAGS`) and rejects any `src`. The weekly job therefore
  cannot produce in-body photos. Changing that is a code change for a pull
  request, not done here.
- Pearl, sapphire, emerald and ruby collections are not on the Online Store,
  so they are not linked.
- Several estate products exist twice (a `bv-` handle and a plain one) with the
  same title. Not changed.

## 2026-10-23 Weekly Journal drafting job: audience focus and in-body photos

`lmny-feeds/scripts/journal-draft.ts` changed (the weekly job, Monday 13:23 UTC):

- Hooks and the writing prompt now lead with the store's audience: women buying
  for themselves, engagement and bridal, men buying gifts. At most two of the
  ten hooks may be watch-led. New hook areas: engagement and wedding news,
  gifting and self-purchase moments.
- Photos: after a draft passes every check, `insertProductPhotos` adds up to
  three catalogue photos (Shopify CDN only, linked to the product, alt text
  scrubbed, never two in a row). The model still may not write `<img>`, and the
  checked draft is unchanged, so the HTML allow-list is not loosened.
- `/blogs/journal/<handle>` links are internal. They no longer fail as
  `external-link`; the handle must be a published article (list passed to the
  model) and they do not count toward the three store links.
- Added the `Rolex` tag the live Journal already uses.

The workflow was not run from this environment; the first live run is Monday.
A dry run from the Actions tab (dry_run=true) shows the photos in the report.

## 2026-11-01 Five vintage jewelry Journal articles (published)

Created on blog `journal` without the `journal-draft` tag, then published together
the same day at the merchant's request (they link to each other). Live pages
checked: all five return HTTP 200 with their photos.

1. vintage-antique-estate-retro-jewelry-what-the-terms-mean
2. jewelry-eras-explained-victorian-art-deco-retro-mid-century
3. vintage-jewelry-hallmarks-and-makers-marks-how-to-read-them
4. vintage-engagement-rings-old-cut-diamonds-settings-what-to-check
5. your-first-vintage-jewelry-piece-how-to-choose-wear-and-care-for-it

All five pass `checkDraft` (900-1400 words, 3 FAQs, SEO lengths, no prices, no
supplier names, only ACTIVE published product and collection handles). Facts
checked against GIA (old mine and old European cuts, eras), CBP/FTC guidance
(karat marks and trademarks) and Tiffany (Schlumberger, 1956). Photos are
catalogue photos of the pieces each article links; article 4 has only its
featured image.

Job change in the same pass: `insertProductPhotos` now skips the featured
product (its photo is already the article image) and allows photos in
consecutive blocks when a heading separates them.

## 2026-10-28: guides and FAQs on Cartier and David Webb

- Merchant approved showing the stored `custom.guide_html` and `custom.guide_faq` on Cartier and David Webb (reverses the 2026-10-05 "not now" for these two only). `sections/main-collection.liquid` renders `collection-longform` for those two handles; Rolex and every other collection stay as they were. The block shows under the product grid on page 1 only and adds FAQPage markup built from the visible FAQ. Both guides say 14-day returns (aligned 2026-10-26).

## 2026-10-28: Pre-Owned headings, intros and FAQs on the other jewelry collections

- Merchant request: do the rest of the jewelry collection pages; leave loose lab-grown and natural stones (and watches) alone. Product titles, descriptions and product SEO were not touched.
- Store content (applied 2026-10-28, previous values backed up in the session scratchpad): new intros on Hermès, Van Cleef & Arpels, Tiffany, Bvlgari, Chopard, Graff, Buccellati, Harry Winston, Verdura, Seaman Schepps, Estate, Vintage, Gold Jewelry, Chains, Chain Necklaces, Chain Bracelets, Gold Bracelets and Gold Rings. Intros name only pieces in stock; Graff, Buccellati, Harry Winston, Verdura and Seaman Schepps stay generic because stock is thin. Meta descriptions updated on 11 of them (titles unchanged). Four-question `custom.guide_faq` on 17 (not Verdura): how to check a piece, "not an authorized dealer", 14-day returns (watches exchange only within 7 days where the collection has watches), and the new-client 10% sign-up offer on jewelry.
- Theme: `sections/main-collection.liquid` adds "Pre-Owned … Jewelry" h1s for Hermès, Bvlgari, Chopard, Graff, Buccellati, Harry Winston and Seaman Schepps, and renders `collection-longform` from an allow-list of jewelry handles. Verdura gets neither (its only active item is a watch). Lab-grown, natural, Rolex and time-pieces collections are not on the list; the guard in `lmny-feeds/test/theme-lab-landing.test.ts` checks that.

## 2026-10-15: "Ask about this stone" replaces "Reserve this diamond" on search tiles

- Merchant request: most recent inquiries came from ChatGPT and Claude visitors. Lab, natural and colored search tiles now say "Ask about this stone", matching the stone page. The dialog asks for name, email, optional phone and an optional question, and reaches the inbox as "Diamond question" with the stone, link, stock number and listed price. It makes no promise to hold the stone.

## 2026-10-28: welcome offer stated on product pages

- Merchant approved saying "sign up for 10% off" publicly (the code stays behind the signup). New `snippets/welcome-offer-line.liquid` renders "New clients: sign up for 10% off your first jewelry purchase." under the trust strip on jewelry product pages only (merchant: loose lab-grown and natural stone pages untouched). It shows only when the product is in one of the jewelry collections the LMNYWELCOME discount covers, never on watches, and not for customers tagged `welcome10`. The link opens the existing welcome popup (falls back to the footer form). The discounted price is not put into product structured data (Google requires the listed price without a code).

## 2026-10-29: FAQPage markup on Journal articles

- Merchant approved (item 1 of the 2026-10-29 SEO next steps). 31 of 32 Journal articles already show an FAQ section; the markup now matches it. `what-jewelry-to-wear-on-a-first-date` has no FAQ section and gets none.
- Store content: each article's visible FAQ was copied word for word into `custom.guide_faq` (JSON, 113 questions). No article text changed.
- Theme: `sections/main-article.liquid` emits FAQPage JSON-LD from that field, and marks up a question only while its text still appears in the article body, so editing or removing a visible FAQ drops it from the markup. New articles need the field set to get the markup.
- Not done: a named person as author (the store has not named one; articles stay under the Organization), the hollow-chain sentence in the gold chain guide (needs a jeweler's check), and box chain in that guide.

## 2026-11-01 AI search: four buying guides and tracking baseline

Created four Journal drafts (published 2026-11-02 at the merchant's request) aimed at questions people ask AI models about
large lab-grown diamonds (6 and 7 carat, D color, VVS2, Ideal cut, where to save).
They link to each other and were published together. All four pass `checkDraft`. No prices; the
approved "60-85% less" line only. Size figures come from our own IGI-graded round
stones. Baseline, the question panel, the monthly routine and a technical finding
(the large diamond collections ship no stones in the HTML) are in
`docs/seo/ai-search-tracking.md`.

Follow-up 2026-11-02: the theme builds FAQPage markup from `custom.guide_faq`, which the nine articles written 2026-11-01/02 (five vintage, four large lab-grown guides) lacked. Set it from each article's visible FAQ (3 questions each); all nine now emit FAQPage markup. The weekly Journal job does not set this field yet, so its drafts will need it added at publish time or in the job.

## 2026-11-02 Weekly Journal job sets custom.guide_faq

`buildArticleCreateInput` now writes the draft's three FAQ items to `custom.guide_faq`
(json), so a draft gets FAQPage markup from the theme as soon as it is published,
like the other articles. The theme only marks up a question whose text appears in the
body, which the rendered FAQ block guarantees. One new test; 961 tests pass.

## 2026-11-02 Journal clean-up: Sotheby's result, news-piece images, photos on older articles

Store content only (Shopify articles); no theme or code change.

- Sotheby's Milan article (1965 sapphire ribbon necklace): added a "The Result" section. The necklace sold within its estimate and was among the sale's highest results (reported by Rapaport, 2026-10-29). Stated in words, no euro figures, per the no-prices rule. Added a note that the photos are pieces from our collection, not the lot.
- Bulgari Pink article: featured image changed from a Serpenti gold ring to our Fancy Light Pink oval diamond ring, with a note that the photos are not the Bulgari Pink. The Christie's Geneva sale (Nov 10) is still upcoming; add its result after the sale.
- Knicks and Art Basel articles: no change needed. Knicks already carries a credited archival photo of Madison Square Garden; Art Basel's featured ring is the piece its text recommends.
- Photos added to 12 older articles (1 to 3 each, catalogue photos linked to the product, placed after the paragraph for the matching section): lab-grown vs natural, gold chain guide, David Webb authentication, Rolex box and papers, vintage luxury watch, wearing vintage, pre-owned Cartier/Van Cleef/Tiffany, IGI vs GIA, stacking, Under $3,000, night out, are lab-grown diamonds real. Original text verified byte-for-byte unchanged after each edit. The Under $3,000 article uses only the marquise ring (from $2,400); the other lab-grown rings start higher and would contradict its headline.
- `custom.guide_faq` set on "What jewelry to wear on a first date" (3 questions), the last published article without FAQ markup.
- Not touched: the Under $3,000 article states prices in its title and body, which the current no-prices rule would not allow for a new article. Left as is; the merchant's call.

## 2026-11-05: pre-owned model pages

- Merchant approved, on condition that nothing affects loose-stone AI and search visibility: no loose-stone template, collection, link or sitemap entry changed.
- Store (live): seven automatic collections by vendor and title, published to the Online Store: `pre-owned-cartier-love`, `pre-owned-cartier-trinity`, `pre-owned-cartier-panthere`, `pre-owned-van-cleef-alhambra`, `pre-owned-tiffany-schlumberger`, `pre-owned-rolex-datejust`, `pre-owned-rolex-submariner`. Each has an intro, an SEO title and description, and four FAQs in `custom.guide_faq` (two about the model, "not an authorized dealer", returns and the jewelry sign-up offer; watch pages state exchange only within 7 days). Active pieces on 2026-11-05: 29, 11, 24, 11, 17, 28 and 22.
- Theme: `sections/main-collection.liquid` adds the seven handles to the guide/FAQ allow-list and a "Shop by model" chip row on Cartier, Van Cleef & Arpels, Tiffany and Rolex Watches and on each model page. Rolex Watches itself stays off the guide list. Guard test `lmny-feeds/test/theme-preowned-models.test.ts`.
- Not done: Everyday Jewelry SEO fields were already set by the merchant.

## 2026-11-05: four more model pages and Journal links

- Merchant approved ("Do 1 - 4", items 1 and 2). Loose stones untouched: every new collection filters by designer vendor and model name, because a title-only "Clou" rule also matched a loose lab-grown "Cloud" diamond.
- Store (live): `pre-owned-cartier-juste-un-clou` (vendor Cartier, title "Juste un Clou"), `pre-owned-van-cleef-perlee` (vendor Van Cleef & Arpels, "Perlee"/"Perlée"), `pre-owned-rolex-gmt-master` (vendor Rolex, "GMT-Master"/"GMT Master"; every piece is a GMT-Master II), `pre-owned-rolex-daytona` (vendor Rolex, "Daytona"). Published to the Online Store, each with an intro, SEO fields and four FAQs in `custom.guide_faq`. The dealer and returns answers are copied from the first seven pages. Watch copy says "pre-owned and unworn", because both are in stock.
- Journal (live): links to the model pages in the shop paragraphs of `pre-owned-cartier-love-bracelet-size-condition`, `rolex-datejust-buying-guide-reference-numbers`, `rolex-box-and-papers-explained` and `how-to-buy-pre-owned-cartier-van-cleef-tiffany`. No FAQ text changed, so FAQPage markup is unaffected. A readback matched the intended bodies byte for byte. To undo, restore the bodies from the 2026-11-05 backup taken before the edit.
- Theme: the four handles join the guide/FAQ allow-list and the "Shop by model" chips (Juste un Clou, Perlée, GMT-Master II, Daytona). The guard test lists them.

## 2026-11-08: 14K gold chain style pages and a bracelet gift guide

- Merchant approved ("Go" on items 1-3 of the gold visibility plan). No product title, description or SEO changed; loose stones untouched.
- Store (live): six automatic collections by vendor Laura Milman New York and title, excluding titles with "Plated" or "Silver" (the first rule pulled in gold-plated silver curb and snake chains): `14k-gold-herringbone-chains` (6), `14k-gold-cuban-chains` (7), `14k-gold-rope-chains` (5), `14k-gold-curb-chains` (5), `14k-gold-paperclip-chains` (4), `14k-gold-snake-chains` (3). Each has an intro with the stocked widths and lengths, SEO fields and four FAQs in `custom.guide_faq`: two about the style from the gold chain guide, plus the live "solid or plated" and returns answers. The pages do not claim the chains are solid, because construction is recorded on only 7 of 33 chains.
- `gold-bracelets` gained a fifth FAQ, "Which gold bracelet makes a good gift?".
- Journal: `gold-bracelet-gift-guide-style-width-size` (published 2026-11-08 at the merchant's request), which links to every style page, with `custom.guide_faq` set from its visible FAQ.
- Theme: the six handles join the guide/FAQ allow-list, and a "Shop by chain style" chip row is added to Chains, Gold Chains, Chain Bracelets, Chain Necklaces, Gold Bracelets and each style page. Guard test `lmny-feeds/test/theme-gold-style-pages.test.ts`.
- Widths in the intros reflect stock on 2026-11-08; update them when a width is added or sells out.
- Waiting on the merchant: gram weights and solid or semi-solid for each chain (from Midas and Royal Chain) before adding them to listings.

## 2026-11-10: six how-to and lifestyle Journal articles

Store content only (Shopify articles); no theme or code change. Written for Google and AI-assistant search demand, published 2026-11-10 with product photos linked to their product pages and FAQPage markup via `custom.guide_faq`:

- `how-to-find-your-ring-size-at-home`
- `how-to-tell-if-a-diamond-is-lab-grown-or-natural`
- `how-to-clean-diamond-and-gold-jewelry-at-home`
- `can-you-wear-jewelry-in-the-shower-pool-gym-or-to-bed`
- `how-to-travel-with-fine-jewelry`
- `what-jewelry-to-wear-to-a-holiday-party`

None states prices. Live check after publishing: all six returned 200 with photos and FAQPage markup.

## 2026-11-10: dead Journal links, redirects for drafted listings, gift collection SEO

- Merchant approved items 2 and 3 of the 2026-11-09 pulse.
- Journal (live): five links to merchant listings drafted on 2026-11-04 now point to the matching collection instead:
  - `pre-owned-cartier-love-bracelet-size-condition`: RR9205 and RR9451 now link to `/collections/pre-owned-cartier-love`. The sentence now says the sizes in stock are on that page.
  - `how-to-buy-a-vintage-luxury-watch`: RR5823 and RR7571 image links now go to `/collections/van-cleef-arpels-watches`.
  - `the-bulgari-pink-and-what-makes-a-pink-diamond-rare` and `watches-worn-as-jewelry-2026`: links to J10141 now go to `/collections/bvlgari-watches`, or the anchor was removed from the text.
  - Photos and FAQ text are unchanged. A readback matched the intended bodies byte for byte. The pre-edit bodies were backed up before the change.
- Redirects (live): 32 URL redirects, one for each drafted merchant listing, to its model page or its designer page (watches go to the brand's watch page). A redirect only fires while the product is unavailable, so a listing switched back on serves normally. Checked live: 301 to the intended collection.
- SEO (live):
  - `anniversary-gifts`: "Anniversary Jewelry Gifts | Laura Milman New York".
  - `wedding-gifts`: "Wedding Jewelry Gifts | Laura Milman New York".
  - The descriptions name what is in each collection (mostly lab-grown diamond bands, earrings and tennis necklaces), so the proposed "gold pieces" wording was dropped.

## 2026-12-15: return-policy wording, dead fancy-color links, two SEO fields, one draft

- Merchant approved "Do all four fixes" (the 2026-12-15 content check). No product title, description or product SEO changed; loose stones untouched.
- Return policy (live): 34 Journal articles and 12 gold collections said 14-day returns. They now follow the refund policy in effect since 2026-12-03: 30 days for new jewelry and loose diamonds, 7 days for vintage and pre-owned. Collections: `chains`, `chain-bracelets`, `chain-necklaces`, `gold-jewelry`, `gold-bracelets`, `gold-rings` and the six `14k-gold-*-chains` style pages (intro and the returns answer in `custom.guide_faq`; `chains` also its SEO description). Articles with FAQPage markup had `custom.guide_faq` updated to match the visible FAQ: `holiday-jewelry-gift-guide-2026`, `how-to-buy-a-large-lab-grown-diamond-online`, `gold-bracelet-gift-guide-style-width-size`, `holiday-jewelry-gifts-by-budget`, `jewelry-gifts-that-arrive-in-time`.
- Dead links (live): four `/products/fc-` links to sold fancy-color diamonds in `fancy-color-diamonds-grading-guide` and `right-hand-ring-buying-diamonds-for-yourself` now point to live pages.
- SEO (live): `diamond-edit` page title tag and meta description; `colored-natural-diamonds` collection SEO title and description.
- Draft: the placeholder product "Text" (gid://shopify/Product/9254762512455) set to DRAFT.
- Readback: all 34 article bodies and FAQ metafields matched the intended text (whitespace-normalized); none contains "14 day" or a `/products/fc-` link. The 12 collections, the two SEO fields and the product status were read back live.
- Undo: the pre-edit bodies, descriptions, SEO fields and FAQ values were saved before the edit (session scratchpad `returns/backup-2026-12-15.json`, not committed).
- Not changed: watch pages and watch articles (Rolex model FAQs and others) still mention a 7-day exchange, but watches are now final sale. The 5% restocking fee for vintage and pre-owned is not stated in copy. Both wait on the merchant.

## 2026-12-15: watches are final sale; remaining 14-day wording

- Merchant approved "Fix watch wording". No product title, description or product SEO changed; loose-stone collections untouched (their FAQs already say 30 days).
- Watches (live): "can be exchanged within 7 days" / "exchange only" became "final sale" in the intros and `custom.guide_faq` of `rolex-watches`, `pre-owned-rolex-datejust`, `pre-owned-rolex-submariner`, `pre-owned-rolex-gmt-master` and `pre-owned-rolex-daytona`; the `omega` intro; and the Journal articles `how-to-buy-a-vintage-luxury-watch`, `rolex-box-and-papers-explained` (body and FAQ metafield), `rolex-datejust-buying-guide-reference-numbers` and `watches-worn-as-jewelry-2026`.
- 14-day wording the first pass missed (live): 34 collection SEO descriptions said "Free insured shipping and 14-day returns." They now say "...and 30-day returns on new jewelry." (or "...and 30-day returns." where the 160-character limit applies). `bangles` and `necklaces`, which include estate pieces, now end "Free insured shipping." The `gifts-under-1000` and `gifts-under-2500` intros and the returns FAQ on `solitaire-`, `halo-` and `fancy-color-diamond-engagement-rings` now say 30 days. The `shipping-returns` page meta description now states the current policy.
- Fix of an earlier regression: the first pass's SEO-description update on `chains` cleared its SEO title. It is restored to "14K Gold Chains & Bracelets | Laura Milman". Every SEO write in this pass sends the existing title with the description.
- Readback: all 4 articles and 43 collections matched the intended text. A sweep of all 64 articles, 147 collections and 19 pages finds no "14-day", "exchange only" or "exchanged within 7" wording, except on `influencer-program`, whose payout term ("after the 14-day return window closes") waits on the merchant.
- Undo: pre-edit values saved in the session scratchpad (`watch/backup-2026-12-15-watch.json`, not committed).
- `lmny-feeds/README.md`: feed watch SEO descriptions now end "Final sale." The sync code had no exchange text.
