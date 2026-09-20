-- Restores site location and contact fields while preserving the current
-- optional assigned-user filter introduced by the preceding migration.
create or replace function public.read_project_execution_sites(
  p_project_id bigint,
  p_site_id bigint default null,
  p_area_id bigint default null,
  p_team_ids bigint[] default null,
  p_stage text default '',
  p_query text default '',
  p_city_code text default '',
  p_limit integer default 50,
  p_offset bigint default 0,
  p_assigned_user_id bigint default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stage text := btrim(coalesce(p_stage, ''));
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_city_code text := lower(btrim(coalesce(p_city_code, '')));
  v_limit integer := least(100, greatest(1, coalesce(p_limit, 50)));
  v_offset bigint := least(100000, greatest(0, coalesce(p_offset, 0)));
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0
    or (p_site_id is not null and p_site_id <= 0)
    or (p_area_id is not null and p_area_id <= 0)
    or (p_assigned_user_id is not null and p_assigned_user_id <= 0)
    or cardinality(p_team_ids) > 1000
    or exists (select 1 from unnest(coalesce(p_team_ids, '{}'::bigint[])) team_id where team_id is null or team_id <= 0)
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed')
    or (v_city_code <> '' and v_city_code !~ '^[a-z0-9][a-z0-9_-]{0,79}$') then
    raise exception 'INVALID_PROJECT_EXECUTION_READ_SCOPE' using errcode = '22023';
  end if;

  with base_sites as materialized (
    select
      site.id,
      site.project_id,
      site.project_area_id,
      site.site_code,
      site.name,
      site.address,
      site.latitude,
      site.longitude,
      site.status,
      site.source_presence_status,
      coalesce(site.education_office, '') as education_office,
      coalesce(site.contact_name, '') as contact_name,
      coalesce(site.contact_phone, '') as contact_phone,
      coalesce(site.engineer_name, '') as engineer_name,
      coalesce(site.engineer_phone, '') as engineer_phone,
      coalesce(site.supervisor_name, '') as supervisor_name,
      coalesce(site.supervisor_phone, '') as supervisor_phone,
      coalesce(site.guard_name, '') as guard_name,
      coalesce(site.guard_phone, '') as guard_phone,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.id as execution_id,
      execution.team_id,
      execution.assigned_user_id,
      execution.stage as execution_stage,
      execution.version as execution_version,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.correction_reason,
      execution.correction_requested_at,
      execution.updated_at as execution_updated_at,
      assigned_user.name as assigned_user_name,
      assigned_user.email as assigned_user_email,
      assigned_user.status as assigned_user_status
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
    left join public.users assigned_user
      on assigned_user.id = execution.assigned_user_id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (p_site_id is null or site.id = p_site_id)
      and (p_area_id is null or site.project_area_id = p_area_id)
      and (p_team_ids is null or execution.team_id = any(p_team_ids))
      and (p_assigned_user_id is null or execution.assigned_user_id = p_assigned_user_id)
      and (v_city_code = '' or project_city.city_code = v_city_code)
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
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
    ) as value,
    count(*) filter (where installed_at is not null and installed_at::date = current_date) as installed_today
    from base_sites
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'installedToday', stage_counts.installed_today,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'project_id', paged.project_id,
      'project_area_id', paged.project_area_id,
      'site_code', paged.site_code,
      'name', paged.name,
      'address', paged.address,
      'latitude', paged.latitude,
      'longitude', paged.longitude,
      'status', paged.status,
      'source_presence_status', paged.source_presence_status,
      'education_office', paged.education_office,
      'contact_name', paged.contact_name,
      'contact_phone', paged.contact_phone,
      'engineer_name', paged.engineer_name,
      'engineer_phone', paged.engineer_phone,
      'supervisor_name', paged.supervisor_name,
      'supervisor_phone', paged.supervisor_phone,
      'guard_name', paged.guard_name,
      'guard_phone', paged.guard_phone,
      'project_area_cities', jsonb_build_object(
        'city_code', coalesce(paged.city_code, ''),
        'operational_cities', jsonb_build_object('code', coalesce(paged.city_code, ''), 'name_ar', coalesce(paged.city_name_ar, ''), 'name_en', coalesce(paged.city_name_en, ''))
      ),
      'project_site_equipment_targets', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', target.equipment_type_id,
          'equipment_type_code', target.equipment_type_code,
          'planned_unit_count', target.planned_unit_count,
          'baseline_unit_count', target.baseline_unit_count,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by target.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_targets target
        left join public.project_equipment_types equipment
          on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
        where target.project_site_id = paged.id and target.project_id = paged.project_id
      ),
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'id', paged.execution_id,
        'team_id', paged.team_id,
        'assigned_user_id', paged.assigned_user_id,
        'stage', paged.execution_stage,
        'version', paged.execution_version,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'correction_reason', paged.correction_reason,
        'correction_requested_at', paged.correction_requested_at,
        'updated_at', paged.execution_updated_at,
        'users', case when paged.assigned_user_id is null then null else jsonb_build_object('id', paged.assigned_user_id, 'name', coalesce(paged.assigned_user_name, ''), 'email', coalesce(paged.assigned_user_email, ''), 'status', coalesce(paged.assigned_user_status, '')) end
      ) end,
      'equipment', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', actual.equipment_type_id,
          'baseline_unit_count', actual.baseline_unit_count,
          'delivered_unit_count', actual.delivered_unit_count,
          'installed_unit_count', actual.installed_unit_count,
          'accepted_unit_count', actual.accepted_unit_count,
          'version', actual.version,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by actual.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_executions actual
        left join public.project_equipment_types equipment
          on equipment.project_id = actual.project_id and equipment.id = actual.equipment_type_id
        where actual.project_site_id = paged.id
          and actual.project_id = paged.project_id
          and actual.execution_id = paged.execution_id
      )
    ) order by paged.name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;

revoke all on function public.read_project_execution_sites(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.read_project_execution_sites(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint, bigint)
  to service_role;
