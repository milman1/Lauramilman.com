-- Storefront-only inquiry listings; never part of the purchasable stones table.
create table if not exists public.diamond_inquiries (
  stock_ref text primary key check (stock_ref ~ '^LU-[A-Za-z0-9_-]+$'),
  shape text not null,
  carat numeric not null check (carat > 0),
  color text not null,
  clarity text not null,
  cut text,
  lab text not null,
  retail_usd numeric not null check (retail_usd > 0),
  synced_at timestamptz not null
);
alter table public.diamond_inquiries enable row level security;
revoke all on public.diamond_inquiries from public, anon, authenticated;
grant select, insert, delete on public.diamond_inquiries to service_role;

-- Replace only the inquiry cache, in one transaction after a healthy full read.
-- The RPC cannot alter purchasable inventory or the Shopify catalog.
create or replace function public.replace_diamond_inquiries(p_rows jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(482506923);
  delete from public.diamond_inquiries;
  insert into public.diamond_inquiries (stock_ref, shape, carat, color, clarity, cut, lab, retail_usd, synced_at)
    select stock_ref, shape, carat, color, clarity, cut, lab, retail_usd, now()
    from jsonb_to_recordset(p_rows) as r(stock_ref text, shape text, carat numeric, color text,
      clarity text, cut text, lab text, retail_usd numeric);
end;
$$;
revoke all on function public.replace_diamond_inquiries(jsonb) from public, anon, authenticated;
grant execute on function public.replace_diamond_inquiries(jsonb) to service_role;
