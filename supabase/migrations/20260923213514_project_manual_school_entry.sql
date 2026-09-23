-- Manual school entry for projects. A school can be created, edited, re-quantified,
-- deactivated and reactivated from the Projects UI. Structural commands record a
-- one-row committed "manual-entry" import so every existing reader that joins
-- last_seen_import_id to a committed import keeps working, and they publish the
-- configuration through the existing change-request chain in the same transaction.

alter table public.project_sites
  add column site_code_provisional boolean not null default false,
  add column version integer not null default 1;

alter table public.project_sites
  add constraint project_sites_version_positive check (version > 0);

create or replace function public.next_project_provisional_site_code(p_project_id bigint)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_next bigint;
begin
  select greatest(90000, coalesce(max(site.site_code::bigint), 90000)) + 1
    into v_next
  from public.project_sites site
  where site.project_id = p_project_id
    and site.site_code_provisional
    and site.site_code ~ '^[0-9]{5,12}$';

  while exists (
    select 1 from public.project_sites site
    where site.project_id = p_project_id
      and lower(btrim(site.site_code)) = v_next::text
  ) loop
    v_next := v_next + 1;
  end loop;

  return v_next::text;
end;
$$;

revoke all on function public.next_project_provisional_site_code(bigint)
  from public, anon, authenticated, service_role;

create or replace function public.publish_project_school_change(
  p_project_id bigint,
  p_site_id bigint,
  p_request_type text,
  p_reason text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_key text
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_base bigint;
  v_revision integer;
  v_areas jsonb;
  v_targets jsonb;
  v_result jsonb;
  v_config bigint;
  v_config_version integer;
  v_request bigint;
  v_request_version integer;
  v_foreign integer;
  v_prefix text := 'school:' || md5(p_key) || ':';
begin
  select id into v_base
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published';
  if v_base is null then
    return jsonb_build_object('configurationVersionId', null, 'changeRequestId', null);
  end if;

  select source_revision into v_revision from public.projects where id = p_project_id;

  select jsonb_agg(jsonb_build_object(
      'projectAreaId', area.project_area_id, 'code', area.code, 'name', area.name,
      'status', area.status, 'startDate', area.start_date,
      'targetCompletionDate', area.target_completion_date, 'teamCount', area.team_count,
      'dailyCapacity', area.daily_capacity, 'parallelGroupCode', area.parallel_group_code,
      'sortOrder', area.sort_order, 'changeStatus', 'unchanged'))
    into v_areas
  from public.project_configuration_areas area
  where area.configuration_version_id = v_base;

  select jsonb_agg(jsonb_build_object(
      'projectAreaId', target.project_area_id, 'equipmentTypeId', target.equipment_type_id,
      'unitsPerTeamDay', target.units_per_team_day, 'riskBufferPercent', target.risk_buffer_percent,
      'scheduleConstraints', target.schedule_constraints_json))
    into v_targets
  from public.project_configuration_targets target
  where target.configuration_version_id = v_base;

  -- The draft wrapper recomputes site targets from the source registry; the
  -- placeholder site-target array only satisfies its payload shape check.
  v_result := public.save_project_configuration_draft(
    p_project_id, null, 0, v_revision, p_reason, p_reason,
    coalesce(v_areas, '[]'::jsonb), coalesce(v_targets, '[]'::jsonb), '[{}]'::jsonb,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'config');
  v_config := (v_result->>'configurationVersionId')::bigint;

  select count(*) into v_foreign
  from (
    select project_site_id, equipment_type_id, baseline_unit_count
    from public.project_configuration_site_targets
    where configuration_version_id = v_config
  ) draft
  full join (
    select project_site_id, equipment_type_id, baseline_unit_count
    from public.project_configuration_site_targets
    where configuration_version_id = v_base
  ) published using (project_site_id, equipment_type_id)
  where draft.baseline_unit_count is distinct from published.baseline_unit_count
    and project_site_id <> p_site_id;
  if v_foreign > 0 then
    raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_CONFIGURATION_DRIFT';
  end if;

  v_result := public.save_project_change_request_draft(
    p_project_id, null, 0, p_request_type, v_base, v_config, p_reason, p_reason,
    jsonb_build_object('projectSiteId', p_site_id), jsonb_build_object('projectSiteId', p_site_id),
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'change');
  v_request := (v_result->>'changeRequestId')::bigint;

  select version into v_config_version from public.project_configuration_versions where id = v_config;
  perform public.propose_project_configuration(
    p_project_id, v_config, v_config_version, null, p_reason, p_reason, '{}'::jsonb, '{}'::jsonb,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'propose-config');

  select version into v_request_version from public.project_change_requests where id = v_request;
  perform public.propose_project_change_request(
    p_project_id, v_request, v_request_version, p_actor_user_id, p_actor_role, p_actor,
    v_prefix || 'propose-change');

  select version into v_request_version from public.project_change_requests where id = v_request;
  perform public.decide_project_change_request(
    p_project_id, v_request, v_request_version, 'approved', p_reason,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'approve');

  select version into v_request_version from public.project_change_requests where id = v_request;
  select version into v_config_version from public.project_configuration_versions where id = v_config;
  perform public.apply_project_change_request(
    p_project_id, v_request, v_request_version, v_config_version,
    p_actor_user_id, p_actor_role, p_actor, v_prefix || 'apply');

  return jsonb_build_object('configurationVersionId', v_config, 'changeRequestId', v_request);
end;
$$;

revoke all on function public.publish_project_school_change(bigint, bigint, text, text, bigint, text, jsonb, text)
  from public, anon, authenticated, service_role;

create or replace function public.manage_project_school(
  p_project_id bigint,
  p_site_id bigint,
  p_command jsonb,
  p_expected_version integer,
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
  v_type text := lower(btrim(coalesce(p_command->>'type', '')));
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_reason text := btrim(coalesce(p_command->>'reason', ''));
  v_command_type constant text := 'manage_project_school';
  v_payload text;
  v_fingerprint text;
  v_receipt_fingerprint text;
  v_replayed jsonb;
  v_project public.projects%rowtype;
  v_site public.project_sites%rowtype;
  v_before jsonb := '{}'::jsonb;
  v_after jsonb;
  v_quantities jsonb := coalesce(p_command->'quantities', '[]'::jsonb);
  v_import_id uuid;
  v_revision integer;
  v_code text := btrim(coalesce(p_command->>'siteCode', ''));
  v_provisional boolean := false;
  v_area_id bigint;
  v_city_id bigint;
  v_latitude numeric;
  v_longitude numeric;
  v_item jsonb;
  v_minimum integer;
  v_request_type text;
  v_publication jsonb := jsonb_build_object('configurationVersionId', null, 'changeRequestId', null);
  v_result jsonb;
begin
  if v_type not in ('create', 'update_details', 'set_quantities', 'deactivate', 'reactivate') then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_COMMAND_INVALID';
  end if;
  if char_length(v_key) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or v_role not in ('admin', 'operations_manager')
     or (v_role <> 'admin' and v_type <> 'update_details')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (actor.role = v_role or exists (
           select 1 from public.user_workspace_roles workspace_role
           where workspace_role.user_id = actor.id and workspace_role.role = v_role))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_SCHOOL_ACCESS_DENIED';
  end if;
  if v_type <> 'update_details' and char_length(v_reason) not between 10 and 1000 then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_REASON_REQUIRED';
  end if;
  if (v_type = 'create' and p_site_id is not null)
     or (v_type <> 'create' and (coalesce(p_site_id, 0) <= 0 or p_expected_version is null)) then
    raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_COMMAND_INVALID';
  end if;

  v_payload := jsonb_build_object(
    'projectId', p_project_id, 'siteId', p_site_id, 'command', p_command,
    'expectedVersion', p_expected_version, 'actorUserId', p_actor_user_id, 'actorRole', v_role
  )::text;
  -- 64 lowercase hex characters, matching the receipt and import checks.
  v_fingerprint := md5(v_payload) || md5('rentit-project-school:' || v_payload);

  select * into v_project from public.projects where id = p_project_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = v_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if v_type in ('create', 'set_quantities', 'reactivate') then
    if jsonb_typeof(v_quantities) <> 'array'
       or jsonb_array_length(v_quantities) not between 1 and 50
       or exists (
         select 1 from jsonb_array_elements(v_quantities) source(item)
         where jsonb_typeof(item) <> 'object'
            or jsonb_typeof(item->'equipmentTypeId') <> 'number'
            or jsonb_typeof(item->'units') <> 'number'
            or (item->>'units')::numeric <> trunc((item->>'units')::numeric)
            or (item->>'units')::numeric not between 0 and 100000
            or not exists (
              select 1 from public.project_equipment_types equipment
              where equipment.project_id = p_project_id
                and equipment.id = (item->>'equipmentTypeId')::bigint
                and equipment.status = 'active')
       )
       or (select count(*) from jsonb_array_elements(v_quantities))
          <> (select count(distinct item->>'equipmentTypeId') from jsonb_array_elements(v_quantities) source(item))
    then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_QUANTITIES_INVALID';
    end if;
  end if;

  if v_type <> 'create' then
    select * into v_site
    from public.project_sites
    where project_id = p_project_id and id = p_site_id and site_type = 'school'
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_SCHOOL_NOT_FOUND';
    end if;
    if v_site.version <> p_expected_version then
      raise exception using errcode = '40001', message = 'PROJECT_SCHOOL_VERSION_CONFLICT';
    end if;
    v_before := jsonb_build_object(
      'siteCode', v_site.site_code, 'siteCodeProvisional', v_site.site_code_provisional,
      'name', v_site.name, 'status', v_site.status, 'version', v_site.version,
      'projectAreaCityId', v_site.project_area_city_id,
      'baselines', (
        select coalesce(jsonb_object_agg(target.equipment_type_id::text, target.baseline_unit_count), '{}'::jsonb)
        from public.project_site_equipment_targets target
        where target.project_site_id = p_site_id));
  end if;

  if v_type in ('create', 'update_details') then
    if char_length(btrim(coalesce(p_command->>'name', ''))) not between 1 and 300 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_NAME_REQUIRED';
    end if;
    if char_length(v_code) > 80 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_CODE_INVALID';
    end if;
    v_area_id := case when v_type = 'create'
      then nullif(p_command->>'projectAreaId', '')::bigint
      else v_site.project_area_id end;
    if v_type = 'create' and not exists (
      select 1 from public.project_areas area
      where area.project_id = p_project_id and area.id = v_area_id
        and area.status in ('planned', 'active', 'on_hold')
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_AREA_INVALID';
    end if;
    v_city_id := nullif(p_command->>'projectAreaCityId', '')::bigint;
    if v_city_id is not null and not exists (
      select 1 from public.project_area_cities city
      where city.project_id = p_project_id and city.project_area_id = v_area_id
        and city.id = v_city_id and city.status = 'active'
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_CITY_INVALID';
    end if;
    v_latitude := nullif(p_command->>'latitude', '')::numeric;
    v_longitude := nullif(p_command->>'longitude', '')::numeric;
    if (v_latitude is null) <> (v_longitude is null)
       or v_latitude not between -90 and 90
       or v_longitude not between -180 and 180 then
      raise exception using errcode = '22023', message = 'PROJECT_SCHOOL_LOCATION_INVALID';
    end if;

    if v_code = '' then
      if v_type = 'create' then
        v_code := public.next_project_provisional_site_code(p_project_id);
        v_provisional := true;
      else
        v_code := v_site.site_code;
        v_provisional := v_site.site_code_provisional;
      end if;
    elsif v_type = 'update_details' and lower(v_code) = lower(btrim(v_site.site_code)) then
      v_provisional := v_site.site_code_provisional;
    else
      v_provisional := false;
    end if;

    if exists (
      select 1 from public.project_sites other
      where other.project_id = p_project_id
        and lower(btrim(other.site_code)) = lower(v_code)
        and other.id is distinct from p_site_id
    ) then
      raise exception using errcode = '23505', message = 'PROJECT_SCHOOL_CODE_DUPLICATE';
    end if;
  end if;

  if v_type = 'deactivate' then
    if v_site.status <> 'active' then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ALREADY_INACTIVE';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.project_site_id = p_site_id
        and greatest(equipment.delivered_unit_count, equipment.installed_unit_count, equipment.accepted_unit_count) > 0
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_HAS_EXECUTION';
    end if;
    if exists (
      select 1 from public.project_site_executions execution
      where execution.project_id = p_project_id and execution.project_site_id = p_site_id
        and execution.stage <> 'unassigned'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ASSIGNED';
    end if;
  end if;

  if v_type = 'reactivate' and v_site.status <> 'inactive' then
    raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_ALREADY_ACTIVE';
  end if;

  if v_type = 'set_quantities' then
    for v_item in select value from jsonb_array_elements(v_quantities) loop
      select coalesce(max(greatest(
          equipment.delivered_unit_count, equipment.installed_unit_count, equipment.accepted_unit_count)), 0)::integer
        into v_minimum
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id
        and equipment.project_site_id = p_site_id
        and equipment.equipment_type_id = (v_item->>'equipmentTypeId')::bigint;
      if (v_item->>'units')::integer < v_minimum then
        raise exception using errcode = '23514', message = 'PROJECT_SCHOOL_QUANTITY_BELOW_EXECUTED';
      end if;
    end loop;
  end if;

  if v_type <> 'update_details' then
    v_revision := v_project.source_revision + 1;
    update public.projects set source_revision = v_revision, updated_at = now() where id = p_project_id;

    insert into public.project_site_imports (
      id, project_id, file_name, content_sha256, status, source_revision,
      row_count, valid_row_count, error_count, warning_count, added_count, updated_count,
      unchanged_count, missing_count, unique_school_count, window_unit_count, split_unit_count,
      variance_reason, previewed_by_user_id, committed_by_user_id, previewed_at, expires_at, committed_at
    ) values (
      gen_random_uuid(), p_project_id, 'manual-entry', v_fingerprint, 'committed', v_revision,
      1, 1, 0, 0, case when v_type = 'create' then 1 else 0 end, case when v_type = 'create' then 0 else 1 end,
      0, 0, 1,
      coalesce((select sum((item->>'units')::integer) from jsonb_array_elements(v_quantities) source(item)
        join public.project_equipment_types equipment on equipment.id = (item->>'equipmentTypeId')::bigint
        where equipment.code = 'window'), 0),
      coalesce((select sum((item->>'units')::integer) from jsonb_array_elements(v_quantities) source(item)
        join public.project_equipment_types equipment on equipment.id = (item->>'equipmentTypeId')::bigint
        where equipment.code = 'split'), 0),
      v_reason, p_actor_user_id, p_actor_user_id, now(), now(), now()
    ) returning id into v_import_id;
  end if;

  if v_type = 'create' then
    insert into public.project_sites (
      project_id, project_area_id, project_area_city_id, site_code, site_code_provisional, site_type,
      name, address, latitude, longitude, contact_name, contact_phone,
      engineer_name, engineer_phone, supervisor_name, supervisor_phone, guard_name, guard_phone,
      notes, education_office, status, last_seen_import_id, source_presence_status,
      source_fingerprint, source_revision, version
    ) values (
      p_project_id, v_area_id, v_city_id, v_code, v_provisional, 'school',
      btrim(p_command->>'name'), left(btrim(coalesce(p_command->>'address', '')), 500), v_latitude, v_longitude,
      left(btrim(coalesce(p_command->>'contactName', '')), 200), left(btrim(coalesce(p_command->>'contactPhone', '')), 40),
      left(btrim(coalesce(p_command->>'engineerName', '')), 200), left(btrim(coalesce(p_command->>'engineerPhone', '')), 40),
      left(btrim(coalesce(p_command->>'supervisorName', '')), 200), left(btrim(coalesce(p_command->>'supervisorPhone', '')), 40),
      left(btrim(coalesce(p_command->>'guardName', '')), 200), left(btrim(coalesce(p_command->>'guardPhone', '')), 40),
      left(btrim(coalesce(p_command->>'notes', '')), 2000), left(btrim(coalesce(p_command->>'educationOffice', '')), 200),
      'active', v_import_id, 'present', '', v_revision, 1
    ) returning * into v_site;

    insert into public.project_site_equipment_targets (
      project_id, project_site_id, equipment_type_id, equipment_type_code,
      planned_unit_count, baseline_unit_count, source_import_id, source_presence_status
    )
    select p_project_id, v_site.id, equipment.id, equipment.code,
           coalesce(requested.units, 0), coalesce(requested.units, 0), v_import_id, 'present'
    from public.project_equipment_types equipment
    left join (
      select (item->>'equipmentTypeId')::bigint as equipment_type_id, (item->>'units')::integer as units
      from jsonb_array_elements(v_quantities) source(item)
    ) requested on requested.equipment_type_id = equipment.id
    where equipment.project_id = p_project_id and equipment.status = 'active';
  elsif v_type = 'update_details' then
    update public.project_sites
    set name = btrim(p_command->>'name'),
        site_code = v_code,
        site_code_provisional = v_provisional,
        project_area_city_id = v_city_id,
        education_office = left(btrim(coalesce(p_command->>'educationOffice', '')), 200),
        address = left(btrim(coalesce(p_command->>'address', '')), 500),
        latitude = v_latitude,
        longitude = v_longitude,
        contact_name = left(btrim(coalesce(p_command->>'contactName', '')), 200),
        contact_phone = left(btrim(coalesce(p_command->>'contactPhone', '')), 40),
        engineer_name = left(btrim(coalesce(p_command->>'engineerName', '')), 200),
        engineer_phone = left(btrim(coalesce(p_command->>'engineerPhone', '')), 40),
        supervisor_name = left(btrim(coalesce(p_command->>'supervisorName', '')), 200),
        supervisor_phone = left(btrim(coalesce(p_command->>'supervisorPhone', '')), 40),
        guard_name = left(btrim(coalesce(p_command->>'guardName', '')), 200),
        guard_phone = left(btrim(coalesce(p_command->>'guardPhone', '')), 40),
        notes = left(btrim(coalesce(p_command->>'notes', '')), 2000),
        version = version + 1,
        updated_at = now()
    where id = p_site_id
    returning * into v_site;
  else
    if v_type = 'deactivate' then
      update public.project_site_equipment_targets
      set planned_unit_count = 0, baseline_unit_count = 0, source_import_id = v_import_id
      where project_site_id = p_site_id;
    else
      insert into public.project_site_equipment_targets (
        project_id, project_site_id, equipment_type_id, equipment_type_code,
        planned_unit_count, baseline_unit_count, source_import_id, source_presence_status
      )
      select p_project_id, p_site_id, equipment.id, equipment.code,
             (item->>'units')::integer, (item->>'units')::integer, v_import_id, 'present'
      from jsonb_array_elements(v_quantities) source(item)
      join public.project_equipment_types equipment
        on equipment.project_id = p_project_id and equipment.id = (item->>'equipmentTypeId')::bigint
      on conflict (project_site_id, equipment_type_id) do update
      set planned_unit_count = excluded.planned_unit_count,
          baseline_unit_count = excluded.baseline_unit_count,
          source_import_id = excluded.source_import_id,
          source_presence_status = 'present';
    end if;

    update public.project_sites
    set status = case v_type when 'deactivate' then 'inactive' when 'reactivate' then 'active' else status end,
        last_seen_import_id = v_import_id,
        source_presence_status = 'present',
        source_revision = v_revision,
        version = version + 1,
        updated_at = now()
    where id = p_site_id
    returning * into v_site;
  end if;

  if v_type <> 'update_details' then
    v_request_type := case when v_type = 'set_quantities' then 'quantity' else 'site' end;
    v_publication := public.publish_project_school_change(
      p_project_id, v_site.id, v_request_type, v_reason,
      p_actor_user_id, v_role, p_actor, v_key);
  end if;

  v_after := jsonb_build_object(
    'siteCode', v_site.site_code, 'siteCodeProvisional', v_site.site_code_provisional,
    'name', v_site.name, 'status', v_site.status, 'version', v_site.version,
    'projectAreaCityId', v_site.project_area_city_id,
    'baselines', (
      select coalesce(jsonb_object_agg(target.equipment_type_id::text, target.baseline_unit_count), '{}'::jsonb)
      from public.project_site_equipment_targets target
      where target.project_site_id = v_site.id));

  v_result := jsonb_build_object(
    'siteId', v_site.id,
    'siteCode', v_site.site_code,
    'siteCodeProvisional', v_site.site_code_provisional,
    'status', v_site.status,
    'version', v_site.version,
    'configurationVersionId', v_publication->'configurationVersionId',
    'changeRequestId', v_publication->'changeRequestId');

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_school', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project_site', v_site.id::text, v_site.name,
    'project_school_' || v_type, v_before, v_after,
    jsonb_build_object(
      'projectId', p_project_id, 'reason', v_reason, 'idempotencyKey', v_key,
      'configurationVersionId', v_publication->'configurationVersionId',
      'changeRequestId', v_publication->'changeRequestId',
      'requestId', left(coalesce(p_actor->'requestMetadata'->>'requestId', ''), 100)),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, v_command_type, v_key, v_fingerprint, v_result
  );

  return v_result;
end;
$$;

revoke all on function public.manage_project_school(bigint, bigint, jsonb, integer, bigint, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.manage_project_school(bigint, bigint, jsonb, integer, bigint, text, jsonb, text)
  to service_role;
