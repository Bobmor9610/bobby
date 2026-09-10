-- The school-import commit pipeline accumulated renamed implementations while
-- adding city locks and post-configuration baseline persistence. PostgreSQL
-- grants EXECUTE to PUBLIC by default, and earlier wrappers also explicitly
-- granted service_role to two now-internal entries. Only the final public RPC
-- may be invoked by the Worker.

revoke all on function public.commit_project_site_import_legacy(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated, service_role;

revoke all on function public.commit_project_site_import_city_validated(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated, service_role;

revoke all on function public.commit_project_site_import_city_locked(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated, service_role;

revoke all on function public.commit_project_site_import(
  bigint, uuid, bigint, text, integer, jsonb
) from public, anon, authenticated, service_role;

grant execute on function public.commit_project_site_import(
  bigint, uuid, bigint, text, integer, jsonb
) to service_role;
