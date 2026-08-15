create or replace function public.list_assignment_candidate_orders(
  p_assignment_state text default 'unassigned',
  p_date_from date default current_date,
  p_date_to date default current_date,
  p_limit integer default 500
)
returns setof public.service_orders
language sql
stable
security invoker
set search_path = ''
as $$
  select candidate.*
  from public.service_orders candidate
  where candidate.status not in ('completed', 'canceled')
    and case coalesce(nullif(p_assignment_state, ''), 'unassigned')
      when 'unassigned' then candidate.technician_id is null
      when 'assigned' then candidate.technician_id is not null
      when 'any' then true
      else false
    end
    and coalesce(
      candidate.scheduled_date,
      candidate.preferred_date,
      (candidate.created_at at time zone 'UTC')::date
    ) between least(p_date_from, p_date_to) and greatest(p_date_from, p_date_to)
  order by candidate.id asc
  limit least(501, greatest(1, coalesce(p_limit, 500)));
$$;

create or replace function public.apply_manual_order_assignment(
  p_order_id bigint,
  p_expected_technician_id bigint default null,
  p_technician_id bigint default null,
  p_audit_entry jsonb default '{}'::jsonb,
  p_actor jsonb default '{}'::jsonb,
  p_request_context jsonb default '{}'::jsonb,
  p_notifications jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_order public.service_orders%rowtype;
  updated_order public.service_orders%rowtype;
  notification jsonb;
  notification_id bigint;
  notification_results jsonb := '[]'::jsonb;
begin
  if coalesce(p_order_id, 0) <= 0 then
    raise exception 'order id is required';
  end if;
  if jsonb_typeof(coalesce(p_audit_entry, '{}'::jsonb)) <> 'object' then
    raise exception 'assignment audit entry must be an object';
  end if;
  if jsonb_typeof(coalesce(p_actor, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(coalesce(p_request_context, '{}'::jsonb)) <> 'object' then
    raise exception 'assignment actor and request context must be objects';
  end if;
  if jsonb_typeof(coalesce(p_notifications, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(p_notifications, '[]'::jsonb)) > 2 then
    raise exception 'assignment notifications must be an array of at most two items';
  end if;

  select * into current_order
  from public.service_orders
  where id = p_order_id;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if current_order.status in ('completed', 'canceled') then
    return jsonb_build_object('outcome', 'inactive');
  end if;
  if current_order.technician_id is distinct from p_expected_technician_id then
    return jsonb_build_object(
      'outcome', 'state_changed',
      'currentTechnicianId', current_order.technician_id
    );
  end if;
  if p_technician_id is not null and not exists (
    select 1 from public.technicians where id = p_technician_id
  ) then
    return jsonb_build_object('outcome', 'technician_not_found');
  end if;

  update public.service_orders
     set technician_id = p_technician_id,
         audit_log_json = coalesce(audit_log_json, '[]'::jsonb)
           || jsonb_build_array(coalesce(p_audit_entry, '{}'::jsonb)),
         updated_at = now()
   where id = p_order_id
     and technician_id is not distinct from p_expected_technician_id
     and status not in ('completed', 'canceled')
  returning * into updated_order;

  if not found then
    return jsonb_build_object('outcome', 'state_changed');
  end if;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'technician_assignment',
    nullif(p_actor->>'id', '')::bigint,
    coalesce(p_actor->>'name', ''),
    coalesce(p_actor->>'email', ''),
    coalesce(p_actor->>'role', ''),
    'service_order',
    updated_order.id::text,
    coalesce(nullif(updated_order.request_number, ''), updated_order.id::text),
    case when p_technician_id is null then 'unassigned_technician' else 'assigned_technician' end,
    jsonb_build_object('technicianId', p_expected_technician_id),
    jsonb_build_object('technicianId', p_technician_id),
    jsonb_build_object('source', 'manual'),
    coalesce(p_request_context->>'ipAddress', ''),
    coalesce(p_request_context->>'userAgent', '')
  );

  for notification in
    select value from jsonb_array_elements(coalesce(p_notifications, '[]'::jsonb))
  loop
    if coalesce(nullif(notification->>'userId', '')::bigint, 0) <= 0 then
      continue;
    end if;

    insert into public.notifications (
      user_id, title, body, kind, related_order_id, is_read, target_role
    ) values (
      (notification->>'userId')::bigint,
      coalesce(notification->>'title', ''),
      coalesce(notification->>'body', ''),
      coalesce(nullif(notification->>'kind', ''), 'assignment'),
      updated_order.id,
      false,
      coalesce(nullif(notification->>'targetRole', ''), 'technician')
    ) returning id into notification_id;

    insert into public.assignment_push_outbox (
      notification_id, user_id, request_id, payload_json
    ) values (
      notification_id,
      (notification->>'userId')::bigint,
      left(coalesce(p_request_context->>'requestId', ''), 100),
      jsonb_build_object(
        'notificationId', notification_id,
        'title', coalesce(notification->>'title', ''),
        'body', coalesce(notification->>'body', ''),
        'kind', coalesce(nullif(notification->>'kind', ''), 'assignment'),
        'relatedOrderId', updated_order.id,
        'targetRole', coalesce(nullif(notification->>'targetRole', ''), 'technician')
      )
    );

    notification_results := notification_results || jsonb_build_array(jsonb_build_object(
      'orderId', updated_order.id,
      'notificationId', notification_id,
      'notification', notification
    ));
  end loop;

  return jsonb_build_object(
    'outcome', 'updated',
    'order', to_jsonb(updated_order),
    'notifications', notification_results
  );
end;
$$;

revoke all on function public.list_assignment_candidate_orders(text, date, date, integer)
  from public, anon, authenticated;
revoke all on function public.apply_manual_order_assignment(bigint, bigint, bigint, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated;

grant execute on function public.list_assignment_candidate_orders(text, date, date, integer)
  to service_role;
grant execute on function public.apply_manual_order_assignment(bigint, bigint, bigint, jsonb, jsonb, jsonb, jsonb)
  to service_role;
