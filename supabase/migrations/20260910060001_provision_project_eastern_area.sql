-- Audited, idempotent provisioning for the one missing Eastern execution area
-- on the existing school project. The command never renames or deletes the
-- historical Western area identities.
-- Like the adjacent catalog/geography commands, execution is backend-only and
-- the active application admin is independently authorized below. No table
-- privileges are broadened. Provisioning leaves versions unchanged: the next
-- full catalog save owns its increment and already rejects omitted identities.

create or replace function public.provision_project_eastern_area(
  p_project_id bigint,
  p_expected_catalog_version integer,
  p_expected_geography_version integer,
  p_area jsonb,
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
  p_command_type constant text := 'provision_project_eastern_area';
  v_project public.projects%rowtype;
  v_existing public.project_areas%rowtype;
  v_result jsonb;
  v_before jsonb;
  v_area_snapshot jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_command jsonb;
  v_area_existed boolean;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
  v_name text := btrim(coalesce(p_area->>'name', ''));
  v_status text := lower(btrim(coalesce(p_area->>'status', '')));
  v_planned_start_date date;
  v_target_completion_date date;
  v_team_count integer;
  v_parallel_group_code text := btrim(coalesce(p_area->>'parallelGroupCode', ''));
  v_sort_order integer;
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
             select 1
             from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id
               and actor_role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_EASTERN_AREA_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_area, 'null'::jsonb)) is distinct from 'object'
     or not (p_area ?& array[
       'code', 'name', 'status', 'plannedStartDate', 'targetCompletionDate',
       'teamCount', 'parallelGroupCode', 'sortOrder'
     ])
     or p_area - array[
       'code', 'name', 'status', 'plannedStartDate', 'targetCompletionDate',
       'teamCount', 'parallelGroupCode', 'sortOrder'
     ] <> '{}'::jsonb
     or jsonb_typeof(p_area->'code') is distinct from 'string'
     or upper(btrim(p_area->>'code')) <> 'EST'
     or jsonb_typeof(p_area->'name') is distinct from 'string'
     or char_length(v_name) not between 1 and 160
     or jsonb_typeof(p_area->'status') is distinct from 'string'
     or v_status not in ('draft', 'planned', 'active', 'on_hold')
     or jsonb_typeof(p_area->'plannedStartDate') not in ('string', 'null')
     or jsonb_typeof(p_area->'targetCompletionDate') not in ('string', 'null')
     or (jsonb_typeof(p_area->'plannedStartDate') = 'string' and (p_area->>'plannedStartDate') !~ '^\d{4}-\d{2}-\d{2}$')
     or (jsonb_typeof(p_area->'targetCompletionDate') = 'string' and (p_area->>'targetCompletionDate') !~ '^\d{4}-\d{2}-\d{2}$')
     or jsonb_typeof(p_area->'teamCount') is distinct from 'number'
     or (p_area->>'teamCount')::numeric <> trunc((p_area->>'teamCount')::numeric)
     or (p_area->>'teamCount')::numeric not between 0 and 1000000
     or jsonb_typeof(p_area->'parallelGroupCode') is distinct from 'string'
     or char_length(v_parallel_group_code) > 40
     or jsonb_typeof(p_area->'sortOrder') is distinct from 'number'
     or (p_area->>'sortOrder')::numeric <> trunc((p_area->>'sortOrder')::numeric)
     or (p_area->>'sortOrder')::numeric not between 0 and 2147483647
     or v_key is null
     or char_length(v_key) > 200
     or v_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'PROJECT_EASTERN_AREA_PAYLOAD_INVALID';
  end if;
  v_planned_start_date := case when jsonb_typeof(p_area->'plannedStartDate') = 'string' then (p_area->>'plannedStartDate')::date else null end;
  v_target_completion_date := case when jsonb_typeof(p_area->'targetCompletionDate') = 'string' then (p_area->>'targetCompletionDate')::date else null end;
  v_team_count := (p_area->>'teamCount')::integer;
  v_sort_order := (p_area->>'sortOrder')::integer;
  if v_planned_start_date is not null
     and v_target_completion_date is not null
     and v_target_completion_date < v_planned_start_date then
    raise exception using errcode = '22023', message = 'PROJECT_EASTERN_AREA_PAYLOAD_INVALID';
  end if;

  -- Version pins must never become SQL NULL comparisons that silently pass.
  if coalesce(p_expected_catalog_version, 0) <= 0
     or coalesce(p_expected_geography_version, 0) <= 0 then
    raise exception using errcode = '40001', message = 'PROJECT_EASTERN_AREA_VERSION_CONFLICT';
  end if;
  v_command := jsonb_build_object(
    'expectedCatalogVersion', p_expected_catalog_version,
    'expectedGeographyVersion', p_expected_geography_version,
    'area', jsonb_build_object(
      'code', 'EST', 'name', v_name, 'status', v_status,
      'plannedStartDate', v_planned_start_date,
      'targetCompletionDate', v_target_completion_date,
      'teamCount', v_team_count, 'parallelGroupCode', v_parallel_group_code,
      'sortOrder', v_sort_order
    )
  );

  select *
  into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found or upper(btrim(v_project.project_code)) <> 'SCHOOL-AC-2026' then
    raise exception using errcode = 'P0002', message = 'PROJECT_EASTERN_AREA_PROJECT_NOT_FOUND';
  end if;

  select receipt.command_fingerprint, receipt.result
  into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = p_command_type
    and receipt.idempotency_key = v_key
  for update;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint
       or v_replayed->'command' is distinct from v_command then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if v_project.configuration_catalog_version <> p_expected_catalog_version
     or v_project.geography_version <> p_expected_geography_version then
    raise exception using errcode = '40001', message = 'PROJECT_EASTERN_AREA_VERSION_CONFLICT';
  end if;

  select *
  into v_existing
  from public.project_areas area
  where area.project_id = p_project_id
    and lower(btrim(area.code)) = 'est'
  for update;
  v_area_existed := found;

  if v_area_existed then
    if v_existing.code <> 'EST'
       or v_existing.name <> v_name
       or v_existing.status <> v_status
       or v_existing.planned_start_date is distinct from v_planned_start_date
       or v_existing.target_completion_date is distinct from v_target_completion_date
       or v_existing.allocated_team_count <> v_team_count
       or v_existing.parallel_group_code <> v_parallel_group_code
       or v_existing.sort_order <> v_sort_order then
      raise exception using errcode = '23514', message = 'PROJECT_EASTERN_AREA_CONFLICT';
    end if;
  else
    insert into public.project_areas (
      project_id, code, name, status, planned_start_date,
      target_completion_date, allocated_team_count, parallel_group_code, sort_order
    ) values (
      p_project_id, 'EST', v_name, v_status, v_planned_start_date,
      v_target_completion_date, v_team_count, v_parallel_group_code, v_sort_order
    ) returning * into v_existing;
  end if;

  v_area_snapshot := jsonb_build_object(
    'id', v_existing.id,
    'code', v_existing.code,
    'name', v_existing.name,
    'status', v_existing.status,
    'plannedStartDate', v_existing.planned_start_date,
    'targetCompletionDate', v_existing.target_completion_date,
    'teamCount', v_existing.allocated_team_count,
    'parallelGroupCode', v_existing.parallel_group_code,
    'sortOrder', v_existing.sort_order
  );
  v_before := jsonb_build_object(
    'projectId', p_project_id,
    'catalogVersion', v_project.configuration_catalog_version,
    'geographyVersion', v_project.geography_version,
    'area', case when v_area_existed then v_area_snapshot else null end
  );
  v_result := jsonb_build_object(
    'command', v_command,
    'outcome', case when v_before->'area' = 'null'::jsonb then 'created' else 'already_exists' end,
    'projectId', p_project_id,
    'catalogVersion', v_project.configuration_catalog_version,
    'geographyVersion', v_project.geography_version,
    'area', v_area_snapshot
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'project_eastern_area', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), 'admin',
    'project', p_project_id::text, v_project.name, 'project_eastern_area_provisioned',
    v_before, v_result,
    jsonb_build_object(
      'projectId', p_project_id,
      'idempotencyKey', v_key,
      'requestId', left(coalesce(p_actor->>'requestId', ''), 100),
      'commandFingerprint', v_fingerprint
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, p_command_type, v_key,
    v_fingerprint, v_result
  );

  return v_result;
end;
$$;

revoke all on function public.provision_project_eastern_area(
  bigint, integer, integer, jsonb, bigint, text, jsonb, text, text
) from public, anon, authenticated;
grant execute on function public.provision_project_eastern_area(
  bigint, integer, integer, jsonb, bigint, text, jsonb, text, text
) to service_role;
