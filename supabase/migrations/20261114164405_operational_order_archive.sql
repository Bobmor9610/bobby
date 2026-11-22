-- Operational hiding in place. No row moves or relationship deletion.
alter table public.service_orders
 add column archived_at timestamptz,
 add column archived_by_user_id bigint references public.users(id),
 add column archive_reason text,
 add constraint service_orders_archive_metadata_check check (
  (archived_at is null and archived_by_user_id is null and archive_reason is null) or
  (archived_at is not null and archived_by_user_id is not null and archive_reason is not null and char_length(btrim(archive_reason)) between 10 and 1000
   and lower(status) in ('completed','canceled','cancelled'))
 );

create or replace function public.guard_operational_order_archive() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='DELETE' then
  if old.archived_at is not null then raise exception using errcode='PT409',message='ORDER_ARCHIVE_DELETE_REFUSED';end if;
  return old;
 end if;
 if tg_op='UPDATE' and old.archived_at is not null and new.archived_at is not null
    and (to_jsonb(new)-array['updated_at','zamil_status','zamil_history_json','audit_log_json']) is distinct from
        (to_jsonb(old)-array['updated_at','zamil_status','zamil_history_json','audit_log_json']) then
  raise exception using errcode='PT409',message='ORDER_ARCHIVE_READ_ONLY';
 end if;
 if tg_op='INSERT' then
  if new.archived_at is not null or new.archived_by_user_id is not null or new.archive_reason is not null then
   raise exception using errcode='PT409',message='ORDER_ARCHIVE_COMMAND_REQUIRED';
  end if;
 elsif (new.archived_at,new.archived_by_user_id,new.archive_reason) is distinct from
       (old.archived_at,old.archived_by_user_id,old.archive_reason) then
  if pg_catalog.current_setting('rentit.archive_command',true) is distinct from
     old.id::text||':'||(old.control_version+1)::text or new.control_version<>old.control_version+1 then
   raise exception using errcode='PT409',message='ORDER_ARCHIVE_COMMAND_REQUIRED';
  end if;
 end if;
 if new.archived_at is not null and lower(new.status) not in ('completed','canceled','cancelled') then
  raise exception using errcode='PT409',message='ORDER_ARCHIVE_TERMINAL_REQUIRED';
 end if;
 return new;
end $$;
revoke all on function public.guard_operational_order_archive() from public,anon,authenticated;
grant execute on function public.guard_operational_order_archive() to service_role;
create trigger guard_operational_order_archive before insert or update or delete on public.service_orders
 for each row execute function public.guard_operational_order_archive();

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

  if v_order.archived_at is not null and v_action <> 'order.restore' then
    return jsonb_build_object('outcome','rejected','code','ORDER_CONTROL_ORDER_ARCHIVED');
  end if;
  if v_action in ('order.archive','order.restore') then
    if v_payload <> '{}'::jsonb then
      return jsonb_build_object('outcome','rejected','code','ORDER_CONTROL_PAYLOAD_INVALID');
    end if;
    if lower(v_order.status) not in ('completed','canceled','cancelled') then
      return jsonb_build_object('outcome','rejected','code','ORDER_CONTROL_ARCHIVE_TERMINAL_REQUIRED');
    end if;
    if (v_action='order.restore' and v_order.archived_at is null) or
       (v_action='order.archive' and v_order.archived_at is not null) then
      return jsonb_build_object('outcome','rejected','code','ORDER_CONTROL_ARCHIVE_STATE_CONFLICT');
    end if;
  end if;
  if v_action not in (
    'order.archive', 'order.restore', 'order.edit_core', 'order.assign', 'order.change_status', 'order.cancel',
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

  if v_action in ('order.archive','order.restore') then
    perform pg_catalog.set_config('rentit.archive_command',v_order.id::text||':'||(v_order.control_version+1)::text,true);
    update public.service_orders
    set archived_at=case when v_action='order.archive' then clock_timestamp() else null end,
        archived_by_user_id=case when v_action='order.archive' then v_actor.id else null end,
        archive_reason=case when v_action='order.archive' then v_reason else null end,
        control_version=control_version+1, updated_at=clock_timestamp(),
        audit_log_json=coalesce(audit_log_json,'[]'::jsonb)||jsonb_build_array(v_audit_entry)
    where id=p_order_id and control_version=p_expected_version returning * into v_after;
    perform pg_catalog.set_config('rentit.archive_command','',true);
  elsif v_action = 'order.edit_core' then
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

-- Operational summaries follow the same visible set as the order list.
create or replace function public.operations_summary()
returns table (
  total_orders bigint,
  pending_orders bigint,
  active_orders bigint,
  completed_orders bigint,
  in_transit_orders bigint,
  canceled_orders bigint,
  return_request_orders bigint,
  return_overdue_orders bigint,
  total_devices bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    count(*) filter (where status <> 'canceled') as total_orders,
    count(*) filter (where status = 'pending') as pending_orders,
    count(*) filter (where status in ('scheduled', 'in_transit')) as active_orders,
    count(*) filter (where status = 'completed') as completed_orders,
    count(*) filter (where status = 'in_transit') as in_transit_orders,
    count(*) filter (where status = 'canceled') as canceled_orders,
    count(*) filter (where status = 'return_request' and coalesce(return_phase, '') = 'open') as return_request_orders,
    count(*) filter (
      where status = 'return_request'
        and coalesce(return_phase, '') = 'open'
        and nullif(return_deadline::text, '') ~ '^\d{4}-\d{2}-\d{2}'
        and (return_deadline::text)::timestamptz < now()
    ) as return_overdue_orders,
    coalesce(sum(coalesce(ac_count, 0)) filter (where status not in ('canceled', 'completed')), 0) as total_devices
  from public.service_orders where archived_at is null;
$$;

revoke all on function public.operations_summary() from public;
revoke all on function public.operations_summary() from anon;
revoke all on function public.operations_summary() from authenticated;
grant execute on function public.operations_summary() to service_role;

-- Live operational analytics exclude hidden orders; saved snapshots remain immutable.
create or replace function public.operations_dashboard_analytics(
  p_date_from date,
  p_date_to date,
  p_statuses text[] default '{}',
  p_technician_id bigint default null,
  p_unassigned boolean default false,
  p_city_values text[] default '{}',
  p_sla_risk boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  analytics_result jsonb;
begin
  if p_date_from is null or p_date_to is null then
    raise exception 'Analytics date range is required'
      using errcode = '22023';
  end if;

  if p_date_to < p_date_from then
    raise exception 'Analytics date range is reversed'
      using errcode = '22023';
  end if;

  if p_date_to - p_date_from > 30 then
    raise exception 'Analytics date range cannot exceed 31 calendar days'
      using errcode = '22023';
  end if;

  with bounded as materialized (
    select
      so.id,
      so.status,
      so.technician_id,
      so.ac_count,
      so.notes,
      coalesce(so.scheduled_date, so.preferred_date, (so.created_at at time zone 'UTC')::date) as effective_task_date,
      coalesce(nullif(btrim(so.city), ''), 'Unspecified') as normalized_city
    from public.service_orders as so
    where so.archived_at is null and coalesce(so.scheduled_date, so.preferred_date, (so.created_at at time zone 'UTC')::date)
        between p_date_from and p_date_to
      and (
        cardinality(coalesce(p_statuses, '{}'::text[])) = 0
        or so.status = any(coalesce(p_statuses, '{}'::text[]))
      )
      and (p_technician_id is null or so.technician_id = p_technician_id)
      and (not coalesce(p_unassigned, false) or so.technician_id is null)
      and (
        cardinality(coalesce(p_city_values, '{}'::text[])) = 0
        or coalesce(nullif(btrim(so.city), ''), 'Unspecified') = any(coalesce(p_city_values, '{}'::text[]))
      )
      and (
        not coalesce(p_sla_risk, false)
        or so.status in ('delayed', 'suspended')
        or lower(coalesce(so.notes, '')) like '%completed exceed sla:%yes%'
      )
  ),
  status_rows as (
    select status, count(*) as count
    from bounded
    group by status
  ),
  date_rows as (
    select
      effective_task_date as date,
      count(*) as total,
      count(*) filter (where status not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded')) as actionable,
      count(*) filter (where status in ('completed', 'returned', 'refunded')) as historical,
      count(*) filter (where status in ('canceled', 'cancelled')) as canceled
    from bounded
    group by effective_task_date
  ),
  technician_rows as (
    select
      b.technician_id,
      coalesce(t.name, 'Unassigned') as technician_name,
      count(*) as count
    from bounded as b
    left join public.technicians as t on t.id = b.technician_id
    group by b.technician_id, t.name
    order by count desc, b.technician_id asc nulls last
    limit 20
  ),
  area_rows as (
    select normalized_city as area, count(*) as count
    from bounded
    group by normalized_city
    order by count desc, normalized_city asc
    limit 20
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'orders', count(*),
      'devices', coalesce(sum(coalesce(ac_count, 0)), 0),
      'completed', count(*) filter (where status = 'completed'),
      'canceled', count(*) filter (where status in ('canceled', 'cancelled')),
      'unassigned', count(*) filter (
        where technician_id is null
          and status not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded')
      ),
      'slaRisk', count(*) filter (
        where status in ('delayed', 'suspended')
          or lower(coalesce(notes, '')) like '%completed exceed sla:%yes%'
      )
    ),
    'byStatus', coalesce((
      select jsonb_agg(jsonb_build_object('status', status, 'count', count) order by count desc, status asc)
      from status_rows
    ), '[]'::jsonb),
    'byDate', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', date,
        'total', total,
        'actionable', actionable,
        'historical', historical,
        'canceled', canceled
      ) order by date asc)
      from date_rows
    ), '[]'::jsonb),
    'byTechnician', coalesce((
      select jsonb_agg(jsonb_build_object(
        'technicianId', technician_id,
        'technicianName', technician_name,
        'count', count
      ) order by count desc, technician_id asc nulls last)
      from technician_rows
    ), '[]'::jsonb),
    'byArea', coalesce((
      select jsonb_agg(jsonb_build_object('area', area, 'count', count) order by count desc, area asc)
      from area_rows
    ), '[]'::jsonb),
    'updatedAt', now()
  ) into analytics_result
  from bounded;

  return analytics_result;
end;
$$;

revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from public;
revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from anon;
revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from authenticated;
grant execute on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) to service_role;
