-- The city-ownership wrapper must write only the rows atomically inserted by
-- the legacy preview RPC. Keep those preview rows append-only to service_role:
-- the narrowly scoped RPC, rather than direct table UPDATE, owns this patch.

revoke update on table public.project_site_import_rows from service_role;

create or replace function public.create_project_site_import_preview(
  p_metadata jsonb,
  p_rows jsonb,
  p_issues jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import_id uuid;
  v_project_id bigint;
  v_result jsonb;
  v_updated_row_count integer;
begin
  -- Authority is the function's service_role-only EXECUTE grant below. Keep
  -- the definer scope constrained to a valid project and its submitted rows.
  if jsonb_typeof(p_metadata) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'IMPORT_METADATA_MUST_BE_OBJECT';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'IMPORT_ROWS_MUST_BE_ARRAY';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception using errcode = '22023', message = 'IMPORT_ROW_LIMIT_EXCEEDED';
  end if;
  if jsonb_typeof(p_issues) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'IMPORT_ISSUES_MUST_BE_ARRAY';
  end if;

  v_import_id := nullif(p_metadata->>'importId', '')::uuid;
  v_project_id := nullif(p_metadata->>'projectId', '')::bigint;
  if v_import_id is null then
    raise exception using errcode = '22023', message = 'IMPORT_ID_REQUIRED';
  end if;
  if v_project_id is null then
    raise exception using errcode = '22023', message = 'PROJECT_ID_REQUIRED';
  end if;

  perform 1
  from public.projects project
  where project.id = v_project_id
  for share;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  -- Validate the tenant/project, area, and active city ownership before the
  -- definer invokes the legacy insertion path.
  if exists (
    select 1
    from jsonb_to_recordset(p_rows) as row_data(
      "projectAreaId" bigint,
      "areaCode" text,
      "projectAreaCityId" bigint,
      "cityCode" text
    )
    left join public.project_areas area
      on area.id = row_data."projectAreaId"
     and area.project_id = v_project_id
     and lower(btrim(area.code)) = lower(btrim(row_data."areaCode"))
    left join public.project_area_cities project_city
      on project_city.id = row_data."projectAreaCityId"
     and project_city.project_id = v_project_id
     and project_city.project_area_id = row_data."projectAreaId"
     and lower(btrim(project_city.city_code)) = lower(btrim(row_data."cityCode"))
     and project_city.status = 'active'
    where area.id is null
       or row_data."projectAreaCityId" is null
       or project_city.id is null
  ) then
    raise exception using errcode = '23503', message = 'PROJECT_AREA_CITY_OWNERSHIP_MISMATCH';
  end if;

  v_result := public.create_project_site_import_preview_legacy(p_metadata, p_rows, p_issues);

  update public.project_site_import_rows persisted
  set project_area_city_id = row_data."projectAreaCityId",
      city_code = lower(btrim(row_data."cityCode")),
      education_office = coalesce(row_data."educationOffice", '')
  from jsonb_to_recordset(p_rows) as row_data(
    "rowNumber" integer,
    "projectAreaCityId" bigint,
    "cityCode" text,
    "educationOffice" text
  )
  where persisted.import_id = v_import_id
    and persisted.row_number = row_data."rowNumber";
  get diagnostics v_updated_row_count = row_count;
  if v_updated_row_count <> jsonb_array_length(p_rows) then
    raise exception using errcode = '40001', message = 'PROJECT_SITE_IMPORT_PREVIEW_ROWS_CHANGED';
  end if;

  return v_result;
end;
$$;

alter function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  owner to postgres;

-- The renamed legacy entry point bypasses city ownership and is reachable only
-- through the definer wrapper above, never directly by the backend role.
revoke all on function public.create_project_site_import_preview_legacy(jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
revoke all on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  to service_role;
