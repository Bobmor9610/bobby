-- zamil_orders is a legacy compatibility table. Current provider ingestion
-- enters through the Cloudflare Worker and persists operational records in
-- service_orders; no browser or unauthenticated Data API flow owns this table.
-- Remove the manually-created permissive policies and make grants match that
-- backend-only boundary.

alter table public.zamil_orders enable row level security;

drop policy if exists "Allow anon read zamil orders" on public.zamil_orders;
drop policy if exists "Allow anon insert zamil orders" on public.zamil_orders;
drop policy if exists "Allow anon update zamil orders" on public.zamil_orders;

revoke all on table public.zamil_orders from public, anon, authenticated;

revoke all on table public.zamil_orders from service_role;
grant select, insert, update on table public.zamil_orders to service_role;
