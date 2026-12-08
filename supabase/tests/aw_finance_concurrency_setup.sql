-- supabase/tests/aw_finance_concurrency_setup.sql
-- Fixtures for aw_finance_concurrency.sh. Runs ONLY inside the throwaway scratch database that the script
-- creates and drops; prints "key=value" notices.
do $$
declare tag text := 'conc' || extract(epoch from clock_timestamp())::bigint; acc bigint; acc2 bigint; tmu bigint; tm bigint;
  pipe bigint; so bigint; res jsonb; req bigint; req2 bigint; req3 bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] acc', tag || '.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] acc2', tag || '.acc2@local.test', 'x', 'accountant', 'active') returning id into acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[CONC] tm', tag || '.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CONC] tm', tmu, 'manager', '0500000000', 'E2E') returning id into tm;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
    created_by_user_id, updated_by_user_id) values (tag, 'بند', 'Item', 'متر', 'm', 100.00, 'decimal', 50, acc, acc) returning id into pipe;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CONC] c', '0500000009', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  res := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1')), null,
    gen_random_uuid(), repeat('1', 64), tmu);
  req := (res->>'id')::bigint;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CONC] c2', '0500000010', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  res := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), repeat('2', 64), tmu);
  req2 := (res->>'id')::bigint;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CONC] c3', '0500000012', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
  res := public.aw_submit_request(so, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), repeat('2', 64), tmu);
  req3 := (res->>'id')::bigint;
  raise notice 'acc=% acc2=% tmu=% tm=% pipe=% req=% req2=% req3=%', acc, acc2, tmu, tm, pipe, req, req2, req3;
end;
$$;

-- Two invoiced company requests of 230.00 each and one 315.00 customer transfer.
do $$
declare acc bigint := (select id from public.users where name = '[CONC] acc' order by id desc limit 1);
  tmu bigint := (select id from public.users where name = '[CONC] tm' order by id desc limit 1);
  tm bigint := (select id from public.technicians where user_id = tmu);
  pipe bigint := (select id from public.additional_work_catalog_items where label_ar = 'بند' and code like 'conc%' order by id desc limit 1);
  company bigint; so bigint; res jsonb; rid bigint; inv bigint[] := '{}'; t bigint; n int;
begin
  res := public.fin_save_customer_account(null, null, jsonb_build_object('kind', 'company', 'legalName', '[CONC] Co ' || clock_timestamp(),
    'vatStatus', 'unknown', 'address', jsonb_build_object('city', 'Riyadh')), gen_random_uuid(), repeat('3', 64), acc);
  company := (res->>'id')::bigint;
  for n in 1..2 loop
    insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
      values ('[CONC] co', '0500000011', 'a', 'Riyadh', 'scheduled', tm, 'split') returning id into so;
    res := public.aw_submit_request(so, 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '2')), null,
      gen_random_uuid(), repeat('4', 64), tmu);
    rid := (res->>'id')::bigint;
    res := public.aw_assign_buyer(rid, (res->>'version')::int, company, null, gen_random_uuid(), repeat('5', 64), acc);
    res := public.aw_record_company_approval(rid, (res->>'version')::int, 'rep', '230.00', 'PO-C' || rid, null, gen_random_uuid(), repeat('6', 64), acc);
    res := public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId',
      (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '2')), gen_random_uuid(), repeat('7', 64), tmu);
    res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', current_date, current_date + 30, '', gen_random_uuid(), repeat('8', 64), acc);
    inv := inv || (public.aw_record_external_invoice(rid, 'invoice', 'CONC-INV-' || rid, current_date, '230.00', null, null, null, '',
      gen_random_uuid(), repeat('9', 64), acc)->>'id')::bigint;
  end loop;
  t := (public.fin_record_bank_transaction('in', current_date, '315.00', 'CONC-CO-' || company, 'co', 'customer_receipt', company, null, null,
    gen_random_uuid(), repeat('a', 64), acc)->>'id')::bigint;
  raise notice 'inv_a=% inv_b=% t_co=%', inv[1], inv[2], t;
end;
$$;
