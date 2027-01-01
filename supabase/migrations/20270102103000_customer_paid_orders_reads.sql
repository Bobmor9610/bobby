-- Customer-paid installation orders, reads and the installation-item guard (design 2027-01-01).
-- Faithful copies of the latest definitions (20261209101500, 20261209094000) with one change each:
--   * aw_request_list_item also returns orderSourceCode, so accounting can label paid installation requests;
--   * aw_read_quote_context offers only 'extra' catalog items;
--   * aw_submit_request (root requests and increases) refuses an installation item with AW_ITEM_NOT_ALLOWED.
--     cpo_submit_for_payment writes its request lines itself, so the office quote is not affected.

set lock_timeout = '5s';

create or replace function public.aw_request_list_item(r public.aw_requests)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status, 'version', r.version, 'buyerKind', r.buyer_kind,
    'grossTotal', public.aw_money(r.gross_total), 'finalGrossTotal', public.aw_money(r.final_gross_total), 'serviceOrderId', r.service_order_id,
    'customerName', r.execution_site->>'customerName', 'city', r.execution_site->>'city',
    'technicianName', (select t.name from public.technicians t where t.id = r.technician_id),
    'contractorName', (select t.name from public.technicians t where t.id = r.contractor_technician_id),
    'createdAt', r.created_at, 'nextAction', public.aw_next_action(r.id),
    'lateRecording', exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.late_recording),
    'cancellationRequested', r.cancellation_requested_at is not null,
    'orderSourceCode', (select o.order_source_code from public.service_orders o where o.id = r.service_order_id));
$$;

create or replace function public.aw_read_quote_context(p_service_order_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare o record; state public.additional_work_catalog_state%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select id, technician_id into o from public.service_orders where id = p_service_order_id;
  if not found or o.technician_id is null or o.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into state from public.additional_work_catalog_state where id;
  return jsonb_build_object('serviceOrderId', o.id, 'catalogVersion', state.catalog_version, 'vatRate', state.vat_rate::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'labelAr', i.label_ar, 'labelEn', i.label_en, 'unitAr', i.unit_ar,
      'unitEn', i.unit_en, 'unitPrice', public.aw_money(i.reference_unit_price), 'quantityKind', i.quantity_kind, 'maxQuantity', i.max_quantity::text)
      order by i.sort_order, i.id) from public.additional_work_catalog_items i where i.status = 'active' and i.kind = 'extra'), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status,
      'grossTotal', public.aw_money(r.gross_total), 'parentRequestId', r.parent_request_id, 'paid', r.price_locked_at is not null) order by r.id)
      from public.aw_requests r where r.service_order_id = o.id), '[]'::jsonb),
    'openRootRequestId', (select r.id from public.aw_requests r where r.service_order_id = o.id and r.parent_request_id is null
      and r.status not in ('closed', 'canceled_before_payment', 'canceled_refunded')));
end;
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
      -- Installation is billed by the office quote only; as an extra it would be charged twice.
      -- The rentit.cpo_quote_submit exemption exists for a quote submit that would build its lines through this
      -- function. Nothing does so today: cpo_submit_for_payment sets the setting only around its own aw_requests
      -- insert (for cpo_guard_quote_request) and writes the request lines itself, so here it is always unset.
      if item.kind = 'installation' and current_setting('rentit.cpo_quote_submit', true) is distinct from o.id::text then
        raise exception 'AW_ITEM_NOT_ALLOWED' using errcode = 'P0001'; end if;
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

do $grants$
declare fn text;
begin
  foreach fn in array array[
    'public.aw_request_list_item(public.aw_requests)',
    'public.aw_read_quote_context(bigint, bigint)',
    'public.aw_submit_request(bigint, text, jsonb, bigint, uuid, text, bigint, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$grants$;
