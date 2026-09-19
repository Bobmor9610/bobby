-- Align standalone evidence authorization with the Worker:
-- assigned field technicians, active team leads for the site's team,
-- operations managers, and admins (including system-owner admins).
-- Also adds the issues_extra_work category across standalone and
-- stage-changing evidence uploads.

alter table public.project_execution_evidence
  drop constraint if exists project_execution_evidence_evidence_category_check;

alter table public.project_execution_evidence
  add constraint project_execution_evidence_evidence_category_check
  check (evidence_category in (
    'serial_number', 'installation', 'old_unit', 'issues_extra_work'
  ));

create or replace function public.add_project_site_evidence(
  p_project_id bigint,
  p_project_site_id bigint,
  p_evidence jsonb,
  p_public_note text,
  p_idempotency_key text,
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
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_execution public.project_site_executions%rowtype;
  v_event_id bigint;
  v_evidence jsonb := coalesce(p_evidence, '[]'::jsonb);
  v_evidence_count integer;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_fingerprint_payload text;
  v_command_fingerprint text;
begin
  if v_key is null or length(v_key) > 200 then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0 or v_role not in ('admin', 'operations_manager', 'technician')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = v_role
           or exists (
             select 1 from public.user_workspace_roles workspace_role
             where workspace_role.user_id = actor.id and workspace_role.role = v_role
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
  end if;

  v_fingerprint_payload := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'evidence', v_evidence,
    'publicNote', coalesce(p_public_note, ''),
    'actorUserId', p_actor_user_id,
    'actorRole', v_role
  )::text;
  v_command_fingerprint := md5(v_fingerprint_payload)
    || md5('rentit-project-add-evidence:' || v_fingerprint_payload);

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = 'add_project_site_evidence'
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_command_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if jsonb_typeof(v_evidence) <> 'array'
     or jsonb_array_length(v_evidence) = 0
     or jsonb_array_length(v_evidence) > 20 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_evidence) source(item)
    where jsonb_typeof(item) <> 'object'
       or coalesce(item->>'objectKey', '') not like
            ('project-execution/' || p_project_id::text || '/' || p_project_site_id::text || '/%')
       or btrim(coalesce(item->>'fileName', '')) = ''
       or coalesce(item->>'contentType', '') not in (
            'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
          )
       or coalesce((item->>'sizeBytes')::integer, 0) not between 1 and 10485760
       or coalesce(item->>'sha256', '') !~ '^[0-9a-f]{64}$'
       or coalesce(item->>'evidenceCategory', '') not in (
            'serial_number', 'installation', 'old_unit', 'issues_extra_work'
          )
       or coalesce(item->>'visibility', '') not in ('internal', 'client')
  ) or coalesce((
    select sum((item->>'sizeBytes')::bigint)
    from jsonb_array_elements(v_evidence) source(item)
  ), 0) > 83886080 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;

  if v_role = 'technician'
     and v_execution.assigned_user_id is distinct from p_actor_user_id
     and not exists (
       select 1
       from public.project_execution_team_members member
       where member.project_id = p_project_id
         and member.team_id = v_execution.team_id
         and member.user_id = p_actor_user_id
         and member.member_role = 'lead'
         and member.status = 'active'
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ACTION_ASSIGNMENT_REQUIRED';
  end if;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, public_note,
    internal_note, actor_user_id, request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id,
    v_execution.id, v_execution.team_id, v_execution.assigned_user_id,
    'evidence_added', v_execution.stage, v_execution.stage,
    left(btrim(coalesce(p_public_note, '')), 2000), '',
    p_actor_user_id,
    coalesce(p_actor->'requestMetadata', '{}'::jsonb)
      || jsonb_build_object('action', 'evidence_added', 'idempotencyKey', v_key)
  ) returning id into v_event_id;

  insert into public.project_execution_evidence (
    project_id, event_id, object_key, file_name, content_type, size_bytes,
    content_sha256, evidence_kind, evidence_category, visibility, uploaded_by_user_id
  )
  select p_project_id, v_event_id,
    item->>'objectKey', item->>'fileName', item->>'contentType',
    (item->>'sizeBytes')::integer, item->>'sha256',
    'stage_proof', item->>'evidenceCategory', item->>'visibility',
    p_actor_user_id
  from jsonb_array_elements(v_evidence) source(item);

  v_evidence_count := jsonb_array_length(v_evidence);
  v_result := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'executionId', v_execution.id,
    'eventId', v_event_id,
    'stage', v_execution.stage,
    'version', v_execution.version
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_evidence_added',
    jsonb_build_object('stage', v_execution.stage, 'version', v_execution.version),
    v_result,
    jsonb_build_object(
      'projectId', p_project_id, 'evidenceCount', v_evidence_count,
      'idempotencyKey', v_key, 'requestId', left(coalesce(p_actor->>'requestId', ''), 100)
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, 'add_project_site_evidence', v_key,
    v_command_fingerprint, v_result
  );

  return v_result;
end;
$$;

create or replace function public.execute_project_site_action(
  p_project_id bigint,
  p_project_site_id bigint,
  p_action text,
  p_expected_version integer,
  p_quantities jsonb,
  p_evidence jsonb,
  p_public_note text,
  p_internal_note text,
  p_reason text,
  p_idempotency_key text,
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
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_reason text := btrim(coalesce(p_reason, ''));
  v_command_type text;
  v_execution public.project_site_executions%rowtype;
  v_configuration_id bigint;
  v_target_stage text;
  v_event_id bigint;
  v_new_version integer;
  v_item jsonb;
  v_lines jsonb;
  v_evidence jsonb := coalesce(p_evidence, '[]'::jsonb);
  v_equipment_type_id bigint;
  v_delivered integer;
  v_installed integer;
  v_accepted integer;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_fingerprint_payload text;
  v_command_fingerprint text;
  v_allow_incomplete_closure boolean := false;
  v_evidence_count integer;
  v_line_count integer;
begin
  if v_action not in (
    'confirm_delivery', 'record_installation', 'require_correction',
    'resubmit_correction', 'approve_inspection', 'close_site', 'admin_override'
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_INVALID';
  end if;
  if v_key is null or length(v_key) > 200 then
    raise exception using errcode = '22023', message = 'PROJECT_IDEMPOTENCY_KEY_REQUIRED';
  end if;
  if coalesce(p_actor_user_id, 0) <= 0 or v_role not in ('admin', 'operations_manager', 'technician')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = v_role
           or exists (
             select 1 from public.user_workspace_roles workspace_role
             where workspace_role.user_id = actor.id and workspace_role.role = v_role
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
  end if;

  v_command_type := 'execute_project_site_action:' || v_action;
  v_fingerprint_payload := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'action', v_action,
    'expectedVersion', p_expected_version,
    'quantities', coalesce(p_quantities, 'null'::jsonb),
    'evidence', v_evidence,
    'publicNote', coalesce(p_public_note, ''),
    'internalNote', coalesce(p_internal_note, ''),
    'reason', v_reason,
    'actorUserId', p_actor_user_id,
    'actorRole', v_role
  )::text;
  -- The receipt column requires 64 lowercase hexadecimal characters. This is
  -- a deterministic collision guard, not a credential or signature.
  v_command_fingerprint := md5(v_fingerprint_payload)
    || md5('rentit-project-action:' || v_fingerprint_payload);

  select receipt.command_fingerprint, receipt.result
    into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = v_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_command_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if jsonb_typeof(v_evidence) <> 'array'
     or jsonb_array_length(v_evidence) > 20 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(v_evidence) source(item)
    where jsonb_typeof(item) <> 'object'
       or coalesce(item->>'objectKey', '') not like
            ('project-execution/' || p_project_id::text || '/' || p_project_site_id::text || '/%')
       or btrim(coalesce(item->>'fileName', '')) = ''
       or coalesce(item->>'contentType', '') not in (
            'image/jpeg', 'image/png', 'image/webp', 'application/pdf'
          )
       or coalesce((item->>'sizeBytes')::integer, 0) not between 1 and 10485760
       or coalesce(item->>'sha256', '') !~ '^[0-9a-f]{64}$'
       or coalesce(item->>'evidenceKind', 'stage_proof') not in (
            'stage_proof', 'inspection_report', 'closure_document'
          )
       or coalesce(item->>'evidenceCategory', '') not in (
            'serial_number', 'installation', 'old_unit', 'issues_extra_work'
          )
       or coalesce(item->>'visibility', '') not in ('internal', 'client')
  ) or coalesce((
    select sum((item->>'sizeBytes')::bigint)
    from jsonb_array_elements(v_evidence) source(item)
  ), 0) > 83886080 then
    raise exception using errcode = '22023', message = 'PROJECT_EXECUTION_EVIDENCE_INVALID';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;
  if v_execution.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'EXECUTION_VERSION_CONFLICT';
  end if;

  select configuration.id into v_configuration_id
  from public.project_configuration_versions configuration
  where configuration.project_id = p_project_id
    and configuration.status = 'published'
  for share;
  if v_configuration_id is null then
    raise exception using errcode = '23514', message = 'PROJECT_EXECUTION_BASELINE_REQUIRED';
  end if;

  if exists (
    select 1
    from public.project_site_equipment_executions equipment
    join public.project_configuration_site_targets target
      on target.project_id = equipment.project_id
     and target.configuration_version_id = v_configuration_id
     and target.project_site_id = equipment.project_site_id
     and target.equipment_type_id = equipment.equipment_type_id
     and target.source_presence_status = 'present'
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
      and target.baseline_unit_count < greatest(
        equipment.delivered_unit_count,
        equipment.installed_unit_count,
        equipment.accepted_unit_count
      )
  ) then
    raise exception using errcode = '23514', message = 'PROJECT_EQUIPMENT_BASELINE_EXCEEDED';
  end if;

  update public.project_site_equipment_executions equipment
  set configuration_version_id = target.configuration_version_id,
      baseline_unit_count = target.baseline_unit_count,
      version = equipment.version + 1
  from public.project_configuration_site_targets target
  where equipment.project_id = p_project_id
    and equipment.execution_id = v_execution.id
    and target.project_id = equipment.project_id
    and target.configuration_version_id = v_configuration_id
    and target.project_site_id = equipment.project_site_id
    and target.equipment_type_id = equipment.equipment_type_id
    and target.source_presence_status = 'present'
    and (
      equipment.configuration_version_id is distinct from target.configuration_version_id
      or equipment.baseline_unit_count is distinct from target.baseline_unit_count
    );

  insert into public.project_site_equipment_executions (
    project_id, execution_id, project_site_id, configuration_version_id,
    equipment_type_id, baseline_unit_count
  )
  select
    p_project_id, v_execution.id, p_project_site_id, target.configuration_version_id,
    target.equipment_type_id, target.baseline_unit_count
  from public.project_configuration_site_targets target
  where target.project_id = p_project_id
    and target.configuration_version_id = v_configuration_id
    and target.project_site_id = p_project_site_id
    and target.source_presence_status = 'present'
  on conflict (project_id, execution_id, equipment_type_id) do nothing;

  select count(*) into v_line_count
  from public.project_site_equipment_executions equipment
  where equipment.project_id = p_project_id
    and equipment.execution_id = v_execution.id;
  if v_line_count = 0 then
    raise exception using errcode = '23514', message = 'PROJECT_EXECUTION_BASELINE_REQUIRED';
  end if;

  v_lines := case
    when v_action = 'admin_override' and jsonb_typeof(coalesce(p_quantities, 'null'::jsonb)) = 'object'
      then coalesce(p_quantities->'lines', '[]'::jsonb)
    else coalesce(p_quantities, '[]'::jsonb)
  end;
  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) > 200
     or exists (
       select 1 from jsonb_array_elements(v_lines) source(item)
       where jsonb_typeof(item) <> 'object'
          or coalesce((item->>'equipmentTypeId')::bigint, 0) <= 0
     )
     or (
       select count(*) from jsonb_array_elements(v_lines) source(item)
     ) <> (
       select count(distinct (item->>'equipmentTypeId')::bigint)
       from jsonb_array_elements(v_lines) source(item)
     ) then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
  end if;

  if v_action in ('confirm_delivery', 'record_installation', 'resubmit_correction')
     and jsonb_array_length(v_lines) <> v_line_count then
    raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
  end if;

  for v_item in select value from jsonb_array_elements(v_lines)
  loop
    v_equipment_type_id := (v_item->>'equipmentTypeId')::bigint;
    select delivered_unit_count, installed_unit_count, accepted_unit_count
      into v_delivered, v_installed, v_accepted
    from public.project_site_equipment_executions equipment
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
      and equipment.equipment_type_id = v_equipment_type_id
    for update;
    if not found then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
    end if;

    v_delivered := case
      when v_item ? 'deliveredUnitCount' then (v_item->>'deliveredUnitCount')::integer
      else v_delivered
    end;
    v_installed := case
      when v_item ? 'installedUnitCount' then (v_item->>'installedUnitCount')::integer
      else v_installed
    end;
    v_accepted := case
      when v_item ? 'acceptedUnitCount' then (v_item->>'acceptedUnitCount')::integer
      else v_accepted
    end;

    if exists (
      select 1
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id
        and equipment.execution_id = v_execution.id
        and equipment.equipment_type_id = v_equipment_type_id
        and (
          v_delivered not between 0 and equipment.baseline_unit_count
          or v_installed not between 0 and v_delivered
          or v_accepted not between 0 and v_installed
        )
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_EQUIPMENT_BASELINE_EXCEEDED';
    end if;

    update public.project_site_equipment_executions equipment
    set delivered_unit_count = v_delivered,
        installed_unit_count = v_installed,
        accepted_unit_count = v_accepted,
        delivered_by_user_id = case when v_item ? 'deliveredUnitCount' then p_actor_user_id else delivered_by_user_id end,
        installed_by_user_id = case when v_item ? 'installedUnitCount' then p_actor_user_id else installed_by_user_id end,
        accepted_by_user_id = case when v_item ? 'acceptedUnitCount' then p_actor_user_id else accepted_by_user_id end,
        delivered_at = case when v_item ? 'deliveredUnitCount' then now() else delivered_at end,
        installed_at = case when v_item ? 'installedUnitCount' then now() else installed_at end,
        accepted_at = case when v_item ? 'acceptedUnitCount' then now() else accepted_at end,
        version = equipment.version + 1
    where equipment.project_id = p_project_id
      and equipment.execution_id = v_execution.id
      and equipment.equipment_type_id = v_equipment_type_id;
  end loop;

  if v_action = 'confirm_delivery' then
    if v_role <> 'technician' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.assigned_user_id is distinct from p_actor_user_id then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ASSIGNMENT_REQUIRED';
    end if;
    if v_execution.stage <> 'assigned' then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
        and equipment.delivered_unit_count <> equipment.baseline_unit_count
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_DELIVERY_NOT_COMPLETE';
    end if;
    v_target_stage := 'delivered';
  elsif v_action in ('record_installation', 'resubmit_correction') then
    if v_role <> 'technician' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.assigned_user_id is distinct from p_actor_user_id then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ASSIGNMENT_REQUIRED';
    end if;
    if (v_action = 'record_installation' and v_execution.stage <> 'delivered')
       or (v_action = 'resubmit_correction' and v_execution.stage <> 'correction_required') then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if not exists (
      select 1 from jsonb_array_elements(v_evidence) source(item)
      where coalesce(item->>'evidenceKind', 'stage_proof') = 'stage_proof'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_EVIDENCE_REQUIRED';
    end if;
    if exists (
      select 1 from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
        and equipment.installed_unit_count <> equipment.baseline_unit_count
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_NOT_COMPLETE';
    end if;
    v_target_stage := 'installed';
  elsif v_action in ('require_correction', 'approve_inspection') then
    if v_role <> 'technician'
       or not exists (
         select 1
         from public.technicians manager
         join public.project_execution_team_members member
           on member.project_id = p_project_id
          and member.team_id = v_execution.team_id
          and member.user_id = p_actor_user_id
          and member.member_role = 'lead'
          and member.status = 'active'
         where manager.user_id = p_actor_user_id
           and manager.team_role = 'manager'
           and manager.manager_technician_id is null
       ) then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.stage <> 'installed' then
      raise exception using errcode = '23514', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if v_action = 'require_correction' then
      if length(v_reason) < 10 then
        raise exception using errcode = '22023', message = 'PROJECT_CORRECTION_REASON_REQUIRED';
      end if;
      v_target_stage := 'correction_required';
    else
      if exists (
        select 1 from public.project_site_equipment_executions equipment
        where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
          and equipment.installed_unit_count <> equipment.baseline_unit_count
      ) or not exists (
        select 1
        from public.project_execution_evidence evidence
        join public.project_execution_events event on event.id = evidence.event_id
        where event.project_id = p_project_id
          and event.project_site_id = p_project_site_id
          and evidence.evidence_kind = 'stage_proof'
      ) or not exists (
        select 1 from jsonb_array_elements(v_evidence) source(item)
        where item->>'evidenceKind' = 'inspection_report'
      ) then
        raise exception using errcode = '23514', message = 'PROJECT_INSPECTION_EVIDENCE_REQUIRED';
      end if;
      update public.project_site_equipment_executions equipment
      set accepted_unit_count = installed_unit_count,
          accepted_by_user_id = p_actor_user_id,
          accepted_at = now(),
          version = equipment.version + 1
      where equipment.project_id = p_project_id
        and equipment.execution_id = v_execution.id;
      v_target_stage := 'inspected';
    end if;
  elsif v_action = 'close_site' then
    if v_role not in ('admin', 'operations_manager') then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if v_execution.stage <> 'inspected'
       or exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.accepted_unit_count <> equipment.baseline_unit_count
       )
       or exists (
         select 1 from public.project_change_requests request
         where request.project_id = p_project_id and request.status in ('proposed', 'approved')
       )
       or (
         not exists (
           select 1 from jsonb_array_elements(v_evidence) source(item)
           where item->>'evidenceKind' = 'closure_document'
         ) and length(v_reason) < 10
       ) then
      raise exception using errcode = '23514', message = 'PROJECT_CLOSURE_NOT_READY';
    end if;
    v_target_stage := 'closed';
  else
    if v_role <> 'admin' then
      raise exception using errcode = '42501', message = 'PROJECT_ACTION_ROLE_DENIED';
    end if;
    if length(v_reason) < 20 then
      raise exception using errcode = '22023', message = 'PROJECT_OVERRIDE_REASON_REQUIRED';
    end if;
    if jsonb_typeof(coalesce(p_quantities, 'null'::jsonb)) <> 'object' then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_QUANTITIES_INVALID';
    end if;
    v_target_stage := lower(btrim(coalesce(p_quantities->>'targetStage', '')));
    v_allow_incomplete_closure := coalesce((p_quantities->>'allowIncompleteClosure')::boolean, false);
    if v_target_stage not in (
      'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed'
    ) then
      raise exception using errcode = '22023', message = 'PROJECT_ACTION_STAGE_INVALID';
    end if;
    if v_target_stage = 'delivered'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.delivered_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_DELIVERY_NOT_COMPLETE';
    end if;
    if v_target_stage = 'installed'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.installed_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_INSTALLATION_NOT_COMPLETE';
    end if;
    if v_target_stage = 'closed'
       and exists (
         select 1 from public.project_site_equipment_executions equipment
         where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
           and equipment.accepted_unit_count <> equipment.baseline_unit_count
       ) and not v_allow_incomplete_closure then
      raise exception using errcode = '23514', message = 'PROJECT_CLOSURE_NOT_READY';
    end if;
  end if;

  update public.project_site_executions
  set stage = v_target_stage,
      version = version + 1,
      delivered_at = case when v_target_stage = 'delivered' then now() else delivered_at end,
      installed_at = case when v_target_stage = 'installed' then now() else installed_at end,
      inspected_at = case when v_target_stage = 'inspected' then now() else inspected_at end,
      closed_at = case when v_target_stage = 'closed' then now() else closed_at end,
      correction_reason = case
        when v_target_stage = 'correction_required' then v_reason
        else correction_reason
      end,
      correction_requested_at = case
        when v_target_stage = 'correction_required' then now()
        else correction_requested_at
      end,
      correction_requested_by_user_id = case
        when v_target_stage = 'correction_required' then p_actor_user_id
        else correction_requested_by_user_id
      end,
      correction_resubmitted_at = case
        when v_action = 'resubmit_correction' then now()
        else correction_resubmitted_at
      end,
      correction_resubmitted_by_user_id = case
        when v_action = 'resubmit_correction' then p_actor_user_id
        else correction_resubmitted_by_user_id
      end,
      updated_by_user_id = p_actor_user_id
  where id = v_execution.id
  returning version into v_new_version;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, public_note,
    internal_note, actor_user_id, request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id,
    v_execution.id, v_execution.team_id, v_execution.assigned_user_id,
    v_action, v_execution.stage, v_target_stage,
    left(btrim(coalesce(p_public_note, '')), 2000),
    left(btrim(coalesce(p_internal_note, '')), 4000),
    p_actor_user_id,
    coalesce(p_actor->'requestMetadata', '{}'::jsonb)
      || jsonb_build_object('action', v_action, 'idempotencyKey', v_key)
  ) returning id into v_event_id;

  insert into public.project_execution_evidence (
    project_id, event_id, object_key, file_name, content_type, size_bytes,
    content_sha256, evidence_kind, evidence_category, visibility, uploaded_by_user_id
  )
  select p_project_id, v_event_id,
    item->>'objectKey', item->>'fileName', item->>'contentType',
    (item->>'sizeBytes')::integer, item->>'sha256',
    coalesce(item->>'evidenceKind', 'stage_proof'),
    coalesce(item->>'evidenceCategory', 'installation'), item->>'visibility',
    p_actor_user_id
  from jsonb_array_elements(v_evidence) source(item);

  v_evidence_count := jsonb_array_length(v_evidence);
  v_result := jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'executionId', v_execution.id,
    'eventId', v_event_id,
    'action', v_action,
    'stage', v_target_stage,
    'version', v_new_version,
    'equipment', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'equipmentTypeId', equipment.equipment_type_id,
        'baselineUnitCount', equipment.baseline_unit_count,
        'deliveredUnitCount', equipment.delivered_unit_count,
        'installedUnitCount', equipment.installed_unit_count,
        'acceptedUnitCount', equipment.accepted_unit_count,
        'version', equipment.version
      ) order by equipment.equipment_type_id), '[]'::jsonb)
      from public.project_site_equipment_executions equipment
      where equipment.project_id = p_project_id and equipment.execution_id = v_execution.id
    )
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_action_executed',
    jsonb_build_object('stage', v_execution.stage, 'version', v_execution.version),
    v_result,
    jsonb_build_object(
      'projectId', p_project_id, 'action', v_action,
      'reason', v_reason, 'evidenceCount', v_evidence_count,
      'idempotencyKey', v_key, 'requestId', left(coalesce(p_actor->>'requestId', ''), 100)
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, v_command_type, v_key,
    v_command_fingerprint, v_result
  );

  return v_result;
end;
$$;

revoke all on function public.add_project_site_evidence(
  bigint, bigint, jsonb, text, text, bigint, text, jsonb
) from public, anon, authenticated;
grant execute on function public.add_project_site_evidence(
  bigint, bigint, jsonb, text, text, bigint, text, jsonb
) to service_role;

revoke all on function public.execute_project_site_action(
  bigint, bigint, text, integer, jsonb, jsonb, text, text, text, text,
  bigint, text, jsonb
) from public, anon, authenticated;
grant execute on function public.execute_project_site_action(
  bigint, bigint, text, integer, jsonb, jsonb, text, text, text, text,
  bigint, text, jsonb
) to service_role;
