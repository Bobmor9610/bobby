-- Add city ownership to the school import boundary without changing the
-- legacy function's public call shape. The wrappers validate the new fields,
-- invoke the existing atomic implementation, then attach the stable city
-- identity in the same transaction.

alter table public.project_site_import_rows
  add column project_area_city_id bigint,
  add column city_code text,
  add column education_office text not null default '';

alter table public.project_site_import_rows
  add constraint project_site_import_rows_area_city_fkey
  foreign key (project_area_city_id)
  references public.project_area_cities(id)
  on delete restrict;

create index idx_project_site_import_rows_area_city
  on public.project_site_import_rows (project_area_city_id);

alter function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  rename to create_project_site_import_preview_legacy;
alter function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  rename to commit_project_site_import_legacy;

create or replace function public.create_project_site_import_preview(
  p_metadata jsonb,
  p_rows jsonb,
  p_issues jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_import_id uuid;
  v_project_id bigint;
  v_result jsonb;
begin
  v_import_id := nullif(p_metadata->>'importId', '')::uuid;
  v_project_id := nullif(p_metadata->>'projectId', '')::bigint;

  -- Revalidate both the area and stable project-area-city ownership before
  -- the legacy function inserts immutable preview rows.
  if exists (
    select 1
    from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as row_data(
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
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as row_data(
    "rowNumber" integer,
    "projectAreaCityId" bigint,
    "cityCode" text,
    "educationOffice" text
  )
  where persisted.import_id = v_import_id
    and persisted.row_number = row_data."rowNumber";

  return v_result;
end;
$$;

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
  -- Lock the import and project-city rows before validating them. The legacy
  -- commit then locks the project and performs all inserts/upserts atomically.
  perform 1
  from public.project_site_imports
  where id = p_import_id and project_id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_IMPORT_NOT_FOUND';
  end if;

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

  v_result := public.commit_project_site_import_legacy(
    p_project_id,
    p_import_id,
    p_committed_by_user_id,
    p_variance_reason,
    p_expected_source_revision,
    p_actor
  );

  -- The legacy upsert intentionally remains the source-compatible write path;
  -- this update persists the stable city and office for every accepted row.
  update public.project_sites site
  set project_area_city_id = row_data.project_area_city_id,
      education_office = coalesce(row_data.education_office, '')
  from public.project_site_import_rows row_data
  where row_data.import_id = p_import_id
    and site.project_id = p_project_id
    and lower(btrim(site.site_code)) = lower(btrim(row_data.school_code));

  return v_result;
end;
$$;

revoke all on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_project_site_import_preview(jsonb, jsonb, jsonb)
  to service_role;
revoke all on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  from public, anon, authenticated;
grant execute on function public.commit_project_site_import(bigint, uuid, bigint, text, integer, jsonb)
  to service_role;
