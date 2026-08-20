-- Keep archived references complete enough for bounded lookup and lossless
-- restoration after the service-order schema gained provider/return fields.
alter table public.service_order_archives
  add column if not exists provider_id text not null default '',
  add column if not exists import_source text not null default '',
  add column if not exists external_order_id text not null default '',
  add column if not exists external_work_order_id text not null default '',
  add column if not exists zamil_status text not null default '',
  add column if not exists return_phase text not null default 'none',
  add column if not exists return_started_at text not null default '',
  add column if not exists return_deadline text not null default '',
  add column if not exists return_source text not null default '';

update public.service_order_archives
set
  import_source = case
    when btrim(coalesce(import_source, '')) = '' then coalesce(nullif(btrim(source), ''), 'manual')
    else import_source
  end,
  external_order_id = case
    when btrim(coalesce(external_order_id, '')) = '' then coalesce(
      nullif(btrim(substring(coalesce(notes, '') from E'(?im)^SO ID\\s*:\\s*([^\\r\\n]+)')), ''),
      nullif(btrim(request_number), ''),
      ''
    )
    else external_order_id
  end,
  external_work_order_id = case
    when btrim(coalesce(external_work_order_id, '')) = '' then coalesce(
      nullif(btrim(substring(coalesce(notes, '') from E'(?im)^WO ID\\s*:\\s*([^\\r\\n]+)')), ''),
      ''
    )
    else external_work_order_id
  end,
  return_phase = case
    when btrim(coalesce(return_phase, '')) = '' then 'none'
    else return_phase
  end;

create index if not exists idx_service_order_archives_external_order_id
  on public.service_order_archives(external_order_id)
  where external_order_id <> '';

create index if not exists idx_service_order_archives_external_work_order_id
  on public.service_order_archives(external_work_order_id)
  where external_work_order_id <> '';

create or replace function public.restore_archived_service_order(p_archive_id bigint)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_archive public.service_order_archives%rowtype;
begin
  if p_archive_id is null or p_archive_id <= 0 then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  select * into v_archive
  from public.service_order_archives
  where id = p_archive_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if exists (select 1 from public.service_orders where id = v_archive.original_order_id) then
    return jsonb_build_object('outcome', 'conflict', 'order_id', v_archive.original_order_id);
  end if;

  insert into public.service_orders (
    id, customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
    landmark, map_link, ac_type, service_category, standard_duration_minutes, work_started_at, completion_note,
    delay_reason, delay_note, work_type, ac_count, status, priority, delivery_type, preferred_date, preferred_time,
    scheduled_date, scheduled_time, coordination_note, source, provider_id, import_source, external_order_id,
    external_work_order_id, notes, customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at,
    approval_status, proof_status, approved_at, approved_by, client_signature, zamil_closure_status,
    zamil_close_requested_at, zamil_otp_code, zamil_otp_submitted_at, zamil_closed_at, suspension_reason,
    suspension_note, suspended_at, exception_status, audit_log_json, technician_id, copper_meters, base_included,
    extras_total, service_items_json, created_by_user_id, zamil_status, return_phase, return_started_at,
    return_deadline, return_source, created_at, updated_at
  ) values (
    v_archive.original_order_id, v_archive.customer_name, v_archive.request_number, v_archive.phone,
    v_archive.secondary_phone, v_archive.whatsapp_phone, v_archive.district, v_archive.city, v_archive.address,
    v_archive.address_text, v_archive.landmark, v_archive.map_link, v_archive.ac_type, v_archive.service_category,
    v_archive.standard_duration_minutes, v_archive.work_started_at, v_archive.completion_note,
    v_archive.delay_reason, v_archive.delay_note, v_archive.work_type, v_archive.ac_count, 'pending',
    v_archive.priority, v_archive.delivery_type, v_archive.preferred_date, v_archive.preferred_time,
    v_archive.scheduled_date, v_archive.scheduled_time, v_archive.coordination_note, v_archive.source,
    v_archive.provider_id, v_archive.import_source, v_archive.external_order_id, v_archive.external_work_order_id,
    v_archive.notes, v_archive.customer_action, v_archive.reschedule_reason, v_archive.cancellation_reason,
    null, null, v_archive.approval_status, v_archive.proof_status, v_archive.approved_at, v_archive.approved_by,
    v_archive.client_signature, v_archive.zamil_closure_status, v_archive.zamil_close_requested_at,
    v_archive.zamil_otp_code, v_archive.zamil_otp_submitted_at, v_archive.zamil_closed_at,
    v_archive.suspension_reason, v_archive.suspension_note, v_archive.suspended_at, v_archive.exception_status,
    v_archive.audit_log_json, v_archive.technician_id, v_archive.copper_meters, v_archive.base_included,
    v_archive.extras_total, v_archive.service_items_json, v_archive.created_by_user_id, v_archive.zamil_status,
    v_archive.return_phase, v_archive.return_started_at, v_archive.return_deadline, v_archive.return_source,
    coalesce(v_archive.original_created_at, now()), now()
  );

  delete from public.service_order_archives where id = p_archive_id;
  return jsonb_build_object('outcome', 'restored', 'order_id', v_archive.original_order_id);
exception
  when unique_violation then
    return jsonb_build_object('outcome', 'conflict', 'order_id', v_archive.original_order_id);
end;
$$;

revoke all on function public.restore_archived_service_order(bigint) from public, anon, authenticated;
grant execute on function public.restore_archived_service_order(bigint) to service_role;

create or replace function public.replace_service_orders_for_date(
  p_date date,
  p_retained_request_numbers text[] default '{}'::text[]
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_retained text[] := coalesce(p_retained_request_numbers, '{}'::text[]);
  v_order_ids bigint[] := '{}'::bigint[];
begin
  if p_date is null then
    raise exception using errcode = '22023', message = 'replacement date is required';
  end if;

  select coalesce(array_agg(candidate.id order by candidate.id), '{}'::bigint[])
  into v_order_ids
  from (
    select service_order.id
    from public.service_orders service_order
    where coalesce(service_order.scheduled_date, service_order.preferred_date, (service_order.created_at at time zone 'UTC')::date) = p_date
      and not (service_order.request_number = any(v_retained))
    order by service_order.id
    for update
  ) candidate;

  if cardinality(v_order_ids) > 0 then
    delete from public.service_order_photos where order_id = any(v_order_ids);
    delete from public.notifications where related_order_id = any(v_order_ids);
    delete from public.service_order_archives where original_order_id = any(v_order_ids);
    delete from public.service_orders where id = any(v_order_ids);
  end if;

  return jsonb_build_object(
    'date', p_date,
    'retained_count', cardinality(v_retained),
    'removed_count', cardinality(v_order_ids)
  );
end;
$$;

revoke all on function public.replace_service_orders_for_date(date, text[]) from public, anon, authenticated;
grant execute on function public.replace_service_orders_for_date(date, text[]) to service_role;
