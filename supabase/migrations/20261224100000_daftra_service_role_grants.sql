-- supabase/migrations/20261224100000_daftra_service_role_grants.sql
-- Least privilege for service_role on the Daftra and billing identity tables.
--
-- Found 2026-12-22 in the pre-check on a copy of the Production schema:
--   - In Production and Staging, the default privileges of `postgres` in `public` grant ALL on new tables to
--     service_role.
--   - 20261217100000, 20261219100000 and 20261223100000 revoked from public, anon and authenticated only, so service_role
--     kept DELETE, TRUNCATE, REFERENCES and TRIGGER on these tables, plus UPDATE on the append-only ones. TRUNCATE
--     bypasses the append-only row triggers.
--   - The local test stack has different default privileges, so the checks there did not see it.
-- This restores the grants each migration intended. No function, Worker path or job deletes from, truncates or (for
-- the append-only tables) updates these tables. Sequences are left as they are (identity columns).
set lock_timeout = '5s';

revoke all on public.daftra_sync_runs, public.daftra_clients, public.daftra_client_links, public.daftra_sync_events,
  public.customer_identity_versions, public.daftra_outbox, public.daftra_identity_checks from service_role;

-- 20261217100000
grant select, insert, update on public.daftra_sync_runs, public.daftra_clients, public.daftra_client_links to service_role;
grant select, insert on public.daftra_sync_events to service_role;
-- 20261219100000
grant select, insert on public.customer_identity_versions to service_role;
grant select, insert, update on public.daftra_outbox to service_role;
-- 20261223100000
grant select, insert, update on public.daftra_identity_checks to service_role;
