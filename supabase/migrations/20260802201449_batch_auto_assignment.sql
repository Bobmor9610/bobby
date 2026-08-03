-- Apply automatic assignment decisions in one short transaction.
-- This replaces the previous N+1 Worker pattern (order update + audit +
-- notification per order) with one PostgREST RPC call.

create or replace function public.apply_auto_assignment_batch(
  p_assignments jsonb default '[]'::jsonb,
  p_reviews jsonb default '[]'::jsonb,
  p_actor jsonb default '{}'::jsonb,
  p_request_context jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  applied_order_id bigint;
  notification_id bigint;
  assignments_result jsonb := '[]'::jsonb;
  reviews_result jsonb := '[]'::jsonb;
  skipped_result jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(coalesce(p_assignments, '[]'::jsonb)) <> 'array'
     or jsonb_typeof(coalesce(p_reviews, '[]'::jsonb)) <> 'array' then
    raise exception 'assignment and review payloads must be arrays';
  end if;

  if jsonb_array_length(coalesce(p_assignments, '[]'::jsonb)) > 500
     or jsonb_array_length(coalesce(p_reviews, '[]'::jsonb)) > 500 then
    raise exception 'automatic assignment batch exceeds 500 rows';
  end if;

  for item in select value from jsonb_array_elements(coalesce(p_assignments, '[]'::jsonb)) loop
    applied_order_id := null;
    notification_id := null;

    update public.service_orders
       set technician_id = (item->>'technicianId')::bigint,
           audit_log_json = coalesce(audit_log_json, '[]'::jsonb)
             || jsonb_build_array(coalesce(item->'auditEntry', '{}'::jsonb)),
           updated_at = now()
     where id = (item->>'orderId')::bigint
       and technician_id is null
       and status not in ('completed', 'canceled')
     returning id into applied_order_id;

    if applied_order_id is null then
      skipped_result := skipped_result || jsonb_build_array(jsonb_build_object(
        'orderId', (item->>'orderId')::bigint,
        'reason', 'already_assigned_or_inactive'
      ));
      continue;
    end if;

    insert into public.audit_logs (
      event_type, actor_user_id, actor_name, actor_email, actor_role,
      target_type, target_id, target_label, action,
      before_json, after_json, metadata_json, ip_address, user_agent
    ) values (
      coalesce(nullif(item->>'eventType', ''), 'technician_assignment'),
      nullif(p_actor->>'id', '')::bigint,
      coalesce(p_actor->>'name', ''),
      coalesce(p_actor->>'email', ''),
      coalesce(p_actor->>'role', ''),
      'service_order',
      applied_order_id::text,
      coalesce(item->>'requestNumber', applied_order_id::text),
      coalesce(nullif(item->>'action', ''), 'auto_assigned_technician'),
      jsonb_build_object('technicianId', null),
      jsonb_build_object(
        'technicianId', (item->>'technicianId')::bigint,
        'technicianName', coalesce(item->>'technicianName', '')
      ),
      coalesce(item->'metadata', '{}'::jsonb),
      coalesce(p_request_context->>'ipAddress', ''),
      coalesce(p_request_context->>'userAgent', '')
    );

    if nullif(item#>>'{notification,userId}', '') is not null then
      insert into public.notifications (
        user_id, title, body, kind, related_order_id, is_read, target_role
      ) values (
        (item#>>'{notification,userId}')::bigint,
        coalesce(item#>>'{notification,title}', 'تم إسناد مهمة لك تلقائيًا'),
        coalesce(item#>>'{notification,body}', ''),
        coalesce(nullif(item#>>'{notification,kind}', ''), 'assignment'),
        applied_order_id,
        false,
        coalesce(nullif(item#>>'{notification,targetRole}', ''), 'technician')
      ) returning id into notification_id;
    end if;

    assignments_result := assignments_result || jsonb_build_array(jsonb_build_object(
      'orderId', applied_order_id,
      'technicianId', (item->>'technicianId')::bigint,
      'source', coalesce(item->>'source', ''),
      'notificationId', notification_id,
      'notification', item->'notification'
    ));
  end loop;

  for item in select value from jsonb_array_elements(coalesce(p_reviews, '[]'::jsonb)) loop
    applied_order_id := null;

    update public.service_orders
       set audit_log_json = coalesce(audit_log_json, '[]'::jsonb)
             || jsonb_build_array(coalesce(item->'auditEntry', '{}'::jsonb)),
           updated_at = now()
     where id = (item->>'orderId')::bigint
       and technician_id is null
       and status not in ('completed', 'canceled')
     returning id into applied_order_id;

    if applied_order_id is null then
      skipped_result := skipped_result || jsonb_build_array(jsonb_build_object(
        'orderId', (item->>'orderId')::bigint,
        'reason', 'already_assigned_or_inactive'
      ));
      continue;
    end if;

    insert into public.audit_logs (
      event_type, actor_user_id, actor_name, actor_email, actor_role,
      target_type, target_id, target_label, action,
      before_json, after_json, metadata_json, ip_address, user_agent
    ) values (
      coalesce(nullif(item->>'eventType', ''), 'technician_assignment'),
      nullif(p_actor->>'id', '')::bigint,
      coalesce(p_actor->>'name', ''),
      coalesce(p_actor->>'email', ''),
      coalesce(p_actor->>'role', ''),
      'service_order',
      applied_order_id::text,
      coalesce(item->>'requestNumber', applied_order_id::text),
      'auto_assignment_review',
      jsonb_build_object('technicianId', null),
      jsonb_build_object('technicianId', null, 'reviewReason', coalesce(item->>'reviewReason', '')),
      coalesce(item->'metadata', '{}'::jsonb),
      coalesce(p_request_context->>'ipAddress', ''),
      coalesce(p_request_context->>'userAgent', '')
    );

    reviews_result := reviews_result || jsonb_build_array(jsonb_build_object('orderId', applied_order_id));
  end loop;

  return jsonb_build_object(
    'assignments', assignments_result,
    'reviews', reviews_result,
    'skipped', skipped_result
  );
end;
$$;

revoke all on function public.apply_auto_assignment_batch(jsonb, jsonb, jsonb, jsonb) from public;
revoke all on function public.apply_auto_assignment_batch(jsonb, jsonb, jsonb, jsonb) from anon;
revoke all on function public.apply_auto_assignment_batch(jsonb, jsonb, jsonb, jsonb) from authenticated;
grant execute on function public.apply_auto_assignment_batch(jsonb, jsonb, jsonb, jsonb) to service_role;
