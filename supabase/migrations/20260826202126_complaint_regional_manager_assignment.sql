alter table public.complaint_cases
  drop constraint complaint_cases_status_stage_check;

alter table public.complaint_cases
  add constraint complaint_cases_status_stage_check check (
    (status = 'open' and stage = 'customer_service') or
    (status = 'assigned_to_manager' and stage = 'technician_manager') or
    (status = 'assigned_to_technician' and stage = 'technician') or
    (status = 'pending_manager_review' and stage = 'technician_manager') or
    (status = 'closed' and stage = 'closed')
  );

create index complaint_cases_manager_queue_idx
  on public.complaint_cases (assigned_manager_technician_id, updated_at desc, id desc)
  where assigned_manager_technician_id is not null and status <> 'closed';

create or replace function public.assign_complaint_case_manager(
  p_complaint_id bigint,
  p_expected_version integer,
  p_manager_technician_id bigint,
  p_note text,
  p_actor_user_id bigint,
  p_actor_role text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_case public.complaint_cases%rowtype;
  v_before jsonb;
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_note text := btrim(coalesce(p_note, ''));
  v_manager_user_id bigint;
  v_manager_name text;
  v_notification_id bigint;
begin
  if v_role not in ('admin', 'operations_manager') then
    raise exception 'Complaint manager assignment role is not allowed' using errcode = '42501';
  end if;
  if coalesce(p_complaint_id, 0) <= 0
     or coalesce(p_expected_version, 0) <= 0
     or coalesce(p_manager_technician_id, 0) <= 0 then
    raise exception 'Complaint, version, and regional manager are required' using errcode = '22023';
  end if;
  if v_note = '' or length(v_note) > 2000 then
    raise exception 'A bounded complaint assignment note is required' using errcode = '22023';
  end if;

  select * into v_case
  from public.complaint_cases
  where id = p_complaint_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if v_case.version <> p_expected_version then
    return jsonb_build_object('outcome', 'conflict', 'currentVersion', v_case.version);
  end if;
  if not (
    (v_case.status = 'open' and v_case.stage = 'customer_service') or
    (v_case.status = 'assigned_to_manager' and v_case.stage = 'technician_manager')
  ) then
    return jsonb_build_object('outcome', 'invalid_state');
  end if;

  select technician.user_id, technician.name
    into v_manager_user_id, v_manager_name
  from public.technicians technician
  join public.users app_user on app_user.id = technician.user_id
  where technician.id = p_manager_technician_id
    and technician.team_role = 'manager'
    and technician.manager_technician_id is null
    and technician.status in ('available', 'busy')
    and app_user.status = 'active';

  if not found then
    return jsonb_build_object('outcome', 'invalid_manager');
  end if;

  v_before := to_jsonb(v_case);
  update public.complaint_cases
  set status = 'assigned_to_manager',
      stage = 'technician_manager',
      assigned_manager_technician_id = p_manager_technician_id,
      assigned_technician_id = null,
      version = version + 1
  where id = v_case.id
    and version = p_expected_version
  returning * into v_case;

  if not found then
    return jsonb_build_object('outcome', 'conflict');
  end if;

  insert into public.complaint_events (
    complaint_case_id, event_type, actor_user_id, actor_role,
    from_status, from_stage, to_status, to_stage, note, metadata_json
  ) values (
    v_case.id,
    case when (v_before->>'assigned_manager_technician_id') is null
      then 'manager_assigned' else 'manager_reassigned' end,
    p_actor_user_id,
    v_role,
    v_before->>'status',
    v_before->>'stage',
    v_case.status,
    v_case.stage,
    v_note,
    jsonb_build_object(
      'previousManagerTechnicianId', v_before->'assigned_manager_technician_id',
      'managerTechnicianId', p_manager_technician_id,
      'version', v_case.version
    )
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json
  ) values (
    'complaint_manager_assignment', p_actor_user_id, v_role,
    'complaint_case', v_case.id::text, v_case.reference,
    case when (v_before->>'assigned_manager_technician_id') is null
      then 'assign_regional_manager' else 'reassign_regional_manager' end,
    v_before,
    to_jsonb(v_case),
    jsonb_build_object('note', v_note, 'managerTechnicianId', p_manager_technician_id)
  );

  insert into public.notifications (
    user_id, title, body, kind, related_order_id, is_read, target_role
  ) values (
    v_manager_user_id,
    'New complaint assignment',
    'Complaint ' || v_case.reference || ' was assigned to your regional queue.',
    'complaint_assignment',
    null,
    false,
    'technician'
  ) returning id into v_notification_id;

  return jsonb_build_object(
    'outcome', 'updated',
    'notificationId', v_notification_id,
    'complaint', to_jsonb(v_case) || jsonb_build_object(
      'assigned_manager_technician_name', v_manager_name
    )
  );
end;
$$;

revoke all on function public.assign_complaint_case_manager(bigint, integer, bigint, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.assign_complaint_case_manager(bigint, integer, bigint, text, bigint, text)
  to service_role;

comment on function public.assign_complaint_case_manager(bigint, integer, bigint, text, bigint, text) is
  'Atomically assigns or reassigns an open complaint to one active top-level regional technician manager with event, audit, and notification records.';
