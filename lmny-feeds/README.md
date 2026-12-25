# lmny-feeds — Belgium Dia → Shopify sync (+ optional Supabase dual-write)

Shopify is **currently** the live database. The sync fetches the Belgium Dia
feeds (natural diamonds, lab-grown, watches), normalizes and prices them,
then diffs against the Shopify catalog and writes via the Admin GraphQL API.
All sync state lives in `lmny_feed.*` product metafields.

**Migration in progress:** `supabase/schema.sql` defines a `stones` table the
sync dual-writes into when `SUPABASE_URL` + `SUPABASE_SERVICE_KEY` are set.
Do **not** bulk-delete `tag:lmny-feed` diamond products until that table is
populated in a dedicated LMNY project and the storefront filter reads from it.
Today none of the three Supabase projects (Hours / Get Hours / lazrbeam)
holds a stones table — Shopify products are the only live copy.


## Skylab stock checks

### U.S. bridal inventory audit

1. In Skylab, run separate searches for Lab Grown Jewelry and Natural Jewelry.
   Select **Ring** and **Eternity band**, **Stock** and **Memo**, and the U.S.
   locations. The portal currently shows **New York** and **Los Angeles**.
   Use **Select All** and **Export Excel** for each search. Keep the exports
   private.
2. Count finished diamond engagement rings and wedding bands. Review unclear
   styles separately. Omit loose stones, settings, made-to-order items, and
   non-diamond pieces. Count distinct exported supplier records by lot ID
   when present. These records are not a count of individual units.
3. For the live Shopify count, deduplicate by product ID across Finished
   Engagement Rings, Engagement Rings, and Lab-Grown Diamond Engagement Rings,
   and across Wedding Bands and Men's Wedding Bands. Require Active status
   and Online Store visibility. Count the Ring Settings collection separately.
4. Match the supplier records against Shopify by exact lot identifier or
   exact variant SKU. Include drafts and archives when looking for existing
   matches. Group SKUs and similarities in style, metal, shape, or weight
   are review signals. Keep possible overlaps out of the no-match count.
5. Report no-match records by category and availability. Confirm stock,
   grading report, media, and price before preparing Shopify changes.
   For memo items, ask Skylab to confirm availability for the exact lot.

### December 11, 2026 baseline

| Category | Live Shopify products | In-stock Skylab records with no match | On-memo Skylab records with no match |
|---|---:|---:|---:|
| Finished engagement rings | 175 | 47 | 284 |
| Wedding bands | 70 | 43 | 267 |
| **Total** | **245** | **90** | **551** |

The Shopify total excludes 18 live setting-only products. The supplier
comparison matched 51 records to live listings and held 86 possible overlaps
for review. Treat this table as a dated snapshot and refresh both sources
for each new audit.

### Offline shortlist checker

[Download the stock checker](docs/skylab-stock-checker.html) and open it in
Chrome for a quick shortlist of priced, in-stock New York lab-grown pieces.
Use the full audit above for other U.S. locations, memo items, and natural
diamond jewelry. The checker accepts a Skylab export and a Shopify product
CSV that includes drafts and archives, and can filter by grading report.

Keep supplier exports and shortlist CSVs out of Git. Confirm retail estimates
against [`config/pricing.ts`](config/pricing.ts) before creating a draft and
follow the [jewelry intake and activation checklist](../docs/seo/finished-jewelry-activation-checklist.md).


## Alyce bridal catalog checks

Read the public Alyce engagement-ring and eternity-band collections and scan
the public product catalog for explicitly titled bridal pieces outside those
collections. Paginate to completion and confirm a product has an available
variant. Alyce availability indicates that the supplier currently offers the
variant for order. Record physical stock only when the supplier confirms it.

Match by supplier product ID, variant ID, and handle against Shopify products
of every status. When an unmatched supplier record shares an existing design's
product photos, check the existing listing before creating another product.
Report live products, review drafts, reissued design pages, and genuinely new
designs separately. For live products missing a bridal collection, add the
existing product to the appropriate collection and verify membership.

### December 11, 2026 baseline

The supplier's two main bridal collections contained 86 engagement-ring
records and 24 eternity-band records. Five apparently new band records reused
existing designs and photos. One men's round lab-grown diamond wedding band
was a new design. The public product page confirms metal options and permits
orders, but it does not specify the sizes available for that design. Confirm
the exact supported sizes and ordering process before creating or activating
the listing. The 22 existing in-scope Shopify drafts still carry review flags,
including sizing and photos.

| Shopify collection | Existing live products added | Live collection total after change |
|---|---:|---:|
| Engagement Rings | 71 | 122 |
| Wedding Bands | 14 | 36 |
| Men's Wedding Bands | 2 | 50 |

Shopify readback verified all 87 memberships and preserved the previous
memberships. No new products or draft activations were recorded in this run.
Keep supplier media inventories, exports, and other row-level review evidence
out of Git. Use the [jewelry intake checklist](../docs/seo/finished-jewelry-activation-checklist.md)
for any future listing.

Later on December 11, the merchant confirmed US sizes 3–13 at the same
price for the new men's band. The [6 CTW men’s eternity band](https://www.lauramilman.com/products/mens-6-ctw-round-lab-grown-diamond-eternity-band)
went live in Men’s Wedding Bands at $3,937.50 in 14K yellow, white,
and rose gold. The product page captures half-size increments and a
“Not sure” request through the existing ring-size picker. The grading
report is available upon request. The 22 other drafts remain review items.


## Diamond Atelier sync

`scripts/sync-diamond-atelier.ts` lists Diamond Atelier's certified IGI stones,
white and fancy color. The rules are in `src/diamondAtelierStock.ts`.

- Listed: in stock, priced, IGI, one of the ten main shapes, and either no
  similar live stone of ours or a price at most 10% above their median.
  Similar means the same shape, color, clarity and lab, the same half-carat
  band, and carat within 5% (white) or 10% (color). With no similar stone, one
  priced per carat above 1.5 times our near matches is held: same shape and
  lab, carat within 10%, clarity within one grade, and color within one grade
  (white) or the same hue (color).
- Held: memo, hold and transfer stones, GIA, color phrases with a modifier,
  reports another supplier already has live, and stones whose viewer has no
  photo and MP4.
- Ownership: handles `lg-qx-` and `lg-color-qx-`, tag `stone-feed-q`. The other
  syncs never write or archive these (`isSeparatelyOwnedHandle`).

Run **Actions → Diamond Atelier sync**: `dry-run`, then `sample` (five drafts to
review), then `live`. A live run lists 20 stones, verifies them, then continues
in batches of 100, and stops at the first mismatch. A new stone goes live only
once Shopify has its photo. After the first live run, the timer refreshes stock
three times a day; until then it does nothing. Set the repository variable
`DIAMOND_ATELIER_SYNC_LIVE` to `false` to stop it. One run takes about an hour,
because the supplier's API is slow. The log and report are public and never
hold cost.

## Diamond Atelier API client and probe

`src/feeds/diamondatelier.ts` logs in to the Diamond Atelier certified-stone
API (`https://api.diamondatelier.in:6023/api`) and pages through
`/CertifiedInventory/GetCertifiedInventoryData`. The login lives only in the
`DIAMOND_ATELIER_USERNAME` and `DIAMOND_ATELIER_PASSWORD` repository secrets.

Run **Actions → Diamond Atelier probe** (pages `1` first, then `0` for all).
It uploads `diamond-atelier-probe.json`: field names, fill rates, value sets,
sample rows, and page 1's `Table1` summary block, without cost, discount,
seller or memo fields. This repository is public, so its artifacts are too.
`out/diamond-atelier-stones.jsonl` (every stone, all fields) holds supplier
cost: it stays on the runner and must never be uploaded. It never writes to
Shopify.
It runs two certified searches, white and color (fancy-color certified
stones), and reports each separately; the `search` input runs one alone.
Non-certified stock is never read. Keep both files out of Git.

A page holds about 30 stones. The report is saved every 10 pages, and the
probe stops reading after `minutes` (default 80; the job limit is 120), so a
long run still uploads a report. `complete: true` means the end of the stock
was reached; `complete: false` gives the count so far and why it stopped.

## How it works

1. **Fetch** all three feeds (`src/feeds/belgiumdia.ts`), usually via the
   Cloudflare feed-cache Worker (`lmny-feeds/cloudflare-worker/feed-cache.js`).
2. **Normalize + gate** (`src/normalize.ts`): L colour / SI2 clarity floors for
   stones, and only IGI- or GIA-graded stones are listed (hold reason
   `lab_not_igi_gia`; merchant decision 2026-10-15). Watches are held out unless they have **papers**, are not
   aftermarket (Condition field), do not say **naked** or **iced out** in
   Comment, and belong to **Belgium Watch (ROMAN)** or **TLV Watches**
   (`TLV WATCHES LLC`). Vivid Watches, Power Watch LLC, Uncle Manny LLC, and
   every unclassified or future partner book are held out. The developer feed
   often omits Branch, so the sync fetches a live ROMAN stock allowlist and a
   separate TLV stock list before normalizing. If the ROMAN lookup fails or
   returns no stocks, the watch segment is protected and receives no writes
   or archive decisions. If the TLV list fails, ROMAN still imports, TLV rows
   that do not name the partner are held, and existing watch `uploadify_active`
   flags are left in place. Stock-prefix inference is never used.
   Dial-aftermarket notes in Comment still sell (`8114`). Brands outside the
   curated list still import when their stock belongs to ROMAN or TLV and are tagged
   `other-watch-brand`. Other failing rows are *held* (never created).
3. **Price** (`src/markup.ts`, rules in `config/pricing.ts`):
   - naturals and lab: LMNY cost is Belgium Dia **Amount $** (invoice cost,
     confirmed 2026-08-31). Stock 350393: Amount $106,463. Rap ($) is per
     carat and is not the ticket.
   - Belgium Dia naturals: retail = round(Amount × `STONE_TIERS`). Amount ≤ $4,000
     is 1.40× (~29% margin); above $4,000 stays 1.25× (20%). Held under the 20%
     floor.

     | Amount (cost) | Multiplier | Margin |
     |---|---|---|
     | ≤ $4,000 | 1.40× | ~29% |
     | above $4,000 | 1.25× | 20% |

   - SRD naturals (white `lmny-feed` and fancy `colored-natural-feed`): the same
     round-to-the-dollar rule on SRD `Amount`, from `SRD_STONE_TIERS` only.
     Belgium Dia naturals stay on the table above.

     | Amount (cost) | Multiplier | Margin |
     |---|---|---|
     | ≤ $4,000 | 1.55× | ~35% |
     | above $4,000 | 1.40× | ~29% |
   - lab: retail = round(Amount × the graduated effective multiplier), with monotonic price protection. Mapping guards still catch
     a Buy_Price used as a total. The 10% welcome discount remains eligible
     (10% welcome discount applies; effective multiplier varies by cost).

     | Amount (cost) | Multiplier | After 10% welcome |
     |---|---|---|
     | ≤ $200 | 2.5× target | 2.25× target |
     | $200–$500 | 2.25× target | 2.025× target |
     | $500–$1,000 | 2× target | 1.8× target |
     | > $1,000 | 1.75× target | 1.575× target |

     Boundary price floors can raise the effective multiplier to prevent price inversions.
   - watches: supplier cost through `config/pricing.ts` `WATCH_SALE`, applied
     in `src/watchPricing.ts`. **No Hours mid.** Aftermarket, no-papers,
     iced-out, naked-comment, Power Watch, and Uncle Manny are excluded at
     normalize. Missing cost is tagged `pricing-review` and the existing
     Shopify price is left alone.

     Retail is the lowest $100 price that leaves a share of the sale after
     the eBay watch fee and seller-paid shipping. The buyer is not charged
     for shipping: $120 covers postage, signature, and packing, and 1% of
     the sale covers third-party jewelry insurance. The fee is the no-store
     Watches, Parts & Accessories rate (`EBAY_WATCH_FEE`: 15% to $1,000,
     6.5% to $7,500, 3% above, plus $0.40 per order).

     | Selling price | Left after cost, the eBay fee, and shipping |
     |---|---|
     | $10,000 or under | 10% of the selling price |
     | Above $10,000 | 5% of the selling price |

     The price does not step down as cost rises, so it can sit at $10,000
     while that leftover eases from 10% to 5%. Eight feed stock numbers in
     `WATCH_RETAIL_CAP_BY_STOCK` use that retail ceiling when the eBay sale
     still nets at least cost after shipping. A ceiling that would lose
     money is ignored. 114200 (RW3087) and 126234 (T3691) stay on the rule.
   - lab-grown jewelry (Peaceful Diamonds / finished pieces):
     `retail = cost × 2` (rounded to cents), or `round(cost × 2.75)` for engagement-style rings (SKU `RG..SO/HH/3/SDS..`), via `config/pricing.ts` `LAB_GROWN_JEWELRY`.
     Not Belgium Dia API inventory; never use `STONE_TIERS`, `SRD_STONE_TIERS`, or watch tiers.
4. **Diff** by handle + `content_hash` (`src/diff.ts`): create / update /
   archive / skip. Unchanged hashes are skipped entirely. Diamonds and watches
   that leave a successfully fetched feed are archived, never deleted. A
   returning item updates its existing ID and handle after the normal gates.
   A feed that fails to fetch never removes its catalog segment. Retained
   archives are excluded from the removal guard's denominator so they cannot
   dilute the 20% protection against a truncated feed. SRD naturals are guarded
   on their own count and follow the SRD feed, so a failed or protected Belgium
   Dia natural feed does not stop SRD listings from being added or archived.
   Belgium Dia stopped sending the XX partner stones around 2026-12-20. Those
   listings stay up (merchant decision 2026-12-23) and do not count toward the
   20%, until the feed holds any XX stone again (`keepMissingPartnerStones`).
   Archives carry a cause: `left_feed` (the stock ref is gone — sold or
   withdrawn) or `held_in_feed` (still listed, but a gate or a pricing rule
   refused it this run). Held items archive, since an unpriceable item must not
   stay buyable but may recover next run. Products with `left_feed` get a
   collection redirect while unavailable; held items do not get new redirects.
   After archiving, `src/archiveRedirects.ts` rechecks missing redirects for
   retained archives, including failures from earlier runs. It preserves
   existing redirects and creates at most 500 missing paths per run. Missing
   navigation scope or other redirect errors appear in the report and fail
   the run **after** inventory safety work completes; the next run retries.
   Grant the feed app `write_online_store_navigation` (including read access):
   release an app version with the scope in the Dev Dashboard, then approve
   the updated access on the installed store. Confirm it appears in the next
   sync's granted-scopes log before treating automatic redirects as enabled.
5. **Write** (`src/shopify.ts`): `bulkOperationRunMutation(productSet)` with a
   staged JSONL upload for ≥100 changes, direct `productSet` below that.
   Media: every feed photo attaches by URL. `files` is re-sent only when the
   product holds fewer READY images than the feed supplies, so a settled
   product is never made to re-download its gallery. Watch galleries are an
   hourly control loop, not a one-off backfill: after the catalog is read,
   every watch Shopify still shows with fewer than 3 READY photos is filled
   from the DNA viewer (`dna.dnalinks.in/w/{stock}`), where the extra `.jpeg`
   angles actually live. That catches new SKUs, late DNA uploads, and the
   case where the API listed three 404 `{stock}_1.jpg` extras so the feed
   looked full. If DNA is down, numbered `.jpg` extras expand to `.jpeg`
   siblings for that hour. The run report prints a 0/1/2/3+ photo histogram
   so a spike of one-photo PDPs is visible in Actions. Watches whose DNA
   page only has one still stay at one photo until the supplier adds more.
   Watch videos are fetched, type-sniffed and staged-uploaded as real `VIDEO`
   media for every URL the feed supplies (not just the first), capped per run
   (`VIDEO_ATTACH_BUDGET`) because each one is a download plus an upload.
   **Unique inventory + Category:** watches are written as tracked qty `1` at
   the primary location (SKU = stock ref, `inventoryPolicy: DENY`) so
   Marketplace Connect can list them on eBay (`ebay` tag + Timepieces
   collection). Loose diamonds (natural and lab) stay
   `ACTIVE` on the Online Store but are written **tracked qty `0`** with
   `CONTINUE` so Uploadify delists them while the site can still sell.
   Category is still written (Watches `aa-6-11`, loose diamonds Jewelry
   `aa-6`). Hash-matched untracked products are promoted to an update
   (`inventory_untracked`); diamonds that are still tracked qty 1 are
   promoted to qty 0 (`uploadify_qty_zero`). Watches that are tracked but
   still qty 0 are restored to qty 1 (`uploadify_qty_restore`) via
   `inventorySetQuantities` — Shopify rejects setting on-hand on
   `inventoryActivate` once the item is already active at the location.
   Uploadify metafields
   (`uploadify` / `uploadify_product`, including `uploadify_active`) are
   deleted on loose diamonds only so the app cannot keep them listed. A Belgium
   Watch or TLV watch (`w-` handle) with a price, SKU, title, description, and
   qty > 0 is written `uploadify_product.uploadify_active` = true, and
   `uploadify_product.vendor_sku` is set to the same stock number as the
   variant SKU. That is the identifier Uploadify sends as the eBay Custom
   Label. Both metafields are included on the watch `productSet` payload:
   `productSet` deletes metafields it is not given, and the follow-up write
   used to skip a Vendor SKU that still matched the pre-write catalog read,
   so an hourly update removed the Custom Label and Uploadify reported
   `eBay: SKU not found`. TLV watches
   that pass the same papers and condition gates are created or reactivated
   through the normal watch write, priced with the watch sale rule, and
   published to the watch sales channels. They do not get the `ebay` tag.
   Rows that fail those gates stay held and are not flagged. Active lab-grown
   jewelry and gold chains that meet the same listing gates (below) keep the
   flag. Every other Shopify product that still has that metafield — Vivid,
   other partner watches, fine jewelry, estate pieces, imageless watches,
   loose diamonds — has it deleted on the same run. Archive sets qty `0`
   then `ARCHIVED`; diamonds retain their product records. The live
   write needs `write_inventory` and `read_locations` on the Shopify app.

   **Sales channels.** Every product this step writes is published with one
   `publishablePublish` call carrying the whole channel list from
   `config/channels.ts` (merchant decision 2026-09-10), not Online Store
   alone. Watches go to all six — Online Store, Shop, Google & YouTube,
   Facebook & Instagram, Pinterest, Microsoft Channel (added 2026-11-04) —
   because they are high-ticket and searched by name. Loose stones use
   `LOOSE_DIAMOND_CHANNELS`: Online Store, Shop, Google & YouTube,
   Microsoft Channel and TikTok (merchant decision 2026-12-12, so AI
   shopping answers can show them); the sync never adds Meta or Pinterest. The sync only publishes what it
   writes, so each run also publishes up to 5,000 ACTIVE loose diamonds that
   are missing one of those channels (`src/channelCatchUp.ts`): unchanged
   listings and the colored syncs' stones. It re-reads the counts afterwards
   and reports what is still missing. The kind is read from
   the handle prefix (`channelsForHandle` in `src/diff.ts`), so a product
   whose handle did not come back from a bulk write takes the narrower stone
   list. **Only ACTIVE products publish:** a product written as DRAFT —
   including one quarantined mid-run because Shopify rejected its photo URLs
   — is counted as `skippedDraft` in the report and sent to no channel at
   all. Publication ids resolve once, *before* the first write: a configured
   channel that does not resolve is a write error, and if Online Store
   itself does not resolve the run refuses to write rather than creating
   products that 404. Changing the list is a pull request against
   `config/channels.ts` — eBay is not in it, because Marketplace Connect is
   not a publication and selects by the `ebay` tag on its own side.

   **This step only publishes what it writes.** Unlike the Back Vault sync,
   the Belgium Dia path has no publish-only decision: a product that is
   already correct (hash unchanged) is skipped entirely and never
   re-examined for channel coverage, so only `create` and `update`
   decisions ever reach `publishablePublish`. The 173 watches already on
   the store were therefore backfilled onto the four new channels once by
   hand on 2026-09-10; from then on the syncs keep new and changed pieces
   in step. If the channel list in `config/channels.ts` grows again,
   existing watches need another one-off backfill.
6. **Dual-write (optional):** upsert priced stones into Supabase `public.stones`
   when configured — preparation for moving the diamond filter off Shopify
   facets (which hide on collections over 5,000 products).

## Product model

- Handle = idempotency key: `nd-<stockref>` / `lg-<stockref>` / `w-<stockref>`.
- Variant SKU = feed stock ref.
- Unique inventory: tracked qty 1 while publishable for watches. Loose
  diamonds are tracked qty 0 (`CONTINUE`) so Uploadify does not import them.
  Only qualifying Belgium Watch (ROMAN) and TLV watches, active lab-grown
  jewelry, and gold chains in the chains collection get
  `uploadify_product.uploadify_active` = true. Watches, and jewelry with a
  single variant SKU, also get `uploadify_product.vendor_sku` equal to that
  SKU (the eBay Custom Label). Lab-grown jewelry means Peaceful Diamonds and
  finished pieces tagged `lab-grown`; loose diamonds stay out. A piece must
  be ACTIVE, with a title, description, price, a SKU on every variant,
  tracked quantity above zero, and a Shopify category. The sync deletes that
  listing switch, and the Vendor SKU with it, from every other product in
  Shopify. TLV watches are imported into the
  catalog and published on the watch sales channels; they are not tagged for
  eBay. Vivid stays out.
- Shopify Category: Watches `aa-6-11`; loose diamonds Jewelry `aa-6`.
- Product types: `Natural Diamond` / `Lab-Grown Diamond` / `Watch`.
- Vendor: `Laura Milman New York` for stones, the brand for watches.
- Metafields under `lmny_feed` (+ `cost_cents` under the app-reserved `$app`
  namespace so it is never exposed to the theme or Storefront API). Watches
  also write Belgium Dia cost to Shopify **Cost per item** (`inventoryItem.cost`,
  the field next to Price on the product page) and to `lmny_feed.cost_usd`
  (admin-only money metafield). Cost is never written to `custom.*`, the
  storefront, or eBay.
- Stone 360° videos stay embedded from the supplier rather than attached as
  Shopify media — re-hosting ~24k per run isn't affordable. `lmny_feed.video_url`
  is the first (what the diamond PDP's 360° tab reads today);
  `lmny_feed.video_urls` is the full list.
- Storefront filter facets: `custom.diamond_shape` / `carat_weight` / `color` /
  `clarity` / `cut` (PUBLIC_READ) — written for **both** natural and lab.
- No compare-at prices are ever derived from Rap or comp values.
- Four automated collections: Natural Diamonds, Lab-Grown Diamonds,
  Timepieces (all `lmny-feed` watches), and Other Watch Brands (watches whose
  brand is outside the curated `WATCH_BRANDS` list). The
  "Peaceful Diamonds by LMNY" collection is deliberately untouched.

## Running

```sh
npm ci
npm test                 # pure-function tests, no network
npm run sync:dry         # full fetch/normalize/price/diff, ZERO writes
npm run sync             # live
npx tsx scripts/validate-jewelry-csv.ts path/to/products.csv
```

Flags: `--dry-run`, `--limit=N` (truncate each feed for testing).

### Environment

Required Actions secrets:

| Secret | Notes |
|---|---|
| `SHOPIFY_STORE_DOMAIN` | e.g. `laura-milman.myshopify.com` |
| `SHOPIFY_ADMIN_TOKEN` | Admin API token (`shpat_…`). **Or** use the client-credentials pair below |
| `SHOPIFY_CLIENT_ID` + `SHOPIFY_CLIENT_SECRET` | Dev Dashboard app Client ID + Secret; exchanged for a 24h token at runtime |
| `BELGIUMDIA_API_KEY` | Actions secret for the supplier query parameter. Never log the request URL. |

The Shopify app must include `write_products`, `write_publications`,
`write_inventory`, and `read_locations` (or `write_locations`). Live sync
refuses to write if any of those are missing — unique quantity for Uploadify
depends on the inventory/location pair.

Watch retail does not use Hours. `HOURS_API_URL` / `HOURS_API_KEY` are unused by sync.

Optional (dual-write):

| Secret | Notes |
|---|---|
| `SUPABASE_URL` | Dedicated LMNY project URL (not Hours) |
| `SUPABASE_SERVICE_KEY` | Service-role key for `stones` upserts |

### Watch listing schema

Watch titles, descriptions, SEO, tags, and metafields follow
`docs/watch-listing-schema.md`. The pure transform lives in
`src/watchListingBuilder.ts` and is wired through `product.ts` for every
live feed sync. Specs (Dial, Bezel, Metal, MM, …) write to `custom.*`
metafields and render in the theme’s jewelry-style `.product-specs` grid on
the default product template — not as an HTML table in the description.
Condition values that do not map (`SLIDER`, `NEW`, blank, …) keep a neutral
title and are not given `uploadify_active`. `RETAIL READY` and `ULTRA MINT`
are pre-owned grades: the title says Pre-Owned, and eBay condition stays
`3000` even when the watch has box and papers. `1000` is only source
`UNWORN` with both box and papers.

For the ~620 already-live watches still on the old bullet-list HTML:

```sh
pip install requests
export SHOPIFY_TOKEN=shpat_…   # or SHOPIFY_ADMIN_TOKEN
python scripts/lmny_watches_backfill.py --dry-run
python scripts/lmny_watches_backfill.py --limit 5   # then full run
```

The backfill is resumable (`watch_migrate_state.json`), skips titles that
already start with `Pre-Owned ` / `Unworn `, merges tags with existing ones,
and writes unrecognized conditions to `needs_review.csv`.

### Watch pricing backfill

Replaces live Shopify watch prices with cost-tier markup
(`src/watchPricing.ts`). Dry-run prints counts only; `--apply` writes prices
(and tags `pricing-review` / leaves price alone when cost is missing):

```sh
npm run backfill:watch-pricing            # counts only
npm run backfill:watch-pricing -- --apply # after reviewing counts
```

### eBay watch item specifics

Fills `custom.band_material`, `custom.case_size`, `custom.department`,
`custom.handedness`, `custom.model`, `custom.style`, and `custom.type` on every
`product_type:Watch` product so Marketplace Connect can map those keys once
(Mapping → Item specifics → Use [key] from custom).

Constants: `type` is `Wristwatch`, `handedness` is `Right`. Department is
`Women's` / `Men's` / `Unisex` only when the title says so — Rolex feed titles
are left blank rather than guessed as Men's. Band material and case size are
parsed from description HTML when the copy actually states them (steel buckle
is not band material; a satin band is flagged, not turned into Leather).
Existing `custom.model` / `custom.case_size` on feed watches are kept.

```sh
npm run backfill:ebay-watch-specifics            # counts + CSVs, no writes
npm run backfill:ebay-watch-specifics -- --apply # after reviewing out/*.csv
```

The Actions workflow **LMNY eBay watch specifics** is the same path (dry-run
default). Duplicate SKUs (original estate import + `bv-` Back Vault copy of
the same watch) are written to `out/ebay-watch-duplicates.csv` — do not list
both on eBay.

### eBay Pre-Owned vs "New with box and papers"

eBay hides a listing when the title says Pre-Owned but Condition/Features is
the canned value **New with box and papers** (condition 1000: brand new, never
worn). Marketplace Connect was matching "box and papers" copy onto that value.

Live ingest now writes:

- `custom.ebay_condition` = `3000` for a source-confirmed pre-owned watch or
  unknown source state; `1000` only when the source says Unworn and explicitly
  confirms both box and papers; otherwise a source-confirmed Unworn watch uses
  `1500` (New without a complete box-and-papers set). Titles never establish
  condition. Text `Pre-owned` is not a valid ConditionID.
- `custom.features` = `With Box` / `With Papers` (never "New with…")
- Description clause `with its original box and papers` instead of
  `as a full set with box and papers`

Map those two keys once in Marketplace Connect (Condition → `ebay_condition`,
Features → `features`). Schema version 24 refreshes feed watches on the next
hourly sync.

One-shot backfill of every Watch / `ebay`-tagged product (estate + feed):

```sh
npm run backfill:ebay-preowned-features            # counts + CSV, no writes
npm run backfill:ebay-preowned-features -- --apply
```

This repair reads mutable Shopify catalog data, not the supplier API, so it
never upgrades a watch to `1000` or `1500`, even when `custom.condition` says
Unworn. It fails closed to `3000`; the hourly API sync restores legitimate new
conditions from authoritative source state and accessory fields.

The Actions workflow **LMNY eBay pre-owned features** is the same path.
Pull-request runs are always dry-run. A live repair runs only from a manual
workflow dispatch where **Dry run (no writes to Shopify)** is explicitly
turned off.

For a source-backed condition-only correction, use **LMNY source-backed watch
condition repair**. It joins active Watch products to the Belgium Dia watch
API by exact variant SKU or deterministic watch handle, then intersects those
matches with the live ROMAN allowlist. It never uses title, price, or mutable
Shopify condition copy as source evidence. Duplicate or ambiguous identifiers,
an empty API response, or an empty allowlist stop the run before writes.

The dry run saves `out/source-watch-condition-plan.json` with exact SKU,
product ID, and before/after values plus its SHA-256. Apply requires the reviewed
dry-run workflow run ID and that exact hash, downloads that run's artifact, and
rejects plans older than 24 hours. It fresh-reads status, SKU, handle, and both
before-values and aborts all writes on drift. Only then can it write
`custom.ebay_condition` and `mm-google-shopping.condition`; a second fresh read
verifies both fields. Pull-request runs always remain dry-run.

### Lab pricing backfill

After unpublishing Lab-Grown Diamond `lmny-feed` products:

```sh
npm run confirm:lab-unpublished   # must exit 0
npm run backfill:lab-pricing      # SYNC_FEEDS=lab; resumable via content_hash
```

Spot-check `out/report.md` lab bands before republishing.

Set `BELGIUMDIA_API_URL` to the cache Worker origin only. The Worker and
direct fallback both fetch natural diamonds from
`https://api.belgiumdia.com/api/v1/inventory/diamond` with `type=natural` and
numbered pages. For declared natural totals, both paths verify the distinct
stock count, accept identical repeats once, keep the fuller copy when two differ only in
media, and set a stone aside when its copies conflict in any other field: its
listing stays as it is and the rest of the feed syncs. More than 10 such stones
reject the whole feed.
Lab and watch feeds retain their developer-api endpoints on
`https://belgiumdia.com`. The Worker mirrors the v1 natural route with
a separate snapshot key and still accepts the old client path during rollout.
Optional client path overrides are `BELGIUMDIA_NATURAL_PATH` /
`BELGIUMDIA_LAB_PATH` / `BELGIUMDIA_WATCH_PATH` for the endpoint paths.

## The Back Vault sync (`src/backvault/`)

A second, independent pipeline scraped from thebackvault.com's public
Shopify `products.json` feed — no API key required.

```sh
npm run sync:backvault:dry   # fetch + normalize + diff, zero writes
npm run sync:backvault       # live (needs Shopify env vars)
```

**What it does:**

1. **Fetch** the `/collections/new-arrivals/products.json` feed
   (`src/backvault/feed.ts`), paginated at 250 rows/page.
2. **Normalize + gate** (`src/backvault/normalize.ts`): keep only items
   whose `vendor` fuzzy-matches one of the 40 curated top-designer brands
   (`src/backvault/designers.ts`), and whose variants have at least one
   available. Out-of-stock and non-designer items are silently dropped.
3. **Scrub** (`src/backvault/scrub.ts`): remove every trace of
   "The Back Vault" / "Back Vault" / "back-vault" / "thebackvault" from
   title, description, tags, SEO, and alt text per SHOPIFY_SETUP.md §3.
   A hard `assertScrubbed()` gate inside the product builder throws rather
   than publishing a surviving reference to the live store.
4. **Extract specs** (`src/backvault/specs.ts`): prefer the labeled
   `<strong>Metal Type:</strong>` block on the supplier PDP, then regex
   for metal type/weight, diamond weight, measurements, era, condition,
   gemstones — written to `custom.*` metafields (the same keys the
   estate-jewelry PDP reads from §1 of SHOPIFY_SETUP.md).
5. **Rewrite listing copy** (`src/backvault/listing.ts`) to the same
   estate / watch SEO schema already used on the store:
   - Title: `Pre-Owned {Brand} {normalized remainder}` for jewelry and watches
     (merchant decision 2026-11-05; the next run rewrites existing `bv-` titles,
     handles stay the same)
   - Body: `This {Brand} estate {type}… is offered by Laura Milman New York.`
     plus `Authenticated and hand-inspected by Laura Milman New York, and independently authenticated by a third party.`
     Specs stay in metafields, not an HTML table.
   - SEO title ≤ 60 chars, truncated at a word: jewelry
     `Pre-Owned {Brand} … | Estate Jewelry`, watches `{Brand} … | Pre-Owned Watch`
   - SEO description ≤ 160 chars, always ending
     `Authenticated by Laura Milman New York.`
6. **Price** (`src/backvault/pricing.ts`, rule in `config/pricing.ts`
   `BACKVAULT`): retail is **the supplier's listed price**, so the store
   matches the supplier's own website, and the cost is that price **less one
   third** (merchant decision 2026-11-11). The cost is written to Shopify
   **Cost per item** (`inventoryItem.cost`) so margin shows next to Price in
   Admin. Changing the rule is a pull request against `config/pricing.ts`;
   the next run reprices every listed piece because price and cost are in
   the content hash.

   **Supplier videos** (`src/backvault/video.ts`, merchant decisions
   2026-11-11): after the writes, each run looks up up to 150 live pieces on
   the supplier's `/products/<handle>.js` (products.json carries no video),
   1.5 s apart, stopping for the run on HTTP 429. A found video is **not
   copied**: the plan caps stored videos and 3D models at 250, and the first
   live run hit that cap. The piece keeps the supplier's renditions (HLS,
   1080p and 720p MP4 on cdn.shopify.com) and poster in
   `backvault_feed.video` (json), plus `video_source` (the MP4 URL, or
   `none`) and `video_checked_at`, carried through every productSet. The
   theme plays it first in the gallery when the product has no video of its
   own, gives phones the 720p file, and hides the slide if the file is gone;
   `snippets/structured-data-product.liquid` describes it to Google as a
   VideoObject. A `none` is rechecked after 30 days. A dry run looks up but
   never writes.

   The comparison with Robinson's Jewelers described below is **switched
   off** (`BACKVAULT.competitor.enabled = false`): the sync does not read
   their catalogue and ignores anything remembered from it. With it on, a
   piece whose supplier stock number is found in their public catalog
   (`src/backvault/competitor.ts`; exact stock-number match only, ambiguous
   numbers dropped) prices at the midpoint between the listed price and
   theirs, floored at the flat rule.

   **The retailer's pagination cap.** Its public `/products.json` serves at
   most **100 pages of 250** — roughly **25,000 products**. Observed
   2026-09-11: page 101 answered HTTP 400 after 100 full pages. That 400 is
   the end of available pagination, not a fault, so the walk stops there and
   returns what it read as a **partial** index
   (`{ rows, complete, pagesRead, stoppedReason }`), instead of discarding
   25,000 rows. If the retailer's catalogue is ever larger than that, the rest
   of it **cannot be read through this endpoint at all**; closing that gap
   would need a different source (cursor pagination, a sitemap walk, or a feed
   the retailer publishes) and **nothing here attempts one**. A 4xx on page 1
   is still a hard failure — that means the feed is wrong or gone.

   A 4xx is only read as the cap when **both** guards agree: at least 90 pages
   are already in hand, and a re-read of page 1 still serves a full page. A
   feed that moved and starts 404ing at page 2 therefore still fails loudly
   instead of passing itself off as the cap.

   **If the competitor fetch is partial** — the pagination cap above, or the
   fetch deadline below — the rows that did come back are **indexed and used**,
   so a piece found in them gets its midpoint price as normal. A piece that is
   *not* found may still have a match on a page that was never read, so it is
   priced from what the store already remembers about it (below) rather than
   dropped straight to the flat markup. A partial read is a **warning**, never
   an error, and the report and Done line say how many rows over how many pages
   were read, why the walk stopped, how many pieces were priced from a match,
   how many from a remembered comparison, and how many fell back to flat. One
   further consequence: on a partial read the **ambiguous stock-number guard is
   weaker**, because a second row carrying the same reference at a different
   price may sit on a page that was never fetched, so a reference that would
   have been dropped as ambiguous can survive as a match.

   **If the competitor fetch fails outright** — each page is retried up to 4
   times on 429/5xx honouring a strict `Retry-After`, pages are paced 250 ms
   apart, and the whole walk is bounded by a 10-minute wall clock so a
   throttled retailer can never run the job for hours (the 2026-09-11 run read
   100 full pages of 250 and was still cut off by the cap, so the catalogue is
   larger than that; the job itself is capped at 60 minutes). Running out of
   clock part-way through is a partial result, as above; a failure on page 1, a
   network failure that never read a page, or a malformed response is a real
   failure. The run then keeps going, records a **warning** rather than an
   error so a throttled competitor never fails the job, and prices every piece
   from the remembered comparison below or flat. The piece itself is always
   written in full either way (images, cost, tags, status, sales channels): a
   piece is never held out of an update for a pricing reason. The competitor
   state is on the Done line — `competitor=complete(...)`,
   `competitor=PARTIAL(...)` or `competitor=failed`.

   **The remembered comparison.** Every run that matches a piece writes the
   competitor's price and the date it was read to that product, as
   `backvault_feed.competitor_price` (`number_decimal`) and
   `backvault_feed.competitor_price_at` (`date_time`). On a run whose index is
   **not complete**, an unmatched piece is then priced by what is remembered:

   - a comparison **no older than 90 days**, whose midpoint beats the flat
     floor: it becomes this run's competitor price and the ordinary midpoint
     rule runs against the **current** cost, so the ticket follows the supplier
     down or up and keeps the midpoint premium;
   - **nothing remembered**, a comparison **older than 90 days**, one with **no
     readable date** (never usable rather than expired — with no date there is
     nothing to age), or one whose **midpoint loses to the floor**: flat,
     cost + $500 — exactly what the rule says for a piece that is not on the
     competitor. Nothing is protected, nothing is frozen. The four are counted
     apart in the report, because a piece written at the flat price was not
     "priced from a remembered comparison" whatever is stored on it.

   A comparison is **never cleared** from the product: only a real match writes
   a new one, so an expired or stale value can sit in
   `backvault_feed.competitor_price` indefinitely. It cannot affect pricing —
   past 90 days it is ignored, and an unmatched piece prices flat — but anyone
   reading that metafield in Admin should treat it as a record of the last
   match, not as today's competitor price. `competitor_price_at` says when.

   A complete index always wins over memory: with the whole catalogue read, an
   unmatched piece is genuinely unmatched and prices flat. A fresh match wins
   too, and refreshes both the value and the date. Because the content hash
   already carries the competitor price, a piece priced from memory has a
   stable hash and is not rewritten week after week; a piece that matched but
   is otherwise unchanged is rewritten once every 30 days purely to keep its
   remembered comparison from ageing out. Counts and handles for both are on
   the Done line (`competitor_matched`, `priced_from_memory`, `flat_fallback`)
   and in the report.

7. **Availability check** (`src/backvault/availability.ts`): new-arrivals
   decides what gets *created*, but a piece already on the store stays
   listed for as long as the supplier's full `/products.json` still shows
   it in stock, even after it rolls off new-arrivals. A piece missing from
   both feeds (sold / withdrawn) or out of stock archives. If the
   full-catalog fetch fails, the run archives by new-arrivals alone and
   says so in the report.

   **Merchant listings** (`src/backvault/merchantListings.ts`, merchant
   decision 2026-11-04). Some pieces were listed by hand before this sync
   existed: handle = the supplier's own handle (no `bv-`), tagged
   `Pre-Owned`, merchant-written title and price. For every ACTIVE one:
   the sync never creates or keeps a `bv-` copy (an existing copy archives
   with reason `merchant_listing` and redirects to the merchant's listing),
   and it never writes the listing's title, description, price or SEO.
   When the supplier's full catalog shows the piece sold, or no longer lists
   a handle that ends in a stock number (`-rr…`, `-j…`, `-a…`), the
   listing moves to DRAFT, never ARCHIVED, and the report names it. No
   draft happens when the full-catalog read failed or returned fewer than
   500 rows, or when more than 20 listings would draft in one run (the
   report lists them for review instead). The sync never activates a
   merchant listing.
8. **Diff** (`src/backvault/diff.ts`): create / update / publish / archive / skip
   against a tag-scoped catalog read (`tag:'backvault-feed'`). Handle
   prefix `bv-`. Archived products get a redirect to `/collections/all`.
   ACTIVE products that exist but are missing any configured sales channel
   get a `publish` decision (no rewrite) so a re-run can put them live.
9. **Write** via the same `ShopifyClient.productSet()` the Belgium Dia
   sync uses, then `publishablePublish` to every sales channel.
   `productSet` alone leaves products in Admin but 404ing on the storefront.

   **Sales channels.** Estate pieces are published to the full list in
   `config/channels.ts` — Online Store, Shop, Google & YouTube, Facebook &
   Instagram, Pinterest (merchant decision 2026-09-10; before it, the 732
   estate pieces were on the Online Store alone and invisible on Google
   Shopping, Meta, and Pinterest, per `docs/audits/2026-09-09-site-audit.md`
   §6). One `publications` query runs before the catalog read and yields
   both the ids to publish to and **the store's installed publication
   list**; each piece is then published to all of them in one
   `publishablePublish` call. The installed list has to come from the shop,
   not from the product: `resourcePublications` returns a row only for a
   channel the product is already on, so a channel it has never been
   published to is indistinguishable from an uninstalled one. With that
   list, the catalog read records which configured channels a piece is
   missing (`missingChannels`), and a piece that is live on the storefront
   but off Pinterest gets a `publish` decision on the next run without being
   rewritten. Only ACTIVE pieces publish — a DRAFT (no photos yet) is
   counted as `skippedDraft`. A configured channel that does not resolve is
   a run error rather than a warning, and a live run whose Online Store
   publication does not resolve refuses to write; a dry run keeps going,
   assumes every configured channel is installed, and reports its channels
   as `unresolved (dry run)`. The Done line says how many pieces were
   published and to how many channels. Changing the list is a pull request
   against `config/channels.ts`; eBay is not in it (Marketplace Connect is
   an app, not a publication, and selects by the `ebay` tag).

**Vendor / collection mapping:** every item's Shopify Vendor is set to the
canonical designer name from `designers.ts`. Shopify's automated
collections (SHOPIFY_SETUP.md §2) then sort them automatically by Vendor
condition — no manual collection assignment needed.

### Environment

Inherits the same Shopify secrets as the Belgium Dia sync
(`SHOPIFY_STORE_DOMAIN` + `SHOPIFY_ADMIN_TOKEN` or client-credentials
pair). Additional optional variables:

| Variable | Default | Notes |
|---|---|---|
| `BACKVAULT_BASE_URL` | `https://thebackvault.com` | Override for testing against a mirror/fixture server |
| `BACKVAULT_COLLECTION_HANDLE` | `new-arrivals` | Collection slug to scrape |

### Schedule

`.github/workflows/backvault-feed-sync.yml` — Sunday, Tuesday, and Thursday at 00:17 UTC.
Always live on the schedule (user chose no dry-run gate). Use
`workflow_dispatch` with `dry_run=true` to inspect a run without writes.

---

## Vendor catalog sync (`src/vendors/`)

Weekly (Monday 13:41 UTC, `.github/workflows/vendor-catalog-sync.yml`) for
pieces imported from Alyce Jewels, Eric Originals and Namdar Diamonds. Each
vendor runs Shopify, so the sync reads its public `/products.json` (no key)
and matches our products by the vendor's import tag (`alyce-import`,
`eric-originals-import`, `namdar-import`), plus five legacy Eric Originals
SKUs imported before the tag existed. Within a product, a variant matches by
`source-product-<id>` tag and SKU (`ALYCE-<vendor variant id>`, or the
vendor's own SKU).

- Prices follow the vendor, up or down (`VENDOR_CATALOG_SYNC` in
  `config/pricing.ts`). Cost per item is not written.
- A piece the vendor no longer lists, or has no available variant for, moves
  to DRAFT and gets `vendor-sync-withdrawn`. Drafts are never reactivated;
  the report lists withdrawn pieces that are available again.
- Guards: a vendor price of 0 is never written (Namdar lists most stones as
  "contact for pricing"); a move over 50% is held and listed; a vendor whose
  drafts would exceed 20% of its active items (minimum 3) gets none that run;
  a vendor whose catalog cannot be read completely is skipped with no writes.
- Every write is read back. The run fails (red) on a skipped vendor, a write
  error, or a tripped brake.
- New imports from these vendors must carry the vendor's import tag (and, for
  multi-variant pieces, SKU `ALYCE-<variant id>` or the vendor's SKU), or the
  sync will not see them.

`npm run sync:vendors:dry` prints the plan; the report is
`out/vendor-sync-report.md`.

## Journal drafting job

`scripts/journal-draft.ts` (`.github/workflows/journal-draft.yml`, Monday
13:23 UTC = 09:23 New York) writes the Journal's queue and never publishes it.
Each run gathers the week's hooks — red carpet and premiere jewelry, watch
sightings on athletes and musicians, auction results, brand launches, and
nightlife openings in New York, Miami, Los Angeles, and Las Vegas — with Claude
Sonnet 5 and the Anthropic `web_search` server tool (available to the SDK from
Actions; if the key cannot use it, if the turn keeps pausing, or if the answer
comes back unparseable, the run falls back to the public RSS feeds in
`FALLBACK_HOOK_FEEDS`, fetched with plain `fetch`, and says so in the report),
shortlists ten into `out/journal-hooks.md`, reads the estate, watch, fine, and
lab-grown products that are both ACTIVE and published to the online store plus
every published collection, so a draft can only link to handles a reader can
actually open, and has Claude Opus 5 write two drafts of 900–1,400 words in the
Journal voice with an SEO title and description, at least three store links, a
three-question FAQ, tags from the existing Journal set, and a featured product
whose photo becomes the article image. Every draft is then checked in code, not
just in the prompt — a celebrity ownership claim (checked both within a sentence
and across the enclosing paragraph), a supplier name (the
`src/backvault/scrub.ts` scrub, which also guards the featured image's alt
text), a price in any currency or spelled out, markup outside the tag and
attribute allow-list, an external or unknown handle, an over-length SEO field,
or an invented tag fails the draft, which is regenerated once and then rejected
— and only a clean draft is created through `articleCreate` with
`isPublished: false`, author "Laura Milman New York", and the `journal-draft`
tag. **The job never publishes and never deletes; a person does both from
Shopify admin.** Housekeeping is report-only: unpublished articles on the
`journal` blog that carry `journal-draft` and are older than 21 days are listed
in `out/journal-report.md` under "Stale drafts for the merchant to delete" with
their created date and an admin link, and nothing is removed. Run it with
`npx tsx scripts/journal-draft.ts [--dry-run] [--count=2]` (a dry run does
everything except `articleCreate`, and writes the drafts to
`out/journal-draft-N.md`), or from the Actions tab with `dry_run` and `count`;
`out/journal-report.md` and the hooks and drafts are uploaded as the run
artifact. Needs `ANTHROPIC_API_KEY` alongside the usual Shopify secrets.

---

## CI / schedule (Belgium Dia)

`.github/workflows/lmny-feed-sync.yml`:

- **pull_request** touching `lmny-feeds/` → always dry-run (the PR's CI signal
  *is* the dry-run report).
- **workflow_dispatch** → `dry_run` input, default `true`; untick for live.
- **schedule** (hourly at :17, daytime only: `17 13-23,0-3 * * *`,
  13:00–03:00 UTC / 8 AM–10 PM EST) → live when `LMNY_SYNC_LIVE=true`.
- **LGD white lab stones** → add `lgd-lab` to `SYNC_FEEDS` (needs the
  `LGD_API_KEY` secret). Same lab tiers; handle `lg-lu-`, SKU `LU-<stock>`,
  admin-only supplier `LGD`; only Available rows. A stone both suppliers offer
  (same IGI report) is listed once, from the cheaper one (`src/certDedup.ts`).
  LGD stones are their own segment: a failed LGD fetch archives none of them.
- **SRD natural diamonds** → add `srd` to `SYNC_FEEDS` (needs the
  `SRD_API_TOKEN` secret). `SRD_STONE_TIERS` on SRD `Amount`: 1.55× through
  $4,000 and 1.40× above. Belgium Dia naturals stay on `STONE_TIERS`.
  GIA and IGI only, white and fancy. Handle `nd-sx-`, SKU `SX-<StockNo>`,
  admin-only supplier `SRD`. White stones use `lmny-feed`. Fancy stones use
  `colored-natural-feed` and the Colored Natural Diamonds collection. The
  stone's city is not stored. A GIA/IGI report already listed by another
  natural supplier is listed once, from the cheaper retail price. A failed SRD fetch
  archives none of them. The fetch is a direct https POST, not the Belgium
  Dia cache Worker.
- **Supplier label** → every product the sync writes gets the admin-only
  `$app.supplier` field (`Belgium Dia`), pinned on the Admin product page and
  never on the storefront. Existing products are filled in 2,500 per run
  (`src/supplierBackfill.ts`) rather than rewritten.
- **Cloudflare timer** → the feed-cache Worker's `17 13-23,0-3 * * *` cron
  (`cloudflare-worker/sync-dispatch.js`) starts a `workflow_dispatch` with
  the strings `scheduled=true` and `dry_run=true` (the REST API rejects JSON
  booleans and has rejected an omitted boolean before creating a run).
  `scheduled=true` follows the same `LMNY_SYNC_LIVE` rule and ignores
  `dry_run`. GitHub's schedule dropped about 7 in 8 hourly runs in November
  2026 (40 runs in 13 days); the GitHub schedule stays as a backup on the
  same daytime hours. Needs the Worker secret `GITHUB_DISPATCH_TOKEN`
  (fine-grained, this repo only, Actions: read and write); without it the
  cron logs a skip. The KV refresh uses the same daytime window:
  `7,27,47 13-23,0-3 * * *` (:07 natural, :27 lab, :47 watch).

Every run writes `out/report.json` (audit trail artifact) and renders
`out/report.md` into the Actions run summary.

## Known gaps (deliberate)

### The Back Vault sync

- Spec extraction (`src/backvault/specs.ts`) prefers labeled PDP fields and
  falls back to regex. False-negative (missed spec) is the failure mode —
  not a wrong spec. Unsigned / `vendor: The Back Vault` rows stay out of
  the sync on purpose (not a curated top designer).
- Archived products redirect to `/collections/all` rather than a
  per-designer collection because the vendor is not stored on `CatalogEntry`
  at archive time. A future pass could enrich the catalog query to include
  the vendor tag and redirect to `/collections/<designer-handle>` instead.
- The `backvault_feed` metafield namespace (`src/backvault/product.ts`) is
  not yet defined in SHOPIFY_SETUP.md §1 — add those three definitions
  (source_handle, content_hash, synced_at) the first time the sync runs or
  they will be auto-created by Shopify with no storefront access setting.

### Belgium Dia / watch / stone

- Watch body trust line (`CONFIG.trustLine` / `TRUST_LINE`) stays off until
  confirmed for feed inventory. Watch SEO descriptions end with
  `Exchanges only within 7 days of delivery.`
- Watch `OG Tag` is not on the Belgium Dia developer API — omitted from
  listings until another source exists. Dial / Bezel / Bracelet / Metal / MM /
  Links come from the feed and refresh on schema-version bumps.
- Stone `.mp4` / 360° viewers are still embedded from the supplier rather than
  attached as Shopify media (see above). Watch videos *are* attached.
- The diamond PDP renders one 360° tab from `lmny_feed.video_url`; the extra
  entries in `video_urls` are written but not yet shown.
- Existing redirects are preserved, including merchant overrides. Shopify
  redirects apply to unavailable paths; a restored published product serves
  its own URL again. Historical products already deleted cannot have their
  original IDs recovered; repair their missing URLs separately.
- App Proxy / theme filter that reads `stones` instead of `collection.filters`
  is not shipped yet — schema + dual-write land first.
- Checkout for non-product stones (inquiry / draft order / JIT product) is an
  open decision; PD originally used select-for-ring + add-to-cart against a
  live API, not Shopify products.
- Lab markup tiers and the watch brand list in `config/pricing.ts` are
  reconstructions pending review.

Finished-jewelry uploads and activation must use [the shared gate](../docs/seo/jewelry-activation-gate.md). Settings keep their separate ×3 rule.
