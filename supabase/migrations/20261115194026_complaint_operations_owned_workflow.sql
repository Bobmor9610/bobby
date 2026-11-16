-- Operations and customer service own processing and closure; regional managers track only.
create or replace function public.transition_complaint_case(
  p_complaint_id bigint,
  p_expected_version integer,
  p_status text,
  p_stage text,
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
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_stage text := lower(btrim(coalesce(p_stage, '')));
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
begin
  if v_role not in ('admin', 'customer_service', 'operations_manager') then
    raise exception 'Complaint transition role is not allowed' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.users u
    where u.id = p_actor_user_id and u.status = 'active'
      and (u.role = v_role or exists (
        select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = v_role
      ))
  ) then
    raise exception 'Complaint actor must be active in the requested role' using errcode = '42501';
  end if;
  if p_expected_version is null or p_expected_version < 1 then
    raise exception 'A valid complaint version is required' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_note, ''))) = 0 or length(p_note) > 4000 then
    raise exception 'Complaint action note is required and must not exceed 4000 characters' using errcode = '22023';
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
    (v_case.status = 'assigned_to_manager' and v_case.stage = 'technician_manager' and v_status = 'assigned_to_technician' and v_stage = 'technician') or
    (v_case.status = 'open' and v_case.stage = 'customer_service' and v_status = 'assigned_to_technician' and v_stage = 'technician') or
    (v_case.status = 'assigned_to_technician' and v_case.stage = 'technician' and v_status = 'pending_manager_review' and v_stage = 'technician_manager') or
    (v_case.status = 'pending_manager_review' and v_case.stage = 'technician_manager' and v_status = 'closed' and v_stage = 'closed')
  ) then
    return jsonb_build_object('outcome', 'invalid_transition');
  end if;

  v_before := to_jsonb(v_case);
  update public.complaint_cases
  set status = v_status,
      stage = v_stage,
      version = version + 1,
      closed_at = case when v_status = 'closed' then now() else null end,
      closed_by_user_id = case when v_status = 'closed' then p_actor_user_id else null end
  where id = v_case.id
  returning * into v_case;

  insert into public.complaint_events (
    complaint_case_id, event_type, actor_user_id, actor_role,
    from_status, from_stage, to_status, to_stage, note, metadata_json
  ) values (
    v_case.id, 'workflow_transition', p_actor_user_id, v_role,
    v_before->>'status', v_before->>'stage', v_case.status, v_case.stage,
    btrim(coalesce(p_note, '')), jsonb_build_object('version', v_case.version)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_role, target_type, target_id,
    target_label, action, before_json, after_json
  ) values (
    'complaint_workflow_transition', p_actor_user_id, v_role, 'complaint_case', v_case.id::text,
    v_case.reference, 'transition', v_before, to_jsonb(v_case)
  );

  return jsonb_build_object('outcome', 'updated', 'complaint', to_jsonb(v_case));
end;
$$;

revoke all on function public.transition_complaint_case(bigint, integer, text, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.transition_complaint_case(bigint, integer, text, text, text, bigint, text) to service_role;
