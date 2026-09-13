-- Lets staff attach evidence photos to a school at any time, independent of
-- a stage-changing action (e.g. serial-number photos taken before delivery,
-- or old-unit photos before installation). Reuses the existing
-- project_execution_events/project_execution_evidence tables: the new event
-- carries from_stage = to_stage (no stage or version change), giving the
-- evidence a place to attach without pretending a transition happened.

alter table public.project_execution_events
  drop constraint if exists project_execution_events_event_type_check;

alter table public.project_execution_events
  add constraint project_execution_events_event_type_check
  check (event_type in (
    'assigned', 'reassigned', 'technician_assigned',
    'delivered', 'installed', 'inspected', 'closed',
    'confirm_delivery', 'record_installation', 'require_correction',
    'resubmit_correction', 'approve_inspection', 'close_site', 'admin_override',
    'evidence_added'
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
            'serial_number', 'installation', 'old_unit'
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

  if v_role = 'technician' and v_execution.assigned_user_id is distinct from p_actor_user_id then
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

revoke all on function public.add_project_site_evidence(
  bigint, bigint, jsonb, text, text, bigint, text, jsonb
) from public, anon, authenticated;
grant execute on function public.add_project_site_evidence(
  bigint, bigint, jsonb, text, text, bigint, text, jsonb
) to service_role;

comment on function public.add_project_site_evidence(
  bigint, bigint, jsonb, text, text, bigint, text, jsonb
) is 'Attaches evidence photos to a school outside of a stage-changing action, with an audit trail and idempotency.';
