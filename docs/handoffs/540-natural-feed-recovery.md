# Natural diamond inventory recovery

[Issue #540](https://github.com/milman1/Lauramilman.com/issues/540) tracks the remaining supplier feed incident. Codex verified the `main` changes and investigated the Cloudflare schedule on December 5, 2026 UTC. The incident stays open until the full natural feed returns and a live run verifies normal reconciliation.

## When the snapshot changed

- The Cloudflare-triggered [December 2 evening run](https://github.com/milman1/Lauramilman.com/actions/runs/47026448808) fetched 24,396 natural supplier rows. The [December 3 8:17 a.m. ET run](https://github.com/milman1/Lauramilman.com/actions/runs/47114082671) started on time and fetched 3,102. The previous shared safeguard stopped all writes when the short snapshot implied mass removals.
- The [GitHub-scheduled backup](https://github.com/milman1/Lauramilman.com/actions/runs/47144539424) reached the same configured cache and fetched 3,100 rows. The Worker scheduler and cache source were unchanged across the two morning runs. These observations confirm the timer fired and leave open whether the supplier returned fewer rows or the Worker cached an incomplete response.
- The current collector validates a declared total and also accepts an identical second page when the supplier omits a total. Keep this case in mind when comparing the authenticated upstream response with Worker cache metadata.

## Changes on `main`

- [#541](https://github.com/milman1/Lauramilman.com/pull/541) isolates incomplete diamond data so other feeds can continue. The [December 4 9:17 p.m. ET live run](https://github.com/milman1/Lauramilman.com/actions/runs/47466588539) held 18,627 proposed natural removals and completed 49 writes for healthy product kinds.
- [#543](https://github.com/milman1/Lauramilman.com/pull/543) retries transient storefront diamond searches once and retains prior matching results during a failed refresh. Both collection assets were checked live.
- [#544](https://github.com/milman1/Lauramilman.com/pull/544) allows updates to already-active, published natural listings that match by handle and grading report and satisfy the media checks. Shopify writes precede the corresponding storefront search data updates. The [production dry run](https://github.com/milman1/Lauramilman.com/actions/runs/47467210890) found 4,165 confirmed matches and planned 541 updates, with zero creates or archives. The incomplete-feed safeguard still holds unconfirmed changes.
- [#545](https://github.com/milman1/Lauramilman.com/pull/545) brought the ring-builder browser tests in line with the live selection and checkout flows. The [GitHub browser suite](https://github.com/milman1/Lauramilman.com/actions/runs/47472409488) passed. A live oval diamond loaded matching settings with a combined price and ring size step. Sample loose diamonds also reached Shopify checkout.

## Remaining verification

During the [first live run with partial natural recovery](https://github.com/milman1/Lauramilman.com/actions/runs/47472378100), Shopify showed 541 active natural diamond listings updated after 10:27 p.m. ET on December 4, including 455 SRD listings. Read-back samples from both suppliers showed the new feed-sync timestamp. The run finished with 541 updates, no creates, deletes, or archives, and 40,187 storefront search records refreshed. The workflow reported failure because the incomplete-feed rule held 18,627 potential removals.

Compare supplier-reported totals and pagination using the same authorized account with the Worker `/__status` metadata for the same period. Coordinate any direct request with the scheduled Worker fetches because the supplier account has a 15-minute request interval. Use supplier totals, page counts, and timestamps for the investigation record. The merchant is handling supplier contact directly.
