-- The Worker lists end-of-day snapshots with the service role (GET /api/operations/end-of-day-snapshots).
-- 20260713011000_operations_day_snapshots.sql never granted it explicitly and relied on the
-- project's default privileges. Production has them (service_role: all privileges, checked
-- read-only 2026-11-29); Staging (vujcasxqmzltfmstijwu, created 2026-10-31) does not, so the list
-- failed with "permission denied". Writes stay behind create_end_of_day_performance_snapshot
-- (SECURITY DEFINER), so only SELECT is granted here. On Production this is a no-op.
grant select on table public.operations_day_snapshots to service_role;
