-- Keep customer school filtering and counting in one private database read.
-- The relation joins are deliberate: city/office search is evaluated before
-- pagination and is never delegated to a nested PostgREST boolean expression.

create index if not exists idx_project_sites_project_site_code
  on public.project_sites (project_id, site_code);

create index if not exists idx_project_execution_events_project_occurred_id
  on public.project_execution_events (project_id, occurred_at desc, id desc);

create or replace function public.read_project_customer_sites(
  p_project_id bigint,
  p_customer_user_id bigint,
  p_query text default '',
  p_stage text default '',
  p_limit integer default 20,
  p_offset bigint default 0
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_stage text := btrim(coalesce(p_stage, ''));
  v_limit integer := least(50, greatest(1, coalesce(p_limit, 20)));
  v_offset bigint := greatest(0, coalesce(p_offset, 0));
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed') then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.project_customer_access access
    where access.project_id = p_project_id
      and access.user_id = p_customer_user_id
      and access.status = 'active'
  ) then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

  with base_sites as materialized (
    select
      site.id,
      site.site_code,
      site.name as school_name,
      site.project_area_id,
      coalesce(site.education_office, '') as education_office,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.id as execution_id,
      execution.stage as execution_stage,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.updated_at
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    left join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
        or coalesce(site.education_office, '') ilike '%' || v_query || '%'
        or coalesce(project_city.city_code, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_ar, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_en, '') ilike '%' || v_query || '%'
      )
  ),
  filtered_sites as materialized (
    select *
    from base_sites
    where v_stage = ''
       or (v_stage = 'unassigned' and (execution_id is null or execution_stage = 'unassigned'))
       or (v_stage <> 'unassigned' and execution_stage = v_stage)
  ),
  stage_counts as (
    select jsonb_build_object(
      'unassigned', count(*) filter (where execution_id is null or execution_stage = 'unassigned'),
      'assigned', count(*) filter (where execution_stage = 'assigned'),
      'delivered', count(*) filter (where execution_stage = 'delivered'),
      'installed', count(*) filter (where execution_stage = 'installed'),
      'correction_required', count(*) filter (where execution_stage = 'correction_required'),
      'inspected', count(*) filter (where execution_stage = 'inspected'),
      'closed', count(*) filter (where execution_stage = 'closed')
    ) as value
    from base_sites
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by school_name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'school_code', paged.site_code,
      'school_name', paged.school_name,
      'project_area_id', paged.project_area_id,
      'city', jsonb_build_object('code', coalesce(paged.city_code, ''), 'nameAr', coalesce(paged.city_name_ar, ''), 'nameEn', coalesce(paged.city_name_en, '')),
      'education_office', paged.education_office,
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'stage', paged.execution_stage,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'updated_at', paged.updated_at
      ) end
    ) order by paged.school_name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;

-- Enrich the already-bounded reporting rows in a set operation.  The prior
-- wrapper issued two project_sites lookups per JSON row; this relation is
-- computed once and joined by the stable project/site-code ownership key.
create or replace function public.read_project_progress(
  p_project_id bigint,
  p_scope jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_result jsonb;
  v_rows jsonb;
begin
  v_result := public.read_project_progress_legacy(p_project_id, p_scope);

  with report_rows as (
    select value as row_value, ordinal
    from jsonb_array_elements(coalesce(v_result->'rows', '[]'::jsonb)) with ordinality as rows(value, ordinal)
  ), site_geography as (
    select distinct on (site.site_code)
      site.site_code,
      jsonb_build_object(
        'code', coalesce(project_city.city_code, ''),
        'nameAr', coalesce(operational_city.name_ar, ''),
        'nameEn', coalesce(operational_city.name_en, '')
      ) as city,
      coalesce(site.education_office, '') as education_office
    from public.project_sites site
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    where site.project_id = p_project_id
    order by site.site_code, site.id
  ), enriched_rows as (
    select report_rows.ordinal,
      report_rows.row_value || jsonb_build_object(
        'city', coalesce(site_geography.city, jsonb_build_object('code', '', 'nameAr', '', 'nameEn', '')),
        'cityCode', coalesce(site_geography.city->>'code', ''),
        'cityNameAr', coalesce(site_geography.city->>'nameAr', ''),
        'cityNameEn', coalesce(site_geography.city->>'nameEn', ''),
        'educationOffice', coalesce(site_geography.education_office, '')
      ) as row_value
    from report_rows
    left join site_geography on site_geography.site_code = report_rows.row_value->>'schoolCode'
  )
  select coalesce(jsonb_agg(row_value order by ordinal), '[]'::jsonb) into v_rows
  from enriched_rows;

  return jsonb_set(v_result, '{rows}', v_rows, true);
end;
$$;

revoke all on function public.read_project_customer_sites(bigint, bigint, text, text, integer, bigint)
  from public, anon, authenticated;
grant execute on function public.read_project_customer_sites(bigint, bigint, text, text, integer, bigint)
  to service_role;

revoke all on function public.read_project_progress(bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.read_project_progress(bigint, jsonb)
  to service_role;
