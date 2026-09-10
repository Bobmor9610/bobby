-- Lock only the mutable project-area-city rows while validating an import.
-- Preview rows are append-only and intentionally remain SELECT/INSERT only for
-- service_role; an unqualified FOR UPDATE would require UPDATE on that table.

create or replace function public.commit_project_site_import(
  p_project_id bigint,
  p_import_id uuid,
  p_committed_by_user_id bigint,
  p_variance_reason text,
  p_expected_source_revision integer,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  -- save_project_geography takes this lock before changing project_area_cities.
  -- Explicitly name the lock target: project_site_import_rows is immutable and
  -- must not require UPDATE merely because it participates in this join.
  perform 1
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  perform project_city.id
  from public.project_site_import_rows row_data
  join public.project_area_cities project_city
    on project_city.id = row_data.project_area_city_id
   and project_city.project_id = p_project_id
  where row_data.import_id = p_import_id
  order by project_city.id
  for update of project_city;

  if exists (
    select 1
    from public.project_site_import_rows row_data
    left join public.project_areas area
      on area.id = row_data.project_area_id
     and area.project_id = p_project_id
     and lower(btrim(area.code)) = lower(btrim(row_data.area_code))
    left join public.project_area_cities project_city
      on project_city.id = row_data.project_area_city_id
     and project_city.project_id = p_project_id
     and project_city.project_area_id = row_data.project_area_id
     and lower(btrim(project_city.city_code)) = lower(btrim(row_data.city_code))
     and project_city.status = 'active'
    where row_data.import_id = p_import_id
      and (area.id is null or row_data.project_area_city_id is null or project_city.id is null)
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_CITY_OWNERSHIP_MISMATCH';
  end if;

  v_result := public.commit_project_site_import_city_validated(
    p_project_id,
    p_import_id,
    p_committed_by_user_id,
    p_variance_reason,
    p_expected_source_revision,
    p_actor
  );

  return v_result;
end;
$$;

revoke all on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  to service_role;
