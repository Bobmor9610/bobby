-- Adds an `installedToday` count to the customer school list, independent of
-- whatever search/stage/date filters the customer currently has active, so
-- a small "installed today" summary can be shown above the school list.
-- Body-only replace of the function from
-- 20260916090000_project_customer_sites_installed_date_filter.sql.

create or replace function public.read_project_customer_sites(
  p_project_id bigint,
  p_customer_user_id bigint,
  p_query text default '',
  p_stage text default '',
  p_limit integer default 20,
  p_offset bigint default 0,
  p_installed_from date default null,
  p_installed_to date default null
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
  v_can_view_evidence boolean;
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed')
    or (p_installed_from is not null and p_installed_to is not null and p_installed_from > p_installed_to) then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  select access.can_view_evidence
  into v_can_view_evidence
  from public.project_customer_access access
  where access.project_id = p_project_id
    and access.user_id = p_customer_user_id
    and access.status = 'active';

  if not found then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

  v_can_view_evidence := coalesce(v_can_view_evidence, false);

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
      execution.updated_at,
      case when v_can_view_evidence then coalesce(evidence_counts.evidence_count, 0) else 0 end as evidence_count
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
    left join lateral (
      select count(*)::int as evidence_count
      from public.project_execution_events evt
      join public.project_execution_evidence evd
        on evd.event_id = evt.id
       and evd.project_id = evt.project_id
       and evd.visibility = 'client'
      where evt.project_id = site.project_id
        and evt.project_site_id = site.id
    ) evidence_counts on true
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
      and (p_installed_from is null or (execution.installed_at is not null and execution.installed_at::date >= p_installed_from))
      and (p_installed_to is null or (execution.installed_at is not null and execution.installed_at::date <= p_installed_to))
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
  today_count as (
    select count(*) as installed_today
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and execution.installed_at is not null
      and execution.installed_at::date = current_date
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
    'installedToday', today_count.installed_today,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join today_count
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'school_code', paged.site_code,
      'school_name', paged.school_name,
      'project_area_id', paged.project_area_id,
      'city', jsonb_build_object('code', coalesce(paged.city_code, ''), 'nameAr', coalesce(paged.city_name_ar, ''), 'nameEn', coalesce(paged.city_name_en, '')),
      'education_office', paged.education_office,
      'evidenceCount', paged.evidence_count,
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

-- The 8-param overload introduced in 20260916090000 was never explicitly
-- revoked/granted, leaving it at Postgres's default PUBLIC execute grant.
-- Lock it down the same way every other RPC in this schema is locked down.
revoke all on function public.read_project_customer_sites(bigint, bigint, text, text, integer, bigint, date, date)
  from public, anon, authenticated;
grant execute on function public.read_project_customer_sites(bigint, bigint, text, text, integer, bigint, date, date)
  to service_role;
