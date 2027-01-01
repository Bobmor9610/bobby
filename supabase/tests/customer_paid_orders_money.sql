-- supabase/tests/customer_paid_orders_money.sql
-- Rolled back by run_aw_finance_checks.sh. Uses fixture rows created here.
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_paid_orders_money.sql
-- Money split of a customer-paid order: installation lines are paid by the installation pay accrual, extra lines by
-- the additional works payable (net of VAT), never both.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
create function pg_temp.fp(p text) returns text language sql as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex'); $f$;
create function pg_temp.fx(p text) returns bigint language sql as $f$ select id from fx where name = p; $f$;
create function pg_temp.money(p numeric) returns text language sql as $f$ select to_char(p, 'FM9999999990.00'); $f$;
create function pg_temp.today() returns date language sql as $f$ select (now() at time zone 'Asia/Riyadh')::date; $f$;
create function pg_temp.payable(p_request bigint) returns public.contractor_payables language sql as $f$
  select p from public.contractor_payables p where p.request_id = p_request;
$f$;
create function pg_temp.accrual(p_order bigint, p_side text) returns public.installation_accruals language sql as $f$
  select a from public.installation_accruals a where a.service_order_id = p_order and a.side = p_side;
$f$;
-- Creates a paid order from scratch with the given quote lines, assigns the technician (fixture name) and submits it.
-- Returns the quote request id.
create function pg_temp.submit(p_lines jsonb, p_key text, p_tech text default 'tech') returns bigint language plpgsql as $f$
declare oid_ bigint;
begin
  oid_ := (public.cpo_create_order(pg_temp.fx('cs'), jsonb_build_object('customer',
    '{"name":"[CHECK] paid customer","phone":"0500000001","city":"Riyadh","district":"Olaya","address":"Riyadh street 9"}'::jsonb,
    'preferredDate', to_char(pg_temp.today() + 1, 'YYYY-MM-DD'), 'lines', p_lines), gen_random_uuid(), pg_temp.fp(p_key || '-create'))->>'orderId')::bigint;
  update public.service_orders set technician_id = pg_temp.fx(p_tech), status = 'assigned' where id = oid_;
  return (public.cpo_submit_for_payment(pg_temp.fx('cs'), oid_, gen_random_uuid(), pg_temp.fp(p_key || '-submit'))->>'id')::bigint;
end;
$f$;
create function pg_temp.collect_cash(p_request bigint, p_key text) returns jsonb language plpgsql as $f$
declare r public.aw_requests%rowtype;
begin
  select * into r from public.aw_requests where id = p_request;
  return public.fin_record_contractor_collection(r.id, r.version, pg_temp.money(r.gross_total), now(), gen_random_uuid(),
    pg_temp.fp(p_key || '-cash'), (select t.user_id from public.technicians t where t.id = r.technician_id));
end;
$f$;
create function pg_temp.collect_transfer(p_request bigint, p_key text) returns jsonb language plpgsql as $f$
declare r public.aw_requests%rowtype; txn bigint;
begin
  select * into r from public.aw_requests where id = p_request;
  txn := (public.fin_record_bank_transaction('in', pg_temp.today(), pg_temp.money(r.gross_total), 'CPO-DT-' || p_key, 'customer',
    'customer_receipt', null, null, null, gen_random_uuid(), pg_temp.fp(p_key || '-txn'), pg_temp.fx('acc'))->>'id')::bigint;
  return public.fin_verify_direct_transfer(r.id, r.version, txn, now(), gen_random_uuid(), pg_temp.fp(p_key || '-dt'), pg_temp.fx('acc'));
end;
$f$;
-- Reports execution with the given executed quantity per catalog item (missing items: fully executed), then approves it.
create function pg_temp.execute(p_request bigint, p_executed jsonb, p_key text) returns jsonb language plpgsql as $f$
declare r public.aw_requests%rowtype; lines jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('lineId', l.id,
      'executedQuantity', coalesce(p_executed->>l.catalog_item_id::text, l.ordered_quantity::text),
      'shortfallReason', 'العميل لم يحتج')), '[]') into lines
    from public.aw_request_lines l where l.request_id = p_request;
  select * into r from public.aw_requests where id = p_request;
  perform public.aw_report_execution(r.id, r.version, lines, gen_random_uuid(), pg_temp.fp(p_key || '-report'),
    (select t.user_id from public.technicians t where t.id = r.technician_id));
  select * into r from public.aw_requests where id = p_request;
  return public.aw_review_execution(r.id, r.version, 'approve', pg_temp.today(), null, '', gen_random_uuid(),
    pg_temp.fp(p_key || '-review'), pg_temp.fx('acc'));
end;
$f$;
-- Full cancel after payment by direct transfer, then the company refund is executed: the request ends canceled_refunded.
create function pg_temp.cancel_refunded(p_request bigint, p_key text) returns void language plpgsql as $f$
declare r public.aw_requests%rowtype; f public.finance_refunds%rowtype; txn bigint;
begin
  select * into r from public.aw_requests where id = p_request;
  perform public.aw_cancel_request(r.id, r.version, 'العميل ألغى بعد الدفع', gen_random_uuid(), pg_temp.fp(p_key || '-cancel'), pg_temp.fx('acc'));
  select * into f from public.finance_refunds where request_id = p_request;
  txn := (public.fin_record_bank_transaction('out', pg_temp.today(), pg_temp.money(f.amount), 'CPO-RF-' || p_key, 'customer',
    'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp(p_key || '-rtxn'), pg_temp.fx('acc'))->>'id')::bigint;
  perform public.fin_execute_company_refund(f.id, f.version, txn, gen_random_uuid(), pg_temp.fp(p_key || '-refund'), pg_temp.fx('acc'));
end;
$f$;

do $$
declare v_cs bigint; v_acc bigint; v_tmu bigint; v_techu bigint; v_tm bigint; v_tech bigint; v_split bigint; v_bracket bigint; v_duct bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cs', 'chk.cpom.cs@local.test', 'x', 'customer_service', 'active') returning id into v_cs;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'chk.cpom.acc@local.test', 'x', 'accountant', 'active') returning id into v_acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'chk.cpom.tm@local.test', 'x', 'technician', 'active') returning id into v_tmu;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'chk.cpom.tech@local.test', 'x', 'technician', 'active') returning id into v_techu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', v_tmu, 'manager', '0500000000', 'E2E') returning id into v_tm;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech', v_techu, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech;
  -- P = 150.00 per installed unit, B = 40.00 per bracket, D = 150.00 per extra duct run (an installation item is
  -- refused outside the office quote since 20270102103000).
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, kind, ac_type, created_by_user_id, updated_by_user_id)
    values ('chk_cpom_install_split', 'تركيب سبليت', 'Split installation', 'وحدة', 'unit', 150.00, 'integer', 10, 'installation', 'split', v_acc, v_acc)
    returning id into v_split;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('chk_cpom_bracket', 'قاعدة', 'Bracket', 'عدد', 'pcs', 40.00, 'integer', 5, v_acc, v_acc) returning id into v_bracket;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('chk_cpom_duct', 'مجرى', 'Duct run', 'عدد', 'pcs', 150.00, 'integer', 5, v_acc, v_acc) returning id into v_duct;
  insert into fx values ('cs', v_cs), ('acc', v_acc), ('tmu', v_tmu), ('techu', v_techu), ('tm', v_tm), ('tech', v_tech),
    ('split', v_split), ('bracket', v_bracket), ('duct', v_duct);
  -- The fixture has no installation pay rule: a general one, 90.00 per unit, manual approval.
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'basis', 'per_unit',
    'amount', '90.00', 'effectiveFrom', '2026-12-01', 'sourceReference', '[CHECK] cpo pay'), gen_random_uuid(), pg_temp.fp('rule'), v_acc);
end;
$$;

-- Quote 2 x P + 1 x B, cash on arrival: payable = B net, custody = the full gross; completion accrues pay for 2 units
-- once, no claim; one installation unit refunded: payable unchanged, pay quantity 1.
do $$
declare vat numeric; rid bigint; oid_ bigint; r public.aw_requests%rowtype; p public.contractor_payables%rowtype;
  a public.installation_accruals%rowtype; res jsonb; b record; n_events integer; gross_cut numeric; f public.finance_refunds%rowtype;
begin
  select vat_rate into vat from public.additional_work_catalog_state where id;
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o1');
  select * into r from public.aw_requests where id = rid;
  oid_ := r.service_order_id;
  insert into fx values ('o1', oid_), ('o1r', rid);
  if r.net_total <> 340.00 or r.gross_total <> 340.00 + round(300.00 * vat, 2) + round(40.00 * vat, 2) then raise exception 'o1 totals %', to_jsonb(r); end if;
  select * into b from public.aw_contractor_payable_basis(rid);
  if b.net <> 40.00 or b.vat <> round(40.00 * vat, 2) or b.gross <> 40.00 + round(40.00 * vat, 2) then raise exception 'o1 basis %', to_jsonb(b); end if;

  perform pg_temp.collect_cash(rid, 'o1');
  p := pg_temp.payable(rid);
  if p.amount <> 40.00 or p.original_amount <> 40.00 or p.basis_vat <> round(40.00 * vat, 2) or p.basis_gross <> 40.00 + round(40.00 * vat, 2)
     or p.status <> 'awaiting_funds' or p.contractor_technician_id <> pg_temp.fx('tm') then
    raise exception 'o1 payable %', to_jsonb(p);
  end if;
  if public.aw_custody_balance(rid) <> r.gross_total then raise exception 'o1 custody %', public.aw_custody_balance(rid); end if;

  -- Not completed yet: nothing accrues.
  perform public.inst_capture_accruals();
  if exists (select 1 from public.installation_accruals where service_order_id = oid_) then raise exception 'o1 accrued before completion'; end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  -- Completed before the execution review: the pay waits for it.
  if a.id is null or a.quantity <> 2 or a.status <> 'blocked' or a.block_reason <> 'AWAITING_EXECUTION_REVIEW' or a.amount is not null
     or a.price_rule_id is not null or a.source_key <> 'customer_paid' or a.work_type <> 'Installation' or a.contractor_technician_id <> pg_temp.fx('tm')
     or a.technician_id <> pg_temp.fx('tech') then
    raise exception 'o1 pay accrual %', to_jsonb(a);
  end if;
  if (pg_temp.accrual(oid_, 'claim')).id is not null or (select count(*) from public.installation_accruals where service_order_id = oid_) <> 1 then
    raise exception 'o1 has a claim accrual';
  end if;

  -- A second sweep adds nothing.
  select count(*) into n_events from public.installation_accrual_events e join public.installation_accruals x on x.id = e.accrual_id
    where x.service_order_id = oid_;
  res := public.inst_capture_accruals();
  if (res->>'created')::int <> 0 or (select count(*) from public.installation_accruals where service_order_id = oid_) <> 1
     or (select count(*) from public.installation_accrual_events e join public.installation_accruals x on x.id = e.accrual_id
          where x.service_order_id = oid_) <> n_events
     or (pg_temp.accrual(oid_, 'pay')).version <> a.version then
    raise exception 'o1 second sweep % %', res, to_jsonb(pg_temp.accrual(oid_, 'pay'));
  end if;

  -- One of the two installation units is not executed: the customer gets it back, the payable does not move,
  -- and the pay accrual drops to 1 unit.
  res := pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('split')::text, '1'), 'o1');
  gross_cut := (300.00 + round(300.00 * vat, 2)) - (150.00 + round(150.00 * vat, 2));
  select * into f from public.finance_refunds where request_id = rid;
  if f.amount <> gross_cut or f.net_amount <> 150.00 or f.payer <> 'contractor' or res->>'status' <> 'execution_approved' then
    raise exception 'o1 refund % %', to_jsonb(f), res;
  end if;
  p := pg_temp.payable(rid);
  if p.amount <> 40.00 or p.status <> 'awaiting_funds'
     or exists (select 1 from public.contractor_payable_adjustments where payable_id = p.id) then
    raise exception 'o1 payable after installation refund %', to_jsonb(p);
  end if;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.quantity <> 1 or a.amount <> 90.00 or a.status <> 'suggested' then raise exception 'o1 pay after refund %', to_jsonb(a); end if;
  raise notice 'cpo cash, installation refund and pay accrual: ok';
end;
$$;

-- Direct transfer with 1 x P + 1 x B: the payable is B net (ready). An increase on the quote is an extra:
-- its payable is its full net. The bracket is refunded: the payable drops by B.
do $$
declare vat numeric; rid bigint; oid_ bigint; p public.contractor_payables%rowtype; inc jsonb; child bigint; f public.finance_refunds%rowtype;
begin
  select vat_rate into vat from public.additional_work_catalog_state where id;
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o2');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  insert into fx values ('o2', oid_);
  perform pg_temp.collect_transfer(rid, 'o2');
  p := pg_temp.payable(rid);
  if p.amount <> 40.00 or p.original_amount <> 40.00 or p.status <> 'ready' or p.ready_at is null then raise exception 'o2 payable %', to_jsonb(p); end if;

  inc := public.aw_submit_request(oid_, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('duct'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), rid, gen_random_uuid(), pg_temp.fp('o2-increase'), pg_temp.fx('techu'));
  child := (inc->>'id')::bigint;
  perform pg_temp.collect_cash(child, 'o2-child');
  p := pg_temp.payable(child);
  if p.amount <> 190.00 or p.original_amount <> 190.00 or p.basis_vat <> round(150.00 * vat, 2) + round(40.00 * vat, 2) then
    raise exception 'o2 increase payable %', to_jsonb(p);
  end if;

  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('bracket')::text, '0'), 'o2');
  select * into f from public.finance_refunds where request_id = rid;
  if f.amount <> 40.00 + round(40.00 * vat, 2) or f.net_amount <> 40.00 or f.payer <> 'company' then raise exception 'o2 refund %', to_jsonb(f); end if;
  p := pg_temp.payable(rid);
  if p.amount <> 0.00 or p.status <> 'canceled'
     or (select sum(amount) from public.contractor_payable_adjustments where payable_id = p.id) <> 40.00 then
    raise exception 'o2 payable after bracket refund %', to_jsonb(p);
  end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).quantity <> 1 or (pg_temp.accrual(oid_, 'claim')).id is not null then
    raise exception 'o2 accruals %', to_jsonb(pg_temp.accrual(oid_, 'pay'));
  end if;
  raise notice 'cpo direct transfer, increase and extras refund: ok';
end;
$$;

-- Known edge (Task 2 review): the quote request ends canceled_refunded after the order was completed. The order is not
-- reopened and cpo_payment_cleared turns false. The existing reversal rule reverses an accrual only when its order no
-- longer qualifies; a completed order still qualifies, so nothing is reversed. The pay accrual could not be approved
-- yet (AWAITING_EXECUTION_REVIEW: a cancel is only possible before execution is reported). It is re-evaluated: without a current quote request its quantity is null, so it is blocked QUANTITY_INVALID
-- for the accountant. The payable drops by the extras share only (all of it); the customer gets the full gross back.
do $$
declare rid bigint; oid_ bigint; a public.installation_accruals%rowtype; p public.contractor_payables%rowtype;
  f public.finance_refunds%rowtype; gross numeric; res jsonb;
begin
  -- Completed before the review: cannot be approved, then fully refunded.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o3');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  insert into fx values ('o3', oid_);
  gross := (select gross_total from public.aw_requests where id = rid);
  perform pg_temp.collect_transfer(rid, 'o3');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  res := public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', a.id, 'version', a.version)), pg_temp.fx('acc'));
  if (res->>'approved')::int <> 0 or res->'skipped'->0->>'reason' <> 'INST_ACCRUAL_NOT_PRICEABLE' then raise exception 'o3 approve %', res; end if;
  perform pg_temp.cancel_refunded(rid, 'o3');
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then raise exception 'o3 request not canceled_refunded'; end if;
  select * into f from public.finance_refunds where request_id = rid;
  if f.amount <> gross or f.status <> 'executed' then raise exception 'o3 refund %', to_jsonb(f); end if;
  p := pg_temp.payable(rid);
  if p.amount <> 0.00 or p.status <> 'canceled'
     or (select sum(amount) from public.contractor_payable_adjustments where payable_id = p.id) <> 40.00 then
    raise exception 'o3 payable %', to_jsonb(p);
  end if;
  if (select status from public.service_orders where id = oid_) <> 'completed' or public.cpo_payment_cleared(oid_) then
    raise exception 'o3 order reopened or still cleared';
  end if;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'blocked' or a.block_reason <> 'QUANTITY_INVALID' or a.quantity is not null then raise exception 'o3 accrual %', to_jsonb(a); end if;

  -- Still open at the cancel; installation only, so its payable is zero from the start.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2')), 'o4');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_transfer(rid, 'o4');
  p := pg_temp.payable(rid);
  if p.amount <> 0.00 or p.original_amount <> 0.00 or p.status <> 'canceled' then raise exception 'o4 payable %', to_jsonb(p); end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).quantity <> 2 then raise exception 'o4 pay %', to_jsonb(pg_temp.accrual(oid_, 'pay')); end if;
  perform pg_temp.cancel_refunded(rid, 'o4');
  if exists (select 1 from public.contractor_payable_adjustments where payable_id = p.id) then raise exception 'o4 adjusted a zero payable'; end if;
  if (select status from public.service_orders where id = oid_) <> 'completed' then raise exception 'o4 order reopened'; end if;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'blocked' or a.block_reason <> 'QUANTITY_INVALID' or a.quantity is not null then raise exception 'o4 open accrual %', to_jsonb(a); end if;
  raise notice 'cpo canceled_refunded after completion: ok';
end;
$$;

-- An extras-only paid order never accrues; a completed paid order already accrued does not take a sweep slot
-- from a later order (it is not reselected for its missing claim).
do $$
declare rid bigint; oid_ bigint; normal bigint;
begin
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o5');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'o5');
  if (pg_temp.payable(rid)).amount <> 40.00 then raise exception 'o5 payable %', to_jsonb(pg_temp.payable(rid)); end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if exists (select 1 from public.installation_accruals where service_order_id = oid_) then raise exception 'extras-only order accrued'; end if;

  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type, ac_count, work_type,
    order_source_code, completed_at)
    values ('[CHECK] normal installation', '0500000004', 'addr', 'Riyadh', 'completed', pg_temp.fx('tech'), 'split', 1, 'Installation',
      null, now()) returning id into normal;
  perform public.inst_capture_accruals(1);
  if (pg_temp.accrual(normal, 'pay')).id is null or (pg_temp.accrual(normal, 'claim')).id is null then
    raise exception 'a paid order took the only sweep slot';
  end if;
  raise notice 'cpo extras only and sweep selection: ok';
end;
$$;

-- The pay accrual waits for the execution review, then the rule prices and approves it with the final quantity.
-- A second team whose contractor has an auto-approving rule (100.00 per unit).
do $$
declare u1 bigint; u2 bigint; tm2 bigint; t2 bigint; rid bigint; oid_ bigint; a public.installation_accruals%rowtype; res jsonb;
  normal bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm2', 'chk.cpom.tm2@local.test', 'x', 'technician', 'active') returning id into u1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech2', 'chk.cpom.tech2@local.test', 'x', 'technician', 'active') returning id into u2;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm2', u1, 'manager', '0500000000', 'E2E') returning id into tm2;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech2', u2, 'member', tm2, '0500000000', 'E2E') returning id into t2;
  insert into fx values ('tm2', tm2), ('tech2', t2);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'contractorTechnicianId', tm2,
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', '[CHECK] cpo pay auto', 'autoApprove', true),
    gen_random_uuid(), pg_temp.fp('rule-auto'), pg_temp.fx('acc'));

  -- Completed before the review, then one of two units is refunded at the review.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o8', 'tech2');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'o8');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'blocked' or a.block_reason <> 'AWAITING_EXECUTION_REVIEW' or a.contractor_technician_id <> tm2 then
    raise exception 'o8 before review %', to_jsonb(a);
  end if;
  -- No approval by hand while it waits.
  res := public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', a.id, 'version', a.version)), pg_temp.fx('acc'));
  if (res->>'approved')::int <> 0 then raise exception 'o8 approved while waiting %', res; end if;
  begin
    perform public.inst_set_manual_price(a.id, a.version, 'per_unit', '100.00', 'سعر يدوي', pg_temp.fx('acc'));
    raise exception 'manual price while waiting';
  exception when others then if sqlerrm <> 'INST_ACCRUAL_NOT_PRICEABLE' then raise; end if; end;
  -- Reported but not yet reviewed: still waiting.
  select * into a from public.installation_accruals where id = a.id;
  perform public.aw_report_execution(rid, (select version from public.aw_requests where id = rid),
    (select jsonb_agg(jsonb_build_object('lineId', l.id, 'executedQuantity', case when l.line_no = 1 then '1' else l.ordered_quantity::text end,
       'shortfallReason', 'وحدة لم تركب')) from public.aw_request_lines l where l.request_id = rid),
    gen_random_uuid(), pg_temp.fp('o8-report'), u2);
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).block_reason <> 'AWAITING_EXECUTION_REVIEW' then raise exception 'o8 priced after report only'; end if;
  perform public.aw_review_execution(rid, (select version from public.aw_requests where id = rid), 'approve', pg_temp.today(), null, '',
    gen_random_uuid(), pg_temp.fp('o8-review'), pg_temp.fx('acc'));
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'approved' or a.quantity <> 1 or a.amount <> 100.00 or a.approved_by_user_id is not null or a.block_reason is not null then
    raise exception 'o8 after review %', to_jsonb(a);
  end if;

  -- Reviewed without a shortfall: approved at the full quantity.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2')), 'o9', 'tech2');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'o9');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).block_reason <> 'AWAITING_EXECUTION_REVIEW' then raise exception 'o9 before review'; end if;
  perform pg_temp.execute(rid, '{}', 'o9');
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'approved' or a.quantity <> 2 or a.amount <> 200.00 then raise exception 'o9 after review %', to_jsonb(a); end if;

  -- A normal order of the same team is priced and auto-approved at capture, as before.
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type, ac_count, work_type, completed_at)
    values ('[CHECK] normal auto', '0500000006', 'addr', 'Riyadh', 'completed', t2, 'split', 3, 'Installation', now()) returning id into normal;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(normal, 'pay');
  if a.status <> 'approved' or a.quantity <> 3 or a.amount <> 300.00 or (pg_temp.accrual(normal, 'claim')).block_reason <> 'ENTITY_UNMAPPED' then
    raise exception 'normal auto %', to_jsonb(a);
  end if;
  raise notice 'cpo pay waits for the execution review: ok';
end;
$$;

-- A per-order pay rule prices a paid order's pay accrual only while it still has installation units: all units cut at
-- the review (quantity 0) or the quote request canceled_refunded after completion (quantity null) keeps it blocked
-- QUANTITY_INVALID whatever the basis, and never approved. With units left it is priced once at the per-order amount.
do $$
declare u1 bigint; u2 bigint; tm3 bigint; t3 bigint; rid bigint; oid_ bigint; a public.installation_accruals%rowtype;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm3', 'chk.cpom.tm3@local.test', 'x', 'technician', 'active') returning id into u1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech3', 'chk.cpom.tech3@local.test', 'x', 'technician', 'active') returning id into u2;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm3', u1, 'manager', '0500000000', 'E2E') returning id into tm3;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech3', u2, 'member', tm3, '0500000000', 'E2E') returning id into t3;
  insert into fx values ('tm3', tm3), ('tech3', t3);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'contractorTechnicianId', tm3,
    'basis', 'per_order', 'amount', '250.00', 'effectiveFrom', '2026-12-01', 'sourceReference', '[CHECK] cpo pay per order', 'autoApprove', true),
    gen_random_uuid(), pg_temp.fp('rule-per-order'), pg_temp.fx('acc'));

  -- Every installation unit cut at the review (the bracket stays): quantity 0.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'p1', 'tech3');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'p1');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).block_reason <> 'AWAITING_EXECUTION_REVIEW' then raise exception 'p1 before review %', to_jsonb(pg_temp.accrual(oid_, 'pay')); end if;
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('split')::text, '0'), 'p1');
  if public.cpo_installation_quantity(oid_) <> 0 then raise exception 'p1 quantity %', public.cpo_installation_quantity(oid_); end if;
  perform public.inst_capture_accruals();
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'blocked' or a.block_reason is distinct from 'QUANTITY_INVALID' or a.quantity <> 0 or a.amount is not null
     or a.price_rule_id is not null or a.basis is not null or a.unit_amount is not null or a.pricing_source is not null then
    raise exception 'p1 all units cut %', to_jsonb(a);
  end if;
  if exists (select 1 from public.installation_accrual_events where accrual_id = a.id and to_status = 'approved') then
    raise exception 'p1 approved';
  end if;
  -- No units left: the accountant cannot price it by hand either (per order or per unit).
  begin
    perform public.inst_set_manual_price(a.id, a.version, 'per_order', '250.00', 'سعر يدوي', pg_temp.fx('acc'));
    raise exception 'p1 manual price allowed';
  exception when others then if sqlerrm <> 'INST_ACCRUAL_NOT_PRICEABLE' then raise; end if; end;

  -- The quote request canceled_refunded after completion: no current quote request, quantity null.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'p2', 'tech3');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_transfer(rid, 'p2');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  perform pg_temp.cancel_refunded(rid, 'p2');
  perform public.inst_capture_accruals();
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'blocked' or a.block_reason is distinct from 'QUANTITY_INVALID' or a.quantity is not null or a.amount is not null
     or a.price_rule_id is not null then
    raise exception 'p2 canceled_refunded %', to_jsonb(a);
  end if;
  if exists (select 1 from public.installation_accrual_events where accrual_id = a.id and to_status = 'approved') then
    raise exception 'p2 approved';
  end if;
  begin
    perform public.inst_set_manual_price(a.id, a.version, 'per_order', '250.00', 'سعر يدوي', pg_temp.fx('acc'));
    raise exception 'p2 manual price allowed';
  exception when others then if sqlerrm <> 'INST_ACCRUAL_NOT_PRICEABLE' then raise; end if; end;

  -- Units left after the review: priced once at the per-order amount, not per unit.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2')), 'p3', 'tech3');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'p3');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  perform pg_temp.execute(rid, '{}', 'p3');
  perform public.inst_capture_accruals();
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  if a.status <> 'approved' or a.quantity <> 2 or a.basis <> 'per_order' or a.amount <> 250.00 or a.approved_by_user_id is not null then
    raise exception 'p3 per order %', to_jsonb(a);
  end if;
  if (select count(*) from public.installation_accrual_events where accrual_id = a.id and kind = 'auto_approved') <> 1
     or (select count(*) from public.installation_accruals where service_order_id = oid_) <> 1 then
    raise exception 'p3 approved more than once';
  end if;
  raise notice 'cpo per-order pay rule needs installation units: ok';
end;
$$;

-- An ordinary cancel of a paid order is refused while its paid quote request is live (no refund would start and the
-- delivered units would be freed for a second paid order); once the accountant canceled the request and the refund
-- was executed, the order can be canceled.
do $$
declare rid bigint; oid_ bigint; r public.aw_requests%rowtype; f public.finance_refunds%rowtype; txn bigint; caught text;
begin
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1')), 'c1');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_transfer(rid, 'c1');
  begin
    update public.service_orders set status = 'canceled' where id = oid_;
    caught := 'no error';
  exception when others then caught := sqlerrm; end;
  if caught <> 'CPO_ALREADY_SUBMITTED' then raise exception 'c1 paid cancel: %', caught; end if;
  select * into r from public.aw_requests where id = rid;
  perform public.aw_cancel_request(r.id, r.version, 'العميل ألغى بعد الدفع', gen_random_uuid(), pg_temp.fp('c1-cancel'), pg_temp.fx('acc'));
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then
    begin
      update public.service_orders set status = 'canceled' where id = oid_;
      caught := 'no error';
    exception when others then caught := sqlerrm; end;
    if caught <> 'CPO_ALREADY_SUBMITTED' then raise exception 'c1 cancel before refund executed: %', caught; end if;
  end if;
  select * into f from public.finance_refunds where request_id = rid;
  txn := (public.fin_record_bank_transaction('out', pg_temp.today(), pg_temp.money(f.amount), 'CPO-RF-c1', 'customer',
    'customer_refund', null, null, null, gen_random_uuid(), pg_temp.fp('c1-rtxn'), pg_temp.fx('acc'))->>'id')::bigint;
  perform public.fin_execute_company_refund(f.id, f.version, txn, gen_random_uuid(), pg_temp.fp('c1-refund'), pg_temp.fx('acc'));
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then raise exception 'c1 not refunded'; end if;
  update public.service_orders set status = 'canceled' where id = oid_;
  if (select status from public.service_orders where id = oid_) <> 'canceled' then raise exception 'c1 order not canceled'; end if;
  raise notice 'cpo ordinary cancel refused while paid: ok';
end;
$$;

-- Settlement readiness: a paid order is 'collected' once its quote request has a verified receipt. Cash not yet
-- remitted is not ready; after the remittance match the approved pay flows through inst_pay_status / inst_settlement_plan.
-- A transfer-verified order is ready; a fully refunded one is not.
do $$
declare rid bigint; oid_ bigint; a public.installation_accruals%rowtype; txn bigint; tm bigint := pg_temp.fx('tm');
begin
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o6');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'o6');
  perform pg_temp.execute(rid, '{}', 'o6');
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  a := pg_temp.accrual(oid_, 'pay');
  perform public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', a.id, 'version', a.version)), pg_temp.fx('acc'));
  if public.inst_order_collection_status(oid_) <> 'not_billed' or public.inst_pay_status(a.id) <> 'awaiting_collection'
     or exists (select 1 from public.inst_pay_ready(tm, pg_temp.today()) x where x.accrual_id = a.id)
     or exists (select 1 from public.inst_settlement_plan(tm, pg_temp.today()) x where x.accrual_id = a.id) then
    raise exception 'o6 ready before remittance: % %', public.inst_order_collection_status(oid_), public.inst_pay_status(a.id);
  end if;
  txn := (public.fin_record_bank_transaction('in', pg_temp.today(), pg_temp.money(public.aw_custody_balance(rid)), 'CPO-RMT-o6', 'tm',
    'contractor_remittance', null, tm, null, gen_random_uuid(), pg_temp.fp('o6-rtxn'), pg_temp.fx('acc'))->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('o6-match'), pg_temp.fx('acc'));
  if public.inst_order_collection_status(oid_) <> 'collected' or public.inst_pay_status(a.id) <> 'ready'
     or not exists (select 1 from public.inst_pay_ready(tm, pg_temp.today()) x where x.accrual_id = a.id and not x.released and x.amount = 90.00)
     or not exists (select 1 from public.inst_settlement_plan(tm, pg_temp.today()) x where x.accrual_id = a.id and x.row_kind = 'line') then
    raise exception 'o6 not ready after remittance: % %', public.inst_order_collection_status(oid_), public.inst_pay_status(a.id);
  end if;

  -- o2 was paid by a verified direct transfer.
  oid_ := pg_temp.fx('o2');
  a := pg_temp.accrual(oid_, 'pay');
  perform public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', a.id, 'version', a.version)), pg_temp.fx('acc'));
  if public.inst_order_collection_status(oid_) <> 'collected' or public.inst_pay_status(a.id) <> 'ready' then
    raise exception 'o2 transfer not ready: % %', public.inst_order_collection_status(oid_), public.inst_pay_status(a.id);
  end if;
  -- o3: fully refunded.
  oid_ := pg_temp.fx('o3');
  a := pg_temp.accrual(oid_, 'pay');
  if public.inst_order_collection_status(oid_) <> 'not_billed' or public.inst_pay_status(a.id) <> 'blocked' then
    raise exception 'o3 refunded order settle-able: % %', public.inst_order_collection_status(oid_), public.inst_pay_status(a.id);
  end if;
  -- Regression: an order without a claim line keeps 'not_billed' (the claim path is covered by installation_settlements.sql).
  if public.inst_order_collection_status((select max(id) from public.service_orders where customer_name = '[CHECK] normal installation')) <> 'not_billed' then
    raise exception 'normal order collection status';
  end if;
  raise notice 'cpo settlement readiness: ok';
end;
$$;

-- The payable follows the quote snapshot, not a later catalog kind change.
do $$
declare rid bigint; oid_ bigint;
begin
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'o7');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  update public.additional_work_catalog_items set kind = 'extra', ac_type = null where id = pg_temp.fx('split');
  update public.additional_work_catalog_items set kind = 'installation', ac_type = 'split' where id = pg_temp.fx('bracket');
  perform pg_temp.collect_cash(rid, 'o7');
  if (pg_temp.payable(rid)).amount <> 40.00 then raise exception 'o7 payable moved with the catalog %', to_jsonb(pg_temp.payable(rid)); end if;
  if public.cpo_installation_quantity(oid_) <> 2 then raise exception 'o7 quantity %', public.cpo_installation_quantity(oid_); end if;
  -- A cut of one installation unit still leaves the payable alone; the bracket cut still reduces it.
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('split')::text, '1', pg_temp.fx('bracket')::text, '0'), 'o7');
  if (pg_temp.payable(rid)).amount <> 0.00 or (select sum(amount) from public.contractor_payable_adjustments
      where payable_id = (pg_temp.payable(rid)).id) <> 40.00 or public.cpo_installation_quantity(oid_) <> 1 then
    raise exception 'o7 after cuts %', to_jsonb(pg_temp.payable(rid));
  end if;
  update public.additional_work_catalog_items set kind = 'installation', ac_type = 'split' where id = pg_temp.fx('split');
  update public.additional_work_catalog_items set kind = 'extra', ac_type = null where id = pg_temp.fx('bracket');
  raise notice 'cpo quote snapshot kind: ok';
end;
$$;

-- Regression: a normal request still gets a payable of its full net.
do $$
declare vat numeric; normal bigint; res jsonb; rid bigint; p public.contractor_payables%rowtype; b record;
begin
  select vat_rate into vat from public.additional_work_catalog_state where id;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id)
    values ('[CHECK] normal', '0500000005', 'addr', 'Riyadh', 'assigned', pg_temp.fx('tech')) returning id into normal;
  res := public.aw_submit_request(normal, 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('duct'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '2')), null, gen_random_uuid(), pg_temp.fp('n-submit'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  select * into b from public.aw_contractor_payable_basis(rid);
  if not exists (select 1 from public.aw_requests r where r.id = rid and (r.net_total, r.vat_total, r.gross_total) = (b.net, b.vat, b.gross)) then
    raise exception 'normal basis %', to_jsonb(b);
  end if;
  perform pg_temp.collect_cash(rid, 'n');
  p := pg_temp.payable(rid);
  if p.amount <> 230.00 or p.original_amount <> 230.00 or p.basis_vat <> round(150.00 * vat, 2) + round(80.00 * vat, 2) then
    raise exception 'normal payable %', to_jsonb(p);
  end if;
  -- A shortfall on a normal request still reduces the payable by the whole net cut.
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('duct')::text, '0'), 'n');
  if (pg_temp.payable(rid)).amount <> 80.00 then raise exception 'normal payable after refund %', to_jsonb(pg_temp.payable(rid)); end if;
  raise notice 'normal request payable: ok';
end;
$$;

-- Access.
do $$
declare f text;
begin
  foreach f in array array['public.aw_contractor_payable_basis(bigint)', 'public.cpo_installation_quantity(bigint)',
    'public.fin_record_contractor_collection(bigint,integer,text,timestamp with time zone,uuid,text,bigint,text)',
    'public.fin_verify_direct_transfer(bigint,integer,bigint,timestamp with time zone,uuid,text,bigint,text)',
    'public.fin_apply_reduction(bigint,numeric,numeric,text,text,jsonb,text,bigint)', 'public.inst_capture_accruals(integer)',
    'public.cpo_request_line_kind(bigint,integer)', 'public.inst_order_collection_status(bigint)',
    'public.cpo_pay_awaiting_review(bigint)', 'public.inst_set_manual_price(bigint,integer,text,text,text,bigint)'
  ] loop
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then
      raise exception 'browser roles may execute %', f;
    end if;
    if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception 'service_role cannot execute %', f; end if;
    if (select prosecdef or not ('search_path=""' = any(coalesce(proconfig, '{}'))) from pg_proc where oid = f::regprocedure) then
      raise exception '% must be security invoker with an empty search_path', f;
    end if;
  end loop;
  raise notice 'cpo money access: ok';
end;
$$;

-- Reductions after the contractor was already paid out (payable 'paid'): the contractor owes back only the extras
-- net through contractor_receivables; an installation unit cut adds nothing (its pay goes through the accrual).
create function pg_temp.pay_out(p_request bigint, p_key text) returns void language plpgsql as $f$
declare p public.contractor_payables%rowtype; b jsonb; txn bigint;
begin
  select * into p from public.contractor_payables where request_id = p_request;
  b := public.fin_create_payout_batch(p.contractor_technician_id, array[p.id], '[]', gen_random_uuid(), pg_temp.fp(p_key || '-batch'), pg_temp.fx('acc'));
  txn := (public.fin_record_bank_transaction('out', pg_temp.today(), b->>'transferAmount', 'CPO-PO-' || p_key, 'contractor',
    'contractor_payout', null, p.contractor_technician_id, null, gen_random_uuid(), pg_temp.fp(p_key || '-potxn'), pg_temp.fx('acc'))->>'id')::bigint;
  perform public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, txn, gen_random_uuid(), pg_temp.fp(p_key || '-confirm'), pg_temp.fx('acc2'));
end;
$f$;

do $$
declare u bigint; rid bigint; p public.contractor_payables%rowtype; owed numeric; n integer;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'chk.cpom.acc2@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into fx values ('acc2', u);

  -- q1: 2 x P + 1 x B by transfer, paid out (40.00), then the review cuts 1 installation unit and the bracket.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'q1');
  perform pg_temp.collect_transfer(rid, 'q1');
  perform pg_temp.pay_out(rid, 'q1');
  p := pg_temp.payable(rid);
  if p.status <> 'paid' or p.amount <> 40.00 then raise exception 'q1 paid out %', to_jsonb(p); end if;
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('split')::text, '1', pg_temp.fx('bracket')::text, '0'), 'q1');
  select coalesce(sum(amount), 0), count(*) into owed, n from public.contractor_receivables where request_id = rid;
  if owed <> 40.00 or n <> 1 then raise exception 'q1 receivable % (%)', owed, n; end if;
  if (pg_temp.payable(rid)).amount <> 40.00 or (pg_temp.payable(rid)).status <> 'paid' then raise exception 'q1 payable changed'; end if;

  -- q2: only an installation unit cut after the payout: nothing owed back.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '2'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'q2');
  perform pg_temp.collect_transfer(rid, 'q2');
  perform pg_temp.pay_out(rid, 'q2');
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('split')::text, '1'), 'q2');
  if exists (select 1 from public.contractor_receivables where request_id = rid) then raise exception 'q2 receivable for an installation cut'; end if;

  -- q3: full cancel after the payout: the contractor owes back the whole extras payable, once.
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '2')), 'q3');
  perform pg_temp.collect_transfer(rid, 'q3');
  perform pg_temp.pay_out(rid, 'q3');
  if (pg_temp.payable(rid)).amount <> 80.00 then raise exception 'q3 payable %', to_jsonb(pg_temp.payable(rid)); end if;
  perform public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'العميل ألغى بعد الدفع',
    gen_random_uuid(), pg_temp.fp('q3-cancel'), pg_temp.fx('acc'));
  select coalesce(sum(amount), 0), count(*) into owed, n from public.contractor_receivables where request_id = rid;
  if owed <> 80.00 or n <> 1 then raise exception 'q3 receivable % (%)', owed, n; end if;
  raise notice 'cpo money reductions after payout: ok';
end;
$$;

-- The same path as the Worker's role (the other blocks run as a superuser, which masks missing privileges).
grant select on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.technicians, public.service_orders, public.service_order_archives to service_role;
set local role service_role;
do $$
declare rid bigint; oid_ bigint;
begin
  if current_user <> 'service_role' then raise exception 'must run as service_role, not %', current_user; end if;
  rid := pg_temp.submit(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('split'), 'quantity', '1'),
    jsonb_build_object('catalogItemId', pg_temp.fx('bracket'), 'quantity', '1')), 'sr');
  oid_ := (select service_order_id from public.aw_requests where id = rid);
  perform pg_temp.collect_cash(rid, 'sr');
  if (pg_temp.payable(rid)).amount <> 40.00 then raise exception 'service_role payable %', to_jsonb(pg_temp.payable(rid)); end if;
  update public.service_orders set status = 'completed', completed_at = now() where id = oid_;
  perform public.inst_capture_accruals();
  if (pg_temp.accrual(oid_, 'pay')).quantity <> 1 or (pg_temp.accrual(oid_, 'claim')).id is not null then raise exception 'service_role accrual'; end if;
  perform pg_temp.execute(rid, jsonb_build_object(pg_temp.fx('bracket')::text, '0'), 'sr');
  if (pg_temp.payable(rid)).status <> 'canceled' then raise exception 'service_role reduction'; end if;
  raise notice 'cpo money as service_role: ok';
end;
$$;
reset role;
rollback;
