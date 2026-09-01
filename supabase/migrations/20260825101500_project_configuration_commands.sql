-- Backend-only atomic commands for immutable project configuration snapshots.
-- Draft snapshots may be replaced as a unit. Publication validates and stamps
-- the operational baseline without deleting source-import or execution history.

create or replace function public.assert_project_configuration_ready(
  p_project_id bigint,
  p_configuration_version_id bigint
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_target_total numeric;
  v_site_total numeric;
begin
  if not exists (
      select 1
      from public.project_configuration_areas area_snapshot
      where area_snapshot.project_id = p_project_id
        and area_snapshot.configuration_version_id = p_configuration_version_id
    )
    or not exists (
      select 1
      from public.project_configuration_targets target
      where target.project_id = p_project_id
        and target.configuration_version_id = p_configuration_version_id
    )
    or not exists (
      select 1
      from public.project_configuration_site_targets site_target
      where site_target.project_id = p_project_id
        and site_target.configuration_version_id = p_configuration_version_id
    ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  -- Every currently operable area must be represented by an active snapshot.
  if exists (
    select 1
    from public.project_areas area
    where area.project_id = p_project_id
      and area.status in ('planned', 'active', 'on_hold')
      and not exists (
        select 1
        from public.project_configuration_areas area_snapshot
        where area_snapshot.configuration_version_id = p_configuration_version_id
          and area_snapshot.project_id = area.project_id
          and area_snapshot.project_area_id = area.id
          and area_snapshot.status <> 'inactive'
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  -- A complete version explicitly carries each active equipment type per area.
  if exists (
    select 1
    from public.project_configuration_areas area_snapshot
    cross join public.project_equipment_types equipment
    where area_snapshot.project_id = p_project_id
      and area_snapshot.configuration_version_id = p_configuration_version_id
      and area_snapshot.status <> 'inactive'
      and equipment.project_id = p_project_id
      and equipment.status = 'active'
      and not exists (
        select 1
        from public.project_configuration_targets target
        where target.configuration_version_id = p_configuration_version_id
          and target.project_area_id = area_snapshot.project_area_id
          and target.equipment_type_id = equipment.id
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  -- Every active, present school has an explicit baseline for every active type.
  if exists (
    select 1
    from public.project_sites site
    join public.project_configuration_areas area_snapshot
      on area_snapshot.project_id = site.project_id
     and area_snapshot.configuration_version_id = p_configuration_version_id
     and area_snapshot.project_area_id = site.project_area_id
     and area_snapshot.status <> 'inactive'
    cross join public.project_equipment_types equipment
    where site.project_id = p_project_id
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and equipment.project_id = p_project_id
      and equipment.status = 'active'
      and not exists (
        select 1
        from public.project_configuration_site_targets site_target
        where site_target.configuration_version_id = p_configuration_version_id
          and site_target.project_site_id = site.id
          and site_target.equipment_type_id = equipment.id
          and site_target.project_area_id = site.project_area_id
          and site_target.source_presence_status = 'present'
          and site_target.source_import_id is not null
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  -- No inactive/unowned equipment or mismatched site/area may enter a release.
  if exists (
      select 1
      from public.project_configuration_targets target
      left join public.project_equipment_types equipment
        on equipment.project_id = target.project_id
       and equipment.id = target.equipment_type_id
      where target.project_id = p_project_id
        and target.configuration_version_id = p_configuration_version_id
        and (equipment.id is null or equipment.status <> 'active')
    )
    or exists (
      select 1
      from public.project_configuration_site_targets site_target
      left join public.project_sites site
        on site.project_id = site_target.project_id
       and site.id = site_target.project_site_id
      left join public.project_equipment_types equipment
        on equipment.project_id = site_target.project_id
       and equipment.id = site_target.equipment_type_id
      where site_target.project_id = p_project_id
        and site_target.configuration_version_id = p_configuration_version_id
        and (
          site.id is null
          or site.project_area_id <> site_target.project_area_id
          or equipment.id is null
          or equipment.status <> 'active'
          or site_target.source_import_id is null
        )
    ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  -- Area/equipment unit and school totals must exactly reconcile to schools.
  if exists (
    select 1
    from public.project_configuration_targets target
    full join (
      select
        site_target.project_area_id,
        site_target.equipment_type_id,
        sum(site_target.baseline_unit_count) as baseline_unit_count,
        count(distinct site_target.project_site_id)
          filter (where site_target.baseline_unit_count > 0) as school_count
      from public.project_configuration_site_targets site_target
      where site_target.project_id = p_project_id
        and site_target.configuration_version_id = p_configuration_version_id
        and site_target.source_presence_status = 'present'
      group by site_target.project_area_id, site_target.equipment_type_id
    ) site_totals
      on site_totals.project_area_id = target.project_area_id
     and site_totals.equipment_type_id = target.equipment_type_id
    where (target.configuration_version_id = p_configuration_version_id
           or target.configuration_version_id is null)
      and (
        target.id is null
        or site_totals.project_area_id is null
        or target.target_unit_count <> site_totals.baseline_unit_count
        or target.target_school_count <> site_totals.school_count
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;

  select coalesce(sum(target.target_unit_count), 0)
    into v_target_total
  from public.project_configuration_targets target
  where target.project_id = p_project_id
    and target.configuration_version_id = p_configuration_version_id;

  select coalesce(sum(site_target.baseline_unit_count), 0)
    into v_site_total
  from public.project_configuration_site_targets site_target
  where site_target.project_id = p_project_id
    and site_target.configuration_version_id = p_configuration_version_id
    and site_target.source_presence_status = 'present';

  if v_target_total <> v_site_total then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_READY';
  end if;
end;
$$;

revoke all on function public.assert_project_configuration_ready(bigint, bigint)
  from public, anon, authenticated;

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
  p_command_type constant text := 'save_project_configuration_draft';
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_before jsonb := '{}'::jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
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
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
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

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  if v_project.source_revision is distinct from p_expected_source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  if p_configuration_version_id is null then
    if coalesce(p_expected_version, -1) <> 0 then
      raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
    end if;

    insert into public.project_configuration_versions (
      project_id, version_number, source_revision, status, reason,
      impact_summary, created_by_user_id
    ) values (
      p_project_id,
      (select coalesce(max(existing.version_number), 0) + 1
       from public.project_configuration_versions existing
       where existing.project_id = p_project_id),
      p_expected_source_revision,
      'draft',
      btrim(coalesce(p_reason, '')),
      btrim(coalesce(p_impact_summary, '')),
      p_actor_user_id
    ) returning * into v_configuration;
  else
    select * into v_configuration
    from public.project_configuration_versions
    where id = p_configuration_version_id
      and project_id = p_project_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND';
    end if;
    if p_expected_version is null or p_expected_version <> v_configuration.version then
      raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
    end if;
    if v_configuration.status <> 'draft' then
      raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_DRAFT';
    end if;
    if v_configuration.source_revision <> p_expected_source_revision then
      raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
    end if;

    v_before := jsonb_build_object(
      'configurationVersionId', v_configuration.id,
      'version', v_configuration.version,
      'reason', v_configuration.reason,
      'impactSummary', v_configuration.impact_summary
    );

    update public.project_configuration_versions
    set reason = btrim(coalesce(p_reason, '')),
        impact_summary = btrim(coalesce(p_impact_summary, '')),
        version = version + 1
    where id = v_configuration.id
      and project_id = p_project_id
    returning * into v_configuration;
  end if;

  begin
    delete from public.project_configuration_site_targets
    where configuration_version_id = v_configuration.id;
    delete from public.project_configuration_targets
    where configuration_version_id = v_configuration.id;
    delete from public.project_configuration_areas
    where configuration_version_id = v_configuration.id;

    insert into public.project_configuration_areas (
      project_id, configuration_version_id, project_area_id, code, name,
      status, start_date, target_completion_date, team_count, daily_capacity,
      parallel_group_code, sort_order, change_status
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      btrim(item->>'code'),
      btrim(item->>'name'),
      coalesce(nullif(lower(btrim(item->>'status')), ''), 'active'),
      nullif(item->>'startDate', '')::date,
      nullif(item->>'targetCompletionDate', '')::date,
      coalesce((item->>'teamCount')::integer, 0),
      coalesce((item->>'dailyCapacity')::integer, 0),
      btrim(coalesce(item->>'parallelGroupCode', '')),
      coalesce((item->>'sortOrder')::integer, 0),
      coalesce(nullif(lower(btrim(item->>'changeStatus')), ''), 'unchanged')
    from jsonb_array_elements(p_areas) source(item);

    insert into public.project_configuration_targets (
      project_id, configuration_version_id, project_area_id, equipment_type_id,
      target_unit_count, target_school_count, units_per_team_day,
      risk_buffer_percent, schedule_constraints_json
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      (item->>'equipmentTypeId')::bigint,
      coalesce((item->>'targetUnitCount')::integer, 0),
      coalesce((item->>'targetSchoolCount')::integer, 0),
      coalesce((item->>'unitsPerTeamDay')::numeric, 0),
      coalesce((item->>'riskBufferPercent')::numeric, 0),
      coalesce(item->'scheduleConstraints', '{}'::jsonb)
    from jsonb_array_elements(p_targets) source(item);

    insert into public.project_configuration_site_targets (
      project_id, configuration_version_id, project_area_id, project_site_id,
      equipment_type_id, baseline_unit_count, source_revision,
      source_import_id, source_presence_status
    )
    select
      p_project_id,
      v_configuration.id,
      (item->>'projectAreaId')::bigint,
      (item->>'projectSiteId')::bigint,
      (item->>'equipmentTypeId')::bigint,
      coalesce((item->>'baselineUnitCount')::integer, 0),
      coalesce((item->>'sourceRevision')::integer, p_expected_source_revision),
      nullif(item->>'sourceImportId', '')::uuid,
      coalesce(nullif(lower(btrim(item->>'sourcePresenceStatus')), ''), 'present')
    from jsonb_array_elements(p_site_targets) source(item);
  exception
    when data_exception or integrity_constraint_violation then
      raise exception using errcode = '22023', message = 'PROJECT_CONFIGURATION_PAYLOAD_INVALID';
  end;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'reason', v_configuration.reason,
    'impactSummary', v_configuration.impact_summary,
    'areaCount', jsonb_array_length(p_areas),
    'targetCount', jsonb_array_length(p_targets),
    'siteTargetCount', jsonb_array_length(p_site_targets)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_draft_saved', v_before, v_result,
    jsonb_build_object('projectId', p_project_id, 'idempotencyKey', v_key),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;

  return v_result;
end;
$$;

create or replace function public.save_project_change_request_draft(
  p_project_id bigint,
  p_change_request_id bigint,
  p_expected_version integer,
  p_request_type text,
  p_base_configuration_version_id bigint,
  p_proposed_configuration_version_id bigint,
  p_reason text,
  p_expected_impact text,
  p_before jsonb,
  p_after jsonb,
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
  p_command_type constant text := 'save_project_change_request_draft';
  v_project public.projects%rowtype;
  v_base public.project_configuration_versions%rowtype;
  v_proposed public.project_configuration_versions%rowtype;
  v_request public.project_change_requests%rowtype;
  v_before jsonb := '{}'::jsonb;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_request_type text := lower(btrim(coalesce(p_request_type, '')));
begin
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id
      and actor_user_id = p_actor_user_id
      and command_type = p_command_type
      and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  if v_request_type not in ('area', 'equipment', 'quantity', 'date', 'capacity', 'site', 'grouped')
     or btrim(coalesce(p_reason, '')) = ''
     or jsonb_typeof(coalesce(p_before, 'null'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_after, 'null'::jsonb)) <> 'object'
     or p_base_configuration_version_id is null
     or p_proposed_configuration_version_id is null
     or p_base_configuration_version_id = p_proposed_configuration_version_id then
    raise exception using errcode = '22023', message = 'PROJECT_CHANGE_REQUEST_INVALID';
  end if;

  if p_change_request_id is null then
    if coalesce(p_expected_version, -1) <> 0 then
      raise exception using errcode = '40001', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
    end if;
  else
    select * into v_request
    from public.project_change_requests
    where project_id = p_project_id and id = p_change_request_id
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND';
    end if;
    if p_expected_version is null or p_expected_version <> v_request.version then
      raise exception using errcode = '40001', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
    end if;
    if v_request.status <> 'draft' then
      raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_DRAFT';
    end if;

    v_before := jsonb_build_object(
      'requestType', v_request.request_type,
      'baseConfigurationVersionId', v_request.base_configuration_version_id,
      'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
      'reason', v_request.reason,
      'expectedImpact', v_request.expected_impact,
      'before', v_request.before_json,
      'after', v_request.after_json,
      'status', v_request.status,
      'version', v_request.version
    );
  end if;

  -- Lock both versions in deterministic identity order before validating them.
  perform 1
  from public.project_configuration_versions configuration
  where configuration.id in (
    p_base_configuration_version_id,
    p_proposed_configuration_version_id
  )
  order by configuration.id
  for update;

  select * into v_base
  from public.project_configuration_versions
  where id = p_base_configuration_version_id;
  select * into v_proposed
  from public.project_configuration_versions
  where id = p_proposed_configuration_version_id;

  if v_base.id is null
     or v_proposed.id is null
     or v_base.project_id <> p_project_id
     or v_proposed.project_id <> p_project_id
     or v_base.status <> 'published'
     or v_proposed.status not in ('draft', 'proposed') then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_CONFIGURATION_INVALID';
  end if;

  if p_change_request_id is null then
    insert into public.project_change_requests (
      project_id, request_type, base_configuration_version_id,
      proposed_configuration_version_id, reason, expected_impact,
      before_json, after_json, status, requested_by_user_id
    ) values (
      p_project_id, v_request_type, p_base_configuration_version_id,
      p_proposed_configuration_version_id, btrim(p_reason),
      btrim(coalesce(p_expected_impact, '')), p_before, p_after,
      'draft', p_actor_user_id
    ) returning * into v_request;
  else
    update public.project_change_requests
    set request_type = v_request_type,
        base_configuration_version_id = p_base_configuration_version_id,
        proposed_configuration_version_id = p_proposed_configuration_version_id,
        reason = btrim(p_reason),
        expected_impact = btrim(coalesce(p_expected_impact, '')),
        before_json = p_before,
        after_json = p_after,
        version = version + 1,
        updated_at = now()
    where project_id = p_project_id and id = p_change_request_id
    returning * into v_request;
  end if;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'requestType', v_request.request_type,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'reason', v_request.reason,
    'expectedImpact', v_request.expected_impact,
    'before', v_request.before_json,
    'after', v_request.after_json,
    'status', v_request.status,
    'version', v_request.version,
    'createdAt', v_request.created_at,
    'updatedAt', v_request.updated_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_draft_saved', v_before, v_result,
    jsonb_build_object('projectId', p_project_id, 'idempotencyKey', v_key),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;

  return v_result;
end;
$$;

create or replace function public.propose_project_change_request(
  p_project_id bigint,
  p_change_request_id bigint,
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
  p_command_type constant text := 'propose_project_change_request';
  v_project public.projects%rowtype;
  v_base public.project_configuration_versions%rowtype;
  v_proposed public.project_configuration_versions%rowtype;
  v_request public.project_change_requests%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (
             select 1 from public.user_workspace_roles role
             where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND';
  end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = '40001', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'draft' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_DRAFT';
  end if;

  perform 1
  from public.project_configuration_versions configuration
  where configuration.id in (
    v_request.base_configuration_version_id,
    v_request.proposed_configuration_version_id
  )
  order by configuration.id
  for update;

  select * into v_base
  from public.project_configuration_versions
  where id = v_request.base_configuration_version_id;
  select * into v_proposed
  from public.project_configuration_versions
  where id = v_request.proposed_configuration_version_id;

  if v_base.id is null
     or v_proposed.id is null
     or v_base.project_id <> p_project_id
     or v_proposed.project_id <> p_project_id
     or v_base.status <> 'published'
     or v_proposed.status <> 'proposed'
     or v_proposed.source_revision <> v_project.source_revision then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_READY';
  end if;

  update public.project_change_requests
  set status = 'proposed', proposed_at = now(), version = version + 1,
      updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'requestType', v_request.request_type,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'status', v_request.status,
    'version', v_request.version,
    'proposedAt', v_request.proposed_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_proposed',
    jsonb_build_object('status', 'draft', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, result
  ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);

  return v_result;
end;
$$;

create or replace function public.propose_project_configuration(
  p_project_id bigint,
  p_configuration_version_id bigint,
  p_expected_version integer,
  p_change_request_type text,
  p_change_reason text,
  p_expected_impact text,
  p_before jsonb,
  p_after jsonb,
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
  p_command_type constant text := 'propose_project_configuration';
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_base_configuration_id bigint;
  v_change_request_id bigint;
  v_has_delivery boolean;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) not in ('admin', 'operations_manager')
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (
           actor.role = lower(btrim(p_actor_role))
           or exists (select 1 from public.user_workspace_roles role
                      where role.user_id = actor.id and role.role = lower(btrim(p_actor_role)))
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id and actor_user_id = p_actor_user_id
      and command_type = p_command_type and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  select * into v_configuration
  from public.project_configuration_versions
  where project_id = p_project_id and id = p_configuration_version_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_configuration.version then
    raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
  end if;
  if v_configuration.status <> 'draft' then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_DRAFT';
  end if;
  if v_configuration.source_revision <> v_project.source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  perform public.assert_project_configuration_ready(p_project_id, p_configuration_version_id);

  select exists (
    select 1 from public.project_site_executions execution
    where execution.project_id = p_project_id
      and execution.stage in ('delivered', 'installed', 'inspected', 'closed')
  ) into v_has_delivery;

  select id into v_base_configuration_id
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published'
  for update;

  if nullif(lower(btrim(coalesce(p_change_request_type, ''))), '') is not null then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_DRAFT_REQUIRED';
  end if;

  select request.id into v_change_request_id
  from public.project_change_requests request
  where request.project_id = p_project_id
    and request.base_configuration_version_id = v_base_configuration_id
    and request.proposed_configuration_version_id = p_configuration_version_id
    and request.status = 'draft'
  order by request.id desc
  limit 1
  for update;

  if v_has_delivery and (v_base_configuration_id is null or v_change_request_id is null) then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
  end if;

  update public.project_configuration_versions
  set status = 'proposed', proposed_by_user_id = p_actor_user_id,
      proposed_at = now(), version = version + 1
  where project_id = p_project_id and id = p_configuration_version_id
  returning * into v_configuration;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'proposedAt', v_configuration.proposed_at,
    'changeRequestId', v_change_request_id
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_proposed',
    jsonb_build_object('status', 'draft', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id, 'changeRequestId', v_change_request_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;
  return v_result;
end;
$$;

create or replace function public.execute_project_configuration_publication(
  p_project_id bigint,
  p_configuration_version_id bigint,
  p_expected_version integer,
  p_approved_change_request_id bigint,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_project public.projects%rowtype;
  v_configuration public.project_configuration_versions%rowtype;
  v_previous public.project_configuration_versions%rowtype;
  v_change_request public.project_change_requests%rowtype;
  v_has_delivery boolean;
  v_result jsonb;
begin
  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  select * into v_configuration
  from public.project_configuration_versions
  where project_id = p_project_id and id = p_configuration_version_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CONFIGURATION_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_configuration.version then
    raise exception using errcode = '40001', message = 'PROJECT_CONFIGURATION_VERSION_CONFLICT';
  end if;
  if v_configuration.status <> 'proposed' then
    raise exception using errcode = '23514', message = 'PROJECT_CONFIGURATION_NOT_PROPOSED';
  end if;
  if v_configuration.source_revision <> v_project.source_revision then
    raise exception using errcode = '40001', message = 'PROJECT_SOURCE_REVISION_CONFLICT';
  end if;

  select * into v_previous
  from public.project_configuration_versions
  where project_id = p_project_id and status = 'published'
  for update;

  select exists (
    select 1 from public.project_site_executions execution
    where execution.project_id = p_project_id
      and execution.stage in ('delivered', 'installed', 'inspected', 'closed')
  ) into v_has_delivery;

  if p_approved_change_request_id is not null then
    select * into v_change_request
    from public.project_change_requests
    where project_id = p_project_id and id = p_approved_change_request_id
    for update;
    if not found
       or v_change_request.status <> 'approved'
       or v_change_request.proposed_configuration_version_id <> p_configuration_version_id
       or v_previous.id is null
       or v_change_request.base_configuration_version_id <> v_previous.id then
      raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
    end if;
  elsif v_has_delivery then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_REQUIRED';
  end if;

  perform public.assert_project_configuration_ready(p_project_id, p_configuration_version_id);

  -- Keep legacy import provenance intact. New configuration fields stamp the
  -- operational baseline; existing planned/source columns are not rewritten.
  insert into public.project_site_equipment_targets (
    project_id, project_site_id, equipment_type_id, equipment_type_code,
    planned_unit_count, source_import_id, configuration_version_id,
    baseline_unit_count, source_presence_status
  )
  select
    site_target.project_id,
    site_target.project_site_id,
    site_target.equipment_type_id,
    null,
    site_target.baseline_unit_count,
    site_target.source_import_id,
    site_target.configuration_version_id,
    site_target.baseline_unit_count,
    site_target.source_presence_status
  from public.project_configuration_site_targets site_target
  where site_target.project_id = p_project_id
    and site_target.configuration_version_id = p_configuration_version_id
  on conflict (project_site_id, equipment_type_id) do update set
    configuration_version_id = excluded.configuration_version_id,
    baseline_unit_count = excluded.baseline_unit_count,
    source_presence_status = excluded.source_presence_status;

  update public.project_configuration_versions
  set status = 'superseded'
  where project_id = p_project_id and status = 'published';

  update public.project_configuration_versions
  set status = 'published', published_by_user_id = p_actor_user_id,
      published_at = now(), version = version + 1
  where project_id = p_project_id and id = p_configuration_version_id
  returning * into v_configuration;

  v_result := jsonb_build_object(
    'configurationVersionId', v_configuration.id,
    'projectId', v_configuration.project_id,
    'versionNumber', v_configuration.version_number,
    'sourceRevision', v_configuration.source_revision,
    'status', v_configuration.status,
    'version', v_configuration.version,
    'publishedAt', v_configuration.published_at,
    'supersededConfigurationVersionId', v_previous.id,
    'changeRequestId', p_approved_change_request_id
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_configuration', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_configuration', v_configuration.id::text, v_project.name,
    'project_configuration_published',
    jsonb_build_object('status', 'proposed', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id, 'changeRequestId', p_approved_change_request_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return v_result;
end;
$$;

revoke all on function public.execute_project_configuration_publication(bigint, bigint, integer, bigint, bigint, text, jsonb)
  from public, anon, authenticated, service_role;

create or replace function public.publish_project_configuration(
  p_project_id bigint,
  p_configuration_version_id bigint,
  p_expected_version integer,
  p_approved_change_request_id bigint,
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
  p_command_type constant text := 'publish_project_configuration';
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (select 1 from public.user_workspace_roles role
                      where role.user_id = actor.id and role.role = 'admin')
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  perform 1 from public.projects where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  if p_approved_change_request_id is not null then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_APPLY_REQUIRED';
  end if;

  v_result := public.execute_project_configuration_publication(
    p_project_id,
    p_configuration_version_id,
    p_expected_version,
    null,
    p_actor_user_id,
    p_actor_role,
    p_actor
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, result
  ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);

  return v_result;
end;
$$;

create or replace function public.decide_project_change_request(
  p_project_id bigint,
  p_change_request_id bigint,
  p_expected_version integer,
  p_decision text,
  p_decision_reason text,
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
  p_command_type constant text := 'decide_project_change_request';
  v_project public.projects%rowtype;
  v_request public.project_change_requests%rowtype;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_decision text := lower(btrim(coalesce(p_decision, '')));
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (actor.role = lower(btrim(p_actor_role))
              or exists (select 1 from public.user_workspace_roles role
                         where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;
  if v_decision not in ('approved', 'rejected')
     or (v_decision = 'rejected' and btrim(coalesce(p_decision_reason, '')) = '') then
    raise exception using errcode = '22023', message = 'PROJECT_CHANGE_REQUEST_DECISION_INVALID';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  if v_key is not null then
    select result into v_replayed
    from public.project_command_receipts
    where project_id = p_project_id and actor_user_id = p_actor_user_id
      and command_type = p_command_type and idempotency_key = v_key;
    if found then return v_replayed; end if;
  end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = '40001', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'proposed' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_PROPOSED';
  end if;

  update public.project_change_requests
  set status = v_decision, decided_by_user_id = p_actor_user_id,
      decided_at = now(), decision_reason = btrim(coalesce(p_decision_reason, '')),
      version = version + 1, updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  if v_decision = 'rejected' then
    update public.project_configuration_versions
    set status = 'rejected', rejected_by_user_id = p_actor_user_id,
        rejected_at = now(), version = version + 1
    where project_id = p_project_id
      and id = v_request.proposed_configuration_version_id
      and status = 'proposed';
  end if;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'status', v_request.status,
    'version', v_request.version,
    'baseConfigurationVersionId', v_request.base_configuration_version_id,
    'proposedConfigurationVersionId', v_request.proposed_configuration_version_id,
    'decisionReason', v_request.decision_reason,
    'decidedAt', v_request.decided_at
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_' || v_decision,
    jsonb_build_object('status', 'proposed', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  if v_key is not null then
    insert into public.project_command_receipts (
      project_id, actor_user_id, command_type, idempotency_key, result
    ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);
  end if;
  return v_result;
end;
$$;

create or replace function public.apply_project_change_request(
  p_project_id bigint,
  p_change_request_id bigint,
  p_expected_version integer,
  p_expected_configuration_version integer,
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
  p_command_type constant text := 'apply_project_change_request';
  v_project public.projects%rowtype;
  v_request public.project_change_requests%rowtype;
  v_published jsonb;
  v_replayed jsonb;
  v_result jsonb;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
begin
  if v_key is null then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1 from public.users actor
       where actor.id = p_actor_user_id and actor.status = 'active'
         and (actor.role = lower(btrim(p_actor_role))
              or exists (select 1 from public.user_workspace_roles role
                         where role.user_id = actor.id and role.role = lower(btrim(p_actor_role))))
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_CONFIGURATION_ACCESS_DENIED';
  end if;

  select * into v_project from public.projects
  where id = p_project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND'; end if;

  select result into v_replayed
  from public.project_command_receipts
  where project_id = p_project_id
    and actor_user_id = p_actor_user_id
    and command_type = p_command_type
    and idempotency_key = v_key;
  if found then return v_replayed; end if;

  select * into v_request
  from public.project_change_requests
  where project_id = p_project_id and id = p_change_request_id
  for update;
  if not found then raise exception using errcode = 'P0002', message = 'PROJECT_CHANGE_REQUEST_NOT_FOUND'; end if;
  if p_expected_version is null or p_expected_version <> v_request.version then
    raise exception using errcode = '40001', message = 'PROJECT_CHANGE_REQUEST_VERSION_CONFLICT';
  end if;
  if v_request.status <> 'approved' then
    raise exception using errcode = '23514', message = 'PROJECT_CHANGE_REQUEST_NOT_APPROVED';
  end if;

  v_published := public.execute_project_configuration_publication(
    p_project_id,
    v_request.proposed_configuration_version_id,
    p_expected_configuration_version,
    v_request.id,
    p_actor_user_id,
    p_actor_role,
    p_actor
  );

  update public.project_change_requests
  set status = 'applied', applied_by_user_id = p_actor_user_id,
      applied_at = now(), version = version + 1, updated_at = now()
  where project_id = p_project_id and id = p_change_request_id
  returning * into v_request;

  v_result := jsonb_build_object(
    'changeRequestId', v_request.id,
    'projectId', v_request.project_id,
    'status', v_request.status,
    'version', v_request.version,
    'appliedAt', v_request.applied_at,
    'publishedConfiguration', v_published
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_change_request', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), lower(btrim(p_actor_role)),
    'project_change_request', v_request.id::text, v_project.name,
    'project_change_request_applied',
    jsonb_build_object('status', 'approved', 'version', p_expected_version), v_result,
    jsonb_build_object('projectId', p_project_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key, result
  ) values (p_project_id, p_actor_user_id, p_command_type, v_key, v_result);

  return v_result;
end;
$$;

revoke all on function public.save_project_configuration_draft(bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.propose_project_configuration(bigint, bigint, integer, text, text, text, jsonb, jsonb, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.save_project_change_request_draft(bigint, bigint, integer, text, bigint, bigint, text, text, jsonb, jsonb, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.propose_project_change_request(bigint, bigint, integer, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.publish_project_configuration(bigint, bigint, integer, bigint, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.decide_project_change_request(bigint, bigint, integer, text, text, bigint, text, jsonb, text)
  from public, anon, authenticated;
revoke all on function public.apply_project_change_request(bigint, bigint, integer, integer, bigint, text, jsonb, text)
  from public, anon, authenticated;

grant execute on function public.save_project_configuration_draft(bigint, bigint, integer, integer, text, text, jsonb, jsonb, jsonb, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.propose_project_configuration(bigint, bigint, integer, text, text, text, jsonb, jsonb, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.save_project_change_request_draft(bigint, bigint, integer, text, bigint, bigint, text, text, jsonb, jsonb, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.propose_project_change_request(bigint, bigint, integer, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.publish_project_configuration(bigint, bigint, integer, bigint, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.decide_project_change_request(bigint, bigint, integer, text, text, bigint, text, jsonb, text)
  to service_role;
grant execute on function public.apply_project_change_request(bigint, bigint, integer, integer, bigint, text, jsonb, text)
  to service_role;
