-- Customer-paid installation orders, commands (design 2027-01-01, plan task 2):
--   * cpo_create_order: the office creates a paid order and its price quote (snapshot lines);
--   * cpo_submit_for_payment: once a technician is assigned, the quote becomes an additional works request;
--   * cpo_cancel_order, cpo_read_order, cpo_list_by_source, cpo_payment_cleared, cpo_confirm_customer_price;
--   * customer_paid_order_requests: the quote requests; a root request on a paid order comes only from the submit;
--   * two guards on service_orders, for paid orders only: no technician change while a request is live,
--     no completion before payment.
-- Errors: P0001 invalid input, PT409 state conflict. Roles for writes: customer_service, operations_manager, admin.

set lock_timeout = '5s';

create sequence public.cpo_order_number_seq;

-- The additional works requests that cpo_submit_for_payment created for a paid order (one per submit; insert-only).
-- Only these carry the quote: the payment gate, the resubmit check and the reassignment guard look at them alone.
create table public.customer_paid_order_requests (
  request_id bigint primary key references public.aw_requests(id) on delete restrict,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index customer_paid_order_requests_order_idx on public.customer_paid_order_requests (service_order_id, request_id desc);
alter table public.customer_paid_order_requests enable row level security;
revoke all on public.customer_paid_order_requests from public, anon, authenticated, service_role;
grant select, insert on public.customer_paid_order_requests to service_role;

-- The order's current quote request: the latest one that is not canceled (closed still counts: it was paid and
-- executed). Null before submit and after the quote request was canceled.
create or replace function public.cpo_quote_request_id(p_order_id bigint)
returns bigint language sql stable security invoker set search_path = '' as $$
  select r.id from public.customer_paid_order_requests l join public.aw_requests r on r.id = l.request_id
   where l.service_order_id = p_order_id and r.status not in ('canceled_before_payment', 'canceled_refunded')
   order by l.request_id desc limit 1;
$$;

-- Paid: the quote request is in one of the four statuses from which the technician may complete the order.
create or replace function public.cpo_payment_cleared(p_order_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce((select r.status in ('ready_to_execute', 'execution_reported', 'execution_approved', 'closed')
    from public.aw_requests r where r.id = public.cpo_quote_request_id(p_order_id)), false);
$$;

-- The quote of one order: its lines with amounts at the current VAT rate, totals, and whether the accountant
-- must decide first (a discount or a custom line).
create or replace function public.cpo_quote_json(p_order_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with l as (
    select q.*, c.label_ar, c.label_en, c.unit_ar, c.unit_en, a.line_net, a.line_vat, a.line_gross
      from public.customer_paid_order_lines q
      left join public.additional_work_catalog_items c on c.id = q.catalog_item_id
      cross join public.additional_work_catalog_state s
      cross join lateral public.aw_line_amounts(q.quantity, q.unit_price, q.discount, s.vat_rate) a
     where q.service_order_id = p_order_id and s.id
  )
  select jsonb_build_object(
    'lines', coalesce(jsonb_agg(jsonb_build_object(
        'id', l.id, 'catalogItemId', l.catalog_item_id, 'customLabel', l.custom_label, 'kind', l.kind, 'acType', l.ac_type,
        'labelAr', coalesce(l.label_ar, l.custom_label), 'labelEn', coalesce(l.label_en, ''),
        'unitAr', coalesce(l.unit_ar, ''), 'unitEn', coalesce(l.unit_en, ''),
        'quantity', l.quantity::text, 'unitPrice', public.aw_money(l.unit_price), 'discount', public.aw_money(l.discount),
        'reason', l.reason, 'lineNet', public.aw_money(l.line_net), 'lineVat', public.aw_money(l.line_vat),
        'lineGross', public.aw_money(l.line_gross)) order by l.id), '[]'::jsonb),
    'totals', jsonb_build_object('net', public.aw_money(coalesce(sum(l.line_net), 0)),
      'vat', public.aw_money(coalesce(sum(l.line_vat), 0)), 'gross', public.aw_money(coalesce(sum(l.line_gross), 0))),
    'needsPricing', coalesce(bool_or(l.discount > 0 or l.custom_label is not null), false))
  from l;
$$;

-- Custom quote lines matched to their request lines (request line_no = position of the quote line, by id).
create or replace function public.cpo_custom_line_proposals(p_order_id bigint, p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('requestLineId', rl.id, 'lineNo', q.line_no, 'customLabel', q.custom_label,
      'quantity', q.quantity::text, 'proposedUnitPrice', public.aw_money(q.unit_price), 'reason', q.reason) order by q.line_no), '[]'::jsonb)
    from (select x.*, row_number() over (order by x.id) as line_no
            from public.customer_paid_order_lines x where x.service_order_id = p_order_id) q
    left join public.aw_request_lines rl on rl.request_id = p_request_id and rl.line_no = q.line_no
   where q.custom_label is not null;
$$;

create or replace function public.cpo_read_order(p_order_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare o public.service_orders%rowtype; src public.service_orders%rowtype; req_id bigint;
begin
  select * into o from public.service_orders where id = p_order_id;
  if not found or o.order_source_code is distinct from 'customer_paid' then
    raise exception 'CPO_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.source_service_order_id is not null then
    select * into src from public.service_orders where id = o.source_service_order_id;
  end if;
  -- The current quote request, else the latest (canceled) one.
  req_id := coalesce(public.cpo_quote_request_id(o.id),
    (select max(l.request_id) from public.customer_paid_order_requests l where l.service_order_id = o.id));
  return jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'requestNumber', o.request_number, 'status', o.status,
      'customerName', o.customer_name, 'phone', o.phone, 'secondaryPhone', o.secondary_phone, 'city', o.city,
      'district', o.district, 'address', o.address, 'mapLink', o.map_link, 'preferredDate', o.preferred_date,
      'technicianId', o.technician_id, 'workType', o.work_type, 'acType', o.ac_type, 'acCount', o.ac_count,
      'closurePolicy', o.closure_policy, 'sourceOrderId', o.source_service_order_id,
      'cancellationReason', o.cancellation_reason, 'createdByUserId', o.created_by_user_id, 'createdAt', o.created_at),
    'source', case when src.id is null then null else jsonb_build_object('id', src.id, 'requestNumber', src.request_number,
      'status', src.status, 'customerName', src.customer_name, 'acType', src.ac_type, 'acCount', src.ac_count,
      'completedAt', src.completed_at) end,
    'request', case when req_id is null then null else public.aw_request_result(req_id) end,
    -- A custom line's quoted price is a proposal for the accountant (the request line has no price until decided).
    'customLineProposals', public.cpo_custom_line_proposals(o.id, req_id),
    'paymentCleared', public.cpo_payment_cleared(o.id),
    -- The invoice recorded for that request (one per request), unless credit notes cover all of it.
    'invoice', (select jsonb_build_object('number', i.number, 'issueDate', i.issue_date)
      from public.aw_external_invoices i
     where i.request_id = req_id and i.kind = 'invoice'
       and i.gross_amount > coalesce((select sum(n.gross_amount) from public.aw_external_invoices n where n.original_invoice_id = i.id), 0)))
    || public.cpo_quote_json(o.id);
end;
$$;

-- The paid orders created from one source order, newest first. requestStatus is that of the request cpo_read_order shows.
create or replace function public.cpo_list_by_source(p_source_order_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('orderId', o.id, 'orderNumber', o.request_number, 'status', o.status,
      'preferredDate', o.preferred_date,
      'requestStatus', (select r.status from public.aw_requests r where r.id = coalesce(public.cpo_quote_request_id(o.id),
        (select max(l.request_id) from public.customer_paid_order_requests l where l.service_order_id = o.id))),
      'paymentCleared', public.cpo_payment_cleared(o.id),
      'totals', public.cpo_quote_json(o.id)->'totals') order by o.id desc), '[]'::jsonb)
    from public.service_orders o
   where o.source_service_order_id = p_source_order_id and o.order_source_code = 'customer_paid';
$$;

-- Payload: { sourceOrderId?, buyerKind?, customer: { name, phone, secondaryPhone?, city, district, address, mapLink? },
--   preferredDate 'YYYY-MM-DD', lines: [ { catalogItemId, quantity, discountRequested?, discountReason? }
--                                       | { customLabel, quantity, unitPrice, reason } ] }
-- Quantities follow aw_parse_quantity and money aw_parse_money ('10.00'). Line kind and AC type come from the catalog
-- item (a custom line is an extra). From a source, the installation quantity per AC type is capped by the source's
-- delivered units minus installation quantities on its other live paid orders.
create or replace function public.cpo_create_order(
  p_actor_user_id bigint, p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  role_name text; replay jsonb; cust jsonb; src public.service_orders%rowtype; item public.additional_work_catalog_items%rowtype;
  v_name text; v_phone text; v_phone2 text; v_city text; v_district text; v_address text; v_map text; v_date date;
  line jsonb; qty numeric; disc numeric; price numeric; reason text; label text; seen bigint[] := '{}';
  parsed jsonb := '[]'::jsonb; install_total numeric := 0; first_ac_type text; t record; used numeric;
  new_id bigint; v_number text; quote jsonb; result jsonb;
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['customer_service', 'operations_manager', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cpo_create_order', p_fingerprint);
  if replay is not null then return replay; end if;

  if jsonb_typeof(p_payload) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_payload) k where k not in ('sourceOrderId', 'buyerKind', 'customer', 'preferredDate', 'lines')) then
    raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_payload ? 'buyerKind' then
    if p_payload->>'buyerKind' = 'company' then raise exception 'CPO_COMPANY_NOT_SUPPORTED' using errcode = 'P0001'; end if;
    if p_payload->>'buyerKind' is distinct from 'individual' then raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end if;

  -- Customer.
  cust := p_payload->'customer';
  if jsonb_typeof(cust) is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(cust) k where k not in ('name', 'phone', 'secondaryPhone', 'city', 'district', 'address', 'mapLink'))
     or exists (select 1 from jsonb_each(cust) e where jsonb_typeof(e.value) <> 'string') then
    raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  v_name := btrim(coalesce(cust->>'name', ''));
  v_phone := regexp_replace(coalesce(cust->>'phone', ''), '\s', '', 'g');
  v_phone2 := regexp_replace(coalesce(cust->>'secondaryPhone', ''), '\s', '', 'g');
  v_city := btrim(coalesce(cust->>'city', ''));
  v_district := btrim(coalesce(cust->>'district', ''));
  v_address := btrim(coalesce(cust->>'address', ''));
  v_map := btrim(coalesce(cust->>'mapLink', ''));
  if length(v_name) not between 1 and 200 or v_phone !~ '^\+?[0-9]{7,15}$' or (v_phone2 <> '' and v_phone2 !~ '^\+?[0-9]{7,15}$')
     or length(v_city) not between 1 and 100 or length(v_district) not between 1 and 100
     or length(v_address) not between 1 and 500 or length(v_map) > 1000 then
    raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;

  if coalesce(p_payload->>'preferredDate', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  begin
    v_date := (p_payload->>'preferredDate')::date;
  exception when others then raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  if v_date < (now() at time zone 'Asia/Riyadh')::date or v_date > (now() at time zone 'Asia/Riyadh')::date + 365 then
    raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;

  -- Lines.
  if jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 20 then
    raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
  for line in select value from jsonb_array_elements(p_payload->'lines') loop
    if jsonb_typeof(line) <> 'object' or coalesce(line->>'quantity', '') !~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' then
      raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
    qty := public.aw_parse_quantity(line->>'quantity');
    if line ? 'catalogItemId' then
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('catalogItemId', 'quantity', 'discountRequested', 'discountReason'))
         or coalesce(line->>'catalogItemId', '') !~ '^[0-9]{1,18}$'
         or (line ? 'discountRequested' and coalesce(line->>'discountRequested', '') !~ '^(0|[1-9][0-9]{0,9})\.[0-9]{2}$') then
        raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
      select * into item from public.additional_work_catalog_items where id = (line->>'catalogItemId')::bigint and status = 'active' for share;
      if not found or item.id = any(seen) or qty <= 0 or qty > item.max_quantity
         or ((item.quantity_kind = 'integer' or item.kind = 'installation') and qty <> trunc(qty)) then
        raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
      seen := seen || item.id;
      disc := case when line ? 'discountRequested' then public.aw_parse_money(line->>'discountRequested') else 0 end;
      reason := btrim(coalesce(line->>'discountReason', ''));
      if (disc > 0 and length(reason) not between 3 and 500) or disc > round(qty * item.reference_unit_price, 2) then
        raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
      parsed := parsed || jsonb_build_array(jsonb_build_object('catalogItemId', item.id, 'kind', item.kind, 'acType', item.ac_type,
        'quantity', qty, 'unitPrice', item.reference_unit_price, 'discount', disc,
        'reason', case when disc > 0 then reason end));
      if item.kind = 'installation' then
        install_total := install_total + qty;
        first_ac_type := coalesce(first_ac_type, item.ac_type);
      end if;
    else
      if exists (select 1 from jsonb_object_keys(line) k where k not in ('customLabel', 'quantity', 'unitPrice', 'reason'))
         or jsonb_typeof(line->'customLabel') is distinct from 'string' or jsonb_typeof(line->'reason') is distinct from 'string'
         or coalesce(line->>'unitPrice', '') !~ '^(0|[1-9][0-9]{0,9})\.[0-9]{2}$' then
        raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
      label := btrim(line->>'customLabel');
      reason := btrim(line->>'reason');
      price := public.aw_parse_money(line->>'unitPrice');
      if length(label) not between 1 and 300 or length(reason) not between 3 and 500 or qty <= 0 or qty > 9999.99
         or price <= 0 or round(qty * price, 2) > 10000000 then
        raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
      parsed := parsed || jsonb_build_array(jsonb_build_object('catalogItemId', null, 'kind', 'extra', 'acType', null,
        'quantity', qty, 'unitPrice', price, 'discount', 0, 'customLabel', label, 'reason', reason));
    end if;
  end loop;

  -- Source: serialise creations per source (FOR SHARE alone lets two creations read the same remaining units),
  -- then lock the source row against changes while the cap is checked.
  if p_payload ? 'sourceOrderId' and jsonb_typeof(p_payload->'sourceOrderId') <> 'null' then
    if coalesce(p_payload->>'sourceOrderId', '') !~ '^[0-9]{1,18}$' then raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    perform pg_advisory_xact_lock(hashtextextended('cpo_source:' || (p_payload->>'sourceOrderId'), 0));
    select * into src from public.service_orders where id = (p_payload->>'sourceOrderId')::bigint for share;
    if not found or src.status is distinct from 'completed' or src.order_source_code is not distinct from 'customer_paid' then
      raise exception 'CPO_SOURCE_NOT_ELIGIBLE' using errcode = 'PT409'; end if;
    for t in select x->>'acType' as ac_type, sum((x->>'quantity')::numeric) as quantity
               from jsonb_array_elements(parsed) x where x->>'kind' = 'installation' group by 1 loop
      select coalesce(sum(q.quantity), 0) into used
        from public.customer_paid_order_lines q join public.service_orders o on o.id = q.service_order_id
       where o.source_service_order_id = src.id and o.order_source_code = 'customer_paid'
         and o.status not in ('canceled', 'cancelled') and q.kind = 'installation' and q.ac_type = t.ac_type;
      if t.quantity > (case when t.ac_type = src.ac_type then src.ac_count else 0 end) - used then
        raise exception 'CPO_QUANTITY_EXCEEDS_DELIVERED' using errcode = 'PT409'; end if;
    end loop;
  end if;

  v_number := 'CPO-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(nextval('public.cpo_order_number_seq')::text, 6, '0');
  -- 'scheduled' like any manual order with a date: the technician may start the route from it, unpaid.
  insert into public.service_orders (request_number, customer_name, phone, secondary_phone, city, district, address, map_link,
    preferred_date, scheduled_date, status, source, order_source_code, closure_policy, delivery_type, work_type, ac_type, ac_count,
    source_service_order_id, created_by_user_id)
  values (v_number, v_name, v_phone, v_phone2, v_city, v_district, v_address, v_map, v_date, v_date, 'scheduled', 'customer_paid',
    'customer_paid', 'internal_direct', 'none', case when install_total > 0 then 'Installation' else 'Extras' end,
    -- An extras-only order counts as one visit (assignment capacity needs a device count > 0); Extras never accrues pay.
    coalesce(first_ac_type, src.ac_type, 'split'), greatest(install_total, 1)::integer, src.id, p_actor_user_id)
  returning id into new_id;

  insert into public.customer_paid_order_lines (service_order_id, catalog_item_id, kind, ac_type, quantity, unit_price, discount,
    custom_label, reason, created_by_user_id)
  select new_id, (x->>'catalogItemId')::bigint, x->>'kind', x->>'acType', (x->>'quantity')::numeric, (x->>'unitPrice')::numeric,
    (x->>'discount')::numeric, x->>'customLabel', x->>'reason', p_actor_user_id
    from jsonb_array_elements(parsed) with ordinality e(x, n) order by n;

  quote := public.cpo_quote_json(new_id);
  if not (quote->>'needsPricing')::boolean and (quote->'totals'->>'gross')::numeric <= 0 then
    raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
  result := jsonb_build_object('orderId', new_id, 'requestNumber', v_number) || quote;
  perform public.aw_audit('customer_paid_order', 'service_order', new_id, v_number, 'customer_paid_order_created',
    p_actor_user_id, role_name, null, result,
    jsonb_build_object('sourceOrderId', src.id, 'workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cpo_create_order', p_fingerprint, result);
end;
$$;

-- Turns the quote into an additional works request for the assigned technician (buyer: individual). Lines keep the
-- quote's snapshot price: a catalog line is a list line at that price with its requested discount pending; a custom
-- line is a custom request line the accountant prices (its quoted price is in cpo_read_order).
create or replace function public.cpo_submit_for_payment(
  p_actor_user_id bigint, p_order_id bigint, p_idempotency_key uuid, p_fingerprint text, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  role_name text; replay jsonb; o public.service_orders%rowtype; state public.additional_work_catalog_state%rowtype;
  item public.additional_work_catalog_items%rowtype; q public.customer_paid_order_lines%rowtype; created public.aw_requests%rowtype;
  contractor bigint; needs_pricing boolean; n integer := 0; a record;
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['customer_service', 'operations_manager', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cpo_submit_for_payment', p_fingerprint);
  if replay is not null then return replay; end if;

  select * into o from public.service_orders where id = p_order_id for update;
  if not found or o.order_source_code is distinct from 'customer_paid' then
    raise exception 'CPO_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status in ('canceled', 'cancelled', 'completed') then raise exception 'CPO_INVALID_STATE' using errcode = 'PT409'; end if;
  if o.technician_id is null then raise exception 'CPO_TECHNICIAN_REQUIRED' using errcode = 'PT409'; end if;
  if public.cpo_quote_request_id(o.id) is not null then raise exception 'CPO_ALREADY_SUBMITTED' using errcode = 'PT409'; end if;
  if not exists (select 1 from public.customer_paid_order_lines where service_order_id = o.id)
     or (select count(*) from public.customer_paid_order_lines where service_order_id = o.id) > 20 then
    raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
  needs_pricing := exists (select 1 from public.customer_paid_order_lines
    where service_order_id = o.id and (discount > 0 or custom_label is not null));
  contractor := public.aw_contractor_for_technician(o.technician_id);
  if contractor is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
  select * into state from public.additional_work_catalog_state where id for share;

  -- cpo_guard_quote_request lets this root insert through for this order only.
  perform set_config('rentit.cpo_quote_submit', o.id::text, true);
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    parent_request_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
  values ('AWR-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-' || lpad(nextval('public.aw_request_number_seq')::text, 6, '0'),
    o.id, o.technician_id, contractor, p_actor_user_id, null, 'individual',
    jsonb_build_object('customerName', coalesce(o.customer_name, ''), 'address', coalesce(o.address, ''), 'city', coalesce(o.city, '')),
    case when needs_pricing then 'pricing_pending' else 'awaiting_payment' end, state.catalog_version, state.vat_rate, 0, 0, 0)
  returning * into created;
  perform set_config('rentit.cpo_quote_submit', '', true);
  insert into public.customer_paid_order_requests (request_id, service_order_id) values (created.id, o.id);

  for q in select * from public.customer_paid_order_lines where service_order_id = o.id order by id loop
    n := n + 1;
    if q.catalog_item_id is not null then
      select * into item from public.additional_work_catalog_items where id = q.catalog_item_id;
      select * into a from public.aw_line_amounts(q.quantity, q.unit_price, 0, state.vat_rate);
      insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, label_en, unit_ar, unit_en, pricing_kind,
        list_unit_price, ordered_quantity, discount_requested, discount_reason, discount_status, vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, item.id, item.label_ar, item.label_en, item.unit_ar, item.unit_en, 'list', q.unit_price, q.quantity,
        q.discount, case when q.discount > 0 then q.reason else '' end, case when q.discount > 0 then 'pending' else 'none' end,
        state.vat_rate, a.line_net, a.line_vat, a.line_gross);
    else
      insert into public.aw_request_lines (request_id, line_no, label_ar, label_en, unit_ar, unit_en, pricing_kind, ordered_quantity,
        vat_rate, line_net, line_vat, line_gross)
      values (created.id, n, q.custom_label, '', 'وحدة', 'unit', 'custom', q.quantity, state.vat_rate, 0, 0, 0);
    end if;
  end loop;

  perform public.aw_recompute_request_totals(created.id);
  if not needs_pricing and (select gross_total from public.aw_requests where id = created.id) <= 0 then
    raise exception 'CPO_LINES_INVALID' using errcode = 'P0001'; end if;
  perform public.aw_append_event(created.id, 'submitted', null, created.status, p_actor_user_id, role_name, '', p_worker_request_id,
    jsonb_build_object('lineCount', n, 'serviceOrderId', o.id, 'customerPaidOrder', true,
      'customLineProposals', public.cpo_custom_line_proposals(o.id, created.id)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cpo_submit_for_payment', p_fingerprint,
    public.aw_request_result(created.id));
end;
$$;

-- Before submit only; after it the accountant or admin cancels the request first (aw_cancel_request).
create or replace function public.cpo_cancel_order(
  p_actor_user_id bigint, p_order_id bigint, p_reason text, p_idempotency_key uuid, p_fingerprint text)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_name text; replay jsonb; o public.service_orders%rowtype; reason text := btrim(coalesce(p_reason, ''));
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['customer_service', 'operations_manager', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cpo_cancel_order', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(reason) not between 3 and 1000 then raise exception 'CPO_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into o from public.service_orders where id = p_order_id for update;
  if not found or o.order_source_code is distinct from 'customer_paid' then
    raise exception 'CPO_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status in ('canceled', 'cancelled', 'completed') then raise exception 'CPO_INVALID_STATE' using errcode = 'PT409'; end if;
  if public.cpo_quote_request_id(o.id) is not null then raise exception 'CPO_ALREADY_SUBMITTED' using errcode = 'PT409'; end if;
  update public.service_orders set status = 'canceled', canceled_at = now(), cancellation_reason = reason where id = o.id;
  perform public.aw_audit('customer_paid_order', 'service_order', o.id, o.request_number, 'customer_paid_order_canceled',
    p_actor_user_id, role_name, jsonb_build_object('status', o.status), jsonb_build_object('status', 'canceled', 'reason', reason), '{}'::jsonb);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cpo_cancel_order', p_fingerprint, public.cpo_read_order(o.id));
end;
$$;

-- Spec call 8: for an office-created order, the office (not the technician) records that the customer accepted the
-- accountant's price. Same edge and event as aw_confirm_customer_price, on the order's quote request.
create or replace function public.cpo_confirm_customer_price(
  p_actor_user_id bigint, p_order_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_name text; replay jsonb; o public.service_orders%rowtype; r public.aw_requests%rowtype; req_id bigint;
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['customer_service', 'operations_manager', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cpo_confirm_customer_price', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into o from public.service_orders where id = p_order_id for update;
  if not found or o.order_source_code is distinct from 'customer_paid' then
    raise exception 'CPO_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  req_id := public.cpo_quote_request_id(o.id);
  if req_id is null then raise exception 'CPO_INVALID_STATE' using errcode = 'PT409'; end if;
  r := public.aw_lock_request(req_id, p_expected_version);
  if r.status <> 'awaiting_customer_confirmation' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  update public.aw_requests set status = 'awaiting_payment', customer_confirmed_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'customer_price_confirmed', r.status, 'awaiting_payment', p_actor_user_id, role_name, '',
    p_worker_request_id, jsonb_build_object('serviceOrderId', o.id, 'customerPaidOrder', true));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cpo_confirm_customer_price', p_fingerprint,
    public.aw_request_result(r.id));
end;
$$;

-- A root additional works request on a paid order is the quote request, created only by cpo_submit_for_payment
-- (a technician's aw_submit_request would otherwise open a cheap root request whose payment clears the order).
-- Increases (parent_request_id set) stay open to the technician.
create or replace function public.cpo_guard_quote_request()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.service_orders o where o.id = new.service_order_id and o.order_source_code = 'customer_paid')
     and current_setting('rentit.cpo_quote_submit', true) is distinct from new.service_order_id::text then
    raise exception 'CPO_QUOTE_REQUEST_ONLY' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger cpo_guard_quote_request before insert on public.aw_requests
  for each row when (new.parent_request_id is null) execute function public.cpo_guard_quote_request();

-- Guards. The WHEN clauses keep them off every row that is not a paid order, so other writers pay nothing.
create or replace function public.cpo_guard_reassign()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if public.cpo_quote_request_id(new.id) is not null then
    raise exception 'CPO_REASSIGN_AFTER_SUBMIT' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

create or replace function public.cpo_guard_completion()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' or not public.cpo_payment_cleared(new.id) then
    raise exception 'CPO_PAYMENT_REQUIRED' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

-- An ordinary cancel (legacy order update, order control) of a paid order whose quote request is live would start no
-- refund and free its delivered units for a second paid order: the accountant cancels the request first
-- (aw_cancel_request), as cpo_cancel_order requires.
create or replace function public.cpo_guard_cancel()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if public.cpo_quote_request_id(new.id) is not null then
    raise exception 'CPO_ALREADY_SUBMITTED' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

create trigger cpo_guard_reassign before update of technician_id on public.service_orders
  for each row when (new.order_source_code = 'customer_paid' and old.technician_id is distinct from new.technician_id)
  execute function public.cpo_guard_reassign();
create trigger cpo_guard_completion before update of status on public.service_orders
  for each row when (new.order_source_code = 'customer_paid' and new.status = 'completed' and old.status is distinct from 'completed')
  execute function public.cpo_guard_completion();
create trigger cpo_guard_cancel before update of status on public.service_orders
  for each row when (new.order_source_code = 'customer_paid' and new.status in ('canceled', 'cancelled')
    and old.status is distinct from new.status)
  execute function public.cpo_guard_cancel();
create trigger cpo_guard_completion_insert before insert on public.service_orders
  for each row when (new.order_source_code = 'customer_paid' and new.status = 'completed')
  execute function public.cpo_guard_completion();

revoke all on sequence public.cpo_order_number_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.cpo_order_number_seq to service_role;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('cpo_payment_cleared', 'cpo_quote_json', 'cpo_read_order', 'cpo_create_order',
      'cpo_submit_for_payment', 'cpo_cancel_order', 'cpo_guard_reassign', 'cpo_guard_completion', 'cpo_guard_cancel', 'cpo_quote_request_id',
      'cpo_custom_line_proposals', 'cpo_confirm_customer_price', 'cpo_guard_quote_request', 'cpo_list_by_source')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
