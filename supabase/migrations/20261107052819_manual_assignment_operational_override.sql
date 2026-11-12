-- Manual operations are separate from automatic scope and limits. All other writers retain the guard.
alter function public.assignment_guard_check_changes(jsonb,jsonb) rename to assignment_guard_check_automatic_changes;
create function public.assignment_guard_check_changes(p_old jsonb,p_new jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare context jsonb := nullif(current_setting('rentit.manual_assignment',true),'')::jsonb;
  before_row jsonb; after_row jsonb; manager public.technicians;
begin
  if context is null then
    perform public.assignment_guard_check_automatic_changes(p_old,p_new); return;
  end if;
  if jsonb_array_length(p_old)<>1 or jsonb_array_length(p_new)<>1 then
    raise exception 'INVALID_MANUAL_ASSIGNMENT_SCOPE' using errcode='42501';
  end if;
  before_row:=p_old->0; after_row:=p_new->0;
  if (after_row->>'id')::bigint<>(context->>'orderId')::bigint
    or before_row->>'id' is distinct from after_row->>'id'
    or (before_row-array['technician_id','audit_log_json','updated_at','control_version'])
       is distinct from (after_row-array['technician_id','audit_log_json','updated_at','control_version'])
    or char_length(btrim(context->>'reason')) not between 10 and 1000
    or not exists(select 1 from public.users u where u.id=(context->>'actorId')::bigint and u.status='active'
      and (u.role in ('admin','operations_manager') or exists(select 1 from public.user_workspace_roles r where r.user_id=u.id and r.role in ('admin','operations_manager')))) then
    raise exception 'INVALID_MANUAL_ASSIGNMENT_SCOPE' using errcode='42501';
  end if;
  if after_row->>'technician_id' is null then return; end if;
  if coalesce(after_row->>'scheduled_date',after_row->>'preferred_date') is null
    or coalesce((after_row->>'ac_count')::integer,0)<=0 then
    raise exception 'INVALID_ASSIGNMENT_FACTS' using errcode='PT409';
  end if;
  select * into manager from public.technicians where id=(after_row->>'technician_id')::bigint;
  if not found or manager.team_role is distinct from 'manager' or manager.manager_technician_id is not null
    or manager.status is distinct from 'available'
    or not exists(select 1 from public.users u where u.id=manager.user_id and u.status='active')
    or (after_row->>'city_code'=any(public.assignment_manager_coverage_city_codes(manager.id))) is not true then
    raise exception 'MANAGER_INELIGIBLE' using errcode='PT409';
  end if;
end $$;
revoke all on function public.assignment_guard_check_changes(jsonb,jsonb),public.assignment_guard_check_automatic_changes(jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.assignment_guard_check_changes(jsonb,jsonb),public.assignment_guard_check_automatic_changes(jsonb,jsonb) to service_role;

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
  manual_context text := current_setting('rentit.manual_assignment',true);
  privileged boolean := false;
  reason text := btrim(coalesce(p_audit_entry->>'reason',''));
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

  if p_actor->>'role' in ('admin','operations_manager') then
    select exists(select 1 from public.users u where u.id=(p_actor->>'id')::bigint and u.status='active'
      and (u.role=p_actor->>'role' or exists(select 1 from public.user_workspace_roles r where r.user_id=u.id and r.role=p_actor->>'role')))
      into privileged;
    if not privileged then raise exception 'MANUAL_ASSIGNMENT_ACTOR_FORBIDDEN' using errcode='42501'; end if;
    if char_length(reason) not between 10 and 1000 then
      raise exception 'MANUAL_ASSIGNMENT_REASON_REQUIRED' using errcode='22023';
    end if;
  end if;
  -- Acquire the same serialization lock before row locks; never wait for a long import.
  perform 1 from public.assignment_policy_state where id=1 for share nowait;
  lock table public.service_orders in share row exclusive mode nowait;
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

  if privileged then
    perform set_config('rentit.manual_assignment',jsonb_build_object('orderId',p_order_id,'actorId',p_actor->>'id','reason',reason)::text,true);
    perform public.assignment_guard_check_changes(jsonb_build_array(to_jsonb(current_order)),
      jsonb_build_array(jsonb_set(to_jsonb(current_order),'{technician_id}',coalesce(to_jsonb(p_technician_id),'null'::jsonb))));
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

  perform set_config('rentit.manual_assignment',coalesce(manual_context,''),true);
  if updated_order.id is null then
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
    jsonb_build_object('source', 'manual','reason',reason,'automaticLimitsOverride',privileged),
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
exception when lock_not_available then
  raise exception 'ASSIGNMENT_WRITE_BUSY' using errcode='PT409';
end;
$$;


-- System-owner control uses the same scoped manual intent and its existing reason/authority checks.
create or replace function public.apply_system_owner_order_command(
  p_order_id bigint,
  p_action text,
  p_expected_version bigint,
  p_actor_user_id bigint,
  p_reason text,
  p_confirmation_reference text,
  p_payload jsonb default '{}'::jsonb,
  p_actor jsonb default '{}'::jsonb,
  p_request_metadata jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  previous_manual_context text := current_setting('rentit.manual_assignment',true);
  v_action text := btrim(coalesce(p_action, ''));
  v_reason text := btrim(coalesce(p_reason, ''));
  v_confirmation text := btrim(coalesce(p_confirmation_reference, ''));
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_request_metadata jsonb := coalesce(p_request_metadata, '{}'::jsonb);
  v_actor public.users%rowtype;
  v_order public.service_orders%rowtype;
  v_after public.service_orders%rowtype;
  v_reference text;
  v_domain text;
  v_before_json jsonb;
  v_after_json jsonb;
  v_audit_entry jsonb;
  v_event_id bigint;
  v_technician_id bigint;
  v_target_status text;
  v_allowed_keys text[];
begin
  if coalesce(p_order_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or coalesce(p_expected_version, -1) < 0
     or char_length(v_reason) not between 10 and 1000
     or v_confirmation = ''
     or jsonb_typeof(v_payload) <> 'object'
     or jsonb_typeof(coalesce(p_actor, '{}'::jsonb)) <> 'object'
     or jsonb_typeof(v_request_metadata) <> 'object'
     or octet_length(v_request_metadata::text) > 4096 then
    raise exception 'ORDER_CONTROL_REQUEST_INVALID' using errcode = '22023';
  end if;

  select actor.* into v_actor
  from public.users actor
  join public.system_authority_grants owner_grant
    on owner_grant.user_id = actor.id
   and owner_grant.authority = 'system_owner'
   and owner_grant.revoked_at is null
  where actor.id = p_actor_user_id
    and actor.status = 'active'
    and (
      actor.role = 'admin'
      or exists (
        select 1
        from public.user_workspace_roles workspace
        where workspace.user_id = actor.id
          and workspace.role = 'admin'
      )
    )
  for update of actor;

  if not found then
    raise exception 'SYSTEM_OWNER_REQUIRED' using errcode = '42501';
  end if;

  if v_action='order.assign' then
    perform 1 from public.assignment_policy_state where id=1 for share nowait;
    lock table public.service_orders in share row exclusive mode nowait;
  end if;

  select current_order.* into v_order
  from public.service_orders current_order
  where current_order.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_order.control_version is distinct from p_expected_version then
    return jsonb_build_object(
      'outcome', 'version_conflict',
      'control_version', v_order.control_version
    );
  end if;

  v_reference := coalesce(
    nullif(btrim(v_order.request_number), ''),
    nullif(btrim(v_order.external_order_id), ''),
    v_order.id::text
  );
  if v_confirmation <> v_reference then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_CONFIRMATION_MISMATCH');
  end if;

  if lower(coalesce(v_order.order_source_code, '')) like '%project%'
     or lower(coalesce(v_order.source, '')) like '%project%' then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PROJECT_LIFECYCLE_REQUIRED');
  end if;
  v_domain := case when v_order.closure_policy = 'provider_otp' then 'zamil' else 'manual' end;

  if v_action in ('order.archive', 'order.restore') then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_ARCHIVE_NOT_READY');
  end if;
  if v_action not in (
    'order.edit_core', 'order.assign', 'order.change_status', 'order.cancel',
    'order.approve_proof', 'order.override_closure', 'order.correct_references'
  ) then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_ACTION_FORBIDDEN');
  end if;

  v_before_json := to_jsonb(v_order) - array['audit_log_json', 'zamil_otp_code'];
  v_audit_entry := jsonb_build_object(
    'type', 'system_owner_control',
    'action', v_action,
    'actor', 'system_owner',
    'actorUserId', v_actor.id,
    'reason', v_reason,
    'previousControlVersion', v_order.control_version,
    'createdAt', now()
  );

  if v_action = 'order.edit_core' then
    v_allowed_keys := array[
      'customerName', 'phone', 'secondaryPhone', 'whatsappPhone', 'district', 'city', 'addressText',
      'landmark', 'mapLink', 'acType', 'acCount', 'workType', 'priority', 'preferredDate', 'preferredTime',
      'scheduledDate', 'scheduledTime', 'coordinationNote'
    ];
    if not exists (select 1 from jsonb_object_keys(v_payload))
       or exists (
         select 1 from jsonb_object_keys(v_payload) payload_key
         where payload_key <> all(v_allowed_keys)
       ) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if (v_payload ? 'customerName' and btrim(v_payload->>'customerName') = '')
       or (v_payload ? 'phone' and btrim(v_payload->>'phone') = '')
       or (v_payload ? 'mapLink' and btrim(v_payload->>'mapLink') = '')
       or (v_payload ? 'acType' and btrim(v_payload->>'acType') = '')
       or (v_payload ? 'acCount' and ((v_payload->>'acCount')::integer not between 1 and 1000))
       or (v_payload ? 'priority' and lower(v_payload->>'priority') not in ('normal', 'urgent')) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;

    update public.service_orders
    set customer_name = case when v_payload ? 'customerName' then btrim(v_payload->>'customerName') else customer_name end,
        phone = case when v_payload ? 'phone' then btrim(v_payload->>'phone') else phone end,
        secondary_phone = case when v_payload ? 'secondaryPhone' then btrim(v_payload->>'secondaryPhone') else secondary_phone end,
        whatsapp_phone = case when v_payload ? 'whatsappPhone' then btrim(v_payload->>'whatsappPhone') else whatsapp_phone end,
        district = case when v_payload ? 'district' then btrim(v_payload->>'district') else district end,
        city = case when v_payload ? 'city' then btrim(v_payload->>'city') else city end,
        address_text = case when v_payload ? 'addressText' then btrim(v_payload->>'addressText') else address_text end,
        landmark = case when v_payload ? 'landmark' then btrim(v_payload->>'landmark') else landmark end,
        map_link = case when v_payload ? 'mapLink' then btrim(v_payload->>'mapLink') else map_link end,
        address = case when v_payload ? 'mapLink' then btrim(v_payload->>'mapLink') else address end,
        ac_type = case when v_payload ? 'acType' then lower(btrim(v_payload->>'acType')) else ac_type end,
        ac_count = case when v_payload ? 'acCount' then (v_payload->>'acCount')::integer else ac_count end,
        work_type = case when v_payload ? 'workType' then btrim(v_payload->>'workType') else work_type end,
        priority = case when v_payload ? 'priority' then lower(btrim(v_payload->>'priority')) else priority end,
        preferred_date = case when v_payload ? 'preferredDate' then nullif(btrim(v_payload->>'preferredDate'), '')::date else preferred_date end,
        preferred_time = case when v_payload ? 'preferredTime' then btrim(v_payload->>'preferredTime') else preferred_time end,
        scheduled_date = case when v_payload ? 'scheduledDate' then nullif(btrim(v_payload->>'scheduledDate'), '')::date else scheduled_date end,
        scheduled_time = case when v_payload ? 'scheduledTime' then btrim(v_payload->>'scheduledTime') else scheduled_time end,
        coordination_note = case when v_payload ? 'coordinationNote' then btrim(v_payload->>'coordinationNote') else coordination_note end,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

  elsif v_action = 'order.assign' then
    if exists (
      select 1 from jsonb_object_keys(v_payload) payload_key where payload_key <> 'technicianId'
    ) or not (v_payload ? 'technicianId') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    v_technician_id := nullif(v_payload->>'technicianId', '')::bigint;
    if v_technician_id is not null and not exists (
      select 1
      from public.technicians technician
      join public.users technician_user on technician_user.id = technician.user_id and technician_user.status = 'active'
      where technician.id = v_technician_id
        and technician.status <> 'inactive'
        and technician.team_role = 'manager'
        and technician.manager_technician_id is null
    ) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_TECHNICIAN_INELIGIBLE');
    end if;
    if v_order.status in ('completed', 'canceled') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_ORDER_TERMINAL');
    end if;
    perform set_config('rentit.manual_assignment',jsonb_build_object('orderId',p_order_id,'actorId',p_actor_user_id,'reason',v_reason)::text,true);
    perform public.assignment_guard_check_changes(jsonb_build_array(to_jsonb(v_order)),
      jsonb_build_array(jsonb_set(to_jsonb(v_order),'{technician_id}',coalesce(to_jsonb(v_technician_id),'null'::jsonb))));
    update public.service_orders
    set technician_id = v_technician_id,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

    perform set_config('rentit.manual_assignment',coalesce(previous_manual_context,''),true);

  elsif v_action = 'order.change_status' then
    if exists (
      select 1 from jsonb_object_keys(v_payload) payload_key where payload_key <> 'status'
    ) or not (v_payload ? 'status') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    v_target_status := lower(btrim(v_payload->>'status'));
    if v_target_status not in ('pending', 'scheduled', 'in_transit')
       or v_order.status in ('completed', 'canceled') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_STATUS_TRANSITION_INVALID');
    end if;
    update public.service_orders
    set status = v_target_status,
        canceled_at = null,
        completed_at = null,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

  elsif v_action = 'order.cancel' then
    if v_payload <> '{}'::jsonb then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if v_order.status in ('completed', 'canceled') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_ORDER_TERMINAL');
    end if;
    update public.service_orders
    set status = 'canceled',
        cancellation_reason = v_reason,
        canceled_at = now(),
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

  elsif v_action = 'order.approve_proof' then
    if v_payload <> '{}'::jsonb then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if not exists (select 1 from public.service_order_photos photo where photo.order_id = v_order.id) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PROOF_REQUIRED');
    end if;
    update public.service_orders
    set approval_status = 'approved',
        proof_status = 'approved',
        approved_at = now(),
        approved_by = coalesce(nullif(v_actor.name, ''), nullif(v_actor.email, ''), v_actor.id::text),
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

  elsif v_action = 'order.override_closure' then
    if v_payload <> '{}'::jsonb then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if v_order.closure_policy <> 'provider_otp' then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_DOMAIN_MISMATCH');
    end if;
    if v_order.status in ('completed', 'canceled') then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_ORDER_TERMINAL');
    end if;
    update public.service_orders
    set status = 'completed',
        completed_at = now(),
        zamil_closure_status = 'closed',
        zamil_closed_at = now(),
        exception_status = 'owner_override',
        completion_note = case
          when btrim(coalesce(completion_note, '')) = '' then v_reason
          else completion_note || E'\n' || v_reason
        end,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

  elsif v_action = 'order.correct_references' then
    v_allowed_keys := array['requestNumber', 'soId', 'woId'];
    if not exists (select 1 from jsonb_object_keys(v_payload))
       or exists (
         select 1 from jsonb_object_keys(v_payload) payload_key
         where payload_key <> all(v_allowed_keys)
       )
       or not exists (
         select 1 from jsonb_each_text(v_payload) item where btrim(item.value) <> ''
       ) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if exists (
      select 1 from public.service_orders duplicate
      where duplicate.id <> v_order.id
        and (
          (v_payload ? 'requestNumber' and btrim(v_payload->>'requestNumber') <> '' and duplicate.request_number = btrim(v_payload->>'requestNumber'))
          or (v_payload ? 'soId' and btrim(v_payload->>'soId') <> '' and duplicate.external_order_id = btrim(v_payload->>'soId'))
          or (v_payload ? 'woId' and btrim(v_payload->>'woId') <> '' and duplicate.external_work_order_id = btrim(v_payload->>'woId'))
        )
    ) or exists (
      select 1 from public.service_order_archives duplicate
      where duplicate.original_order_id <> v_order.id
        and (
          (v_payload ? 'requestNumber' and btrim(v_payload->>'requestNumber') <> '' and duplicate.request_number = btrim(v_payload->>'requestNumber'))
          or (v_payload ? 'soId' and btrim(v_payload->>'soId') <> '' and duplicate.external_order_id = btrim(v_payload->>'soId'))
          or (v_payload ? 'woId' and btrim(v_payload->>'woId') <> '' and duplicate.external_work_order_id = btrim(v_payload->>'woId'))
        )
    ) then
      return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_REFERENCE_CONFLICT');
    end if;
    update public.service_orders
    set request_number = case when v_payload ? 'requestNumber' then btrim(v_payload->>'requestNumber') else request_number end,
        external_order_id = case when v_payload ? 'soId' then btrim(v_payload->>'soId') else external_order_id end,
        external_work_order_id = case when v_payload ? 'woId' then btrim(v_payload->>'woId') else external_work_order_id end,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;
  end if;

  if v_after.id is null then
    select current_order.* into v_order
    from public.service_orders current_order
    where current_order.id = p_order_id;
    return jsonb_build_object(
      'outcome', 'version_conflict',
      'control_version', coalesce(v_order.control_version, p_expected_version)
    );
  end if;

  v_after_json := to_jsonb(v_after) - array['audit_log_json', 'zamil_otp_code'];

  insert into public.service_order_control_events (
    order_id, order_reference, actor_user_id, action, order_domain, reason,
    expected_version, resulting_version, before_json, after_json, request_metadata
  ) values (
    v_order.id, v_reference, v_actor.id, v_action, v_domain, v_reason,
    p_expected_version, v_after.control_version, v_before_json, v_after_json, v_request_metadata
  ) returning id into v_event_id;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'system_owner_order_control', v_actor.id, coalesce(v_actor.name, ''), coalesce(v_actor.email, ''), 'admin',
    'service_order', v_order.id::text, v_reference, v_action, v_before_json, v_after_json,
    jsonb_build_object('reason', v_reason, 'domain', v_domain, 'controlEventId', v_event_id),
    coalesce(v_request_metadata->>'ipAddress', ''), coalesce(v_request_metadata->>'userAgent', '')
  );

  return jsonb_build_object(
    'outcome', 'updated',
    'order_id', v_after.id,
    'control_version', v_after.control_version,
    'event_id', v_event_id
  );
exception
  when lock_not_available then
    raise exception 'ASSIGNMENT_WRITE_BUSY' using errcode='PT409';
  when invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range or datetime_field_overflow then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
end;
$$;


revoke all on function public.apply_system_owner_order_command(bigint,text,bigint,bigint,text,text,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.apply_system_owner_order_command(bigint,text,bigint,bigint,text,text,jsonb,jsonb,jsonb) to service_role;

create or replace function public.commit_assignment_automation_run_page(p_run_id uuid,p_lease_token uuid,p_page_id uuid)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.assignment_automation_runs; page public.assignment_automation_run_pages; applied jsonb; answer jsonb;
begin
 select * into page from public.assignment_automation_run_pages where id=p_page_id and run_id=p_run_id;
 if not found then return jsonb_build_object('outcome','conflict','reason','RUN_PAGE_NOT_FOUND'); end if;
 -- A persisted success is read-only even after completion, expiry or revocation.
 if page.status='committed' then return page.result; end if;
 if page.status<>'prepared' then return coalesce(page.result,jsonb_build_object('outcome','conflict','reason','RUN_PAGE_STALE')); end if;
 select * into r from public.assignment_automation_runs where id=p_run_id;
 -- Never lock run before the core's order/principal/policy/preview/identity locks.
 if page.preview_id is not null then
 applied:=public.commit_assignment_policy_preview_core(r.actor_user_id,page.preview_id,'automation-page:'||page.id::text,r.id,p_lease_token);
 else
 -- Review-only pages do not write orders and must not block manual assignment.
 -- Principal/policy/identity/run lock order matches assignment commits.
 select * into page from public.assignment_automation_run_pages where id=p_page_id and run_id=p_run_id;
 if page.status='committed' then return page.result; end if;
 lock table public.technicians,public.users,public.operational_cities in share mode;
 perform 1 from public.assignment_policy_state where id=1 and version=page.policy_version for share;
 if not found then raise exception 'POLICY_STALE' using errcode='P0002'; end if;
 lock table public.assignment_settings in share mode;
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 select * into r from public.assignment_automation_runs where id=p_run_id for update;
 select * into page from public.assignment_automation_run_pages where id=p_page_id and run_id=p_run_id;
 if page.status='committed' then return page.result; end if;
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 if r.current_page_id is distinct from page.id then raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
 applied:=jsonb_build_object('outcome','committed','assignments','[]'::jsonb);
 end if;
 if applied->>'outcome'<>'committed' then
 -- A bad former owner must not invalidate the new owner's prepared page.
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 update public.assignment_automation_run_pages set status='conflict',result=applied where id=page.id;
 update public.assignment_automation_runs set current_page_id=null,lease_token=null,lease_expires_at=null,last_error=applied->>'reason' where id=r.id;
 return applied;
 end if;
 select * into page from public.assignment_automation_run_pages where id=p_page_id;
 if page.status='committed' then return page.result; end if;
 -- Core has checked delegation and locked run; recheck clock at the actual cursor write.
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 select * into r from public.assignment_automation_runs where id=r.id;
 if r.current_page_id is distinct from page.id or r.after_order_id<>page.start_cursor then raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
 answer:=jsonb_build_object('outcome','committed','runId',r.id,'pageId',page.id,'previewId',page.preview_id,
 'assignments',applied->'assignments','scannedCount',jsonb_array_length(page.candidate_ids),
 'reviewCount',(select count(*) from jsonb_array_elements(page.decisions) x where x->>'action'='review'),
 'hasMoreCandidates',page.has_more,'nextAfterOrderId',page.next_cursor,'completionStatus',case when page.has_more then 'partial' else 'complete' end,'decisions',page.decisions);
 update public.assignment_automation_run_pages set status='committed',result=answer,committed_at=clock_timestamp() where id=page.id;
 update public.assignment_automation_runs set after_order_id=page.next_cursor,current_page_id=null,page_count=page_count+1,
 status=case when page.has_more then 'active' else 'completed' end,
 completed_at=case when page.has_more then null else clock_timestamp() end,lease_token=null,lease_expires_at=null,last_error=null where id=r.id;
 return answer;
exception when no_data_found then
 -- The subtransaction rolled back assignments first; only the live owner may abandon this plan.
 answer:=jsonb_build_object('outcome','conflict','reason',sqlerrm);
 select * into r from public.assignment_automation_runs where id=p_run_id for update;
 if r.status='active' and r.lease_token=p_lease_token and r.lease_expires_at>clock_timestamp() and r.current_page_id=p_page_id then
 update public.assignment_automation_run_pages set status='conflict',result=answer where id=p_page_id and status='prepared';
 update public.assignment_automation_runs set current_page_id=null,lease_token=null,lease_expires_at=null,last_error=answer->>'reason' where id=p_run_id;
 end if;
 return answer;
end $$;


revoke all on function public.commit_assignment_automation_run_page(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.commit_assignment_automation_run_page(uuid,uuid,uuid) to service_role;
