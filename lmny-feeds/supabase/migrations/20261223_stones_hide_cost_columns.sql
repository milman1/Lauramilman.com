-- Cost is never public. RLS limits rows, not columns, so the storefront key
-- could read supplier cost. Grant public roles only the non-cost columns.
-- Applied to production 2026-12-23.
-- A new column stays private until it is added to this grant.
revoke select on public.stones from anon, authenticated;
grant select (
  stock_ref, kind, shape, carat, color, clarity, cut, polish, symmetry,
  fluorescence, lab, cert_number, cert_url, measurements, table_pct, depth_pct,
  retail_usd, image_urls, video_urls, content_hash, synced_at, available
) on public.stones to anon, authenticated;
