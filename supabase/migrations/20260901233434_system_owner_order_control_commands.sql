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
    update public.service_orders
    set technician_id = v_technician_id,
        audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(v_audit_entry),
        updated_at = now()
    where id = p_order_id and control_version = p_expected_version
    returning * into v_after;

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
  when invalid_text_representation or invalid_datetime_format or numeric_value_out_of_range or datetime_field_overflow then
    return jsonb_build_object('outcome', 'rejected', 'code', 'ORDER_CONTROL_PAYLOAD_INVALID');
end;
$$;

revoke all on function public.apply_system_owner_order_command(
  bigint, text, bigint, bigint, text, text, jsonb, jsonb, jsonb
) from public, anon, authenticated;
grant execute on function public.apply_system_owner_order_command(
  bigint, text, bigint, bigint, text, text, jsonb, jsonb, jsonb
) to service_role;
