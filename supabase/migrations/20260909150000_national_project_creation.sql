-- Additive replacement for the original project-creation RPC.
-- New projects are source-neutral: geography is selected from the canonical
-- operational region catalog and all equipment target rows start at zero.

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
  v_scope_type text;
  v_country_code text;
  v_scope_region_code text;
  v_region_code text;
  v_unit_count integer;
  v_site_allocation_count integer;
begin
  if jsonb_typeof(p_project) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'p_project must be a JSON object';
  end if;
  if jsonb_typeof(p_areas) is distinct from 'array' or jsonb_array_length(p_areas) not between 1 and 50 then
    raise exception using errcode = '22023', message = 'p_areas must contain between 1 and 50 entries';
  end if;

  v_scope_type := lower(btrim(coalesce(nullif(p_project->>'scopeType', ''), 'national')));
  v_country_code := upper(btrim(coalesce(nullif(p_project->>'countryCode', ''), 'SA')));
  v_scope_region_code := nullif(lower(btrim(coalesce(p_project->>'scopeRegionCode', ''))), '');
  if v_scope_type not in ('national', 'regional')
     or v_country_code !~ '^[A-Z]{2}$'
     or (v_scope_type = 'regional' and v_scope_region_code is null)
     or (v_scope_type = 'national' and v_scope_region_code is not null) then
    raise exception using errcode = '22023', message = 'Project scope must be national or a selected regional scope';
  end if;
  if v_scope_region_code is not null and not exists (
    select 1 from public.operational_regions region
    where region.code = v_scope_region_code and region.is_active
  ) then
    raise exception using errcode = '22023', message = 'scopeRegionCode must identify an active canonical region';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'code') is distinct from 'string'
      or btrim(item->>'code') = ''
      or jsonb_typeof(item->'name') is distinct from 'string'
      or btrim(item->>'name') = ''
      or jsonb_typeof(item->'regionCode') is distinct from 'string'
      or btrim(item->>'regionCode') = ''
      or jsonb_typeof(item->'targets') is distinct from 'array'
      or jsonb_array_length(item->'targets') not between 1 and 20
  ) then
    raise exception using errcode = '22023', message = 'Each area requires a canonical region and 1 to 20 targets';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where not exists (
      select 1 from public.operational_regions region
      where region.code = lower(btrim(item->>'regionCode')) and region.is_active
    )
  ) then
    raise exception using errcode = '22023', message = 'Every project area must use an active canonical region';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by lower(btrim(item->>'regionCode')) having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'A project may contain one area per canonical region';
  end if;
  if v_scope_type = 'regional' and exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where lower(btrim(item->>'regionCode')) <> v_scope_region_code
  ) then
    raise exception using errcode = '22023', message = 'Regional projects may contain only their selected region';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) area(item)
    cross join lateral jsonb_array_elements(area.item->'targets') target(value)
    where jsonb_typeof(target.value) is distinct from 'object'
      or jsonb_typeof(target.value->'equipmentTypeCode') is distinct from 'string'
      or btrim(target.value->>'equipmentTypeCode') = ''
      or jsonb_typeof(target.value->'equipmentTypeName') is distinct from 'string'
      or btrim(target.value->>'equipmentTypeName') = ''
      or jsonb_typeof(target.value->'unitCount') is distinct from 'number'
      or jsonb_typeof(target.value->'siteAllocationCount') is distinct from 'number'
      or (target.value->>'unitCount')::numeric <> trunc((target.value->>'unitCount')::numeric)
      or (target.value->>'siteAllocationCount')::numeric <> trunc((target.value->>'siteAllocationCount')::numeric)
      or (target.value->>'unitCount')::integer <> 0
      or (target.value->>'siteAllocationCount')::integer <> 0
  ) then
    raise exception using errcode = '22023', message = 'New project equipment targets must be zero placeholders';
  end if;

  insert into public.projects (
    project_code, name, description, status, transport_methodology,
    installation_start_date, target_completion_date, created_by_user_id,
    scope_type, country_code, scope_region_code
  ) values (
    btrim(p_project->>'projectCode'),
    btrim(p_project->>'name'),
    coalesce(btrim(p_project->>'description'), ''),
    coalesce(nullif(btrim(p_project->>'status'), ''), 'draft'),
    coalesce(btrim(p_project->>'transportMethodology'), ''),
    nullif(btrim(p_project->>'installationStartDate'), '')::date,
    nullif(btrim(p_project->>'targetCompletionDate'), '')::date,
    p_created_by_user_id,
    v_scope_type,
    v_country_code,
    v_scope_region_code
  ) returning id into v_project_id;

  for v_area in select value from jsonb_array_elements(p_areas)
  loop
    v_region_code := lower(btrim(v_area->>'regionCode'));
    insert into public.project_areas (
      project_id, code, name, status, planned_start_date,
      target_completion_date, allocated_team_count, parallel_group_code,
      sort_order, region_code
    ) values (
      v_project_id,
      btrim(v_area->>'code'),
      btrim(v_area->>'name'),
      coalesce(nullif(btrim(v_area->>'status'), ''), 'planned'),
      nullif(btrim(v_area->>'plannedStartDate'), '')::date,
      nullif(btrim(v_area->>'targetCompletionDate'), '')::date,
      coalesce((v_area->>'allocatedTeamCount')::integer, 0),
      coalesce(btrim(v_area->>'parallelGroupCode'), ''),
      coalesce((v_area->>'sortOrder')::integer, 0),
      v_region_code
    ) returning id into v_area_id;

    for v_target in select value from jsonb_array_elements(v_area->'targets')
    loop
      v_unit_count := (v_target->>'unitCount')::integer;
      v_site_allocation_count := (v_target->>'siteAllocationCount')::integer;
      insert into public.project_area_targets (
        project_id, project_area_id, equipment_type_code,
        equipment_type_name, unit_count, site_allocation_count
      ) values (
        v_project_id, v_area_id, btrim(v_target->>'equipmentTypeCode'),
        btrim(v_target->>'equipmentTypeName'), v_unit_count, v_site_allocation_count
      );
    end loop;
  end loop;

  return jsonb_build_object('project_id', v_project_id);
end;
$$;

revoke all on function public.create_project_workspace(jsonb, jsonb, bigint) from public;
revoke all on function public.create_project_workspace(jsonb, jsonb, bigint) from anon, authenticated;
grant execute on function public.create_project_workspace(jsonb, jsonb, bigint) to service_role;
