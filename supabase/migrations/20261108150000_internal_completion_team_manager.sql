-- Internal-direct completion by the assigned technician or by the top-level manager of
-- that technician's team. The team rule is checked inside the same row lock as the
-- update, so a reassignment that lands first makes this call return not_assigned.
create or replace function public.complete_internal_service_order(
  p_order_id bigint,
  p_actor_user_id bigint,
  p_actor_technician_id bigint,
  p_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_order public.service_orders%rowtype;
  updated_order public.service_orders%rowtype;
  actor_user public.users%rowtype;
  v_completed_at timestamptz := now();
  v_actor_role text;
  audit_entry jsonb;
begin
  if coalesce(p_order_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or coalesce(p_actor_technician_id, 0) <= 0 then
    raise exception using errcode = '22023', message = 'order, user, and technician ids are required';
  end if;

  select service_order.* into current_order
  from public.service_orders service_order
  where service_order.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if current_order.closure_policy <> 'internal_direct' then
    return jsonb_build_object('outcome', 'wrong_policy');
  end if;
  if current_order.status in ('completed', 'canceled', 'cancelled', 'suspended') then
    return jsonb_build_object('outcome', 'inactive');
  end if;
  if not exists (
    select 1
    from public.technicians actor
    where actor.id = p_actor_technician_id
      and actor.user_id = p_actor_user_id
      and actor.status in ('available', 'busy')
  ) then
    return jsonb_build_object('outcome', 'not_assigned');
  end if;

  if current_order.technician_id = p_actor_technician_id then
    v_actor_role := 'technician';
  elsif exists (
    select 1
    from public.technicians member
    join public.technicians manager on manager.id = member.manager_technician_id
    where member.id = current_order.technician_id
      and member.team_role = 'member'
      and manager.id = p_actor_technician_id
      and manager.team_role = 'manager'
      and manager.manager_technician_id is null
  ) then
    v_actor_role := 'technician_manager';
  else
    return jsonb_build_object('outcome', 'not_assigned');
  end if;

  select application_user.* into actor_user
  from public.users application_user
  where application_user.id = p_actor_user_id;

  audit_entry := jsonb_build_object(
    'type', 'internal_direct_completion',
    'actor', v_actor_role,
    'message', 'تم إغلاق الطلب الداخلي مباشرة دون رمز مزود.',
    'requestId', left(coalesce(p_request_id, ''), 100),
    'createdAt', v_completed_at
  );

  update public.service_orders
  set status = 'completed',
      completed_at = v_completed_at,
      approval_status = 'approved',
      proof_status = 'approved',
      approved_at = v_completed_at,
      exception_status = 'none',
      zamil_closure_status = 'idle',
      zamil_otp_code = '',
      audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(audit_entry),
      updated_at = v_completed_at
  where id = p_order_id
    and closure_policy = 'internal_direct'
    and technician_id = current_order.technician_id
    and status not in ('completed', 'canceled', 'cancelled', 'suspended')
  returning * into updated_order;

  if not found then
    return jsonb_build_object('outcome', 'state_changed');
  end if;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'service_order_completion', p_actor_user_id,
    coalesce(actor_user.name, ''), coalesce(actor_user.email, ''), v_actor_role,
    'service_order', updated_order.id::text,
    coalesce(nullif(updated_order.request_number, ''), updated_order.id::text),
    'completed_internal_order',
    jsonb_build_object('status', current_order.status, 'closurePolicy', current_order.closure_policy),
    jsonb_build_object('status', updated_order.status, 'closurePolicy', updated_order.closure_policy),
    jsonb_build_object('requestId', left(coalesce(p_request_id, ''), 100), 'actorTechnicianId', p_actor_technician_id),
    '', ''
  );

  return jsonb_build_object('outcome', 'completed', 'order', to_jsonb(updated_order));
end;
$$;

revoke all on function public.complete_internal_service_order(bigint, bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function public.complete_internal_service_order(bigint, bigint, bigint, text)
  to service_role;
