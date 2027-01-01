-- supabase/tests/customer_paid_orders_commands.sql
-- Rolled back by run_aw_finance_checks.sh. Uses fixture rows created here.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
create function pg_temp.fp(p text) returns text language sql as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex'); $f$;
create function pg_temp.fx(p text) returns bigint language sql as $f$ select id from fx where name = p; $f$;
create function pg_temp.customer() returns jsonb language sql as $f$
  select '{"name":"[CHECK] paid customer","phone":"0500000001","city":"Riyadh","district":"Olaya","address":"Riyadh street 9"}'::jsonb;
$f$;
-- Expects p_sql to raise p_code.
create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $f$
declare caught text;
begin
  begin
    execute p_sql;
    caught := 'no error';
  exception when others then caught := sqlerrm; end;
  if caught is distinct from p_code then raise exception 'expected % from %, got %', p_code, p_sql, caught; end if;
end;
$f$;

do $$
declare v_cs bigint; v_ops bigint; v_acc bigint; v_adm bigint; v_tmu bigint; v_techu bigint; v_tech2u bigint;
  v_tm bigint; v_tech bigint; v_tech2 bigint; v_split bigint; v_window bigint; v_hole bigint; v_src bigint; v_src_open bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cs', 'chk.cpo.cs@local.test', 'x', 'customer_service', 'active') returning id into v_cs;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] ops', 'chk.cpo.ops@local.test', 'x', 'operations_manager', 'active') returning id into v_ops;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'chk.cpo.acc@local.test', 'x', 'accountant', 'active') returning id into v_acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'chk.cpo.adm@local.test', 'x', 'admin', 'active') returning id into v_adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'chk.cpo.tm@local.test', 'x', 'technician', 'active') returning id into v_tmu;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'chk.cpo.tech@local.test', 'x', 'technician', 'active') returning id into v_techu;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech2', 'chk.cpo.tech2@local.test', 'x', 'technician', 'active') returning id into v_tech2u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', v_tmu, 'manager', '0500000000', 'E2E') returning id into v_tm;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech', v_techu, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech2', v_tech2u, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech2;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, kind, ac_type, created_by_user_id, updated_by_user_id)
    values ('chk_cpo_install_split', 'تركيب سبليت', 'Split installation', 'وحدة', 'unit', 150.00, 'integer', 10, 'installation', 'split', v_acc, v_acc)
    returning id into v_split;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, kind, ac_type, created_by_user_id, updated_by_user_id)
    values ('chk_cpo_install_window', 'تركيب شباك', 'Window installation', 'وحدة', 'unit', 120.00, 'integer', 10, 'installation', 'window', v_acc, v_acc)
    returning id into v_window;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('chk_cpo_hole', 'فتحة جدار', 'Wall hole', 'عدد', 'pcs', 50.00, 'integer', 5, v_acc, v_acc) returning id into v_hole;
  -- A completed delivery of 2 split units, and one still open.
  insert into public.service_orders (customer_name, phone, address, city, status, ac_type, ac_count, delivery_type)
    values ('[CHECK] delivered', '0500000002', 'addr', 'Riyadh', 'completed', 'split', 2, 'delivery') returning id into v_src;
  insert into public.service_orders (customer_name, phone, address, city, status, ac_type, ac_count, delivery_type)
    values ('[CHECK] not delivered', '0500000003', 'addr', 'Riyadh', 'scheduled', 'split', 2, 'delivery') returning id into v_src_open;
  insert into fx values ('cs', v_cs), ('ops', v_ops), ('acc', v_acc), ('adm', v_adm), ('tmu', v_tmu), ('techu', v_techu),
    ('tm', v_tm), ('tech', v_tech), ('tech2', v_tech2), ('split', v_split), ('window', v_window), ('hole', v_hole),
    ('src', v_src), ('src_open', v_src_open);
end;
$$;

-- Create from a completed delivery, the delivered cap, replay.
do $$
declare cs bigint := pg_temp.fx('cs'); src bigint := pg_temp.fx('src'); split bigint := pg_temp.fx('split');
  hole bigint := pg_temp.fx('hole'); win bigint := pg_temp.fx('window'); vat numeric; res jsonb; again jsonb;
  o public.service_orders%rowtype; payload jsonb; exp_net numeric; exp_vat numeric; second jsonb;
begin
  select vat_rate into vat from public.additional_work_catalog_state where id;
  payload := jsonb_build_object('sourceOrderId', src, 'customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 3, 'YYYY-MM-DD'),
    'lines', jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '2'), jsonb_build_object('catalogItemId', hole, 'quantity', 1)));
  res := public.cpo_create_order(cs, payload, '10000000-0000-4000-8000-000000000001', pg_temp.fp('create-1'), 'wr-1');
  select * into o from public.service_orders where id = (res->>'orderId')::bigint;
  if o.order_source_code <> 'customer_paid' or o.closure_policy <> 'internal_direct' or o.status <> 'scheduled'
     or o.work_type <> 'Installation' or o.ac_type <> 'split' or o.ac_count <> 2 or o.source_service_order_id <> src
     or o.provider_id is distinct from '' or o.delivery_type <> 'none' or o.preferred_date <> current_date + 3
     or o.customer_name <> '[CHECK] paid customer' or o.district <> 'Olaya' or o.technician_id is not null
     or o.created_by_user_id <> cs or o.request_number <> res->>'requestNumber' or o.request_number !~ '^CPO-[0-9]{4}-[0-9]{6,}$' then
    raise exception 'created order %', to_jsonb(o);
  end if;
  exp_net := 2 * 150.00 + 50.00;
  exp_vat := round(300.00 * vat, 2) + round(50.00 * vat, 2);
  if res->'totals' <> jsonb_build_object('net', to_char(exp_net, 'FM9999999990.00'), 'vat', to_char(exp_vat, 'FM9999999990.00'),
      'gross', to_char(exp_net + exp_vat, 'FM9999999990.00')) or (res->>'needsPricing')::boolean then
    raise exception 'totals %', res;
  end if;
  if jsonb_array_length(res->'lines') <> 2 or res->'lines'->0->>'kind' <> 'installation' or res->'lines'->0->>'acType' <> 'split'
     or res->'lines'->0->>'unitPrice' <> '150.00' or res->'lines'->1->>'kind' <> 'extra' or res->'lines'->1->>'acType' is not null then
    raise exception 'lines %', res->'lines';
  end if;
  if (select count(*) from public.customer_paid_order_lines where service_order_id = o.id) <> 2 then raise exception 'line rows'; end if;
  if not exists (select 1 from public.audit_logs where target_type = 'service_order' and target_id = o.id::text and action = 'customer_paid_order_created') then
    raise exception 'create audit missing';
  end if;
  -- Replay.
  again := public.cpo_create_order(cs, payload, '10000000-0000-4000-8000-000000000001', pg_temp.fp('create-1'), 'wr-1');
  if again->>'orderId' <> res->>'orderId' or again->>'replayed' <> 'true' then raise exception 'replay %', again; end if;
  if (select count(*) from public.service_orders where source_service_order_id = src) <> 1 then raise exception 'replay inserted'; end if;
  insert into fx values ('o1', o.id);

  -- The cap counts the first, still open, paid order.
  payload := jsonb_set(payload, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1')));
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs, payload, pg_temp.fp('create-2')),
    'CPO_QUANTITY_EXCEEDS_DELIVERED');
  -- A type that was not delivered has a cap of 0.
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    jsonb_set(payload, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', win, 'quantity', '1'))), pg_temp.fp('create-3')),
    'CPO_QUANTITY_EXCEEDS_DELIVERED');
  -- Extras from the same source are not capped.
  second := public.cpo_create_order(cs, jsonb_set(payload, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1'))),
    gen_random_uuid(), pg_temp.fp('create-extras-src'));
  if (select ac_count from public.service_orders where id = (second->>'orderId')::bigint) <> 1 then raise exception 'extras from source'; end if;

  -- Canceling the first frees its units.
  res := public.cpo_cancel_order(cs, o.id, 'العميل ألغى', gen_random_uuid(), pg_temp.fp('cancel-1'));
  if res->'order'->>'status' <> 'canceled' or (select status from public.service_orders where id = o.id) <> 'canceled'
     or (select cancellation_reason from public.service_orders where id = o.id) <> 'العميل ألغى' then raise exception 'cancel %', res; end if;
  perform pg_temp.expect(format('select public.cpo_cancel_order(%s, %s, %L, gen_random_uuid(), %L)', cs, o.id, 'again', pg_temp.fp('cancel-1b')),
    'CPO_INVALID_STATE');
  second := public.cpo_create_order(pg_temp.fx('ops'), payload, gen_random_uuid(), pg_temp.fp('create-4'));
  if (select ac_count from public.service_orders where id = (second->>'orderId')::bigint) <> 1 then raise exception 'after cancel %', second; end if;
  -- 1 of 2 is now taken by a live order; 2 more is too many, 1 more is fine.
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    jsonb_set(payload, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '2'))), pg_temp.fp('create-5')),
    'CPO_QUANTITY_EXCEEDS_DELIVERED');
  perform public.cpo_create_order(pg_temp.fx('adm'), payload, gen_random_uuid(), pg_temp.fp('create-6'));
  raise notice 'cpo create and cap: ok';
end;
$$;

-- Eligibility, roles, payload validation.
do $$
declare cs bigint := pg_temp.fx('cs'); split bigint := pg_temp.fx('split'); hole bigint := pg_temp.fx('hole');
  base jsonb; one jsonb; res jsonb; o public.service_orders%rowtype; paid bigint; bad jsonb; many jsonb := '[]';
begin
  one := jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1'));
  base := jsonb_build_object('customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'), 'lines', one);
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    base || jsonb_build_object('sourceOrderId', pg_temp.fx('src_open')), pg_temp.fp('e1')), 'CPO_SOURCE_NOT_ELIGIBLE');
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    base || '{"sourceOrderId": 999999999}', pg_temp.fp('e2')), 'CPO_SOURCE_NOT_ELIGIBLE');
  -- A paid order cannot itself be a source, even once completed.
  select id into paid from public.service_orders where order_source_code = 'customer_paid' and status = 'scheduled' order by id limit 1;
  update public.service_orders set order_source_code = null where id = paid;   -- sidestep the completion guard for the fixture
  update public.service_orders set status = 'completed' where id = paid;
  update public.service_orders set order_source_code = 'customer_paid' where id = paid;
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    base || jsonb_build_object('sourceOrderId', paid), pg_temp.fp('e3')), 'CPO_SOURCE_NOT_ELIGIBLE');

  -- Extras only, from scratch.
  res := public.cpo_create_order(cs, jsonb_set(base, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '2'))),
    gen_random_uuid(), pg_temp.fp('extras'));
  select * into o from public.service_orders where id = (res->>'orderId')::bigint;
  if o.work_type <> 'Extras' or o.ac_count <> 1 or o.source_service_order_id is not null or o.closure_policy <> 'internal_direct' then
    raise exception 'extras only %', to_jsonb(o);
  end if;
  -- From scratch an installation has no cap.
  res := public.cpo_create_order(cs, jsonb_set(base, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '7'))),
    gen_random_uuid(), pg_temp.fp('scratch-7'));
  if (select ac_count from public.service_orders where id = (res->>'orderId')::bigint) <> 7 then raise exception 'scratch cap'; end if;

  -- Roles.
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', pg_temp.fx('techu'), base, pg_temp.fp('r1')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', pg_temp.fx('acc'), base, pg_temp.fp('r2')), 'AW_ACTOR_INVALID');

  -- Company buyers are phase 2.
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs, base || '{"buyerKind":"company"}', pg_temp.fp('c1')),
    'CPO_COMPANY_NOT_SUPPORTED');
  perform public.cpo_create_order(cs, base || '{"buyerKind":"individual"}', gen_random_uuid(), pg_temp.fp('c2'));

  -- Payload.
  foreach bad in array array[
    base - 'customer', base - 'preferredDate', base || '{"preferredDate":"2026-13-01"}',
    base || jsonb_build_object('preferredDate', to_char(current_date - 30, 'YYYY-MM-DD')), base || '{"extra":1}',
    jsonb_set(base, '{customer,name}', '" "'), jsonb_set(base, '{customer,phone}', '"abc"'), base || '{"sourceOrderId":"x"}',
    base || '{"buyerKind":"other"}'
  ] loop
    perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs, bad, pg_temp.fp(bad::text)), 'CPO_PAYLOAD_INVALID');
  end loop;
  for i in 1..21 loop many := many || jsonb_build_array(jsonb_build_object('customLabel', 'بند ' || i, 'quantity', '1', 'unitPrice', '10.00', 'reason', 'غير مدرج')); end loop;
  foreach bad in array array[
    '[]'::jsonb, many, '[1]',
    jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '0')),
    jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1.5')),
    jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '11')),
    jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1'), jsonb_build_object('catalogItemId', split, 'quantity', '1')),
    jsonb_build_array(jsonb_build_object('catalogItemId', 999999999, 'quantity', '1')),
    jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1', 'discountRequested', '10.00')),
    jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1', 'discountRequested', '60.00', 'discountReason', 'كبير')),
    jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1', 'discountRequested', '10', 'discountReason', 'صيغة')),
    jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1', 'kind', 'installation')),
    jsonb_build_array(jsonb_build_object('customLabel', 'بند', 'quantity', '1', 'unitPrice', '10.00')),
    jsonb_build_array(jsonb_build_object('customLabel', 'بند', 'quantity', '1', 'unitPrice', '0.00', 'reason', 'مجاني')),
    jsonb_build_array(jsonb_build_object('customLabel', ' ', 'quantity', '1', 'unitPrice', '10.00', 'reason', 'غير مدرج')),
    jsonb_build_array(jsonb_build_object('customLabel', 'بند', 'quantity', '1', 'unitPrice', '10.00', 'reason', 'غير مدرج', 'acType', 'split'))
  ] loop
    perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs, jsonb_set(base, '{lines}', bad), pg_temp.fp(bad::text)),
      'CPO_LINES_INVALID');
  end loop;
  update public.additional_work_catalog_items set status = 'inactive' where id = hole;
  perform pg_temp.expect(format('select public.cpo_create_order(%s, %L, gen_random_uuid(), %L)', cs,
    jsonb_set(base, '{lines}', jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1'))), pg_temp.fp('inactive')), 'CPO_LINES_INVALID');
  update public.additional_work_catalog_items set status = 'active' where id = hole;
  raise notice 'cpo eligibility and validation: ok';
end;
$$;

-- Submit for payment, snapshot price, pay-before-completion, reassignment.
do $$
declare cs bigint := pg_temp.fx('cs'); split bigint := pg_temp.fx('split'); hole bigint := pg_temp.fx('hole');
  tech bigint := pg_temp.fx('tech'); tech2 bigint := pg_temp.fx('tech2'); base jsonb; res jsonb; q jsonb; oid_ bigint;
  r public.aw_requests%rowtype; rd jsonb; normal bigint; tm bigint := pg_temp.fx('tm');
begin
  base := jsonb_build_object('customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'),
    'lines', jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1'), jsonb_build_object('catalogItemId', hole, 'quantity', '1')));
  q := public.cpo_create_order(cs, base, gen_random_uuid(), pg_temp.fp('s-create'));
  oid_ := (q->>'orderId')::bigint;
  perform pg_temp.expect(format('select public.cpo_submit_for_payment(%s, %s, gen_random_uuid(), %L)', cs, oid_, pg_temp.fp('s0')), 'CPO_TECHNICIAN_REQUIRED');
  perform pg_temp.expect(format('select public.cpo_submit_for_payment(%s, %s, gen_random_uuid(), %L)', cs, pg_temp.fx('src'), pg_temp.fp('s0b')), 'CPO_ORDER_NOT_FOUND');
  update public.service_orders set technician_id = tech, status = 'assigned' where id = oid_;
  perform pg_temp.expect(format('select public.cpo_submit_for_payment(%s, %s, gen_random_uuid(), %L)', pg_temp.fx('techu'), oid_, pg_temp.fp('s0c')), 'AW_ACTOR_INVALID');
  -- The catalog price rises after the quote; the request keeps the quote's price.
  update public.additional_work_catalog_items set reference_unit_price = 200.00 where id = split;
  res := public.cpo_submit_for_payment(cs, oid_, '20000000-0000-4000-8000-000000000001', pg_temp.fp('s1'), 'wr-s1');
  select * into r from public.aw_requests where id = (res->>'id')::bigint;
  if r.status <> 'awaiting_payment' or r.buyer_kind <> 'individual' or r.technician_id <> tech or r.contractor_technician_id <> tm
     or r.submitted_by_user_id <> cs or r.parent_request_id is not null or r.service_order_id <> oid_
     or r.request_number !~ '^AWR-[0-9]{4}-[0-9]{6,}$' then
    raise exception 'request %', to_jsonb(r);
  end if;
  if to_char(r.net_total, 'FM9999999990.00') <> q->'totals'->>'net' or to_char(r.gross_total, 'FM9999999990.00') <> q->'totals'->>'gross' then
    raise exception 'request totals % vs quote %', to_jsonb(r), q->'totals';
  end if;
  if (select list_unit_price from public.aw_request_lines where request_id = r.id and catalog_item_id = split) <> 150.00 then
    raise exception 'request used the new catalog price';
  end if;
  if res->>'nextAction' <> 'collect_full' or res->>'replayed' <> 'false' then raise exception 'submit result %', res; end if;
  if not exists (select 1 from public.aw_request_events where request_id = r.id and action = 'submitted' and actor_role = 'customer_service') then
    raise exception 'submitted event';
  end if;
  res := public.cpo_submit_for_payment(cs, oid_, '20000000-0000-4000-8000-000000000001', pg_temp.fp('s1'), 'wr-s1');
  if res->>'replayed' <> 'true' or (res->>'id')::bigint <> r.id then raise exception 'submit replay %', res; end if;
  perform pg_temp.expect(format('select public.cpo_submit_for_payment(%s, %s, gen_random_uuid(), %L)', cs, oid_, pg_temp.fp('s2')), 'CPO_ALREADY_SUBMITTED');
  perform pg_temp.expect(format('select public.cpo_cancel_order(%s, %s, %L, gen_random_uuid(), %L)', cs, oid_, 'reason', pg_temp.fp('s3')), 'CPO_ALREADY_SUBMITTED');
  -- Nor through any other order writer (legacy update route, order control): the payment request is canceled first.
  perform pg_temp.expect(format('update public.service_orders set status = %L where id = %s', 'canceled', oid_), 'CPO_ALREADY_SUBMITTED');
  perform pg_temp.expect(format('update public.service_orders set status = %L where id = %s', 'cancelled', oid_), 'CPO_ALREADY_SUBMITTED');

  -- Unpaid: the technician may travel, not complete, and cannot be replaced.
  if public.cpo_payment_cleared(oid_) then raise exception 'cleared before collection'; end if;
  update public.service_orders set status = 'in_transit' where id = oid_;
  perform pg_temp.expect(format('update public.service_orders set status = %L where id = %s', 'completed', oid_), 'CPO_PAYMENT_REQUIRED');
  perform pg_temp.expect(format('update public.service_orders set technician_id = %s where id = %s', tech2, oid_), 'CPO_REASSIGN_AFTER_SUBMIT');
  perform pg_temp.expect(format('update public.service_orders set technician_id = null where id = %s', oid_), 'CPO_REASSIGN_AFTER_SUBMIT');
  rd := public.cpo_read_order(oid_);
  if (rd->>'paymentCleared')::boolean or rd->'request'->>'id' <> r.id::text or rd->'order'->>'status' <> 'in_transit'
     or rd->'totals' <> q->'totals' or jsonb_array_length(rd->'lines') <> 2 or rd->'source' <> 'null'::jsonb then
    raise exception 'read before payment %', rd;
  end if;

  -- Cash on arrival clears it.
  res := public.fin_record_contractor_collection(r.id, (select version from public.aw_requests where id = r.id),
    to_char(r.gross_total, 'FM9999999990.00'), now(), gen_random_uuid(), pg_temp.fp('collect'), pg_temp.fx('techu'));
  if res->>'status' <> 'ready_to_execute' or not public.cpo_payment_cleared(oid_) then raise exception 'collection %', res; end if;
  if not (public.cpo_read_order(oid_)->>'paymentCleared')::boolean then raise exception 'read after payment'; end if;
  perform pg_temp.expect(format('update public.service_orders set status = %L where id = %s', 'canceled', oid_), 'CPO_ALREADY_SUBMITTED');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform pg_temp.expect(format('update public.service_orders set technician_id = %s where id = %s', tech2, oid_), 'CPO_REASSIGN_AFTER_SUBMIT');

  -- After aw_cancel_request the technician may change and the quote may be submitted again.
  q := public.cpo_create_order(cs, base, gen_random_uuid(), pg_temp.fp('re-create'));
  oid_ := (q->>'orderId')::bigint;
  update public.service_orders set technician_id = tech where id = oid_;
  res := public.cpo_submit_for_payment(pg_temp.fx('ops'), oid_, gen_random_uuid(), pg_temp.fp('re-s1'));
  perform pg_temp.expect(format('update public.service_orders set technician_id = %s where id = %s', tech2, oid_), 'CPO_REASSIGN_AFTER_SUBMIT');
  res := public.aw_cancel_request((res->>'id')::bigint, (res->>'version')::int, 'تغيير الفني', gen_random_uuid(), pg_temp.fp('re-cancel'), pg_temp.fx('acc'));
  if res->>'status' <> 'canceled_before_payment' then raise exception 'aw cancel %', res; end if;
  update public.service_orders set technician_id = tech2 where id = oid_;
  -- No current quote request: an ordinary cancel is allowed again (rolled back, the order is resubmitted below).
  begin
    update public.service_orders set status = 'canceled' where id = oid_;
    if (select status from public.service_orders where id = oid_) <> 'canceled' then raise exception 'cancel after aw cancel'; end if;
    raise exception 'rollback-probe';
  exception when others then if sqlerrm <> 'rollback-probe' then raise; end if; end;
  res := public.cpo_submit_for_payment(pg_temp.fx('adm'), oid_, gen_random_uuid(), pg_temp.fp('re-s2'));
  if (select technician_id from public.aw_requests where id = (res->>'id')::bigint) <> tech2 then raise exception 'resubmit technician'; end if;

  -- Normal orders are untouched by both triggers, even with an unpaid additional works request.
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id)
    values ('[CHECK] normal', '0500000004', 'addr', 'Riyadh', 'scheduled', tech) returning id into normal;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-990001', normal, tech, tm, cs, 'individual', '{}', 'awaiting_payment', 1, 0.15, 100, 15, 115);
  update public.service_orders set technician_id = tech2 where id = normal;
  update public.service_orders set status = 'completed', completed_at = now() where id = normal;
  perform pg_temp.expect(format('select public.cpo_read_order(%s)', normal), 'CPO_ORDER_NOT_FOUND');
  -- A paid order inserted as completed by any other writer is refused too.
  perform pg_temp.expect(format('insert into public.service_orders (customer_name, phone, address, city, status, order_source_code) values (%L, %L, %L, %L, %L, %L)',
    '[CHECK] direct', '0500000005', 'addr', 'Riyadh', 'completed', 'customer_paid'), 'CPO_PAYMENT_REQUIRED');
  raise notice 'cpo submit and guards: ok';
end;
$$;

-- Discounts and custom lines go to the accountant first; source summary in the read.
do $$
declare cs bigint := pg_temp.fx('cs'); hole bigint := pg_temp.fx('hole'); split bigint := pg_temp.fx('split');
  tech bigint := pg_temp.fx('tech'); base jsonb; q jsonb; res jsonb; oid_ bigint; l public.aw_request_lines%rowtype; rd jsonb;
  src bigint;
begin
  base := jsonb_build_object('customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'));
  q := public.cpo_create_order(cs, base || jsonb_build_object('lines', jsonb_build_array(
    jsonb_build_object('catalogItemId', hole, 'quantity', '2', 'discountRequested', '10.00', 'discountReason', 'عميل دائم'))),
    gen_random_uuid(), pg_temp.fp('d-create'));
  if not (q->>'needsPricing')::boolean or q->'totals'->>'net' <> '90.00' then raise exception 'discount quote %', q; end if;
  oid_ := (q->>'orderId')::bigint;
  update public.service_orders set technician_id = tech where id = oid_;
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('d-submit'));
  select * into l from public.aw_request_lines where request_id = (res->>'id')::bigint;
  if res->>'status' <> 'pricing_pending' or l.discount_status <> 'pending' or l.discount_requested <> 10.00
     or l.discount_reason <> 'عميل دائم' or l.list_unit_price <> 50.00 or l.line_net <> 100.00 then
    raise exception 'discount submit % %', res, to_jsonb(l);
  end if;

  q := public.cpo_create_order(cs, base || jsonb_build_object('lines', jsonb_build_array(
    jsonb_build_object('catalogItemId', hole, 'quantity', '1'),
    jsonb_build_object('customLabel', 'نحاس إضافي 3 م', 'quantity', '1', 'unitPrice', '75.00', 'reason', 'غير مدرج في القائمة'))),
    gen_random_uuid(), pg_temp.fp('c-create'));
  if not (q->>'needsPricing')::boolean or q->'totals'->>'net' <> '125.00' or q->'lines'->1->>'kind' <> 'extra'
     or q->'lines'->1->>'customLabel' <> 'نحاس إضافي 3 م' then raise exception 'custom quote %', q; end if;
  oid_ := (q->>'orderId')::bigint;
  update public.service_orders set technician_id = tech where id = oid_;
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('c-submit'));
  select * into l from public.aw_request_lines where request_id = (res->>'id')::bigint and line_no = 2;
  if res->>'status' <> 'pricing_pending' or l.pricing_kind <> 'custom' or l.catalog_item_id is not null or l.custom_unit_price is not null
     or l.label_ar <> 'نحاس إضافي 3 م' or l.ordered_quantity <> 1 then
    raise exception 'custom submit % %', res, to_jsonb(l);
  end if;
  -- The quoted custom price reaches the accountant as a proposal: in the submitted event and in the read.
  if not exists (select 1 from public.aw_request_events e where e.request_id = l.request_id and e.action = 'submitted'
      and e.metadata->'customLineProposals'->0->>'proposedUnitPrice' = '75.00'
      and e.metadata->'customLineProposals'->0->>'reason' = 'غير مدرج في القائمة'
      and (e.metadata->'customLineProposals'->0->>'requestLineId')::bigint = l.id) then
    raise exception 'submitted event lacks the custom proposal';
  end if;
  rd := public.cpo_read_order(oid_);
  if jsonb_array_length(rd->'customLineProposals') <> 1 or (rd->'customLineProposals'->0->>'requestLineId')::bigint <> l.id
     or rd->'customLineProposals'->0->>'proposedUnitPrice' <> '75.00' or (rd->'customLineProposals'->0->>'lineNo')::int <> 2 then
    raise exception 'read proposals %', rd->'customLineProposals';
  end if;

  -- Spec call 8: the office confirms the customer accepted the accountant's price.
  perform pg_temp.expect(format('select public.cpo_confirm_customer_price(%s, %s, %s, gen_random_uuid(), %L)', cs, oid_,
    (res->>'version')::int, pg_temp.fp('cf-early')), 'AW_INVALID_STATE');
  res := public.aw_decide_pricing(l.request_id, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', l.id, 'customUnitPrice', '80.00')),
    'سعر معتمد', gen_random_uuid(), pg_temp.fp('cf-decide'), pg_temp.fx('acc'));
  if res->>'status' <> 'awaiting_customer_confirmation' then raise exception 'decide %', res; end if;
  perform pg_temp.expect(format('select public.cpo_confirm_customer_price(%s, %s, %s, gen_random_uuid(), %L)', cs, oid_,
    (res->>'version')::int - 1, pg_temp.fp('cf-stale')), 'AW_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.cpo_confirm_customer_price(%s, %s, %s, gen_random_uuid(), %L)', pg_temp.fx('techu'), oid_,
    (res->>'version')::int, pg_temp.fp('cf-tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.cpo_confirm_customer_price(%s, %s, %s, gen_random_uuid(), %L)', cs, pg_temp.fx('src'),
    (res->>'version')::int, pg_temp.fp('cf-normal')), 'CPO_ORDER_NOT_FOUND');
  rd := public.cpo_confirm_customer_price(cs, oid_, (res->>'version')::int, '30000000-0000-4000-8000-000000000001', pg_temp.fp('cf-ok'), 'wr-cf');
  if rd->>'status' <> 'awaiting_payment' or (rd->>'version')::int <> (res->>'version')::int + 1 or rd->>'replayed' <> 'false'
     or (select customer_confirmed_at from public.aw_requests where id = l.request_id) is null
     or not exists (select 1 from public.aw_request_events where request_id = l.request_id and action = 'customer_price_confirmed'
       and from_status = 'awaiting_customer_confirmation' and to_status = 'awaiting_payment' and actor_role = 'customer_service') then
    raise exception 'confirm %', rd;
  end if;
  rd := public.cpo_confirm_customer_price(cs, oid_, (res->>'version')::int, '30000000-0000-4000-8000-000000000001', pg_temp.fp('cf-ok'), 'wr-cf');
  if rd->>'replayed' <> 'true' then raise exception 'confirm replay %', rd; end if;
  perform pg_temp.expect(format('select public.cpo_confirm_customer_price(%s, %s, %s, gen_random_uuid(), %L)', cs, oid_,
    (res->>'version')::int + 1, pg_temp.fp('cf-twice')), 'AW_INVALID_STATE');

  select id into src from fx where name = 'src';
  select (public.cpo_read_order(service_orders.id)) into rd from public.service_orders
    where source_service_order_id = src and status <> 'canceled' order by id limit 1;
  if rd->'source'->>'id' <> src::text or rd->'source'->>'acCount' <> '2' or rd->'source'->>'acType' <> 'split'
     or rd->'request' <> 'null'::jsonb or (rd->>'paymentCleared')::boolean then raise exception 'read with source %', rd; end if;
  raise notice 'cpo pricing paths: ok';
end;
$$;

-- Only the quote request pays for the order: no technician root request, increases allowed, a paid child does not clear it.
do $$
declare cs bigint := pg_temp.fx('cs'); hole bigint := pg_temp.fx('hole'); tech bigint := pg_temp.fx('tech'); tm bigint := pg_temp.fx('tm');
  techu bigint := pg_temp.fx('techu'); base jsonb; oid_ bigint; res jsonb; quote_id bigint; inc jsonb;
begin
  base := jsonb_build_object('customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'),
    'lines', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1')));
  oid_ := (public.cpo_create_order(cs, base, gen_random_uuid(), pg_temp.fp('qr-create'))->>'orderId')::bigint;
  update public.service_orders set technician_id = tech, status = 'assigned' where id = oid_;
  -- The technician cannot open a root request (a cheap extra) before or instead of the quote.
  perform pg_temp.expect(format('select public.aw_submit_request(%s, %L, %L, null, gen_random_uuid(), %L, %s)', oid_, 'individual',
    jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1')), pg_temp.fp('qr-tech-root'), techu), 'CPO_QUOTE_REQUEST_ONLY');
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('qr-submit'));
  quote_id := (res->>'id')::bigint;
  if not exists (select 1 from public.customer_paid_order_requests where request_id = quote_id and service_order_id = oid_) then
    raise exception 'quote request link';
  end if;
  -- A paid child while the quote is unpaid does not clear the order.
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id,
    parent_request_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total, price_locked_at)
    values ('AWR-2026-990002', oid_, tech, tm, cs, quote_id, 'individual', '{}', 'ready_to_execute', 1, 0.15, 100, 15, 115, now());
  if public.cpo_payment_cleared(oid_) then raise exception 'child cleared the order'; end if;
  perform pg_temp.expect(format('update public.service_orders set status = %L where id = %s', 'completed', oid_), 'CPO_PAYMENT_REQUIRED');
  -- Once the quote is paid, the technician may add an increase on it.
  perform public.fin_record_contractor_collection(quote_id, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(),
    pg_temp.fp('qr-collect'), techu);
  inc := public.aw_submit_request(oid_, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1')),
    quote_id, gen_random_uuid(), pg_temp.fp('qr-increase'), techu);
  if (select parent_request_id from public.aw_requests where id = (inc->>'id')::bigint) <> quote_id then raise exception 'increase %', inc; end if;
  if public.cpo_quote_request_id(oid_) <> quote_id or not public.cpo_payment_cleared(oid_) then raise exception 'quote after increase'; end if;
  if (public.cpo_read_order(oid_)->'request'->>'id')::bigint <> quote_id then raise exception 'read shows the increase'; end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;

  -- Resubmit after the quote request is canceled before payment, and the read then shows the new quote.
  oid_ := (public.cpo_create_order(cs, base, gen_random_uuid(), pg_temp.fp('qr-create-2'))->>'orderId')::bigint;
  update public.service_orders set technician_id = tech where id = oid_;
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('qr-s1'));
  perform public.aw_cancel_request((res->>'id')::bigint, (res->>'version')::int, 'إعادة التسعير', gen_random_uuid(), pg_temp.fp('qr-c1'), pg_temp.fx('acc'));
  if public.cpo_quote_request_id(oid_) is not null then raise exception 'canceled quote still current'; end if;
  if (public.cpo_read_order(oid_)->'request'->>'id')::bigint <> (res->>'id')::bigint then raise exception 'read after cancel'; end if;
  inc := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('qr-s2'));
  if inc->>'status' <> 'awaiting_payment' or public.cpo_quote_request_id(oid_) <> (inc->>'id')::bigint
     or (public.cpo_read_order(oid_)->'request'->>'id')::bigint <> (inc->>'id')::bigint then raise exception 'resubmit %', inc; end if;
  raise notice 'cpo quote request only: ok';
end;
$$;

-- Installation items enter an AW request only through the office quote submit (20270102103000); list items carry
-- the order source.
do $$
declare cs bigint := pg_temp.fx('cs'); hole bigint := pg_temp.fx('hole'); split bigint := pg_temp.fx('split'); tech bigint := pg_temp.fx('tech');
  techu bigint := pg_temp.fx('techu'); acc bigint := pg_temp.fx('acc'); normal bigint; oid_ bigint; res jsonb; quote_id bigint; ctx jsonb;
  item jsonb; state_ text; msg text; install jsonb; extra jsonb;
begin
  install := jsonb_build_array(jsonb_build_object('catalogItemId', split, 'quantity', '1'));
  extra := jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1'));
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, order_source_code)
    values ('[CHECK] ordinary', '0500000004', 'addr', 'Riyadh', 'in_transit', tech, null) returning id into normal;
  -- A root request on an ordinary order, also when mixed with an extra.
  perform pg_temp.expect(format('select public.aw_submit_request(%s, %L, %L, null, gen_random_uuid(), %L, %s)', normal, 'individual',
    install, pg_temp.fp('it-root'), techu), 'AW_ITEM_NOT_ALLOWED');
  begin
    perform public.aw_submit_request(normal, 'individual', extra || install, null, gen_random_uuid(), pg_temp.fp('it-mixed'), techu);
    raise exception 'installation line accepted';
  exception when others then get stacked diagnostics state_ = returned_sqlstate, msg = message_text; end;
  if msg <> 'AW_ITEM_NOT_ALLOWED' or state_ <> 'P0001' then raise exception 'mixed % %', state_, msg; end if;
  if exists (select 1 from public.aw_requests where service_order_id = normal) then raise exception 'refused request left rows'; end if;

  ctx := public.aw_read_quote_context(normal, techu);
  if not exists (select 1 from jsonb_array_elements(ctx->'items') i where (i->>'id')::bigint = hole) then raise exception 'extra missing %', ctx; end if;
  if exists (select 1 from jsonb_array_elements(ctx->'items') i join public.additional_work_catalog_items c on c.id = (i->>'id')::bigint
     where c.kind = 'installation') then raise exception 'installation item offered %', ctx; end if;

  -- The office quote submit still writes installation lines; the technician cannot add one as an increase.
  oid_ := (public.cpo_create_order(cs, jsonb_build_object('customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'),
    'lines', install), gen_random_uuid(), pg_temp.fp('it-create'))->>'orderId')::bigint;
  update public.service_orders set technician_id = tech, status = 'in_transit' where id = oid_;
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('it-submit'));
  quote_id := (res->>'id')::bigint;
  if not exists (select 1 from public.aw_request_lines where request_id = quote_id and catalog_item_id = split) then raise exception 'quote lines %', res; end if;
  perform public.fin_record_contractor_collection(quote_id, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(),
    pg_temp.fp('it-collect'), techu);
  perform pg_temp.expect(format('select public.aw_submit_request(%s, %L, %L, %s, gen_random_uuid(), %L, %s)', oid_, 'individual',
    install, quote_id, pg_temp.fp('it-increase'), techu), 'AW_ITEM_NOT_ALLOWED');
  perform public.aw_submit_request(oid_, 'individual', extra, quote_id, gen_random_uuid(), pg_temp.fp('it-increase-extra'), techu);

  -- The list item names the order source, for the accounting queue label.
  select i into item from jsonb_array_elements(public.aw_read_requests(acc, 'accountant', 'all', null, 100)->'items') i
    where (i->>'id')::bigint = quote_id;
  if item->>'orderSourceCode' is distinct from 'customer_paid' or (item->>'serviceOrderId')::bigint <> oid_ or item->>'requestNumber' is null then
    raise exception 'list item %', item; end if;
  res := public.aw_submit_request(normal, 'individual', extra, null, gen_random_uuid(), pg_temp.fp('it-normal-extra'), techu);
  select i into item from jsonb_array_elements(public.aw_read_requests(techu, 'technician', 'mine', null, 100)->'items') i
    where (i->>'id')::bigint = (res->>'id')::bigint;
  if not item ? 'orderSourceCode' or item->>'orderSourceCode' is not null then raise exception 'ordinary list item %', item; end if;
  raise notice 'cpo installation items and list source: ok';
end;
$$;

-- SQLSTATE: P0001 for invalid input, PT409 for a state conflict.
do $$
declare st text; paid bigint;
begin
  begin
    perform public.cpo_create_order(pg_temp.fx('cs'), '{"lines":[]}', gen_random_uuid(), pg_temp.fp('state-1'));
  exception when others then st := sqlstate; end;
  if st is distinct from 'P0001' then raise exception 'invalid input sqlstate %', st; end if;
  select id into paid from public.service_orders o where order_source_code = 'customer_paid' and technician_id is not null
    and status <> 'completed' and exists (select 1 from public.aw_requests r where r.service_order_id = o.id and r.status = 'pricing_pending') limit 1;
  st := null;
  begin
    update public.service_orders set status = 'completed' where id = paid;
  exception when others then st := sqlstate; end;
  if st is distinct from 'PT409' then raise exception 'guard sqlstate %', st; end if;
  raise notice 'cpo sqlstates: ok';
end;
$$;

-- The read carries the quote request's invoice; the list by source.
do $$
declare cs bigint := pg_temp.fx('cs'); acc bigint := pg_temp.fx('acc'); hole bigint := pg_temp.fx('hole'); src bigint; other_src bigint;
  base jsonb; first jsonb; second jsonb; list jsonb; first_id bigint; second_id bigint; res jsonb; r public.aw_requests%rowtype;
  inv bigint; refund bigint; today date := (now() at time zone 'Asia/Riyadh')::date;
begin
  insert into public.service_orders (customer_name, phone, address, city, status, ac_type, ac_count, delivery_type)
    values ('[CHECK] listed source', '0500000006', 'addr', 'Riyadh', 'completed', 'split', 2, 'delivery') returning id into src;
  insert into public.service_orders (customer_name, phone, address, city, status, ac_type, ac_count, delivery_type)
    values ('[CHECK] other source', '0500000007', 'addr', 'Riyadh', 'completed', 'split', 2, 'delivery') returning id into other_src;
  if public.cpo_list_by_source(src) <> '[]'::jsonb then raise exception 'list of an unused source'; end if;
  base := jsonb_build_object('sourceOrderId', src, 'customer', pg_temp.customer(), 'preferredDate', to_char(current_date + 2, 'YYYY-MM-DD'),
    'lines', jsonb_build_array(jsonb_build_object('catalogItemId', hole, 'quantity', '1')));
  first := public.cpo_create_order(cs, base, gen_random_uuid(), pg_temp.fp('l-first'));
  -- Another phone than the source's: still listed, the link is the source id.
  second := public.cpo_create_order(cs, jsonb_set(base, '{customer,phone}', '"0599999999"'), gen_random_uuid(), pg_temp.fp('l-second'));
  perform public.cpo_create_order(cs, base || jsonb_build_object('sourceOrderId', other_src), gen_random_uuid(), pg_temp.fp('l-other'));
  first_id := (first->>'orderId')::bigint;
  second_id := (second->>'orderId')::bigint;
  list := public.cpo_list_by_source(src);
  if jsonb_array_length(list) <> 2 or (list->0->>'orderId')::bigint <> second_id or (list->1->>'orderId')::bigint <> first_id then
    raise exception 'list newest first %', list;
  end if;
  if list->1 <> jsonb_build_object('orderId', first_id, 'orderNumber', first->>'requestNumber', 'status', 'scheduled',
      'preferredDate', current_date + 2, 'requestStatus', null, 'paymentCleared', false, 'totals', first->'totals') then
    raise exception 'list item %', list->1;
  end if;

  update public.service_orders set technician_id = pg_temp.fx('tech'), status = 'assigned' where id = first_id;
  res := public.cpo_submit_for_payment(cs, first_id, gen_random_uuid(), pg_temp.fp('l-submit'));
  select * into r from public.aw_requests where id = (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(r.id, r.version, to_char(r.gross_total, 'FM9999999990.00'), now(), gen_random_uuid(),
    pg_temp.fp('l-cash'), pg_temp.fx('techu'));
  list := public.cpo_list_by_source(src);
  if list->1->>'requestStatus' <> 'ready_to_execute' or not (list->1->>'paymentCleared')::boolean then raise exception 'list paid %', list; end if;

  if public.cpo_read_order(first_id)->'invoice' is distinct from 'null'::jsonb then raise exception 'invoice before recording'; end if;
  perform public.aw_record_external_invoice(r.id, 'invoice', 'CHK-CPO-INV-1', today, to_char(r.gross_total, 'FM9999999990.00'),
    null, null, null, '', gen_random_uuid(), pg_temp.fp('l-inv'), acc);
  if public.cpo_read_order(first_id)->'invoice' is distinct from jsonb_build_object('number', 'CHK-CPO-INV-1', 'issueDate', today) then
    raise exception 'recorded invoice %', public.cpo_read_order(first_id)->'invoice';
  end if;

  -- Fully credited by a credit note: no longer the order's invoice.
  select * into r from public.aw_requests where id = r.id;
  perform public.aw_cancel_request(r.id, r.version, 'العميل ألغى بعد الفاتورة', gen_random_uuid(), pg_temp.fp('l-cancel'), acc);
  select id into inv from public.aw_external_invoices where request_id = r.id and kind = 'invoice';
  select id into refund from public.finance_refunds where request_id = r.id;
  perform public.aw_record_external_invoice(r.id, 'credit_note', 'CHK-CPO-CN-1', today,
    (select to_char(amount, 'FM9999999990.00') from public.finance_refunds where id = refund),
    inv, refund, null, '', gen_random_uuid(), pg_temp.fp('l-cn'), acc);
  if public.cpo_read_order(first_id)->'invoice' is distinct from 'null'::jsonb then
    raise exception 'credited invoice %', public.cpo_read_order(first_id)->'invoice';
  end if;
  raise notice 'cpo invoice and list by source: ok';
end;
$$;

-- Access.
do $$
declare f text;
begin
  foreach f in array array[
    'public.cpo_create_order(bigint,jsonb,uuid,text,text)', 'public.cpo_submit_for_payment(bigint,bigint,uuid,text,text)',
    'public.cpo_cancel_order(bigint,bigint,text,uuid,text)', 'public.cpo_read_order(bigint)', 'public.cpo_payment_cleared(bigint)',
    'public.cpo_quote_json(bigint)', 'public.cpo_list_by_source(bigint)', 'public.cpo_guard_reassign()', 'public.cpo_guard_completion()',
    'public.cpo_quote_request_id(bigint)', 'public.cpo_custom_line_proposals(bigint,bigint)',
    'public.cpo_confirm_customer_price(bigint,bigint,integer,uuid,text,text)', 'public.cpo_guard_quote_request()'
  ] loop
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
      raise exception 'browser roles may execute %', f;
    end if;
    if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'service_role cannot execute %', f; end if;
    if (select prosecdef or not ('search_path=""' = any(coalesce(proconfig, '{}'))) from pg_proc where oid = f::regprocedure) then
      raise exception '% must be security invoker with an empty search_path', f;
    end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.customer_paid_order_requests'::regclass)
     or has_table_privilege('anon', 'public.customer_paid_order_requests', 'SELECT')
     or has_table_privilege('authenticated', 'public.customer_paid_order_requests', 'SELECT')
     or has_table_privilege('service_role', 'public.customer_paid_order_requests', 'UPDATE')
     or has_table_privilege('service_role', 'public.customer_paid_order_requests', 'DELETE')
     or not has_table_privilege('service_role', 'public.customer_paid_order_requests', 'INSERT') then
    raise exception 'customer_paid_order_requests access';
  end if;
  if has_sequence_privilege('anon', 'public.cpo_order_number_seq', 'USAGE') or has_sequence_privilege('authenticated', 'public.cpo_order_number_seq', 'USAGE') then
    raise exception 'browser roles may use the order number sequence';
  end if;
  raise notice 'cpo access: ok';
end;
$$;
-- The same path as the Worker's role: the other blocks run as a superuser, which masks missing privileges.
grant select on fx to service_role;
-- Hosted Supabase gives service_role SELECT on the identity tables; some local stacks lack it (see aw_finance_privileges.sql).
-- The same holds for service_order_archives, read by the existing insert trigger restore_service_order_closure_policy
-- on every service_orders insert (the Worker inserts orders as service_role on hosted).
grant select on public.users, public.user_workspace_roles, public.technicians, public.service_order_archives to service_role;
set local role service_role;
do $$
declare cs bigint := pg_temp.fx('cs'); q jsonb; res jsonb; oid_ bigint; other bigint;
begin
  if current_user <> 'service_role' then raise exception 'must run as service_role, not %', current_user; end if;
  q := public.cpo_create_order(cs, jsonb_build_object('sourceOrderId', pg_temp.fx('src'), 'customer', pg_temp.customer(),
    'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'), 'lines', jsonb_build_array(
      jsonb_build_object('catalogItemId', pg_temp.fx('hole'), 'quantity', '1'),
      jsonb_build_object('customLabel', 'بند خاص', 'quantity', '1', 'unitPrice', '20.00', 'reason', 'غير مدرج'))),
    gen_random_uuid(), pg_temp.fp('sr-create'));
  oid_ := (q->>'orderId')::bigint;
  update public.service_orders set technician_id = pg_temp.fx('tech') where id = oid_;
  res := public.cpo_submit_for_payment(cs, oid_, gen_random_uuid(), pg_temp.fp('sr-submit'));
  if res->>'status' <> 'pricing_pending' then raise exception 'service_role submit %', res; end if;
  perform public.cpo_read_order(oid_);
  if jsonb_array_length(public.cpo_list_by_source(pg_temp.fx('src'))) < 1 then raise exception 'service_role list'; end if;
  begin
    update public.service_orders set status = 'completed' where id = oid_;
    raise exception 'completed unpaid';
  exception when others then if sqlerrm <> 'CPO_PAYMENT_REQUIRED' then raise; end if; end;
  begin
    update public.service_orders set technician_id = pg_temp.fx('tech2') where id = oid_;
    raise exception 'reassigned';
  exception when others then if sqlerrm <> 'CPO_REASSIGN_AFTER_SUBMIT' then raise; end if; end;
  other := (public.cpo_create_order(cs, jsonb_build_object('customer', pg_temp.customer(),
    'preferredDate', to_char(current_date + 1, 'YYYY-MM-DD'), 'lines', jsonb_build_array(
      jsonb_build_object('catalogItemId', pg_temp.fx('hole'), 'quantity', '1'))), gen_random_uuid(), pg_temp.fp('sr-create-2'))->>'orderId')::bigint;
  res := public.cpo_cancel_order(cs, other, 'لا حاجة', gen_random_uuid(), pg_temp.fp('sr-cancel'));
  if res->'order'->>'status' <> 'canceled' then raise exception 'service_role cancel %', res; end if;
  raise notice 'cpo as service_role: ok';
end;
$$;
reset role;
rollback;
