# LMNY Facts Playbook

For any social media work, every agent must read the
[social media guidelines](docs/marketing/social-media-guidelines.md)
first, before planning, briefing, drafting, designing, scheduling,
publishing, or replying. This applies to delegated work as well.

For other work, read `ORCHESTRATION.md` first. That file is how work is chosen and
finished. This file is the store encyclopedia: system map, rules that
are never broken, pricing by source, environment facts, and existing
pipelines.

It applies to every model and tool that works here. `CLAUDE.md` loads
both files. Keep edits vendor-neutral.

If this file and `ORCHESTRATION.md` disagree on **how work is done**
(spawning agents, writing handoffs, which model must lead),
`ORCHESTRATION.md` wins. If they disagree on **safety, pricing, or
catalog facts**, this file wins.

Sections 3–5 below (model roster, operating loop, fan-out) are
historical reference for jobs that already exist. They are not standing
orders to create a committee. The selected model executes; see
`ORCHESTRATION.md`.

---

## 1. The system in one screen

| Piece | Where | What it does |
|---|---|---|
| Storefront theme | repo root (`sections/`, `snippets/`, `templates/`, `config/`) | Shopify Online Store 2.0 theme for lauramilman.com. Git-connected; the live theme is deployed from `main`. |
| Feed sync | `lmny-feeds/` (TypeScript, Node 22, vitest) | Belgium Dia diamonds + watches -> Shopify, hourly from 13:00–03:00 UTC (8 AM–10 PM EST). `src/sync.ts`. SRD natural diamonds join the same run when `SYNC_FEEDS` lists `srd` (`src/feeds/srd.ts`). |
| Back Vault sync | `lmny-feeds/src/backvault/` | Estate designer jewelry from thebackvault.com -> Shopify, three times a week (Sunday, Tuesday, and Thursday at 00:17 UTC / 7:17 PM EST, inside the daytime window). Price and availability rules live here. |
| Pricing rules | `lmny-feeds/config/pricing.ts` | Single source of truth for every markup. Changes happen only by pull request against this file. |
| Automations | `.github/workflows/*.yml` | Cron schedules and one-shot backfills. Secrets live in the repo's Actions settings. |
| Feed cache | `lmny-feeds/cloudflare-worker/`, `wrangler.jsonc` | Cloudflare Worker + KV that caches the Belgium Dia feeds. The same Worker serves `POST /engraving/render`, the AI engraving preview on engagement-ring pages (`engraving-render.js`; needs the `OPENAI_API_KEY` Worker secret, capped per visitor and per day). |
| Ring engraving | `snippets/ring-engraving.liquid`, `assets/theme.js` | Complimentary engraving on engagement rings (merchant decision 2026-09-29): live in-browser preview, optional AI render, inscription saved as line-item properties on the ring. On/off in the Product section settings. |
| Ring sizing | `snippets/ring-fit.liquid`, `snippets/is-ring.liquid`, `snippets/ring-size-chart.liquid`, `sections/size-guide.liquid` | On every ring page (ring product types, Wedding Band, engagement rings; never earrings or watches), just above Add to Cart: "Find your size" opens a dialog with the US size chart (the same table as `/pages/ring-size-guide`), measuring tips, and Ask a specialist. A resizing note follows the published policy: house rings say one complimentary resizing is included; eternity bands (not half eternity) and rings tagged `no-resize` say they can't be resized; estate and pre-owned rings never promise resizing. Rings with a size option offer "Not sure of the size?", which adds the line-item property `Size check`. House rings sold in one size get square size buttons (3–13, plus "Not sure", saved as `Not sure — please contact me`) in the line-item property `Ring size`; a choice is required, so Add to Cart, the sticky bar and "Add ring with this diamond" stop with a prompt until one is picked. Estate rings show their own size only when `custom.measurements` labels it ("Size: 6.25", "US 9.5", "EU 52"); a bare number is left alone because it can be a width. Both fields travel with Add to Cart and "Add ring with this diamond". On/off in the Product section settings ("Ring sizing"). |
| Ring ↔ diamond pairing | `snippets/ring-diamond-pairing.liquid`, `snippets/diamond-setting-picker.liquid`, `snippets/center-stone-shape.liquid` | Pairs engagement rings with loose diamonds by center-stone shape only (`custom.diamond_shape`, else an exact shape tag; never the title). Diamond pages show a "Make it a ring" picker under Add to Cart (settings with their price and the total with that diamond, then finished rings); ring pages link to the shape-filtered diamond collections and show a chosen diamond with a "Request this pairing" chat. Settings sold without a center stone are their own products (tag `ring-setting`, collection handle `ring-settings`, vendor Laura Milman New York, price = cost × 2.25): their page sells the selected variant plus the chosen diamond, and diamond pages list them before finished rings. Eight from the Skylab catalog went live on 2026-10-02 on the Online Store, Shop, and Google & YouTube channels, ring sizes 4–8.5, made-to-order (inventory not tracked), SKU = supplier SKU plus size, no `ebay` or `lab-grown` tag. Center shape is never inferred from a supplier SKU substring. RG18YSO__PNS, RG18YHH_5PNS, and RG18YHHRD10PNS are Oval; RD10 is not a round center, and that setting still needs supplier confirmation of fit. RG18YSO__BNS is Cushion, displayed as elongated cushion. The mapping is `lmny-feeds/src/settingCenterShape.ts`. The supplier is never named on the store. Finished rings are priced with their own stone, so their instant checkout needs a setting-only price: when the Product section's "Setting-only product" has an available variant with SKU `SET-<ring handle>` (or `-<option>` such as `-14k`), the panel shows setting + diamond = total, setting labor included, and adds both lines to the cart; otherwise the pairing stays a quote. A ring with no stated shape is left out. |
| Smart Alternatives | `assets/diamond-alternatives.js`, `assets/diamond-storefront.js`, `assets/diamond-filter.css` | When a loose-diamond search (API mode) finds nothing, or only one or two stones on page 1, it searches for the closest in-stock stones and shows up to 8 under "Smart Alternatives", each with why it is a good alternative and what differs, plus an "Ask us to source your stone" button (the reserve form). Merchant rules (2026-12-07): never swap lab-grown and natural; shape never changes; color and clarity up to two grades below the request (one above); cut one grade, never below Very Good; carat within 10%; price up to 10% over the shopper's maximum, labelled. No "eye-clean" claims and no savings against list prices. Tests: `lmny-feeds/test/diamond-alternatives.test.ts`. |
| Stones DB (in progress) | `lmny-feeds/supabase/` | Supabase `stones` table; dual-write target for moving diamonds off Shopify products. |
| eBay | Shopify Marketplace Connect app | Lists ACTIVE products carrying the `ebay` tag plus `custom.ebay_condition`. Since 2026-09-09: watches, all 732 estate pieces, and 525 fine, lab-grown, and hand-imported estate pieces. Never loose stones or drafts. Description template is `snippets/ebay-default.liquid`, pasted into the app by hand. |
| Supplier intake | `.github/workflows/royalchain-costs.yml`, `lmny-feeds/scripts/royalchain-costs.ts` | Reads wholesale cost from the Royal Chain trade account with Playwright (secrets `ROYALCHAIN_USERNAME` / `ROYALCHAIN_PASSWORD`) for a shortlist CSV; retail = cost x 3. Recipe H. |
| Uploadify | Shopify app | Jewelry marketplace feed. Needs ACTIVE, SKU, qty > 0, Category. `uploadify_product.uploadify_active` = true is set only on qualifying Belgium Watch (ROMAN) pieces and TLV Watches (`TLV WATCHES LLC`) that pass the same papers and condition gates and whose source condition maps to Pre-Owned or Unworn. Retail Ready and Ultra Mint are pre-owned grades (`3000`), not new. Unrecognized conditions such as SLIDER are not flagged. `1000` is only source-confirmed Unworn with box and papers. Those TLV watches are imported by the Belgium sync, priced with the watch sale rule, and published on the watch sales channels. They do not get the `ebay` tag. Qualifying watches also get `uploadify_product.vendor_sku` set to the same stock number as the variant SKU, which is the identifier Uploadify sends as the eBay Custom Label. Both metafields are on the watch `productSet` payload, because `productSet` deletes metafields it is not given and an update was stripping the Custom Label (Uploadify then reports eBay SKU not found). Active lab-grown jewelry (Peaceful Diamonds and finished pieces tagged `lab-grown`, never loose stones) and gold chains in the chains collection keep the same listing switch when they are ACTIVE and have a title, description, price, a SKU on every variant, tracked quantity above zero, and a Shopify category. A single-variant piece also gets `vendor_sku` set to that SKU. Drafts and pieces missing any of those fields are not flagged. The sync deletes the listing switch, and that Vendor SKU with it, from every other Shopify product, including fine jewelry that is not in that set, estate pieces, and Vivid. Loose diamonds stay at qty 0, and their Uploadify metafields are removed, so it skips them. |
| Lab-grown jewelry identity | Collection `lab-grown-diamond-jewelry` | Merchant decision 2026-10-05: Peaceful Diamonds is not a customer-facing name. All active pieces moved to vendor Laura Milman New York and are selected by tag `Lab Grown Diamond` (type not `Lab-Grown Diamond`). Uploadify finds them through its `tag:lab-grown` search, which matches that tag. Never put "Peaceful Diamonds" back in a vendor, tag, title or collection. The old `lab-grown-jewelry` and empty `gold-jewelry` collections were deleted and redirect to `lab-grown-diamond-jewelry` and `chains`. |
| Journal (blog) | Shopify Online Store blog `journal` | Nine published articles as of 2026-09-08, linked from header and footer. No automated writer exists in this repo. |
| Setup docs | `SHOPIFY_SETUP.md`, `lmny-feeds/README.md`, `lmny-feeds/docs/`, `docs/seo/listing-seo-geo.md` | Metafield definitions, brand collections, listing schemas, SEO/GEO listing voice. Read the relevant one before touching that area. |

Catalog shape (active products, 2026-09-08): about 10,000 loose diamonds,
732 Back Vault estate pieces (tag `backvault-feed`, handle prefix `bv-`),
266 Laura Milman fine jewelry pieces, 123 lab-grown jewelry pieces
(tag `lab-grown`), 173 watches. 221 draft duplicates of estate pieces from an
old CSV import are hidden and untouched.

### Tools available to agents in this environment

| Tool | Use it for | Notes |
|---|---|---|
| Shopify MCP (`graphql_query`, `graphql_mutation`, `search_products`, ...) | All live store reads and writes | Validate every GraphQL operation before running it. Mutations run without a prompt in autonomous sessions, so dry-run and verify. |
| GitHub MCP | PRs, issues, Actions runs and logs | Workflow dispatch returns 403 from this integration; the user must run workflows from the Actions tab. |
| Firecrawl | Reading any external site (thebackvault.com, robinsonsjewelers.com, competitors) | The sandbox egress proxy blocks those hosts for curl and WebFetch. Firecrawl is the default path; Astra in a browser is the fallback for pages Firecrawl cannot render (see section 4). Shopify stores expose `/products.json?limit=250&page=N`. |
| Supabase MCP | Stones table, edge functions | Inspect before migrating. |
| Google Drive, Resend | Documents, transactional email | Only when the task names them. |
| n8n MCP | Non-code automations | Frequently fails to connect. Say so instead of assuming it is unconfigured. |
| Cloudflare, Stripe MCP | Worker and payments | Need authorization in an interactive session first. |

---

## 2. Rules that are never broken

1. **The supplier is never named on the store.** "The Back Vault", "Back Vault", "back-vault", "thebackvault" must not appear in any title, body, tag, SEO field, alt text, handle, or metafield. `src/backvault/scrub.ts` enforces this and a run throws if a reference survives. Same discipline for any future supplier. **One exception (merchant decision 2026-11-30):** each feed-synced stone carries an admin-only `$app.supplier` field (`Belgium Dia`, `LGD`). It is app-owned, so it shows read-only on the product page in Shopify Admin and never reaches the theme or the Storefront API. Any new supplier sync sets it, The Back Vault and vendor imports included. **Tags and SKUs are public too** (Shopify serves them at `/products/<handle>.js`), so neither may name a supplier: use neutral codes (`estate-feed`, `vendor-a-import`, `VA-`). `scripts/supplier-privacy-migrate.ts` moved the old ones over.
2. **Cost is never public.** Cost lives in Shopify "Cost per item" (`inventoryItem.cost`), `lmny_feed.cost_usd`, and `$app.cost_cents`. Never in `custom.*`, storefront copy, eBay, or a feed.
3. **Pricing changes are pull requests against `lmny-feeds/config/pricing.ts`.** Never a one-off number typed into Shopify admin, never a hardcoded value in a script. A bulk reprice done by hand must match the rule in that file, and the file must be merged before the next scheduled sync or the sync will revert it. **Every source has its own rule** (section 2a); there is no store-wide multiplier, and a rule from one source is never applied to another.
4. **Dry-run before live, verify after live.** Every bulk write is preceded by a read that produces a plan file, and followed by an independent read that confirms the store matches the plan. The verification is done by a different agent or a fresh query, never by trusting the write responses alone.
5. **Idempotent work files.** Bulk jobs run from a snapshot file (CSV or JSONL) with the final values precomputed. Re-running a line must produce the same result. Never compute a delta from live data mid-run.
6. **No destructive operations without an explicit instruction.** No product deletes, no theme deletes, no history rewrites on shared branches, no force-push. Archive instead of delete, including loose diamonds (merchant decision 2026-10-30, #385). Preserve their IDs and handles for returning supplier stock.
   **Archived loose diamonds are unavailable for sale (merchant decision 2026-12-19).** A tracked zero-stock archived diamond must use `DENY`, not `CONTINUE`; the hourly sync verifies the exact archived variant, repairs older archives in bounded batches and verifies the result. Keep existing redirect and identity. Never change real inventory or untracked/ambiguous variants solely to clear a stale offer: report those for review. The ordinary supplier-specific eligibility, outage and reactivation gates remain authoritative; eligible returning diamonds may regain their existing active inventory policy only through that flow. Active memo/hold and other active zero-stock diamond policies are unchanged. On a future Stock V7 withdrawal, the source runner verifies ownership, product/variant identity and ARCHIVED status, then clears only its supplier-created single virtual available unit at the primary location when there are no committed or reserved units, using compare-and-set and independent readback. Report ambiguous stock; do not clear previously archived positive stock in bulk without separate approval. Do not replenish or automatically reactivate an archived Stock V7 SKU; a return still requires the source-specific verified return and allocation safety gate.
7. **Live theme is read-only from the API.** Theme edits go through git and the theme's Shopify connection. `themeFilesUpsert` to the published theme is blocked.
8. **eBay scope.** Loose stones never go to eBay. Watches, estate designer pieces, fine jewelry, and lab-grown jewelry may. For watches, condition comes from structured source facts, never the title: `3000` for pre-owned or unknown state, `1000` only for source-confirmed Unworn with explicit box and papers, and `1500` for source-confirmed Unworn without a complete box-and-papers set.
9. **Do not report done until verified.** If a step could not be verified, say so first.
10. **Never send customer data to an unrelated service.** Customer records stay in Shopify, Resend, and Supabase.
11. **Work lands on `main`.** Every task ends with its branch merged to `main` through a pull request (merchant decision 2026-09-09). Scheduled jobs run `main` only, so an unmerged branch is work that does not exist. Restart the working branch from `main` after each merge.
12. **Never tag a draft or a loose stone for eBay.** The Back Vault sync strips the `ebay` tag from any piece it writes as DRAFT; CSV imports carry the tag only on ACTIVE rows (`SHOPIFY_SETUP.md` section 11).
13. **The selected model executes.** The merchant is the only orchestrator. Do not spawn cheaper agents, write a handoff, or refuse the work because a roster named Fable, Astra, Terra, or Sol. Astra is computer use only and does not hire a committee. Fable is a rare design pass, not a standing boss. Process detail is `ORCHESTRATION.md`.
14. **The simplest path that produces the requested outcome wins.** Before planning agents, writing code, adding an automation, or wiring an integration, find the simplest thing that delivers what was asked. Check first for a manual export, a browser extraction, a native Shopify import (CSV, bulk editor, admin screen), an API or workflow that already exists in this repo, and a one-time deliverable. Compare the candidates on time, cost, risk, and repeatability, say which one was chosen and why, and then build only that. Never build recurring infrastructure for a one-time task: no new workflow file, no new script in `lmny-feeds/scripts/`, no new agent fan-out for work that runs once. If a manual handoff is faster, the deliverable is the handoff artifact — a CSV, a plan file, a list of steps for the merchant — not a program that produces it. Recurring infrastructure is justified only by a recurring need, and the rules above (dry-run first, pricing by pull request, verify before reporting done) still apply to whichever path is chosen.
15. **Every product has a private supplier record.** Every product on the store, from any source (feed, vendor import, CSV, connector, by hand), carries its real supplier in the admin-only `$app.supplier` field (merchant decision 2026-12-07), so any supplier's items can be found and taken down by query. Set it when the product is created: feed and import code sets it in the `productSet`; a product made another way gets it before it is ever activated, and a new product without it is not finished. The supplier is never put anywhere public to do this: not in a tag, SKU, handle, title, body, vendor, alt text, or any metafield other than `$app.supplier` (rule 1; tags and SKUs are public). A neutral code tag such as `vendor-a-import` may be added so a sync can find the item, but it never replaces `$app.supplier`. If the tool in use cannot write `$app.supplier`, say so in the report and leave the product for the supplier backfill (`lmny-feeds/src/supplierBackfill.ts`); never fall back to a public field. A product whose supplier is unknown is reported to the merchant, never guessed.

### 2a. Pricing matrix: wholesale cost to retail, by source

Cost means what LMNY pays. Each row is a different supplier, a different
margin, and a different place in code. Before repricing anything, find
its row; if the row says "merchant-set", ask, never assume.

| Source (how to recognize it) | Cost comes from | Retail rule | Where it lives |
|---|---|---|---|
| Loose natural diamonds (Belgium Dia API, tag `lmny-feed`, type `Natural Diamond`, handle `nd-`) | Belgium Dia **Amount $** per stone | **Cost × 1.40** when Amount ≤ $4,000; **× 1.25** above $4,000; held under 20% margin | `config/pricing.ts` `STONE_TIERS`, `src/markup.ts` |
| Loose natural diamonds from SRD (tag `lmny-feed` for white, tag `colored-natural-feed` for fancy, type `Natural Diamond`, handle `nd-sx-`, SKU `SX-<StockNo>`, on when `SYNC_FEEDS` lists `srd`) | SRD **Amount** (total wholesale; must match PricePerCarat × carat). GIA and IGI only. Stone city is never stored on the product. | **Cost × 1.55** when Amount ≤ $4,000; **× 1.40** above $4,000. White and fancy stones both use this chart. One listing per GIA/IGI report across natural suppliers: the cheaper one, the live one kept unless the other is 2% cheaper. | `config/pricing.ts` `SRD_STONE_TIERS`, `src/feeds/srd.ts`, `src/markup.ts` `priceNatural` |
| Loose lab-grown diamonds (Belgium Dia API, type `Lab-Grown Diamond`, handle `lg-`; and LGD white stones, `type=certified`, handle `lg-lu-`, SKU `LU-<stock>`, on when `SYNC_FEEDS` lists `lgd-lab`, merchant decision 2026-11-30. One listing per IGI report: the cheaper supplier, the live one kept unless the other is 2% cheaper) | Belgium Dia Amount $; LGD Buy_Price_Total (must equal Buy_Price × Weight) | **Cost × 2.5** through $200, **× 2.25** through $500, **× 2** through $1,000, **× 1.75** above (merchant decision, #285 merged 2026-10-16; was × 3.5 at every size), rounded to the dollar. Boundary floors keep a higher cost from producing a lower price. Fail-closed guards against a $/ct read as a total (retail floor $180 at ≥1 ct). The 10% welcome discount remains eligible. | `LOOSE_LAB_GROWN`, `labRetailMultipleFromCost`, `LAB_GUARDS`, `src/markup.ts` |
| Colored loose lab-grown diamonds (LGD certified-color API, tag `colored-stone-feed`, handle `lg-color-`; and Belgium Dia lab feed fancy-color rows, tags `colored-stone-feed` + `colored-stone-feed-b`, handle `lg-color-bd-`, listed alongside LGD since 2026-11-20; Belgium Dia Memo stones are eligible, merchant decision 2026-12-16, while Hold, Sold and not-available stay excluded and LGD's own Memo rule is unchanged) | LGD Buy_Price_Total; Belgium Dia cost as the white lab sync resolves it (`resolveStoneCost`) | The same tiers as white loose lab-grown, rounded to the dollar (merchant decision 2026-10-22; was × 3.5 from 2026-10-11). Total cost must match carat × per-carat cost. The 10% welcome discount remains eligible. | `config/pricing.ts` `coloredLabRetailFromCost`, `src/lgd-color/catalog.mjs`, `src/lgd-color/belgium.ts` |
| Watches (Belgium Dia API, type `Watch`, handle `w-`) | Supplier cost in the feed | Lowest $100 price that leaves 10% of the selling price after the eBay watch fee and seller-paid shipping when the price is $10,000 or under, and 5% above that. Shipping is free to the buyer ($120 postage, signature, and packing, plus 1% of the sale for jewelry insurance). The price does not step down as cost rises. A market anchor (median US dealer ask for the same reference and Unworn or Pre-Owned tier, at least 4 asks, dated, 45-day shelf life) may lift the price by up to 15% and never lowers it (merchant decision 2026-10-12). No cost → tag `pricing-review`, price untouched. Eight stock numbers in `WATCH_RETAIL_CAP_BY_STOCK` use that retail ceiling when the ceiling still nets at least cost after the fee and shipping. | `config/pricing.ts` `WATCH_SALE`, `WATCH_MARKET_ANCHORS`, `WATCH_RETAIL_CAP_BY_STOCK`, `EBAY_WATCH_FEE`, `src/watchPricing.ts` |
| Vintage and estate designer pieces (The Back Vault, tag `estate-feed`, formerly `backvault-feed`, handle `bv-`) | The Back Vault listed price **less one third** (trade terms; cost = listed × 2/3) | **Retail = the supplier's listed price**, so the store matches the supplier's own website (merchant decision 2026-11-11; was cost + $500 or a midpoint with Robinson's Jewelers, with the listed price recorded as cost). The Robinson's comparison is switched off (`BACKVAULT.competitor.enabled`) and their catalogue is no longer read. | `config/pricing.ts` `BACKVAULT`, `src/backvault/pricing.ts` |
| Vendor catalog imports: Alyce Jewels (tag `vendor-a-import`, SKU `VA-<vendor variant id>`; formerly `alyce-import` / `ALYCE-`), Eric Originals (tag `vendor-b-import`, formerly `eric-originals-import`, or the five legacy SKUs R8708, R8212, P3559, P2491, R8000), Namdar Diamonds (tag `vendor-c-import`; none imported yet) | Not recorded (Alyce pieces carry `supplier-cost-needed`) | **The vendor's current price, per variant** (merchant decision 2026-11-18), followed up or down by the weekly sync. A piece the vendor no longer lists, or has sold out, moves to DRAFT and is tagged `vendor-sync-withdrawn`; it is never reactivated automatically. A vendor price of 0 ("contact for pricing") is never written; a move over 50% is held for review; more than 20% of a vendor's active items (minimum 3) disappearing at once stops that vendor's drafts. | `config/pricing.ts` `VENDOR_CATALOG_SYNC`, `src/vendors/`, `.github/workflows/vendor-catalog-sync.yml` |
| Royal Chain basic chains (trade account; house-brand vendor, SKU = Royal Chain item number) | Trade-account wholesale price read by the "Royal Chain costs" job | **Cost × 2**, rounded up to $10, from 2 December 2026 (merchant decision 2026-11-27; was × 3, rounded up to $10 in practice). **Royal Chain only.** List: `docs/pricing/2026-12-02-chain-reprice.csv`. | `config/pricing.ts` `SUPPLIER_INTAKE` |
| Jacob & Co. watches (vendor `Jacob & Co`, tag `jacob-co-boutique`; sourced from Bucherer and Exquisite Timepieces; 13 products on 2026-09-09) | Merchant's purchase price, not in Shopify | **Retailer list price as scraped from Bucherer or Exquisite Timepieces (the lower when both list the reference) unless uploaded by hand.** Unworn boutique pieces (tag `new-unworn`, SKU = reference such as `PC400.10.AA.AE.A`) carry the retailer's list price as scraped and stay DRAFT with `price-unconfirmed` until the merchant confirms; hand-uploaded pieces keep the price the merchant typed. No multiplier. Condition `1000` when unworn, else `3000`. | Not in code; no formula exists in the repo |
| Laura Milman fine jewelry (vendors Laura Milman New York, Milman New York, Laura's Gems; made in house) | Merchant's own cost sheet | **Merchant-set.** No formula exists in the repo. Evidence only: the few pieces with a cost recorded sit at ×2.0 (two `TM`-prefixed supplier items) and ×2.8 (one `TM` item); treat as observations, not a rule. Do not reprice without an explicit instruction. | Not in code |
| Lab-grown jewelry (tag `Lab Grown Diamond`, not a loose stone; SKUs `BC14…` / `NK14…`. Vendor was "Peaceful Diamonds" until 2026-10-05, now Laura Milman New York) | Merchant wholesale / Shopify Cost per item | **Engagement-style rings (solitaire SO, hidden halo HH, three-stone 3, side-stone SDS; e.g. `RG14YSOOV150PNS`): cost × 2.75, rounded to the dollar. Everything else (bracelets, necklaces, earrings, eternity bands, fashion rings): cost × 2**, rounded to cents (merchant decisions 2026-10-05 and 2026-11-27; the two tiers match every costed piece in the live catalog). Settings excluded. Different from loose lab stones and from fine jewelry. A reprice skips any piece with no Cost per item recorded and never infers one. On 2026-10-02, 4 variants had a cost and were repriced; 183 variants still had none. | `config/pricing.ts` `LAB_GROWN_JEWELRY`, `labGrownJewelryRetailFromCost` |
| Engagement-ring settings without a center stone (hidden "setting-only" product, one variant per ring, SKU `SET-<ring handle>`; sold with a shopper's loose diamond) | Merchant's setting cost | **Cost × 2.25**, rounded to the nearest dollar, labor to set the diamond included (merchant decision 2026-10-08, was × 3 from 2026-10-02; paired with loose lab-grown × 3.5). Settings only, never a complete ring with its own stone; not the Royal Chain rule. A setting listed in 14K can also carry an 18K Metal option at the 14K price + $250 (merchant decision 2026-10-07; first applied to the three 14K settings, e.g. $1,800 → $2,050 at × 3; $1,350 → $1,600 at × 2.25). | `config/pricing.ts` `SETTING_ONLY`, `settingOnlyRetailFromCost`, `setting18kRetailFrom14kRetail` |
| Hand-imported estate pieces (Cartier, Tiffany, Chopard, etc. not tagged `backvault-feed`) | Varies by consignor or purchase | **Merchant-set.** No formula in the repo. | Not in code |
| Any new supplier | Its own trade account | Its own row here and its own constant in `config/pricing.ts` before the first product is created | Added per supplier |

The merchant-set rows are the ones a model is most likely to get wrong by
borrowing a neighbour's multiplier. When the merchant states a rule for
one of them, add the constant to `config/pricing.ts`, update this row,
and only then reprice.

Repo check, 2026-10-02 (updated): `config/pricing.ts` holds coded rules for
loose naturals (`STONE_TIERS`: Belgium Dia 1.40× through $4,000 Amount, 1.25× above; `SRD_STONE_TIERS`: SRD white and fancy 1.55× through $4,000, 1.40× above),
loose labs (`LOOSE_LAB_GROWN`: 2.5×/2.25×/2×/1.75× by cost since 2026-10-16; colored loose labs use the same tiers since 2026-10-22), watches
(`WATCH_SALE`: 10% of the price left after the eBay fee and free shipping at $10,000 or under, 5% above), Back Vault, Royal Chain, and lab-grown jewelry
(`LAB_GROWN_JEWELRY`, cost × 2 since 2026-10-05, engagement-style rings × 2.75 since 2026-11-27; settings stay at
`SETTING_ONLY` cost × 2.25). Nothing in the repository defines a retail
multiplier for fine jewelry, hand-imported estate, or Jacob & Co. One Royal
Chain item already in the store (`MZ003379`, a 14K franco chain under the
house vendor) was priced by hand at ×2.8 before the ×3 rule existed; the
rule, not the precedent, applies from now on.

---

## 3. Model roster

Prices are list prices at the time of writing (2026-09-08). Verify before
budgeting a large job.

| Model | ID | Input / output per 1M tokens | Best at |
|---|---|---|---|
| Claude Fable 5.1 | `claude-fable-5-1` | $10 / $50 | Orchestration, ambiguous multi-step tasks, code design, anything where a wrong call is expensive. Thinking always on; 1M context. |
| Claude Opus 5 | `claude-opus-5` | $5 / $25 | Default for code changes, refactors, PR reviews, writing that must be exactly right. |
| Claude Sonnet 5 | `claude-sonnet-5` | $2 / $10 | Bulk workers: paginated API scans, per-item mutations from a work file, scraping and normalizing, first-draft copy at volume. |
| Claude Haiku 4.5 | `claude-haiku-4-5` | $1 / $5 | Classification, tagging, yes/no checks over thousands of rows, cheap judges. 200K context. |
| OpenAI GPT-6 Astra | `gpt-6-astra` | $10 / $50 | Browser and computer use: operating admin UIs that have no API (Marketplace Connect template editor, eBay Seller Hub, Uploadify settings, Shopify admin screens). Independent second opinion on Claude-authored plans. |
| OpenAI GPT-5.6 Sol | `gpt-5.6-sol` | $5 / $30 | OpenAI-side equivalent of Opus 5 when the operator is in ChatGPT or Codex. |
| OpenAI GPT-5.6 Terra | `gpt-5.6-terra` | $2 / $12 | OpenAI-side bulk worker, equivalent of Sonnet 5. |
| OpenAI GPT-5.6 Luna | `gpt-5.6-luna` | $0.20 / $1.20 | OpenAI-side cheap classifier, equivalent of Haiku 4.5. |

Cross-vendor rule: whichever vendor the operator is in, the *tier* is what
matters. Orchestrator tier plans and verifies; build tier writes code;
worker tier executes fan-out; classifier tier labels. Do not use an
orchestrator-tier model for a worker-tier job, and do not let a worker-tier
model make scope decisions.

---

## 4. Routing table

| Job | Owner tier | Model (Claude / OpenAI) | Fan-out? | Notes |
|---|---|---|---|---|
| Understand a new request, plan, ask clarifying questions | Orchestrator | Fable 5.1 / Astra | No | One model owns the plan end to end. It does not do the bulk work itself. |
| Change sync logic, pricing rules, tests | Build | Opus 5 / Sol | No | Run `npm test` and `npx tsc --noEmit` in `lmny-feeds` before pushing. |
| Theme (Liquid, JSON, CSS) changes | Build | Opus 5 / Sol | No | Preview via a duplicate theme; never write to the live theme by API. |
| Paginated read of the catalog into a CSV | Worker | Sonnet 5 / Terra | One agent per 1,000 products | 50 products per GraphQL page. Append to the file after every page. |
| Bulk mutation from a work file | Worker | Sonnet 5 / Terra | One agent per 150 to 200 items | `productVariantsBulkUpdate`, `metafieldsSet`, `productUpdate`. Results CSV per agent. |
| Scrape a competitor or supplier catalog | Worker | Sonnet 5 / Terra | One agent per site or per 2,000 rows | Firecrawl first; Astra in a browser only when Firecrawl cannot return the facts (Bucherer). Prefer `/products.json` over HTML. |
| Match products across two catalogs | Build then Worker | Opus 5 designs the match key; Sonnet 5 or Haiku 4.5 applies it | Yes, per 500 pairs | Exact SKU first, then normalized title + vendor + metal + stone, then fuzzy with a confidence score. Anything under the threshold goes to a review file, never auto-applied. |
| Product copy, SEO titles and descriptions at volume | Worker | Sonnet 5 / Terra | Per 100 products | Follow `lmny-feeds/docs/seo-title-formulas.md` and `watch-listing-schema.md`. Opus 5 spot-checks a 5% sample. |
| Brand voice pieces (homepage, journal articles, campaign copy) | Build | Opus 5 / Sol | No | One author, one voice. |
| Classify or tag thousands of rows | Classifier | Haiku 4.5 / Luna | Per 2,000 rows | Provide the label set and three examples per label. |
| SEO program (strategy, build, audit, repairs) | Strategist and auditor: Astra; builder: Fable 5.1 orchestrating | Astra plans and audits; Sonnet 5 / Terra / Luna / Haiku 4.5 do the work; Opus 5 for customer-facing copy | Per plan item | Recipe E. Every stage writes a committed file under `docs/seo/`. |
| Operate an admin UI with no API | UI operator | Astra | No | Marketplace Connect template editor, eBay Seller Hub, Uploadify. Take a screenshot before and after every save. Never enter credentials from a chat transcript. |
| Second opinion on a plan or diff | Reviewer | Opus 5 / Sol (blind, fresh agent) | No | Step 3 of the operating loop (section 5a). Review-only; the reviewer does not edit. |
| Recurring job (weekly, hourly) | Build | Opus 5 writes the workflow | No | GitHub Actions cron for anything that touches code or Shopify. n8n only for glue between SaaS tools. Every cron job has a dry-run input and a report artifact. |

### When to use OpenAI GPT-6 Astra specifically

Use Astra when the work is in a browser rather than an API:

- Pasting and saving the eBay description template inside Marketplace Connect.
- Mapping metafields to eBay item specifics in the Marketplace Connect UI.
- Checking how a listing renders on eBay, Google Shopping, or the Shop app.
- Reproducing a storefront bug that only appears with a real browser session.
- Jacob & Co. sourcing. The merchant's two source sites (decision 2026-09-09) are Bucherer (https://www.bucherer.com/us/en/watches/jacob-co/, e.g. https://www.bucherer.com/us/en/watches/jacob-co/epic-x/1362-322-2.html) and Exquisite Timepieces (https://www.exquisitetimepieces.com/collections/jacob-co-epic-x). The routing is split and fixed: Exquisite Timepieces is a Shopify store, so a Claude Sonnet 5 worker reads its `/products.json` feed through Firecrawl and writes those rows into the sourcing CSV first; Astra then reads Bucherer in a browser session — the sandbox cannot reach bucherer.com (section 7; this is an egress restriction on this environment, not a claim that Bucherer's pages require client-side rendering) — fills in the Bucherer columns, and cross-references by reference number. Astra never creates the Shopify product; that is recipe G2, which prices each product at the lower of the two list prices.
- Open Astra tasks are GitHub Issues plus committed handoff files `docs/handoffs/<issue>-astra-<task>.md` (section 8). Astra reads the file, does the work in the merchant's browser session, saves anything with cost or credentials to the merchant's Google Drive folder, commits public outputs on a branch, opens a pull request, merges it to main, and appends to the handoff's work log. Nothing about a task lives only in chat.
- Entry point for an Astra session: `docs/handoffs/ASTRA-START-HERE.md`.

Do not use Astra for bulk API work, code changes, or anything a Shopify
GraphQL call can do; Sonnet 5 is a fifth of the price and leaves an audit
trail. Astra outputs are screenshots plus a written log of every click and
save; those go into the task's results folder like any other evidence.

---

## 5. When to spawn agents

### 5a. The operating loop

Every task moves through four steps. The orchestrator (Fable 5.1 or Astra)
plans and sets guardrails; a worker (Sonnet 5, Terra, or Luna, or Opus 5 or Sol
for build work, chosen by the routing table in section 4) does the work from a
written brief; a reviewer
(Opus 5 or Sol) reviews blind; the orchestrator adjudicates the review and
sends the work back for repairs or accepts it. Nothing lands on `main` or in
Shopify without passing through all four steps.

The loop opens with rule 14: before the brief is written, the orchestrator
names the simplest path that produces the outcome and says why the other
candidates lost. A brief that describes code, an automation, or an agent
fan-out for something a manual export or a native Shopify import would do
is a defect in the plan, not a scope question for the worker. When the
simplest path is a manual handoff, the loop still runs, with the handoff
artifact as the deliverable the reviewer checks.

| Step | Who | Gets | Produces | Never does |
|---|---|---|---|---|
| Plan | Orchestrator | The request, the playbook, and the current state of the repo and store | A brief per the job brief template (section 5) with scope, guardrails, stop rules, and the acceptance checks | Never writes the deliverable itself |
| Work | Worker | Only the brief and the files it names | The deliverable plus a result report per the template | Never widens scope, never asks questions mid-run, never touches anything outside the brief |
| Review | Reviewer | The brief, the acceptance checks, and the deliverable, and not the worker's transcript or reasoning | A findings list with severity, evidence, and a proposed fix per item, and an explicit pass or fail | Never edits the deliverable, never talks to the worker |
| Adjudicate | Orchestrator | The brief, the deliverable, and the review | A decision per finding: fix, waive with a reason, or escalate to the merchant; then a repair brief back to the worker or a merge | Never fixes things itself |

Blind review means:

- The reviewer sees the brief and the output, not the worker's chat or reasoning.
- The reviewer is a fresh agent, never the worker's session; when the worker was a build-tier model (Opus 5 or Sol), the reviewer is the other vendor's build tier or the orchestrator, so no model reviews its own tier's work.
- For code, the reviewer runs the tests and reads the diff; for copy, it checks every acceptance rule in the brief; for bulk store writes, it runs the independent verification read.

Repair round:

- The repair brief quotes the finding verbatim and names the acceptance check that failed.
- The same worker tier redoes only what the finding covers.
- A second failed review on the same finding escalates to the merchant instead of a third round.

For a one-line fix or a single query the orchestrator may skip the worker
and reviewer, but it still does not merge its own change without the tests
passing and the diff read back.

### 5b. When to spawn

Spawn when at least one of these is true:

- **Fan-out:** more than about 50 independent items that each need a tool call (reprice 732 products, scan 16 pages, scrape 40 vendor pages).
- **Read-heavy:** a scan that would fill the orchestrator's context with data it only needs a summary of.
- **Parallel research:** two or more independent questions (blog status, eBay tag coverage, competitor catalog shape).
- **Independent verification:** the write was done by one agent, so the verification read is done by another.

Do not spawn when the task is a single decision, a single file edit, a
question answered by one query, or when the pieces depend on each other in
sequence. Coordination costs more than it saves below ~50 items.

### Fan-out protocol

1. **Snapshot.** One worker reads the full set into `scratchpad/<job>-source.csv`. The orchestrator computes the target values and writes `scratchpad/<job>-N.jsonl`, one file per worker, with every value the worker needs precomputed.
2. **Workers.** Each worker gets one file, one validated operation, and a results path `scratchpad/<job>-N.results.csv`. It appends one line per item, retries a failed call once, never skips, never recomputes, never asks questions. It reports counts and every error handle.
3. **Sizing.** 150 to 200 mutations per worker keeps a run under ten minutes. Four to six workers in parallel is safe against Shopify's throttle; more is not faster.
4. **Verification.** A fresh worker re-reads the whole set into `scratchpad/<job>-verify.csv`. The orchestrator diffs source, plan, and verify with a script and reports the mismatch count. Zero mismatches is the only "done".
5. **Report.** Counts in a table, errors listed by handle, files named. Nothing pasted from the CSVs.

### Job brief template (what the orchestrator hands to a worker)

```
Goal:        one sentence
Tool:        exact tool name and the validated operation, verbatim
Input file:  path and field list
Output file: path and column list, header row required, append per item
Rules:       in order, one per line; include "do not stop early" and "do not ask"
Report:      the three or four numbers you want back
```

### Result report template (what a worker hands back)

```
OK: n    ERROR: n    SKIPPED: n (reason)
Errors: handle -> message (one per line)
Files:  paths and row counts
Anomalies: anything that looked wrong even if it succeeded
```

---

## 6. Job recipes

### A. Bulk Shopify price or cost update
Snapshot with `products(query: "tag:...")` including `variants.price` and
`inventoryItem.unitCost`. Plan file with `product_id`, `variant_id`,
`new_price`, `cost`. Workers run `productVariantsBulkUpdate` with
`inventoryItem.cost`. Verify. Then make sure `config/pricing.ts` matches the
rule you applied and that the sync's content hash includes price and cost so
the next scheduled run confirms rather than reverts.

### B. Competitor price matching (Back Vault vs Robinson's Jewelers)
**Switched off on 2026-11-11** (merchant decision): Back Vault pieces sell at
the supplier's listed price and the sync does not read Robinson's catalogue
(`BACKVAULT.competitor.enabled = false`). What follows describes the dormant
mode, which compares against the listed price, not the cost.

Implemented in the sync (`src/backvault/competitor.ts`, 2026-09-09), so
it runs every week without an agent:

1. The sync reads the first 25,000 rows of Robinson's public
   `/products.json` — 100 pages of 250, which is the retailer's page-based
   pagination cap (observed 2026-09-11, when page 101 answered HTTP 400) —
   and indexes every supplier stock number (`J10605`, `RR9688` pattern)
   found in titles, handles, SKUs, body copy, and image file names. Their
   catalogue is at least that large and its full size is unknown, so the
   index may be partial. When it is partial, the matches it did find are
   still used, and an unmatched piece is priced from the comparison
   remembered on the product (step 2).
2. A piece whose stock number is found prices at the midpoint between our
   cost and Robinson's price, floored at cost + $500. No match: cost + $500.
   Ambiguous numbers (two rows, two prices) are dropped, never guessed.
   There is deliberately no fuzzy title matching: a wrong match is a
   wrong public price.

   Every match is written back to the product as
   `backvault_feed.competitor_price` and `competitor_price_at`. On a run
   whose index is incomplete, an unmatched piece is priced from that
   memory while it is **under 90 days old** — the midpoint rule again,
   against the current cost, so the piece tracks the supplier instead of
   holding last season's ticket. Past 90 days, or with nothing
   remembered, it prices flat at cost + $500. A complete index always
   wins over memory, and a fresh match refreshes both the value and the
   date; a piece that matches but is otherwise unchanged is rewritten
   once every 30 days so its memory does not age out.
3. On 2026-09-09 Robinson's carried none of the signed pieces (their 1,130
   "Estate" items are unsigned house stock), so every piece sat at the
   flat rule. The code handles future overlap automatically.
4. To validate the matcher offline, run `indexCompetitor` over saved
   `/products.json` pages against `backvault-products.csv` SKUs before
   trusting a live run (the sandbox cannot fetch the site; Firecrawl can
   save the pages).
5. Any change to the rule is a pull request against `config/pricing.ts`.

### C. Change to a sync pipeline
Opus 5 edits code and tests, runs `npm test` and `npx tsc --noEmit`, pushes to
a feature branch, and asks the user to run the matching workflow from the
Actions tab with dry run on. Read the run's summary artifact. Only then
merge. Scheduled runs execute `main`; an unmerged branch never runs on
schedule.

### D. eBay listing and template work
**How a product reaches eBay (verified 2026-09-09):** Marketplace Connect
lists a product that is ACTIVE, published, carries the `ebay` tag, and has
`custom.ebay_condition` (`1000` new, `3000` pre-owned) mapped to eBay's
Condition ID in the app. Watches got this from the Belgium sync; the Back
Vault sync now writes both for every estate piece; fine, lab-grown, and
hand-imported estate pieces (525) were tagged by workers on 2026-09-09.
Loose stones and drafts are never tagged. On 2026-10-05 every active
product got a type from the store's plural list (201 changed, including the
20 that were blank; plan and record in
`docs/audits/2026-10-05-product-type-plan.csv`). The last two off-list
types followed: the Cartier money clip is `Jewelry` with the Shopify category
Money Clips (`aa-5-5-9`), and the 3-inch chain extender is `Bracelets`, the
Royal Chain rule for pieces under 14 inches. Drafts and archived pieces were
not touched.

**Template:** `snippets/ebay-default.liquid` is a Marketplace Connect
(Codisto) template with `{placeholders}`; the theme never renders it. It
now carries an inline `<style>` block with the brand tokens from
`config/settings_data.json` (espresso `#1E1109`, wine `#4A1428`, gold
`#C9A050`, cream `#FAF6F0`, warm white `#FDFAF6`, text `#2C1810`, rule
`#DDD5C5`); before that the `lm-*` classes had no CSS at all, which is why
the brand colors never rendered. eBay allows inline styles, no external
stylesheets, no JavaScript. Saving it into the app is browser-only work:
Astra (or a person) pastes it into Marketplace Connect's template editor,
saves, previews one listing, and screenshots before and after.

### E. SEO program: Astra plans, Fable builds, Astra audits
The merchant's SEO program (decision 2026-09-09) is a fixed pipeline.
Astra (OpenAI GPT-6 Astra) is the strategist and the auditor. Fable 5.1 is
the builder in the orchestrator sense of rule 13: it plans the
implementation and briefs lower-tier workers who do the grunt work; it
writes nothing itself. Every stage's output is a committed file under
`docs/seo/` per section 8, never a chat summary.

| Stage | Owner | Input | Does | Output file |
|---|---|---|---|---|
| SEO goal | Merchant; when no goal file exists, Astra drafts one for the merchant to confirm | The business target (a collection to rank, a product line to grow, a query family to own) | States the goal, the time window, and the success measure | `docs/seo/<yyyy-mm>-goal.md` |
| Strategy | Astra (strategist) | The goal, the latest audit, Search Console and analytics exports the merchant provides | Keyword, SERP, and ICP research; search intent per query family; content opportunities; site architecture; competitive gaps; and AI-search readiness (llms.txt, agent-facing sitemap, structured data completeness). Astra may delegate collection to Terra or Luna workers (crawls, SERP pulls, keyword exports) but writes the plan itself | `docs/seo/<yyyy-mm>-plan.md`: prioritized items, each with target URL, intent, the exact metadata or structure change, and the acceptance check Astra will audit against |
| Build | Fable 5.1 (builder, orchestrating) | The plan | Turns each plan item into a worker brief; Sonnet 5 or Terra write metadata fields, alt text, internal-link data, sitemap entries, and canonicals through the store API or plan files, following the snapshot, plan-file, and independent-verification discipline of rules 4 and 5 and the fan-out protocol in section 5b; any change to theme code (Liquid, JSON-LD snippets, page structure, performance fixes in the theme) goes to the build tier from the routing table (Opus 5 or Sol) as a pull request; Haiku 4.5 or Luna classify and tag at volume; Fable orchestrates all of it and writes none of it. Every theme pull request gets the section 5a blind review (a fresh Opus 5 or Sol reviewer) before Fable merges it; Astra's audit is the post-deploy check on the live site, not a substitute for that review. Bulk field writes get the independent verification read of rule 4 before the build log records them | `docs/seo/<yyyy-mm>-build-log.md`: item by item, what changed, PR or plan file, verification read |
| Audit | Astra (auditor, blind) | The plan, the build log, and the live site; not the workers' transcripts | Checks every plan item against its acceptance check on the live storefront, plus a regression sweep (indexability, canonicals, schema validity, Core Web Vitals, internal links, no supplier names, no cost) and AI-search readiness (llms.txt, agent-facing sitemap, structured data completeness) | `docs/seo/<yyyy-mm>-audit.md`: per item PASS or NEEDS FIXES with evidence and the exact failed check; one verdict line |
| Repairs | Fable 5.1 (orchestrating) | The audit | Briefs the same worker tier to fix only what failed, reads the diff back, re-runs the item's check, then returns the file to Astra for re-audit; a second NEEDS FIXES on the same item escalates to the merchant | Append to the build log, then Astra appends to the audit |

**Grunt work goes down, judgment stays up**

- Crawls, exports, SERP pulls, keyword lists, per-page metadata writing,
  alt text, schema templating, internal-link insertion, and sitemap edits
  are worker jobs (Sonnet 5, Terra, Luna, Haiku 4.5) from written briefs
  with the acceptance check inside the brief.
- Astra and Fable never do those themselves.
- Copy that a customer reads still follows recipe I (Opus 5 templates,
  Sonnet 5 volume).
- Anything browser-only (Search Console, Merchant Center, Marketplace
  Connect) is Astra's, per the routing table.

**Fixed rules for this program**

- Never noindex or remove a product or collection page as an SEO fix
  without merchant sign-off.
- Canonicals point at the store's own URLs only.
- Structured data states only facts on the product record (no invented
  ratings, provenance, or availability).
- The supplier scrub (rule 1) and the cost rule (rule 2) apply to every
  metadata field.
- The pipeline order is fixed, so an audit is never skipped because the
  build "looked fine".

The first cycle starts from `docs/audits/2026-09-09-site-audit.md`, whose
12-item fix list is the seed for the first plan; Astra reads it, adds the
research it lacks (keywords, SERP, ICP, competitors), and writes
`docs/seo/2026-09-plan.md`.

### F. Journal (blog) pipeline
Articles are Shopify `Article` objects on blog `journal`. Check
`isPublished`, `publishedAt`, and the storefront page before concluding
anything is "not live" (on 2026-09-09 all nine were live; nothing writes
new ones). Editorial direction from the merchant: pop culture, nightlife
in the top cities, current events and celebrity news, always tied to
watches and jewelry. The proposed build is in
`docs/audits/2026-09-09-site-audit.md` section 3: a weekly Actions job
gathers hooks by web search (Sonnet 5), Opus 5 writes two drafts in the
existing voice with product links and a FAQ block, drafts are saved
**unpublished**, a person publishes. Never publish from a job; never
claim a celebrity owns a piece we sell; never name a supplier.

### G2. Jacob & Co. boutique watches
Sources are the two retailer sites the merchant chose on 2026-09-09:
Bucherer (https://www.bucherer.com/us/en/watches/jacob-co/) and Exquisite
Timepieces (https://www.exquisitetimepieces.com/collections/jacob-co-epic-x),
or a hand upload. The routing is split and fixed, not conditional on what
Firecrawl can render: a Claude Sonnet 5 worker reads the Exquisite
Timepieces `/collections/jacob-co-epic-x/products.json` feed through
Firecrawl and writes reference, collection, case, dial, strap, list price,
and images into the sourcing CSV first; Astra then reads every Bucherer
listing in a browser session (the sandbox cannot reach bucherer.com,
section 7 — an egress restriction on this environment, not a claim that
Bucherer pages require client-side rendering), fills in the Bucherer
columns, and cross-references by reference. The product is created DRAFT
under vendor `Jacob & Co`, tags `jacob-co-boutique` plus `new-unworn` when
unworn, SKU = reference, price = the retailer's list price as scraped
(when both sites list the same reference, the lower of the two), tag
`price-unconfirmed` until the merchant confirms the number, and never
ACTIVE by a job. Title format is "Unworn Jacob & Co {Collection} {Dial}
{Reference}"; the theme prints "Jacob & Co." and never "Jacob & Company"
(`snippets/jacob-co-name.liquid`, tests in `test/theme-pdp-offer.test.ts`).
Product type is `Watch` (singular; the last `Watches` products were
normalized on 2026-10-05). Condition metafield `1000` when unworn. Neither
retailer's name appears anywhere on the store, per rule 1.

### H. Supplier catalog intake (Royal Chain and similar B2B sites)
Merchant rules (2026-09-09): **never import a whole category**; import
only what is trending; **retail = wholesale cost × 3 for Royal Chain
only** (`config/pricing.ts` `SUPPLIER_INTAKE`; every other source has its
own row in section 2a); cost comes from the merchant's trade account.

1. **Scrape what is public.** Sonnet 5 through Firecrawl reads listing
   pages, product pages, and spec tables into `chains.csv` (or the
   equivalent). Royal Chain is Magento; prices need a trade login and the
   site has no best-seller signal, so popularity never comes from the
   supplier.
2. **Rank by trend, not by catalog.** Sonnet 5 runs web search across
   current trend reports (retailer trend pages, fashion press, men's and
   women's chain guides for the current year) and writes a ranked style
   list with a one-line reason and two sources each. Opus 5 turns that
   into a shortlist of specific supplier items: mainstream metal (14K
   yellow), the widths those reports name, no pavé or novelty finishes.
   Twenty to thirty items is a normal first batch. The shortlist goes to
   the merchant before anything is priced.
3. **Get cost without credentials in chat.** The merchant decided on
   2026-09-10 that the **primary** path is an Astra browser session: the
   merchant logs in to their own Royal Chain trade account themselves and
   Astra reads cost per item, per the format in the current
   `docs/handoffs/<issue>-astra-royal-chain-costs.md` handoff. The
   **fallback** is the GitHub Actions "Royal Chain costs" workflow: the
   merchant adds the trade login as GitHub Actions secrets
   (`ROYALCHAIN_USERNAME`, `ROYALCHAIN_PASSWORD`), then runs the workflow
   from the Actions tab: dry run first (logs in, reads one item), then
   full. It writes `out/supplier-costs.csv` (cost, retail, lengths) as an
   artifact. Credentials never appear in a prompt, a transcript, a
   commit, or a screenshot. The login page carries a reCAPTCHA badge; if
   the headless login is refused, the job uploads a screenshot; if the
   Astra browser session is blocked instead, fall back to this workflow.
   Either way, never credentials pasted into chat.
4. **Price and create.** Retail = cost × 3, rounded up to the nearest $5.
   Cost is written to Cost per item. Products are created with
   `create-product` as DRAFT, vendor = the merchant's house brand (not the
   supplier), product type from the store's list (`Necklaces`), lengths
   as variants, supplier item number as SKU, images copied from the
   supplier page, then a human reviews and sets ACTIVE. Supplier names
   never appear on the storefront.
5. **Refresh.** Gold-weight chains reprice with the metal market. A
   monthly rerun of the cost job plus the same × 3 rule keeps them
   current; that job never touches products it did not create.

Current shortlist: `docs/suppliers/royal-chain-shortlist-2026-09.csv`.

### G. Recurring automations
GitHub Actions cron, off the top of the hour, with `workflow_dispatch`
inputs for dry run and limit, a report written to `out/` and uploaded as an
artifact, and a `concurrency` group so two runs never overlap. Secrets come
from repo settings, never from a file.

Current recurring jobs:

- Belgium Dia diamonds and watches sync, hourly from 13:00–03:00 UTC
  (8 AM–10 PM EST; quiet 11 PM–7 AM EST) (`lmny-feeds/src/sync.ts`).
  The colored loose-diamond syncs use the same window at :07 and :37.
- Back Vault estate jewelry sync, Sunday, Tuesday, and Thursday at 00:17 UTC
  (7:17 PM EST, inside that window) (`lmny-feeds/src/backvault/`).
- Store reviews sync, daily 14:23 UTC (`.github/workflows/store-reviews-sync.yml`,
  `lmny-feeds/src/storeReviews.ts`): the store's Google rating, count, and six
  newest reviews with text (any star rating, word for word) into shop metafield
  `lmny.store_reviews`, shown on every product page by
  `snippets/store-reviews.liquid` (merchant decision 2026-12-05). They are store
  reviews: never Product rating structured data.
- Royal Chain cost refresh, monthly (`.github/workflows/royalchain-costs.yml`,
  `lmny-feeds/scripts/royalchain-costs.ts`; recipe H).
- Journal drafting job, weekly, Monday 13:23 UTC
  (`.github/workflows/journal-draft.yml`,
  `lmny-feeds/scripts/journal-draft.ts`). Sonnet 5 gathers ten hooks by web
  search (RSS fallback), weighted to the store's audience (women buying for
  themselves, engagement and bridal, men buying gifts; at most two of the ten
  watch-led); Opus 5 writes two drafts with SEO fields, live product links,
  links to published Journal articles, and a FAQ; the job then adds up to
  three product photos in code (Shopify CDN photo of a product the article
  links to; the model itself may not write `<img>`); drafts are created
  UNPUBLISHED on the journal blog with tag `journal-draft`. It never publishes and never deletes;
  stale drafts are only listed in the report for a person to act on. See
  recipe F and the audit doc section 3.

### I. Product content: images, copy, descriptions for every upload

Every product needs images, a title, a body, SEO fields, tags, a product type,
and metafields before it can be sold anywhere. This recipe says who makes each
piece and what is never invented. It reuses the formulas in
`docs/seo/listing-seo-geo.md` (voice, GEO, video-first gallery),
`lmny-feeds/docs/seo-title-formulas.md`, and
`lmny-feeds/docs/watch-listing-schema.md`,
implemented in `src/backvault/listing.ts` and `src/watchListingBuilder.ts`.

**1. Trigger and scope.** Orchestrator tier (Fable 5.1) sizes the batch.

1. The trigger is any path into the catalog: the hourly Belgium Dia sync, the
   Back Vault sync, a jewelry CSV import (`SHOPIFY_SETUP.md` section 11),
   supplier intake (recipe H), the Jacob & Co. path (recipe G2), or a hand
   upload. Content is finished before ACTIVE, never after.
2. Generated: title, body HTML, SEO title, SEO description, tags, product
   type, image alt text, and images only where step 2 allows them.
3. Never generated: specs (metal, weights, measurements, gemstones, era,
   condition, reference, case size), cost, price, certificate and stock
   numbers, provenance, and real photos of a one-of-one piece. Those come from
   the supplier record or the merchant. A missing spec is left empty so the
   theme hides that cell; it is never inferred.
4. A product with no usable image is written DRAFT with `media-missing` and the
   `ebay` tag stripped, as `src/backvault/product.ts` already does.

**2. Images.** Higgsfield MCP renders, Opus 5 writes the prompts, a person
approves. Astra is not involved.

1. Generation is allowed for house-brand chains (Royal Chain, recipe H),
   Peaceful Diamonds lab-grown jewelry, made-to-order fine jewelry, and
   lifestyle or hero frames that show a style rather than one object. Where the
   supplier provides product photos (Royal Chain, Jacob & Co.), those photos are
   the product images and generation is used only for lifestyle or on-body
   shots; generation replaces nothing the supplier supplied.
2. Generation is forbidden for estate pieces, watches, Jacob & Co., and any
   one-of-one item: real photos only. A generated image never stands in for a
   specific pre-owned piece, because the buyer is buying that object.
3. Renderer is the Higgsfield MCP with the stack in the
   `peaceful-diamonds-higgsfield` skill: `gpt_image_2` at quality high and
   resolution 2k for the product shot (1:1) and editorial still (9:16),
   `kling3_0` pro, 8 seconds, sound off, 9:16 for motion; `soul_2` was tested
   and rejected. Load it and `peaceful-diamonds-content` first; those two are
   the source of truth for Peaceful Diamonds imagery and tone.
4. Reference chain: upload the real product photo through the media upload
   widget, generate the product shot from it, then the editorial still from the
   approved product-shot job id, not the raw upload. Prompts end with "nothing
   added or changed from the reference piece"; product frames carry no hands.
5. Four images are generated or collected: hero, one detail macro, one on-body
   or scale frame, one lifestyle frame. If a product has a video, that video is
   Shopify media and the first gallery item — never HTML inside the
   description. Stills follow the video. For Peaceful Diamonds pieces
   the `peaceful-diamonds-higgsfield` skill's stack and background rules win
   (its product-shot prompt uses a black background); the cream `#FAF6F0` or
   warm white `#FDFAF6` hero applies to Laura Milman house pieces and chains.
   Named
   `{handle}-hero.jpg`, `{handle}-detail-1.jpg`, `{handle}-onbody.jpg`,
   `{handle}-lifestyle.jpg`, lowercase, no supplier name in a file name.
6. Alt text is descriptive and names the brand and the product type, following
   the sync's pattern of the product title with "view 2", "view 3" appended
   for later images. No keyword stuffing, no price, no supplier.
7. Files land in Shopify Files through the sync's staged upload path
   (`stagedUploadsCreate` in `src/shopify.ts`) or as an `images` URL on the
   product payload. Never hotlinked from a supplier site in a description.
8. A person reviews the set, then the product is set ACTIVE.

**3. Copy and messaging.** Opus 5 writes the per-source templates, the
brand-voice pieces, and the image prompts, and spot-checks 5% of drafts; Sonnet
5 drafts descriptions at volume from the facts JSON (step 4), per the routing
table in section 4. Every source reuses the schemas above; only the prefix and
the intent suffix change.

| Source | Product title | SEO title (≤ 60) |
|---|---|---|
| Loose diamonds (feed) | `{carat}ct {shape} {Natural\|Lab-Grown} Diamond — {color} {clarity}, {lab} Certified` | `… \| {lab}` |
| Watches (feed) | `{Pre-Owned\|Unworn} {brand} {model} {reference}` | `{brand} {model} {reference} – {titleWord} Watch` |
| Estate jewelry (Back Vault) | `{brand} {normalized identifying details}`, watches `Pre-Owned {brand} {remainder}` | `… \| Estate Jewelry` or `… \| Pre-Owned Watch` |
| Jacob & Co. (recipe G2) | `Unworn Jacob & Co {Collection} {Dial} {Reference}` | `… – Unworn Watch` |
| Fine jewelry, Royal Chain chains, Peaceful Diamonds | `{prefix}{distinctive design/model} {primary gemstone} {product type} in {metal}` | `… \| Laura Milman` |

1. Per-source prefix rule: the prefix is empty for house fine jewelry and
   chains, `Lab Grown` for Peaceful Diamonds pieces, and the condition word
   (`Pre-Owned` or `Unworn`) for anything owned before or boutique-unworn. An
   unrecognized condition stays unclassified and gets no prefix, as
   `watchListingBuilder.ts` handles it. Never invent a condition word.
2. Body follows `listing.ts`: one prose paragraph, "This {brand} estate
   {noun}{era}{metal}{stones} is offered by Laura Milman New York." plus a
   grade sentence when a grade is known. Specs are never inlined as a table;
   they go to `custom.*` metafields and the theme renders the grid. Escape
   `&`, `<`, `>`. No price in the body.
3. Pre-owned pieces close with a second paragraph, "Authenticated and
   hand-inspected by Laura Milman New York." New and house-made pieces omit it;
   it stays off for feed watches until the merchant confirms it.
4. Tone: no supplier names (rule 1), no cost (rule 2), no hype ("stunning",
   "must-have"), no invented provenance, no celebrity claim, no price language
   in a title. Peaceful Diamonds copy follows `peaceful-diamonds-content`:
   direct, factual, price-forward, never led by a sustainability hook.
5. SEO title at or below 60 characters, truncated at a word boundary with the
   intent suffix reserved. SEO description at or below 160 characters, word
   boundary truncation. Diamonds and estate end with "Authenticated by Laura Milman New York."
   Feed watches end with "Final sale."
6. Tags come from the existing set only (`ebay`, `lab-grown`, `antique-estate`,
   `designer-jewelry`, `backvault-feed`, `lmny-feed`, `jacob-co-boutique`,
   `new-unworn`, brand, product type, era). No new tag without a reason in the
   Issue.
7. Product type comes from the store's list: plural for jewelry (`Rings`,
   `Bracelets`, `Necklaces`, `Earrings`, `Brooches`, `Pendants`, `Cufflinks`,
   `Jewelry`), singular `Watch`, plus the feed types `Natural Diamond` and
   `Lab-Grown Diamond` (`SHOPIFY_SETUP.md` section 11, `PRODUCT_TYPE_MAP` in
   `src/backvault/listing.ts`). The plural convention is the live one; changing
   it is a merchant decision applied store-wide, never per upload. Never blank.
   Product Category maps from
   the table in `SHOPIFY_SETUP.md` section 11. Haiku 4.5 may assign type,
   category, and tags at volume from the fact JSON; a low-confidence row goes
   to a review file, never a guess.
8. Populate the seven `custom.*` metafields where known (`metal_type`,
   `metal_weight`, `diamond_weight`, `measurements`, `gemstones`, `era`,
   `condition`, `SHOPIFY_SETUP.md` section 1) plus `custom.ebay_condition` for
   anything tagged `ebay`.
9. A new source means a new listing builder in `lmny-feeds` with unit tests,
   shaped like `listing.ts` and `watchListingBuilder.ts`, plus a schema note in
   `docs/`. A listing formula is code, never prose in a prompt.

**4. Descriptions at volume.** Sonnet 5 drafts every description from the facts
JSON against the step 3 templates; Opus 5 spot-checks 5% and writes nothing at
volume itself.

1. Each worker gets a per-product JSON of facts (title parts, specs, type,
   condition, tags) built by the orchestrator. Never copy from a photo alone,
   never a live read mid-run.
2. 100 products per worker, one output line per product, appended per item.
3. Every draft passes the Back Vault scrub (`src/backvault/scrub.ts`) so no
   supplier reference survives in title, body, SEO fields, alt text, handle,
   tags, or metafields. A hit fails the row; it is not edited around.
4. Opus 5 reviews a 5% sample against the formulas above before anything is
   applied.
5. Output is a plan CSV with final values precomputed; workers apply it with
   `productSet` or `productUpdate`. Products stay DRAFT until a person
   approves the batch.

**5. Verification.** An independent read, by a different agent than the one
that wrote, per rule 4.

1. Title at or below 70 characters on site, except feed watches, where a longer
   title carrying the reference is correct (`watch-listing-schema.md`).
2. SEO title at or below 60, SEO description at or below 160 and ending
   "Authenticated by Laura Milman New York." where the schema requires it.
3. No empty product type; a Product Category on anything going to a marketplace.
4. Four images is the target (step 2 item 5); the gate is at least three. Fewer
   than three means the `media-missing` tag and DRAFT. Alt on every image.
5. Scrub passes on the live values read back, not on the plan file.
6. Counts in a table, errors by handle, files named. Zero mismatches is the
   only "done" (rule 9).

**6. Handoff.** No step here goes to Astra unless the work is inside an app UI
with no API, such as checking how a listing renders on eBay or the Shop app. A
content worker gets the section 5 job brief template filled with the input JSON
path, the plan CSV path, the formula doc, and the rules in order, including "do
not stop early", "do not ask", and "leave every product DRAFT". Results come
back on the result report template.

---

## 7. Environment facts that cost time when forgotten

- The sandbox cannot reach thebackvault.com, robinsonsjewelers.com, royalchain.com, or lauramilman.com itself. Use Firecrawl, or run the code in GitHub Actions.
- The GitHub integration cannot dispatch workflows. Ask the user to run them from the Actions tab. Committing a change to `lmny-feeds/.backvault-publish-trigger` from the sandbox was blocked by the command classifier on 2026-09-09; the user can edit that file on `main` in the GitHub UI to start a live sync.
- The sandbox's command classifier blocks some multi-step Bash (Python heredocs that rewrite files, long commit commands). Use the Edit and Write tools for file changes and keep git commands short and separate.
- Background agents die silently when an MCP server reconnects mid-run. If a results file stops growing for more than ten minutes, relaunch a fresh agent with "resume from what is on disk" instructions; bulk jobs are idempotent by design so overlap is harmless.
- Shopify's `productsCount` caps at 10,000 and `-product_type:Watch` does not exclude the plural type `Watches`; the store has both spellings of several types.
- `lmny-feeds` has a pre-existing type error in `test/theme-chat-opener.test.ts`. Tests pass; the typecheck is one error away from clean. Do not treat it as your regression.
- `productsCount` caps at 10,000. Loose diamonds alone exceed it.
- Shopify search filters are limited to the documented fields. Unknown fields are silently ignored and return everything.
- Back Vault's new-arrivals collection had 1,177 rows on 2026-09-06, 734 matched top designers. The full catalog is larger; the sync now checks it for availability.
- bucherer.com and exquisitetimepieces.com have not been fetched from this environment yet; expect the same egress block as the other retail sites, so Firecrawl or Astra, never curl.

---

## 8. Shared task tracking and handoff between vendors

GitHub is the shared record of work (merchant decision 2026-09-09).
Claude and OpenAI sessions do not automatically share chats or local files.

### Where information belongs

- `AGENTS.md`: lasting project rules, routing, and safeguards.
- GitHub Issues: current task scope, priority, owner, status, blockers, and
  links to the pull request and committed handoff.
- Pull requests: implementation changes, review, and verification evidence.
- `docs/handoffs/<issue-number>-<task>.md`: durable continuation instructions,
  committed and pushed to this repository. A local `scratchpad/` file or
  chat summary alone is never a handoff.

Create or reuse an Issue for substantive work; search for an existing task
before creating a duplicate. Simple questions and trivial documentation
corrections may use the PR alone. Record status in the Issue as planned,
in progress, blocked, in review, or done. Do not maintain a second live
backlog in this file.

### Ownership and continuation

One assistant/session owns a task at a time. Record the owner, session or
branch identifier, update time in UTC, and files or live product scope
before starting writes. Separate tasks may run concurrently only when
their edits and live write scopes do not overlap. Read the latest Issue
and handoff before claiming work; if another session owns it, coordinate
the transfer before writing. An Issue entry is coordination, not an
automatic lock.

Before stopping, switching vendors, or handing off blocked work:

1. Update and push the handoff with completed steps, checks and outcomes,
   outstanding work, blockers, and the exact next action.
2. Link the Issue, PR, branch, and relevant commit or workflow run.
   Distinguish committed, merged, deployed, and live-verified states.
3. Update the Issue's status and owner. Leave it open when verification
   or required work remains.
4. For unfinished work, link the pushed branch and handoff directly from
   the Issue; do not merge incomplete implementation merely to hand off.
   Completed changes follow rule 11 and land on `main` through a PR.

The receiving assistant reads `AGENTS.md`, the Issue, the linked handoff,
and current branch/PR state, then verifies the relevant current state.
Continue unfinished steps without rerunning verified writes blindly.
Append dated entries to the same handoff to preserve the work history.

### Handoff template

```markdown
# Task: <title>
- Issue:
- Updated (UTC):
- Owner / session:
- Status:
- Goal and acceptance criteria:
- Scope (files / live records):
- Branch / commit / PR:
- Completed steps:
- Verification (checks, outcomes, evidence links, unverified items):
- Deployment / live state:
- Remaining work:
- Blockers / decisions needed:
- Exact next action:
- Supporting artifacts (durable location, access, expiry if applicable):

## Work log
- <UTC timestamp>: <action, result, evidence>
```

Scratchpad files may still be used for execution. Preserve the supporting
source, plan, and verification artifacts needed to resume, and link their
durable locations in the handoff. Check that the receiving environment can
access them. Never commit secrets, customer records, supplier costs, or
other sensitive raw data to this public repository. Keep restricted data
in its approved system; commit only sanitized summaries and references.
If required evidence is inaccessible or expired, record that blocker.

---

## 9. Historical backlog snapshot (2026-09-10)

This is a snapshot, not a second backlog; the Issues are the live list
(section 8). Verify the relevant state before resuming any item below.

Done: Back Vault reprice and cost (recipe B, weekly in the sync); eBay
tagging (525 fine, lab-grown, and hand-imported estate pieces, plus the
732 estate pieces and watches already tagged); sales-channel backfill and
the sync config change (audit doc section 6); the Journal drafting job
built (recipe F, recipe G); six Astra handoffs #91 to #96 committed, with
the Peaceful Diamonds SKU export.

Open: Astra tasks #91 to #96; the Journal job's first dry run, by the
merchant; the Sunday 2026-09-13 Back Vault sync run, to confirm the new
pricing, availability, and channel code; audit fix list items 2 to 12,
which belong to the first SEO plan (recipe E); the lab-grown reprice,
waiting on #94's cost data; Royal Chain product creation, waiting on
#93's cost data.


## Required finished-jewelry intake and activation gate

For new house jewelry, finished lab-grown jewelry, house chains, and settings,
read `docs/seo/finished-jewelry-activation-checklist.md` and
`docs/seo/jewelry-activation-gate.md`. They supersede conflicting copy scores,
old finished lab-grown pricing, and manual activation steps for this scope.
Use `npm run jewelry:gate -- draft` for API creation or the default
`validate:jewelry-csv` preflight before a draft-only CSV import. For activation,
use either `jewelry:gate plan`, documented review, `check`, and `activate`, or
the equivalent authenticated Shopify connector workflow documented in the
gate. The connector path requires a complete paginated snapshot, the same
product-by-product evidence review, validated GraphQL, a fresh pre-write read,
an exact-ID status-only mutation, and an independent readback. Do not activate
with an Admin click or bulk status edit. Each product needs current evidence
and the merchant's authorization for its exact scope; do not fabricate
attestations.
Excluded categories retain their own workflows. Never activate existing
archived products or unrelated drafts. A repo rule does not intercept external
apps: see the enforcement limits in the workflow document.

