-- A complaint linked to a service order must belong to the same customer.
-- The Worker remains the only caller; this RPC is not exposed to browser roles.

create or replace function public.create_complaint_case(
  p_case jsonb,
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
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_linked_order_id bigint := nullif(p_case->>'linked_service_order_id', '')::bigint;
  v_customer_phone text := btrim(coalesce(p_case->>'customer_phone', ''));
  v_customer_phone_digits text;
  v_linked_order_reference text := btrim(coalesce(p_case->>'linked_order_reference', ''));
  v_order_phone text;
  v_order_secondary_phone text;
  v_order_whatsapp_phone text;
  v_order_reference text;
begin
  if v_role not in ('admin', 'customer_service') then
    raise exception 'Complaint creation role is not allowed' using errcode = '42501';
  end if;

  v_customer_phone_digits := right(regexp_replace(v_customer_phone, '[^0-9]', '', 'g'), 9);

  if v_linked_order_id is not null then
    select
      so.phone,
      so.secondary_phone,
      so.whatsapp_phone,
      coalesce(nullif(btrim(so.external_order_id), ''), nullif(btrim(so.request_number), ''), so.id::text)
    into
      v_order_phone,
      v_order_secondary_phone,
      v_order_whatsapp_phone,
      v_order_reference
    from public.service_orders so
    where so.id = v_linked_order_id;

    if not found then
      raise exception 'Linked service order was not found' using errcode = '23503';
    end if;

    if length(v_customer_phone_digits) <> 9
       or v_customer_phone_digits not in (
         right(regexp_replace(coalesce(v_order_phone, ''), '[^0-9]', '', 'g'), 9),
         right(regexp_replace(coalesce(v_order_secondary_phone, ''), '[^0-9]', '', 'g'), 9),
         right(regexp_replace(coalesce(v_order_whatsapp_phone, ''), '[^0-9]', '', 'g'), 9)
       ) then
      raise exception 'Linked service order belongs to a different customer' using errcode = '22023';
    end if;

    -- Never trust a visual reference supplied by the browser when the database
    -- already owns the canonical SO/request reference.
    v_linked_order_reference := v_order_reference;
  end if;

  insert into public.complaint_cases (
    reference, linked_service_order_id, linked_order_reference, customer_name,
    customer_phone, city, address_text, category, channel, urgency,
    contact_preference, preferred_resolution, details, status, stage,
    follow_up_date, created_by_user_id, created_by_role
  ) values (
    btrim(coalesce(p_case->>'reference', '')),
    v_linked_order_id,
    v_linked_order_reference,
    btrim(coalesce(p_case->>'customer_name', '')),
    v_customer_phone,
    btrim(coalesce(p_case->>'city', '')),
    btrim(coalesce(p_case->>'address_text', '')),
    btrim(coalesce(p_case->>'category', '')),
    btrim(coalesce(p_case->>'channel', '')),
    btrim(coalesce(p_case->>'urgency', 'normal')),
    btrim(coalesce(p_case->>'contact_preference', 'phone')),
    btrim(coalesce(p_case->>'preferred_resolution', 'call_customer')),
    btrim(coalesce(p_case->>'details', '')),
    'open',
    'customer_service',
    nullif(p_case->>'follow_up_date', '')::date,
    p_actor_user_id,
    v_role
  ) returning * into v_case;

  insert into public.complaint_events (
    complaint_case_id, event_type, actor_user_id, actor_role,
    to_status, to_stage, note, metadata_json
  ) values (
    v_case.id, 'created', p_actor_user_id, v_role,
    v_case.status, v_case.stage, 'Complaint created.',
    jsonb_build_object('linkedOrderId', v_linked_order_id, 'linkedOrderReference', v_linked_order_reference)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_role, target_type, target_id,
    target_label, action, after_json
  ) values (
    'complaint_created', p_actor_user_id, v_role, 'complaint_case', v_case.id::text,
    v_case.reference, 'create', to_jsonb(v_case)
  );

  return jsonb_build_object('outcome', 'created', 'complaint', to_jsonb(v_case));
exception
  when unique_violation then
    return jsonb_build_object('outcome', 'conflict');
end;
$$;

revoke all on function public.create_complaint_case(jsonb, bigint, text) from public, anon, authenticated;
grant execute on function public.create_complaint_case(jsonb, bigint, text) to service_role;

notify pgrst, 'reload schema';
