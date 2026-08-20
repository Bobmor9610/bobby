-- Atomically creates one project with its area and equipment allocation plan.
-- Browser roles cannot call this function; the authenticated Worker service role can.

create or replace function public.create_project_workspace(
  p_project jsonb,
  p_areas jsonb,
  p_created_by_user_id bigint default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_project_id bigint;
  v_area_id bigint;
  v_area jsonb;
  v_target jsonb;
begin
  if jsonb_typeof(p_project) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'p_project must be a JSON object';
  end if;
  if jsonb_typeof(p_areas) is distinct from 'array' or jsonb_array_length(p_areas) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'p_areas must contain between 1 and 50 entries';
  end if;

  insert into public.projects (
    project_code,
    name,
    description,
    status,
    transport_methodology,
    installation_start_date,
    target_completion_date,
    created_by_user_id
  ) values (
    btrim(p_project->>'projectCode'),
    btrim(p_project->>'name'),
    coalesce(btrim(p_project->>'description'), ''),
    coalesce(nullif(btrim(p_project->>'status'), ''), 'draft'),
    coalesce(btrim(p_project->>'transportMethodology'), ''),
    nullif(btrim(p_project->>'installationStartDate'), '')::date,
    nullif(btrim(p_project->>'targetCompletionDate'), '')::date,
    p_created_by_user_id
  ) returning id into v_project_id;

  for v_area in select value from jsonb_array_elements(p_areas)
  loop
    if jsonb_typeof(v_area->'targets') is distinct from 'array'
      or jsonb_array_length(v_area->'targets') not between 1 and 20 then
      raise exception using errcode = '22023', message = 'Each area must contain between 1 and 20 targets';
    end if;

    insert into public.project_areas (
      project_id,
      code,
      name,
      status,
      planned_start_date,
      target_completion_date,
      allocated_team_count,
      parallel_group_code,
      sort_order
    ) values (
      v_project_id,
      btrim(v_area->>'code'),
      btrim(v_area->>'name'),
      coalesce(nullif(btrim(v_area->>'status'), ''), 'planned'),
      nullif(btrim(v_area->>'plannedStartDate'), '')::date,
      nullif(btrim(v_area->>'targetCompletionDate'), '')::date,
      coalesce((v_area->>'allocatedTeamCount')::integer, 0),
      coalesce(btrim(v_area->>'parallelGroupCode'), ''),
      coalesce((v_area->>'sortOrder')::integer, 0)
    ) returning id into v_area_id;

    for v_target in select value from jsonb_array_elements(v_area->'targets')
    loop
      insert into public.project_area_targets (
        project_id,
        project_area_id,
        equipment_type_code,
        equipment_type_name,
        unit_count,
        site_allocation_count
      ) values (
        v_project_id,
        v_area_id,
        btrim(v_target->>'equipmentTypeCode'),
        btrim(v_target->>'equipmentTypeName'),
        coalesce((v_target->>'unitCount')::integer, 0),
        coalesce((v_target->>'siteAllocationCount')::integer, 0)
      );
    end loop;
  end loop;

  return jsonb_build_object('project_id', v_project_id);
end;
$$;

revoke all on function public.create_project_workspace(jsonb, jsonb, bigint) from public;
revoke all on function public.create_project_workspace(jsonb, jsonb, bigint) from anon, authenticated;
grant execute on function public.create_project_workspace(jsonb, jsonb, bigint) to service_role;
