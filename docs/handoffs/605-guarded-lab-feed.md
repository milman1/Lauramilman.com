# New loose lab-grown feed: read-only preflight

- Issue: #605; branch: `dot/605-guarded-lab-feed`.
- Merchant decision: approved USD wholesale total per stone and the existing loose lab-grown tiers. Treat the new source's Available and Memo as eligible; Hold and unknown statuses are not eligible. No other supplier rule changes.
- This branch does not write to Shopify, alter the existing sync, enqueue listings, or publish anything. It only adds the intake parser, pricing route, and preflight.
- Private configuration: `STOCK_V7_API_URL` (exact HTTPS stock-search endpoint, without a query), `STOCK_V7_API_TOKEN`, and `STOCK_V7_MEDIA_HOSTS` (comma-separated approved hosts). Keep supplier identity, endpoint, token, raw rows and wholesale costs out of Git and shared artifacts.
- From `lmny-feeds`: `node --import tsx scripts/plan-stock-v7.ts <catalog-reports.json> <paid-and-reserved-reports.json> [private-supplier-response.json]`. Inputs are arrays of `{lab, certNumber}` from fresh authorized snapshots. The optional final argument replays an authorized saved snapshot; omit for a fresh vendor fetch. The CLI prints aggregate counts only. No full catalog or paid/reserved input is inferred from a subset.
- Next: obtain a complete authenticated Shopify report export spanning active, archived and draft white and fancy lab stones. Resolve paid/reserved reports independently (including pending allocations tracked off Shopify before activation). Compare it to fresh supplier stock, validate exact report specs and each candidate photo. Map white and fancy to their existing collection/search paths, attach a READY image to drafts, and verify small Online Store-only publication.
- Required before making the feed recurring: no general channel catch-up publication for the pilot; no cross-source swaps or archival based on a disabled, malformed, truncated, stale, or failed source snapshot; only the new source can certify its inventory health. Verify the exact source's availability lifecycle and safeguard allocation/duplicate purchases before enabling automatic checkout.

## Pilot deployment (off by default)

The existing LMNY feed workflow has a pilot-only mode, using the same app so private supplier attribution stays readable to the existing sync. Configure the supplier and allowlist only as Actions secrets, never in issues, PRs, logs, or commit contents. The pilot can only use the 1–16 exact `VA7-<stock>=IGI:<report>` / `GIA:<report>` pairs approved in the private sample. Provision `STOCK_V7_API_URL`, `STOCK_V7_API_TOKEN`, `STOCK_V7_PILOT_ALLOWLIST`, `STOCK_V7_MEDIA_HOSTS`, `STOCK_V7_SUPPLIER_LABEL`, and `STOCK_V7_PROTECTED_REPORTS` (private paid/allocated reports not reliably represented by the app's order window). Use the current Shopify app with product, publication, inventory, and order/draft-order permissions; it also needs the existing Supabase service config.

1. Enable `STOCK_V7_PILOT_ENABLED` but leave `STOCK_V7_PILOT_LIVE` off. Dispatch **stock_v7_only** with **dry_run** true and verify exact counts against the approved sample.
2. After verifying the read-only run and allocations, enable `STOCK_V7_PILOT_LIVE` and dispatch with **stock_v7_only** true and **dry_run** false on main. Leave **stock_v7_activate** unchecked. The first run creates drafts only, with one tracked unit each and no selling through at zero.
3. Verify READY media on the drafts, then a separate live run with **stock_v7_activate** checked may activate only the same eligible report/SKU pairs. A fresh supplier read precedes writes; white search gets Shopify CDN images through the existing Supabase table and fancy uses the existing Shopify collection. Verify public product pages, white search and fancy collection, Online Store-only publication, sold/held withdrawal, and the next scheduled run. Never refill a sold pilot SKU or reactivate an archived pilot record automatically.

Scheduled runs can maintain or withdraw existing pilot products, never draft or activate. Pilot maintenance still runs after an unrelated supplier failure if installation and the applicable tests succeeded. A missing allowlist fails an enabled pilot rather than silently skipping it.

## 2026-12-15: merchant-approved full-source scope (pilot skipped)

The merchant no longer wants the fixed sample or private stock-pair allowlist.
The full-source mode uses the same parser, pricing, exact identity checks,
private supplier ownership, Shopify product builders, and search integration
as the guarded intake. It excludes missing/invalid reports, duplicates,
unavailable or held stones, unpaid/allocated conflicts as defined above,
and unverified images. It does not change the established supplier feeds
or channel catch-up. Full mode and all live writes are off by default.

- Independently verify the previously reported order/draft-order permissions
  on the actual feed app and complete the bulk allocation reads.
- Configure reviewed media hosts and protected reports via the existing
  private secrets; for full mode only, the exact value `NONE` represents an
  explicit merchant confirmation that there are no additional protected
  reports outside the app's order window. Never silently assume this.
- After review and successful CI, merge. Enable `STOCK_V7_FULL_ENABLED=true`
  on main only; keep `STOCK_V7_FULL_LIVE` off and the pilot flags off.
  Manual stock-only dry run checks every eligible image and reports counts.
- After a verified dry run, enable full live and dispatch stock-only live
  draft creation, then separately activate verified drafts. Larger batches
  remain draft-first, never require hand-selection or substitute stones.
  Full mode adds variant-only price/cost updates with fresh order, inventory
  and publication verification; it never resets quantities. Scheduled runs
  maintain/withdraw until the initial storefront publication is verified.
  Only then set `STOCK_V7_FULL_RECURRING=true` to allow new scheduled drafts
  and later-snapshot activation of verified drafts. Pilot scheduled behavior
  remains maintain/withdraw only.
- Deployment status: code review/CI pending; no new Shopify write, no new
  publication, no main or production flag changes in this branch.

## 2026-12-25: Point of Sale and the one-time restore

- Shopify added its Point of Sale channel to every product around 07:10 UTC.
  The sync required the Online Store and no other channel, so its 13:17 UTC run
  archived all 3,633 active stones. They were in stock and correctly priced.
- Point of Sale is now allowed beside the Online Store. Any other channel is
  still a mismatch, archived at the end of the run, and only when at most 25
  stones have it. More than that stops the run with an error and archives none.
- Merchant approval 2026-12-25: restore those stones. `STOCK_V7_RESTORE` names
  them by their last-changed time, expires 2026-12-29, and handles up to 1,200
  per run. Each must pass the checks for a new activation: current supplier
  stock, same report, quantity 1, no order or duplicate, a readable photo, and
  the current price. Stones archived at any other time stay archived.
