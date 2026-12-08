-- supabase/migrations/20261209094000_aw_pricing_commands.sql
-- Spec 2026-12-03, first table: list price -> collect at once; discount -> accountant decides;
-- custom item -> accountant prices, technician confirms customer acceptance. The technician has no
-- command that writes a unit price or an approved discount. Prices lock later (receipt verification /
-- company approval), never in these commands.

set lock_timeout = '5s';

create or replace function public.aw_lock_request_for_technician(p_request_id bigint, p_actor_user_id bigint)
returns public.aw_requests language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found or r.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001';
  end if;
  return r;
end;
$$;

create or replace function public.aw_lock_request(p_request_id bigint, p_expected_version integer)
returns public.aw_requests language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype;
begin
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  return r;
end;
$$;

create or replace function public.aw_next_action(p_request_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.payer = 'contractor' and f.status = 'approved') then 'record_refund_proof'
    when r.status = 'pricing_pending' then 'await_decision'
    when r.status = 'awaiting_customer_confirmation' then 'confirm_customer_price'
    when r.status = 'awaiting_payment' and exists (select 1 from public.aw_pricing_decisions d where d.request_id = r.id) then 'collect_after_decision'
    when r.status = 'awaiting_payment' then 'collect_full'
    when r.status = 'awaiting_company_approval' then 'await_company_approval'
    when r.status = 'ready_to_execute' and r.cancellation_requested_at is null then 'report_execution'
    when r.status = 'execution_reported' then 'await_review'
    else 'none' end
  from public.aw_requests r where r.id = p_request_id;
$$;

create or replace function public.aw_request_result(p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.aw_request_snapshot(p_request_id) || jsonb_build_object('nextAction', public.aw_next_action(p_request_id));
$$;

create or replace function public.aw_submit_request(
  p_service_order_id bigint, p_buyer_kind text, p_lines jsonb, p_parent_request_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  eligible constant text[] := array['scheduled', 'assigned', 'in_transit', 'delayed', 'completed'];
  replay jsonb; o record; parent public.aw_requests%rowtype; state public.additional_work_catalog_state%rowtype;
  item public.additional_work_catalog_items%rowtype; root_id bigint; created public.aw_requests%rowtype;
  line jsonb; n integer := 0; qty numeric; disc numeric; reason text; a record; needs_pricing boolean := false;
  seen bigint[] := '{}'; contractor bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_submit_request', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_buyer_kind not in ('individual', 'company') then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
    raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;

  select id, technician_id, status, customer_name, phone, address, city into o
    from public.service_orders where id = p_service_order_id for update;
  if not found or o.technician_id is null
     or o.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if not (o.status = any(eligible)) then raise exception 'AW_ORDER_NOT_ELIGIBLE' using errcode = 'PT409'; end if;

  if p_parent_request_id is not null then
    -- An increase always links to the ORIGINAL request: resolve a given increase to its root, then lock the root.
    select coalesce(parent_request_id, id) into root_id from public.aw_requests where id = p_parent_request_id;
    if root_id is null then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
    select * into parent from public.aw_requests where id = root_id for update;
    if not found or parent.service_order_id <> o.id then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
    if parent.price_locked_at is null or parent.cancellation_requested_at is not null
       or parent.status in ('cancellation_pending_refund', 'canceled_refunded', 'canceled_before_payment', 'closed') then
      raise exception 'AW_PARENT_NOT_PAID' using errcode = 'PT409'; end if;
    if parent.buyer_kind <> p_buyer_kind then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  elsif exists (select 1 from public.aw_requests where service_order_id = o.id and parent_request_id is null
                 and status not in ('closed', 'canceled_before_payment', 'canceled_refunded')) then
    raise exception 'AW_OPEN_REQUEST_EXISTS' using errcode = 'PT409';
  end if;

  -- Final initial status is known from the payload (the guard has no awaiting_payment > pricing_pending edge).
  needs_pricing := exists (select 1 from jsonb_array_elements(p_lines) x
    where jsonb_typeof(x) = 'object' and (not x ? 'catalogItemId' or coalesce(x->>'discountRequested', '0.00') <> '0.00'));
  contractor := public.aw_contractor_for_technician(o.technician_id);
  if contractor is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
  select * into state from public.additional_work_catalog_state where id for share;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    parent_request_id, buyer_kind, customer_account_id, branch_id, execution_site, status, catalog_version, vat_rate,
    net_total, vat_total, gross_total)
  values ('AWR-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(nextval('public.aw_request_number_seq')::text, 6, '0'),
    o.id, o.technician_id, contractor, p_actor_user_id, root_id, p_buyer_kind,
    parent.customer_account_id, parent.branch_id,
    jsonb_build_object('customerName', coalesce(o.customer_name, ''), 'address', coalesce(o.address, ''), 'city', coalesce(o.city, '')),
    case when needs_pricing then 'pricing_pending' when p_buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end,
    state.catalog_version, state.vat_rate, 0, 0, 0)
  returning * into created;

  for line in select value from jsonb_array_elements(p_lines) loop
    n := n + 1;
    if jsonb_typeof(line) <> 'object' then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    if line ? 'catalogItemId' then
      if coalesce(line->>'catalogItemId', '') !~ '^[0-9]{1,18}$' then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('catalogItemId', 'quantity', 'discountRequested', 'discountReason')) then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      select * into item from public.additional_work_catalog_items where id = (line->>'catalogItemId')::bigint and status = 'active' for share;
      if not found then raise exception 'AW_CATALOG_ITEM_UNAVAILABLE' using errcode = 'P0001'; end if;
      if item.id = any(seen) then raise exception 'AW_CATALOG_ITEM_DUPLICATE' using errcode = 'P0001'; end if;
      seen := seen || item.id;
      qty := public.aw_parse_quantity(line->>'quantity');
      if qty <= 0 or qty > item.max_quantity or (item.quantity_kind = 'integer' and qty <> trunc(qty)) then
        raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      disc := case when line ? 'discountRequested' then public.aw_parse_money(line->>'discountRequested') else 0 end;
      reason := left(btrim(coalesce(line->>'discountReason', '')), 500);
      if disc > 0 and reason = '' then raise exception 'AW_DISCOUNT_REASON_REQUIRED' using errcode = 'P0001'; end if;
      if disc > round(qty * item.reference_unit_price, 2) then raise exception 'AW_DISCOUNT_EXCEEDS_LINE' using errcode = 'P0001'; end if;
      select * into a from public.aw_line_amounts(qty, item.reference_unit_price, 0, state.vat_rate);
      insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, label_en, unit_ar, unit_en, pricing_kind,
        list_unit_price, ordered_quantity, discount_requested, discount_reason, discount_status, vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, item.id, item.label_ar, item.label_en, item.unit_ar, item.unit_en, 'list', item.reference_unit_price, qty,
        disc, case when disc > 0 then reason else '' end, case when disc > 0 then 'pending' else 'none' end, state.vat_rate,
        a.line_net, a.line_vat, a.line_gross);
    else
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('labelAr', 'labelEn', 'unitAr', 'unitEn', 'quantity')) then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      qty := public.aw_parse_quantity(line->>'quantity');
      if qty <= 0 or qty > 9999.99 then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      insert into public.aw_request_lines (request_id, line_no, label_ar, label_en, unit_ar, unit_en, pricing_kind, ordered_quantity,
        vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, public.fin_text(line, 'labelAr', 300, true), public.fin_text(line, 'labelEn', 300),
        public.fin_text(line, 'unitAr', 60, true), public.fin_text(line, 'unitEn', 60), 'custom', qty, state.vat_rate, 0, 0, 0);
    end if;
  end loop;

  perform public.aw_recompute_request_totals(created.id);
  -- Totals are final only when no line awaits the accountant (custom lines are 0.00 until priced).
  if not needs_pricing and (select gross_total from public.aw_requests where id = created.id) <= 0 then
    raise exception 'AW_TOTAL_INVALID' using errcode = 'P0001'; end if;
  perform public.aw_append_event(created.id, 'submitted', null, (select status from public.aw_requests where id = created.id),
    p_actor_user_id, 'technician', '', p_worker_request_id,
    jsonb_build_object('lineCount', n, 'parentRequestId', root_id, 'serviceOrderId', o.id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_submit_request', p_fingerprint,
    public.aw_request_result(created.id));
end;
$$;

create or replace function public.aw_decide_pricing(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_note text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; l public.aw_request_lines%rowtype; d jsonb; price numeric; a record;
  priced_custom boolean := false; next_status text; n numeric; v numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_decide_pricing', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.submitted_by_user_id = p_actor_user_id then raise exception 'AW_SELF_DECISION_FORBIDDEN' using errcode = 'P0001'; end if;
  if r.status <> 'pricing_pending' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
    raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;

  for d in select value from jsonb_array_elements(p_lines) loop
    if jsonb_typeof(d) <> 'object' or coalesce(d->>'lineId', '') !~ '^[0-9]{1,18}$' then
      raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
    if not found then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    if exists (select 1 from jsonb_object_keys(d) k where k not in ('lineId', 'discount', 'customUnitPrice')) then
      raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
    if d ? 'discount' and l.discount_status = 'pending' and d->>'discount' in ('approve', 'reject') and not d ? 'customUnitPrice' then
      update public.aw_request_lines set discount_status = case when d->>'discount' = 'approve' then 'approved' else 'rejected' end,
        discount_approved = case when d->>'discount' = 'approve' then discount_requested else 0 end
        where id = l.id returning * into l;
      insert into public.aw_pricing_decisions (request_id, line_id, decision, amount, note, actor_user_id)
        values (r.id, l.id, case when d->>'discount' = 'approve' then 'discount_approved' else 'discount_rejected' end,
          l.discount_requested, left(coalesce(p_note, ''), 1000), p_actor_user_id);
    elsif d ? 'customUnitPrice' and l.pricing_kind = 'custom' and l.custom_unit_price is null and not d ? 'discount' then
      price := public.aw_parse_money(d->>'customUnitPrice');
      if price <= 0 or round(l.ordered_quantity * price, 2) > 10000000 then raise exception 'AW_MONEY_FORMAT_INVALID' using errcode = 'P0001'; end if;
      update public.aw_request_lines set custom_unit_price = price where id = l.id returning * into l;
      insert into public.aw_pricing_decisions (request_id, line_id, decision, amount, note, actor_user_id)
        values (r.id, l.id, 'custom_priced', price, left(coalesce(p_note, ''), 1000), p_actor_user_id);
      priced_custom := true;
    else
      raise exception 'AW_LINE_INVALID' using errcode = 'P0001';
    end if;
    select * into a from public.aw_line_amounts(l.ordered_quantity, coalesce(l.list_unit_price, l.custom_unit_price), l.discount_approved, l.vat_rate);
    update public.aw_request_lines set line_net = a.line_net, line_vat = a.line_vat, line_gross = a.line_gross where id = l.id;
  end loop;

  if exists (select 1 from public.aw_request_lines where request_id = r.id
             and (discount_status = 'pending' or (pricing_kind = 'custom' and custom_unit_price is null))) then
    raise exception 'AW_DECISION_INCOMPLETE' using errcode = 'P0001';
  end if;
  -- One UPDATE sets totals, status and the single version bump (aw_recompute_request_totals would add a second
  -- bump on top of the status change, breaking the client's expectedVersion + 1 contract).
  select coalesce(sum(line_net), 0), coalesce(sum(line_vat), 0) into n, v from public.aw_request_lines where request_id = r.id;
  if n + v <= 0 then raise exception 'AW_TOTAL_INVALID' using errcode = 'P0001'; end if;
  next_status := case when priced_custom then 'awaiting_customer_confirmation'
    when r.buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end;
  update public.aw_requests set net_total = n, vat_total = v, gross_total = n + v, status = next_status, version = version + 1
    where id = r.id;
  perform public.aw_append_event(r.id, 'pricing_decided', r.status, next_status, p_actor_user_id, 'accountant', p_note,
    p_worker_request_id, jsonb_build_object('lines', p_lines));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_decide_pricing', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_confirm_customer_price(
  p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; next_status text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_confirm_customer_price', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_customer_confirmation' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  next_status := case when r.buyer_kind = 'company' then 'awaiting_company_approval' else 'awaiting_payment' end;
  update public.aw_requests set status = next_status, customer_confirmed_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'customer_price_confirmed', r.status, next_status, p_actor_user_id, 'technician', '', p_worker_request_id, '{}');
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_confirm_customer_price', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_lock_request_for_technician', 'aw_lock_request', 'aw_next_action',
      'aw_request_result', 'aw_submit_request', 'aw_decide_pricing', 'aw_confirm_customer_price')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
