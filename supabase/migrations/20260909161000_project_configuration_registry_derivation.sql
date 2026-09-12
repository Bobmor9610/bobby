-- Rebuild configuration quantities from the committed school registry at the
-- database boundary. The previous implementation remains available only as
-- an internal compatibility routine; callers cannot choose source baselines
-- or aggregate quantities anymore.

alter function public.save_project_configuration_draft(
  bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text
) rename to save_project_configuration_draft_registry_legacy;

create or replace function public.save_project_configuration_draft(
  p_project_id bigint,
  p_configuration_version_id bigint,
  p_expected_version integer,
  p_expected_source_revision integer,
  p_reason text,
  p_impact_summary text,
  p_areas jsonb,
  p_targets jsonb,
  p_site_targets jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project public.projects%rowtype;
  v_targets jsonb;
  v_site_targets jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_replayed jsonb;
begin
  -- Preserve the legacy command's fail-closed authorization contract before
  -- inspecting any browser payload.
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1
             from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id
               and actor_role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_targets, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_site_targets, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_areas) not between 1 and 500
     or jsonb_array_length(p_targets) not between 1 and 5000
     or jsonb_array_length(p_site_targets) not between 1 and 20000 then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_PAYLOAD_INVALID';
  end if;

  -- Import commits and catalog commands take this same project lock. It
  -- makes the source snapshot and the subsequent legacy persistence call one
  -- stable transaction, while preserving the established source conflict.
  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;
  -- The compatibility routine still owns role, idempotency, version, audit,
  -- and atomic snapshot semantics. Calling it after the authoritative read
  -- means an idempotent replay remains a replay and cannot write a new row.
  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = 'save_project_configuration_draft'
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  if v_project.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  -- Keep the submitted area snapshot and operational assumptions, but derive
  -- every aggregate from current active/present schools and their baselines.
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'projectAreaId', totals.project_area_id,
      'equipmentTypeId', totals.equipment_type_id,
      'targetUnitCount', totals.target_units,
      'targetSchoolCount', totals.target_schools,
      'unitsPerTeamDay', coalesce(nullif(browser.item->>'unitsPerTeamDay', '')::numeric, 0),
      'riskBufferPercent', coalesce(nullif(browser.item->>'riskBufferPercent', '')::numeric, 0),
      'scheduleConstraints', coalesce(browser.item->'scheduleConstraints', '{}'::jsonb)
    ) order by totals.project_area_id, totals.equipment_type_id
  ), '[]'::jsonb)
  into v_targets
  from (
    select area.id as project_area_id,
           equipment.id as equipment_type_id,
           coalesce(sum(coalesce(source.baseline_unit_count, source.planned_unit_count, 0)), 0)::integer as target_units,
           count(distinct site.id) filter (
             where coalesce(source.baseline_unit_count, source.planned_unit_count, 0) > 0
           )::integer as target_schools
    from public.project_areas area
    join public.project_equipment_types equipment
      on equipment.project_id = area.project_id
     and equipment.status = 'active'
    left join public.project_sites site
      on site.project_id = area.project_id
     and site.project_area_id = area.id
     and site.status = 'active'
     and site.source_presence_status = 'present'
    left join public.project_site_equipment_targets source
      on source.project_id = site.project_id
     and source.project_site_id = site.id
     and source.equipment_type_id = equipment.id
     and source.source_presence_status = 'present'
    where area.project_id = p_project_id
      and area.status in ('planned', 'active', 'on_hold')
      and (site.id is null or exists (
        select 1
        from public.project_site_imports latest_import
        where latest_import.project_id = p_project_id
          and latest_import.id = site.last_seen_import_id
          and latest_import.status = 'committed'
      ))
      and exists (
        select 1
        from jsonb_array_elements(p_areas) submitted_area(item)
        where (submitted_area.item->>'projectAreaId')::bigint = area.id
          and coalesce(nullif(lower(btrim(submitted_area.item->>'status')), ''), 'active') <> 'inactive'
      )
    group by area.id, equipment.id
  ) totals
  left join lateral (
    select item
    from jsonb_array_elements(p_targets) submitted(item)
    where (item->>'projectAreaId')::bigint = totals.project_area_id
      and (item->>'equipmentTypeId')::bigint = totals.equipment_type_id
    order by item->>'projectAreaId', item->>'equipmentTypeId'
    limit 1
  ) browser on true;

  -- One row per current school and active equipment type. Missing source
  -- equipment rows are an authoritative zero, never a browser-provided value.
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'projectAreaId', site.project_area_id,
      'projectSiteId', site.id,
      'equipmentTypeId', equipment.id,
      'baselineUnitCount', coalesce(source.baseline_unit_count, source.planned_unit_count, 0),
      'sourceRevision', site.source_revision,
      'sourceImportId', coalesce(source.source_import_id, site.last_seen_import_id),
      'sourcePresenceStatus', 'present'
    ) order by site.id, equipment.id
  ), '[]'::jsonb)
  into v_site_targets
  from public.project_sites site
  cross join public.project_equipment_types equipment
  left join public.project_site_equipment_targets source
    on source.project_id = site.project_id
   and source.project_site_id = site.id
   and source.equipment_type_id = equipment.id
   and source.source_presence_status = 'present'
  where site.project_id = p_project_id
    and site.status = 'active'
    and site.source_presence_status = 'present'
    and exists (
      select 1
      from public.project_site_imports latest_import
      where latest_import.project_id = p_project_id
        and latest_import.id = site.last_seen_import_id
        and latest_import.status = 'committed'
    )
    and equipment.project_id = p_project_id
    and equipment.status = 'active';

  return public.save_project_configuration_draft_registry_legacy(
    p_project_id,
    p_configuration_version_id,
    p_expected_version,
    p_expected_source_revision,
    p_reason,
    p_impact_summary,
    p_areas,
    v_targets,
    v_site_targets,
    p_actor_user_id,
    p_actor_role,
    p_actor,
    p_idempotency_key
  );
end;
$$;

revoke all on function public.save_project_configuration_draft_registry_legacy(
  bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text
) from public, anon, authenticated, service_role;
revoke all on function public.save_project_configuration_draft(
  bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text
) from public, anon, authenticated;
grant execute on function public.save_project_configuration_draft(
  bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text
) to service_role;
