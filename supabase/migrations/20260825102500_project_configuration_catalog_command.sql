-- Backend-only project catalog mutation. Catalog rows keep stable identities;
-- omitted rows are rejected and explicit canceled/inactive states replace deletion.

alter table public.projects
  add column configuration_catalog_version integer not null default 1,
  add constraint projects_configuration_catalog_version_positive
    check (configuration_catalog_version > 0);

alter table public.project_command_receipts
  add column command_fingerprint text,
  add constraint project_command_receipts_fingerprint_valid
    check (command_fingerprint is null or command_fingerprint ~ '^[0-9a-f]{64}$');

create or replace function public.save_project_configuration_catalog(
  p_project_id bigint,
  p_expected_catalog_version integer,
  p_areas jsonb,
  p_equipment_types jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_idempotency_key text,
  p_command_fingerprint text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p_command_type constant text := 'save_project_configuration_catalog';
  v_project public.projects%rowtype;
  v_item jsonb;
  v_id bigint;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_equipment_types, 'null'::jsonb)) <> 'array'
     or jsonb_array_length(p_areas) > 200
     or jsonb_array_length(p_equipment_types) > 200
     or v_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select command_fingerprint, result into v_receipt_fingerprint, v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then
      if v_receipt_fingerprint is distinct from v_fingerprint then
        raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
      end if;
      return v_replayed;
    end if;
  end if;

  if p_expected_catalog_version is null
     or p_expected_catalog_version <> v_project.configuration_catalog_version then
    raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT';
  end if;

  if exists (select 1 from jsonb_array_elements(p_areas) source(item) where jsonb_typeof(item) <> 'object')
     or exists (select 1 from jsonb_array_elements(p_equipment_types) source(item) where jsonb_typeof(item) <> 'object') then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  -- Validate the bounded scalar contract before any catalog row is touched.
  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where jsonb_typeof(item->'code') <> 'string'
       or char_length(btrim(item->>'code')) not between 1 and 80
       or jsonb_typeof(item->'name') <> 'string'
       or char_length(btrim(item->>'name')) not between 1 and 160
       or jsonb_typeof(item->'status') <> 'string'
       or lower(btrim(item->>'status')) not in ('draft','planned','active','on_hold','completed','canceled')
       or jsonb_typeof(item->'teamCount') <> 'number'
       or (item->>'teamCount')::numeric <> trunc((item->>'teamCount')::numeric)
       or (item->>'teamCount')::numeric not between 0 and 2147483647
       or jsonb_typeof(item->'sortOrder') <> 'number'
       or (item->>'sortOrder')::numeric <> trunc((item->>'sortOrder')::numeric)
       or (item->>'sortOrder')::numeric not between 0 and 2147483647
       or (item ? 'parallelGroupCode' and jsonb_typeof(item->'parallelGroupCode') not in ('string','null'))
       or char_length(btrim(coalesce(item->>'parallelGroupCode',''))) > 40
       or (item ? 'projectAreaId' and jsonb_typeof(item->'projectAreaId') not in ('number','null'))
       or (jsonb_typeof(item->'projectAreaId') = 'number' and ((item->>'projectAreaId')::numeric <> trunc((item->>'projectAreaId')::numeric) or (item->>'projectAreaId')::numeric <= 0))
       or (item ? 'startDate' and jsonb_typeof(item->'startDate') not in ('string','null'))
       or (item ? 'targetCompletionDate' and jsonb_typeof(item->'targetCompletionDate') not in ('string','null'))
       or (item ? 'startDate' and item->>'startDate' is not null and item->>'startDate' !~ '^\d{4}-\d{2}-\d{2}$')
       or (item ? 'targetCompletionDate' and item->>'targetCompletionDate' is not null and item->>'targetCompletionDate' !~ '^\d{4}-\d{2}-\d{2}$')
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    where item ? 'metadata'
       or item ? 'metadataJson'
       or jsonb_typeof(item->'code') <> 'string'
       or char_length(btrim(item->>'code')) not between 1 and 80
       or jsonb_typeof(item->'nameAr') <> 'string'
       or char_length(btrim(item->>'nameAr')) not between 1 and 160
       or jsonb_typeof(item->'nameEn') <> 'string'
       or char_length(btrim(item->>'nameEn')) not between 1 and 160
       or jsonb_typeof(item->'unitName') <> 'string'
       or char_length(btrim(item->>'unitName')) not between 1 and 40
       or jsonb_typeof(item->'status') <> 'string'
       or lower(btrim(item->>'status')) not in ('active','inactive')
       or jsonb_typeof(item->'sortOrder') <> 'number'
       or (item->>'sortOrder')::numeric <> trunc((item->>'sortOrder')::numeric)
       or (item->>'sortOrder')::numeric not between 0 and 2147483647
       or (item ? 'equipmentTypeId' and jsonb_typeof(item->'equipmentTypeId') not in ('number','null'))
       or (jsonb_typeof(item->'equipmentTypeId') = 'number' and ((item->>'equipmentTypeId')::numeric <> trunc((item->>'equipmentTypeId')::numeric) or (item->>'equipmentTypeId')::numeric <= 0))
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    where item->>'projectAreaId' is not null
      and not exists (
        select 1 from public.project_areas area
        where area.project_id = p_project_id and area.id = (item->>'projectAreaId')::bigint
      )
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    where item->>'equipmentTypeId' is not null
      and not exists (
        select 1 from public.project_equipment_types equipment
        where equipment.project_id = p_project_id and equipment.id = (item->>'equipmentTypeId')::bigint
      )
  ) then
    raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_CATALOG_ITEM_NOT_FOUND';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by item->>'projectAreaId' having item->>'projectAreaId' is not null and count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by lower(btrim(item->>'code')) having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_areas) source(item)
    group by lower(btrim(item->>'name')) having count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    group by item->>'equipmentTypeId' having item->>'equipmentTypeId' is not null and count(*) > 1
  ) or exists (
    select 1 from jsonb_array_elements(p_equipment_types) source(item)
    group by lower(btrim(item->>'code')) having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end if;

  if (select count(*) from public.project_areas where project_id = p_project_id)
       <> (select count(*) from jsonb_array_elements(p_areas) source(item) where item->>'projectAreaId' is not null)
     or (select count(*) from public.project_equipment_types where project_id = p_project_id)
       <> (select count(*) from jsonb_array_elements(p_equipment_types) source(item) where item->>'equipmentTypeId' is not null) then
    raise exception using errcode = 'P0001', message = 'PROJECT_CONFIGURATION_CATALOG_INCOMPLETE';
  end if;

  -- A referenced equipment identity is part of historical/source meaning. Its
  -- semantic fields cannot drift; status and ordering remain current catalog state.
  if exists (
    select 1
    from jsonb_array_elements(p_equipment_types) source(item)
    join public.project_equipment_types equipment
      on equipment.project_id = p_project_id
     and equipment.id = (item->>'equipmentTypeId')::bigint
    where item->>'equipmentTypeId' is not null
      and (
        equipment.code is distinct from btrim(item->>'code')
        or equipment.name_ar is distinct from btrim(item->>'nameAr')
        or equipment.name_en is distinct from btrim(item->>'nameEn')
        or equipment.unit_name is distinct from btrim(item->>'unitName')
      )
      and (
        exists (select 1 from public.project_configuration_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
        or exists (select 1 from public.project_configuration_site_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
        or exists (select 1 from public.project_site_equipment_targets target where target.project_id = p_project_id and target.equipment_type_id = equipment.id)
      )
  ) then
    raise exception using errcode = 'P0001', message = 'PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED';
  end if;

  select jsonb_build_object(
    'catalogVersion', v_project.configuration_catalog_version,
    'areas', coalesce((select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.planned_start_date,
      'targetCompletionDate', area.target_completion_date,
      'teamCount', area.allocated_team_count, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order
    ) order by area.sort_order, area.id) from public.project_areas area where area.project_id = p_project_id), '[]'::jsonb),
    'equipmentTypes', coalesce((select jsonb_agg(jsonb_build_object(
      'equipmentTypeId', equipment.id, 'code', equipment.code,
      'nameAr', equipment.name_ar, 'nameEn', equipment.name_en,
      'unitName', equipment.unit_name, 'status', equipment.status,
      'sortOrder', equipment.sort_order
    ) order by equipment.sort_order, equipment.id) from public.project_equipment_types equipment where equipment.project_id = p_project_id), '[]'::jsonb)
  ) into v_before;

  begin
    for v_item in select item from jsonb_array_elements(p_areas) source(item)
    loop
      if v_item->>'projectAreaId' is null then
        insert into public.project_areas (
          project_id, code, name, status, planned_start_date,
          target_completion_date, allocated_team_count, parallel_group_code, sort_order
        ) values (
          p_project_id, btrim(v_item->>'code'), btrim(v_item->>'name'), lower(btrim(v_item->>'status')),
          nullif(v_item->>'startDate','')::date, nullif(v_item->>'targetCompletionDate','')::date,
          (v_item->>'teamCount')::integer, btrim(coalesce(v_item->>'parallelGroupCode','')),
          (v_item->>'sortOrder')::integer
        ) returning id into v_id;
      else
        update public.project_areas
        set code = btrim(v_item->>'code'),
            name = btrim(v_item->>'name'),
            status = lower(btrim(v_item->>'status')),
            planned_start_date = nullif(v_item->>'startDate','')::date,
            target_completion_date = nullif(v_item->>'targetCompletionDate','')::date,
            allocated_team_count = (v_item->>'teamCount')::integer,
            parallel_group_code = btrim(coalesce(v_item->>'parallelGroupCode','')),
            sort_order = (v_item->>'sortOrder')::integer,
            updated_at = now()
        where project_id = p_project_id and id = (v_item->>'projectAreaId')::bigint;
      end if;
    end loop;

    for v_item in select item from jsonb_array_elements(p_equipment_types) source(item)
    loop
      if v_item->>'equipmentTypeId' is null then
        insert into public.project_equipment_types (
          project_id, code, name_ar, name_en, unit_name, status, sort_order
        ) values (
          p_project_id, btrim(v_item->>'code'), btrim(v_item->>'nameAr'), btrim(v_item->>'nameEn'),
          btrim(v_item->>'unitName'), lower(btrim(v_item->>'status')), (v_item->>'sortOrder')::integer
        ) returning id into v_id;
      else
        update public.project_equipment_types
        set code = btrim(v_item->>'code'),
            name_ar = btrim(v_item->>'nameAr'),
            name_en = btrim(v_item->>'nameEn'),
            unit_name = btrim(v_item->>'unitName'),
            status = lower(btrim(v_item->>'status')),
            sort_order = (v_item->>'sortOrder')::integer,
            updated_at = now()
        where project_id = p_project_id and id = (v_item->>'equipmentTypeId')::bigint;
      end if;
    end loop;
  exception
    when data_exception or integrity_constraint_violation then
      raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID';
  end;

  update public.projects
  set configuration_catalog_version = configuration_catalog_version + 1,
      updated_at = now()
  where id = p_project_id
  returning * into v_project;

  select jsonb_build_object(
    'catalogVersion', v_project.configuration_catalog_version,
    'areas', coalesce((select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.planned_start_date,
      'targetCompletionDate', area.target_completion_date,
      'teamCount', area.allocated_team_count, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order
    ) order by area.sort_order, area.id) from public.project_areas area where area.project_id = p_project_id), '[]'::jsonb),
    'equipmentTypes', coalesce((select jsonb_agg(jsonb_build_object(
      'equipmentTypeId', equipment.id, 'code', equipment.code,
      'nameAr', equipment.name_ar, 'nameEn', equipment.name_en,
      'unitName', equipment.unit_name, 'status', equipment.status,
      'sortOrder', equipment.sort_order
    ) order by equipment.sort_order, equipment.id) from public.project_equipment_types equipment where equipment.project_id = p_project_id), '[]'::jsonb)
  ) into v_result;

  v_after := v_result;
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration_catalog', p_actor_user_id,
    coalesce(p_actor->>'name',''), coalesce(p_actor->>'email',''), 'admin',
    'project_configuration_catalog', p_project_id::text, v_project.name,
    'project_configuration_catalog_saved', v_before, v_after,
    jsonb_build_object(
      'projectId', p_project_id,
      'idempotencyKey', v_key,
      'requestId', left(coalesce(p_actor->>'requestId',''), 100)
    ),
    coalesce(p_actor->>'ipAddress',''), coalesce(p_actor->>'userAgent','')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key,
      command_fingerprint, result
    ) values (
      p_project_id, p_actor_user_id, p_command_type, v_key,
      v_fingerprint, v_result
    );
  end if;

  return v_result;
end;
$$;

revoke all on function public.save_project_configuration_catalog(
  bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text
) from public, anon, authenticated;
grant execute on function public.save_project_configuration_catalog(
  bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text
) to service_role;

comment on column public.projects.configuration_catalog_version is
  'Optimistic version for the project area and equipment catalog.';
comment on function public.save_project_configuration_catalog(bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text) is
  'Admin-only full catalog save. Rows are never deleted; explicit canceled/inactive states preserve stable references. Published area attributes remain owned by immutable configuration snapshots.';
