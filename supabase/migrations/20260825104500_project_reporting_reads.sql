-- One private reporting contract shared by internal dashboards, customer-safe
-- reads, and exports. It reads immutable published baselines and bounded
-- execution facts; browser clients never execute this function directly.

create index if not exists idx_project_config_site_targets_reporting
  on public.project_configuration_site_targets
    (project_id, configuration_version_id, project_area_id, equipment_type_id, project_site_id)
  where source_presence_status = 'present';

create index if not exists idx_project_site_equipment_execution_reporting
  on public.project_site_equipment_executions
    (project_id, configuration_version_id, equipment_type_id, project_site_id);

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
  v_project public.projects%rowtype;
  v_configuration_version_id bigint;
  v_area_id bigint;
  v_team_id bigint;
  v_equipment_type_id bigint;
  v_customer_user_id bigint;
  v_limit integer := 50;
  v_offset bigint := 0;
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or jsonb_typeof(coalesce(p_scope, '{}'::jsonb)) <> 'object' then
    raise exception 'INVALID_PROJECT_REPORT_SCOPE';
  end if;

  for v_result in
    select value
    from jsonb_each(coalesce(p_scope, '{}'::jsonb))
    where key in ('areaId', 'teamId', 'equipmentTypeId', 'customerUserId', 'limit', 'offset')
      and value <> 'null'::jsonb
      and trim(both '"' from value::text) !~ '^[0-9]{1,18}$'
  loop
    raise exception 'INVALID_PROJECT_REPORT_SCOPE';
  end loop;

  v_area_id := nullif(p_scope->>'areaId', '')::bigint;
  v_team_id := nullif(p_scope->>'teamId', '')::bigint;
  v_equipment_type_id := nullif(p_scope->>'equipmentTypeId', '')::bigint;
  v_customer_user_id := nullif(p_scope->>'customerUserId', '')::bigint;
  v_limit := least(100::bigint, greatest(1::bigint, coalesce(nullif(p_scope->>'limit', '')::bigint, 50)))::integer;
  v_offset := greatest(0::bigint, coalesce(nullif(p_scope->>'offset', '')::bigint, 0));

  if coalesce(v_area_id, 1) <= 0
    or coalesce(v_team_id, 1) <= 0
    or coalesce(v_equipment_type_id, 1) <= 0
    or coalesce(v_customer_user_id, 1) <= 0 then
    raise exception 'INVALID_PROJECT_REPORT_SCOPE';
  end if;

  select * into v_project from public.projects where id = p_project_id;
  if not found then raise exception 'PROJECT_NOT_FOUND'; end if;

  select id into v_configuration_version_id
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published';
  if not found then raise exception 'PROJECT_PUBLISHED_BASELINE_REQUIRED'; end if;

  if v_customer_user_id is not null and not exists (
    select 1
    from public.project_customer_access access
    where access.project_id = p_project_id
      and access.user_id = v_customer_user_id
      and access.status = 'active'
  ) then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED';
  end if;

  with baseline_facts as (
    select
      v_project.project_code,
      area.id as project_area_id,
      area.code as area_code,
      area.name as area_name,
      site.id as project_site_id,
      site.site_code,
      site.name as school_name,
      equipment.id as equipment_type_id,
      equipment.code as equipment_code,
      equipment.name_ar as equipment_name_ar,
      equipment.name_en as equipment_name_en,
      target.baseline_unit_count::bigint as baseline_unit_count,
      least(target.baseline_unit_count, greatest(0, coalesce(actual.delivered_unit_count, 0)))::bigint
        as delivered_unit_count,
      least(
        target.baseline_unit_count,
        greatest(0, coalesce(actual.delivered_unit_count, 0)),
        greatest(0, coalesce(actual.installed_unit_count, 0))
      )::bigint as installed_unit_count,
      least(
        target.baseline_unit_count,
        greatest(0, coalesce(actual.delivered_unit_count, 0)),
        greatest(0, coalesce(actual.installed_unit_count, 0)),
        greatest(0, coalesce(actual.accepted_unit_count, 0))
      )::bigint as accepted_unit_count,
      execution.team_id,
      coalesce(team.team_code, 'unassigned') as team_code,
      coalesce(team.name, 'Unassigned') as team_name,
      coalesce(execution.stage, 'unassigned') as stage,
      case when execution.stage = 'correction_required' then 'correction_required' else '' end as blocker,
      greatest(
        target.created_at,
        site.updated_at,
        coalesce(execution.updated_at, target.created_at),
        coalesce(actual.updated_at, target.created_at)
      ) as last_update
    from public.project_configuration_site_targets target
    join public.project_sites site
      on site.project_id = target.project_id and site.id = target.project_site_id
    join public.project_areas area
      on area.project_id = target.project_id and area.id = target.project_area_id
    join public.project_equipment_types equipment
      on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
    left join public.project_site_executions execution
      on execution.project_id = target.project_id and execution.project_site_id = target.project_site_id
    left join public.project_site_equipment_executions actual
      on actual.project_id = target.project_id
      and actual.project_site_id = target.project_site_id
      and actual.configuration_version_id = target.configuration_version_id
      and actual.equipment_type_id = target.equipment_type_id
    left join public.project_execution_teams team
      on team.project_id = execution.project_id and team.id = execution.team_id
    where target.project_id = p_project_id
      and target.configuration_version_id = v_configuration_version_id
      and target.source_presence_status = 'present'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (v_area_id is null or target.project_area_id = v_area_id)
      and (v_team_id is null or execution.team_id = v_team_id)
      and (v_equipment_type_id is null or target.equipment_type_id = v_equipment_type_id)
  ),
  school_facts as (
    select distinct project_site_id, site_code, stage, blocker, last_update
    from baseline_facts
  ),
  summary as (
    select
      (select count(*) from school_facts)::bigint as baseline_school_count,
      (select count(*) from school_facts where stage = 'closed')::bigint as closed_school_count,
      coalesce(sum(baseline_unit_count), 0)::bigint as baseline_unit_count,
      coalesce(sum(delivered_unit_count), 0)::bigint as delivered_unit_count,
      coalesce(sum(installed_unit_count), 0)::bigint as installed_unit_count,
      coalesce(sum(accepted_unit_count), 0)::bigint as accepted_unit_count
    from baseline_facts
  ),
  area_breakdowns as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', grouped.project_area_id,
      'code', grouped.area_code,
      'name', grouped.area_name,
      'schools', jsonb_build_object(
        'baseline', grouped.baseline_school_count,
        'closed', grouped.closed_school_count,
        'percentage', case when grouped.baseline_school_count = 0 then 0 else round(100.0 * grouped.closed_school_count / nullif(grouped.baseline_school_count, 0), 1) end
      ),
      'equipment', jsonb_build_object(
        'baseline', grouped.baseline_unit_count,
        'delivered', grouped.delivered_unit_count,
        'installed', grouped.installed_unit_count,
        'accepted', grouped.accepted_unit_count,
        'percentage', case when grouped.baseline_unit_count = 0 then 0 else round(100.0 * grouped.accepted_unit_count / nullif(grouped.baseline_unit_count, 0), 1) end
      )
    ) order by grouped.area_name, grouped.project_area_id), '[]'::jsonb) as value
    from (
      select project_area_id, max(area_code) as area_code, max(area_name) as area_name,
        count(distinct project_site_id)::bigint as baseline_school_count,
        count(distinct project_site_id) filter (where stage = 'closed')::bigint as closed_school_count,
        sum(baseline_unit_count)::bigint as baseline_unit_count,
        sum(delivered_unit_count)::bigint as delivered_unit_count,
        sum(installed_unit_count)::bigint as installed_unit_count,
        sum(accepted_unit_count)::bigint as accepted_unit_count
      from baseline_facts group by project_area_id
    ) grouped
  ),
  team_breakdowns as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', grouped.team_id,
      'code', grouped.team_code,
      'name', grouped.team_name,
      'schools', jsonb_build_object(
        'baseline', grouped.baseline_school_count,
        'closed', grouped.closed_school_count,
        'percentage', case when grouped.baseline_school_count = 0 then 0 else round(100.0 * grouped.closed_school_count / nullif(grouped.baseline_school_count, 0), 1) end
      ),
      'equipment', jsonb_build_object(
        'baseline', grouped.baseline_unit_count,
        'delivered', grouped.delivered_unit_count,
        'installed', grouped.installed_unit_count,
        'accepted', grouped.accepted_unit_count,
        'percentage', case when grouped.baseline_unit_count = 0 then 0 else round(100.0 * grouped.accepted_unit_count / nullif(grouped.baseline_unit_count, 0), 1) end
      )
    ) order by grouped.team_name, grouped.team_id nulls first), '[]'::jsonb) as value
    from (
      select team_id, max(team_code) as team_code, max(team_name) as team_name,
        count(distinct project_site_id)::bigint as baseline_school_count,
        count(distinct project_site_id) filter (where stage = 'closed')::bigint as closed_school_count,
        sum(baseline_unit_count)::bigint as baseline_unit_count,
        sum(delivered_unit_count)::bigint as delivered_unit_count,
        sum(installed_unit_count)::bigint as installed_unit_count,
        sum(accepted_unit_count)::bigint as accepted_unit_count
      from baseline_facts group by team_id
    ) grouped
  ),
  equipment_breakdowns as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', grouped.equipment_type_id,
      'code', grouped.equipment_code,
      'nameAr', grouped.equipment_name_ar,
      'nameEn', grouped.equipment_name_en,
      'baseline', grouped.baseline_unit_count,
      'delivered', grouped.delivered_unit_count,
      'installed', grouped.installed_unit_count,
      'accepted', grouped.accepted_unit_count,
      'percentage', case when grouped.baseline_unit_count = 0 then 0 else round(100.0 * grouped.accepted_unit_count / nullif(grouped.baseline_unit_count, 0), 1) end
    ) order by grouped.equipment_code, grouped.equipment_type_id), '[]'::jsonb) as value
    from (
      select equipment_type_id, max(equipment_code) as equipment_code,
        max(equipment_name_ar) as equipment_name_ar, max(equipment_name_en) as equipment_name_en,
        sum(baseline_unit_count)::bigint as baseline_unit_count,
        sum(delivered_unit_count)::bigint as delivered_unit_count,
        sum(installed_unit_count)::bigint as installed_unit_count,
        sum(accepted_unit_count)::bigint as accepted_unit_count
      from baseline_facts group by equipment_type_id
    ) grouped
  ),
  milestones as (
    select coalesce(jsonb_agg(jsonb_build_object('stage', grouped.stage, 'schools', grouped.school_count)
      order by grouped.stage), '[]'::jsonb) as value
    from (select stage, count(*)::bigint as school_count from school_facts group by stage) grouped
  ),
  blockers as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'siteId', grouped.project_site_id,
      'schoolCode', grouped.site_code,
      'stage', grouped.stage,
      'blocker', grouped.blocker,
      'lastUpdate', grouped.last_update
    ) order by grouped.last_update desc, grouped.project_site_id), '[]'::jsonb) as value
    from (select * from school_facts where blocker <> '' order by last_update desc limit 100) grouped
  ),
  report_rows as (
    select coalesce(jsonb_agg(jsonb_build_object(
      'projectCode', grouped.project_code,
      'area', grouped.area_name,
      'schoolCode', grouped.site_code,
      'schoolName', grouped.school_name,
      'baselineSchoolState', 'included',
      'equipmentCode', grouped.equipment_code,
      'equipmentName', grouped.equipment_name_en,
      'baselineUnits', grouped.baseline_unit_count,
      'deliveredUnits', grouped.delivered_unit_count,
      'installedUnits', grouped.installed_unit_count,
      'acceptedUnits', grouped.accepted_unit_count,
      'stage', grouped.stage,
      'blocker', grouped.blocker,
      'lastUpdate', grouped.last_update
    ) order by grouped.area_name, grouped.site_code, grouped.equipment_code), '[]'::jsonb) as value
    from (
      select * from baseline_facts
      order by area_name, site_code, equipment_code, project_site_id, equipment_type_id
      limit v_limit offset v_offset
    ) grouped
  )
  select jsonb_build_object(
    'scope', jsonb_build_object(
      'projectId', p_project_id,
      'areaId', v_area_id,
      'teamId', v_team_id,
      'equipmentTypeId', v_equipment_type_id
    ),
    'project', jsonb_build_object('id', v_project.id, 'code', v_project.project_code, 'name', v_project.name),
    'schools', jsonb_build_object(
      'baseline', summary.baseline_school_count,
      'closed', summary.closed_school_count,
      'percentage', case when summary.baseline_school_count = 0 then 0 else round(100.0 * summary.closed_school_count / nullif(summary.baseline_school_count, 0), 1) end
    ),
    'equipment', jsonb_build_object(
      'baseline', summary.baseline_unit_count,
      'delivered', summary.delivered_unit_count,
      'installed', summary.installed_unit_count,
      'accepted', summary.accepted_unit_count,
      'percentage', case when summary.baseline_unit_count = 0 then 0 else round(100.0 * summary.accepted_unit_count / nullif(summary.baseline_unit_count, 0), 1) end
    ),
    'breakdowns', jsonb_build_object(
      'areas', area_breakdowns.value,
      'teams', team_breakdowns.value,
      'equipmentTypes', equipment_breakdowns.value
    ),
    'milestones', milestones.value,
    'blockers', blockers.value,
    'rows', report_rows.value,
    'page', jsonb_build_object(
      'limit', v_limit,
      'offset', v_offset,
      'total', (select count(*) from baseline_facts)
    ),
    'generatedAt', now()
  ) into v_result
  from summary, area_breakdowns, team_breakdowns, equipment_breakdowns, milestones, blockers, report_rows;

  return v_result;
end;
$$;

revoke all on function public.read_project_progress(bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.read_project_progress(bigint, jsonb)
  to service_role;
