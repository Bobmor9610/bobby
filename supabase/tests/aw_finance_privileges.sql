-- supabase/tests/aw_finance_privileges.sql
-- Accounting phase 1 run as the Worker's role. Every accounting function is SECURITY INVOKER, so on Supabase it runs as
-- service_role; the other check files run as a superuser, which masks missing privileges (Staging gate run
-- 48857248485 failed with 42501 on finance_bank_transactions). Fixtures are written as the superuser; every command,
-- read and assertion after "set local role service_role" runs as service_role.
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_privileges.sql
-- Sections: (1) static privilege facts for service_role, (2) representative commands and reads as service_role,
-- (3) append-only guarantees still hold for service_role.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
create temp table pool (n integer primary key, id bigint not null, used boolean not null default false) on commit drop;
do $$
declare v_acc bigint; v_acc2 bigint; v_adm bigint; v_own bigint; v_tmu bigint; v_techu bigint; v_tm bigint; v_tech bigint; v_pipe bigint;
  so bigint; n int;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] acc', 'priv.acc@local.test', 'x', 'accountant', 'active') returning id into v_acc;
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] acc2', 'priv.acc2@local.test', 'x', 'accountant', 'active') returning id into v_acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] adm', 'priv.adm@local.test', 'x', 'admin', 'active') returning id into v_adm;
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] own', 'priv.own@local.test', 'x', 'admin', 'active') returning id into v_own;
  update public.system_authority_grants set revoked_at = now(), revocation_reason = 'local check isolation only' where revoked_at is null;
  insert into public.system_authority_grants (user_id, authority, grant_reason) values (v_own, 'system_owner', 'local privilege checks');
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] tm', 'priv.tm@local.test', 'x', 'technician', 'active') returning id into v_tmu;
  insert into public.users (name, email, password_hash, role, status) values ('[PRIV] tech', 'priv.tech@local.test', 'x', 'technician', 'active') returning id into v_techu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[PRIV] tm', v_tmu, 'manager', '0500000000', 'E2E') returning id into v_tm;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[PRIV] tech', v_techu, 'member', v_tm, '0500000000', 'E2E') returning id into v_tech;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('priv_pipe', 'أنبوب نحاس', 'Copper pipe', 'متر', 'm', 100.00, 'decimal', 50, v_acc, v_acc) returning id into v_pipe;
  -- Service orders are not an accounting table: the pool is written here, the commands only read and lock them.
  for n in 1..20 loop
    insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
      values ('[PRIV] customer', '0500000001', 'Riyadh street 3', 'Riyadh', 'scheduled', v_tech, 'split') returning id into so;
    insert into pool (n, id) values (n, so);
  end loop;
  insert into fx values ('acc', v_acc), ('acc2', v_acc2), ('adm', v_adm), ('own', v_own), ('tmu', v_tmu), ('techu', v_techu),
    ('tm', v_tm), ('tech', v_tech), ('pipe', v_pipe);
end;
$$;

create function pg_temp.fp(p text) returns text language sql as $f$ select encode(sha256(convert_to(p, 'UTF8')), 'hex'); $f$;
create function pg_temp.fx(p text) returns bigint language sql stable as $f$ select id from fx where name = p; $f$;
create function pg_temp.fx_order() returns bigint language sql as $f$
  update pool set used = true where n = (select min(n) from pool where not used) returning id;
$f$;
create function pg_temp.today() returns date language sql stable as $f$ select (now() at time zone 'Asia/Riyadh')::date; $f$;
-- Individual request collected in custody, remitted by bank and matched: its payable becomes ready.
create function pg_temp.paid_individual(p_qty text) returns bigint language plpgsql as $f$
declare res jsonb; rid bigint; txn bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object(
    'catalogItemId', pg_temp.fx('pipe'), 'quantity', p_qty)), null, gen_random_uuid(), pg_temp.fp('pi' || random()), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  perform public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(),
    pg_temp.fp('pi' || random()), pg_temp.fx('techu'));
  txn := (public.fin_record_bank_transaction('in', current_date, res->>'grossTotal', 'PRIV-RMT-' || rid, 'tm', 'contractor_remittance', null,
    pg_temp.fx('tm'), null, gen_random_uuid(), pg_temp.fp('pi' || random()), pg_temp.fx('acc'))->>'id')::bigint;
  perform public.fin_match_contractor_remittance(txn, rid, gen_random_uuid(), pg_temp.fp('pi' || random()), pg_temp.fx('acc'));
  return rid;
end;
$f$;
create function pg_temp.bank(p_direction text, p_amount text, p_ref text, p_purpose text, p_account bigint, p_contractor bigint)
returns bigint language sql as $f$
  select (public.fin_record_bank_transaction(p_direction, current_date, p_amount, p_ref, 'counterparty', p_purpose, p_account, p_contractor,
    null, gen_random_uuid(), pg_temp.fp(p_ref), pg_temp.fx('acc'))->>'id')::bigint;
$f$;
grant select, insert on fx to service_role;
grant select, update on pool to service_role;
-- Read-only note, before the test grant below: does this database give service_role SELECT on the identity tables?
-- No migration grants it; hosted Supabase is expected to (runbook pre-check). A missing grant is reported, not failed.
do $$
declare t text; missing text := '';
begin
  foreach t in array array['users', 'user_workspace_roles', 'technicians'] loop
    if not has_table_privilege('service_role', ('public.' || t)::regclass, 'SELECT') then missing := missing || ' ' || t; end if;
  end loop;
  if missing <> '' then
    raise notice 'privileges identity tables: WARNING service_role lacks SELECT on%; granted below for this rolled-back run only; check the target environment (runbook pre-check)', missing;
  else
    raise notice 'privileges identity tables: ok (service_role has SELECT)';
  end if;
end;
$$;
-- Hosted Supabase gives service_role SELECT on the identity tables (every accounting command reads them through
-- aw_require_actor before anything else, and Staging reached the finance_bank_transactions lock, so they are readable
-- there). Some local stacks lack that default; grant it here, inside the rolled-back transaction, so the run matches
-- hosted. Nothing accounting-related is granted by this file.
grant select on public.users, public.user_workspace_roles, public.technicians to service_role;

set local role service_role;

-- (1) Static facts, read from the catalog as service_role.
do $$
declare r record; missing text := ''; locked text[];
  expected_locked constant text[] := array['additional_work_catalog_items', 'additional_work_catalog_state', 'aw_external_invoices',
    'aw_request_lines', 'aw_requests', 'contractor_payables', 'contractor_payout_batches', 'contractor_receivables',
    'customer_account_branches', 'customer_accounts', 'finance_bank_transactions', 'finance_customer_receipts', 'finance_refunds',
    'finance_settings', 'service_orders'];
begin
  if current_user <> 'service_role' then raise exception 'privilege checks must run as service_role, not %', current_user; end if;
  -- Every table that an accounting function reads with FOR UPDATE / FOR NO KEY UPDATE / FOR SHARE / FOR KEY SHARE.
  -- PostgreSQL requires UPDATE on at least one column of each (has_any_column_privilege is also true for a table grant).
  -- The lookahead also catches tables in the same statement (e.g. a subquery), which only makes the check stricter.
  select array_agg(distinct m[1] order by m[1]) into locked
    from pg_proc p cross join lateral regexp_matches(lower(p.prosrc),
      'from\s+public\.([a-z_0-9]+)\M(?=[^;]*?\mfor\s+(?:no\s+key\s+update|update|key\s+share|share)\M)', 'g') m
   where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin)_';
  if not (locked @> expected_locked) then
    raise exception 'lock scan lost tables: expected %, found %', expected_locked, locked; end if;
  for r in select t from unnest(locked) t loop
    if to_regclass('public.' || r.t) is null then raise exception 'locked relation % not found', r.t; end if;
    if not has_any_column_privilege('service_role', ('public.' || r.t)::regclass, 'UPDATE') then
      missing := missing || ' lock:' || r.t; end if;
  end loop;
  -- Tables read, inserted into or updated by accounting functions (bodies of aw_*, fin_* and the guard triggers).
  for r in
    select distinct m[1] as rel, c.oid, c.relkind from pg_proc p
      cross join lateral regexp_matches(lower(p.prosrc), 'public\.([a-z_0-9]+)\M(?!\s*\()', 'g') m
      join pg_class c on c.relname = m[1] and c.relnamespace = 'public'::regnamespace
     where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin|guard_aw)_'
  loop
    if r.relkind = 'S' then
      if not has_sequence_privilege('service_role', r.oid, 'USAGE') then missing := missing || ' usage:' || r.rel; end if;
    elsif not has_table_privilege('service_role', r.oid, 'SELECT') then missing := missing || ' select:' || r.rel;
    end if;
  end loop;
  for r in
    select distinct m[1] as rel from pg_proc p
      cross join lateral regexp_matches(lower(p.prosrc), 'insert\s+into\s+public\.([a-z_0-9]+)', 'g') m
     where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin|guard_aw)_'
  loop
    if not has_table_privilege('service_role', ('public.' || r.rel)::regclass, 'INSERT') then missing := missing || ' insert:' || r.rel; end if;
  end loop;
  for r in
    select distinct m[1] as rel from pg_proc p
      cross join lateral regexp_matches(lower(p.prosrc), 'update\s+public\.([a-z_0-9]+)\s+set', 'g') m
     where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin|guard_aw)_'
  loop
    if not has_table_privilege('service_role', ('public.' || r.rel)::regclass, 'UPDATE') then missing := missing || ' update:' || r.rel; end if;
  end loop;
  -- LOCK TABLE checks table-level privilege only (a column grant does not count). ACCESS SHARE needs SELECT (or
  -- stronger), ROW EXCLUSIVE needs INSERT (or stronger), every other mode needs UPDATE, DELETE, TRUNCATE or MAINTAIN.
  for r in
    select p.proname, m[1] as rel, coalesce(nullif(btrim(m[2]), ''), 'access exclusive') as mode from pg_proc p
      cross join lateral regexp_matches(lower(p.prosrc),
        'lock\s+(?:table\s+)?(?:only\s+)?public\.([a-z_0-9]+)(?:\s+in\s+([a-z ]+?)\s+mode)?', 'g') m
     where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin|guard_aw)_'
  loop
    if not (has_table_privilege('service_role', ('public.' || r.rel)::regclass, 'UPDATE, DELETE, TRUNCATE, MAINTAIN')
        or (r.mode = 'row exclusive' and has_table_privilege('service_role', ('public.' || r.rel)::regclass, 'INSERT'))
        or (r.mode = 'access share' and has_table_privilege('service_role', ('public.' || r.rel)::regclass, 'SELECT, INSERT'))) then
      missing := missing || ' locktable:' || r.proname || '>' || r.rel || '(' || r.mode || ')';
    end if;
  end loop;
  -- Every callable accounting function (trigger functions are not executed through EXECUTE privilege).
  for r in select p.oid::regprocedure as sig from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.proname ~ '^(aw|fin)_' and p.prorettype <> 'trigger'::regtype loop
    if not has_function_privilege('service_role', r.sig, 'EXECUTE') then missing := missing || ' execute:' || r.sig; end if;
  end loop;
  if missing <> '' then raise exception 'service_role lacks privileges:%', missing; end if;
  raise notice 'privileges static: ok (% locked tables)', cardinality(locked);
end;
$$;

-- (2) Commands and reads as service_role. Any 42501 aborts the run.
-- Parties: settings (owner), customer account and branch create and update (row locks).
do $$
declare res jsonb; company bigint; branch bigint;
begin
  res := public.fin_save_settings((select version from public.finance_settings), '0.00', 30, gen_random_uuid(), pg_temp.fp('set'), pg_temp.fx('own'));
  res := public.fin_save_customer_account(null, null, jsonb_build_object('kind', 'company', 'legalName', '[PRIV] Company',
    'vatStatus', 'unknown', 'address', jsonb_build_object('city', 'Riyadh')), gen_random_uuid(), pg_temp.fp('co1'), pg_temp.fx('acc'));
  company := (res->>'id')::bigint;
  res := public.fin_save_customer_account(company, (res->>'version')::int, jsonb_build_object('legalName', '[PRIV] Company 2'),
    gen_random_uuid(), pg_temp.fp('co2'), pg_temp.fx('acc'));
  if res->>'legalName' is distinct from '[PRIV] Company 2' and (select legal_name from public.customer_accounts where id = company) <> '[PRIV] Company 2' then
    raise exception 'account update %', res; end if;
  res := public.fin_save_customer_branch(company, null, 'Branch Riyadh', '{"city":"Riyadh"}', 'active', gen_random_uuid(), pg_temp.fp('br1'), pg_temp.fx('acc'));
  branch := (res->>'id')::bigint;
  res := public.fin_save_customer_branch(company, branch, 'Branch Riyadh 2', '{"city":"Riyadh"}', 'active', gen_random_uuid(), pg_temp.fp('br2'), pg_temp.fx('acc'));
  insert into fx values ('company', company), ('branch', branch);
  raise notice 'privileges parties: ok';
end;
$$;

-- Company profile (owner): saved twice as service_role; versions advance under the advisory lock (no LOCK TABLE).
do $$
declare res jsonb; v1 int; payload jsonb := jsonb_build_object(
  'legalNameAr', 'شركة التركيب المحترف السريع', 'legalNameEn', 'Altarkib Almuharif Alsarie Company',
  'vatNumber', '313011062100003', 'crNumber', '7050108765', 'addressLine', 'حي الغدير، اللؤلؤ', 'city', 'سيهات/القطيف');
begin
  res := public.fin_save_supplier_profile(payload, gen_random_uuid(), pg_temp.fp('sp1'), pg_temp.fx('own'));
  v1 := (res->>'version')::int;
  res := public.fin_save_supplier_profile(payload || '{"postalCode":"32451"}', gen_random_uuid(), pg_temp.fp('sp2'), pg_temp.fx('own'));
  if (res->>'version')::int <> v1 + 1 then raise exception 'supplier profile versions % -> %', v1, res; end if;
  if (public.fin_read_supplier_profile()->>'version')::int <> v1 + 1 then raise exception 'supplier profile read %', public.fin_read_supplier_profile(); end if;
  raise notice 'privileges supplier profile: ok';
end;
$$;

-- Pricing: submit (locks the service order, shares the catalog), discount decision (locks lines), custom price confirmation.
do $$
declare res jsonb; rid bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '1', 'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), pg_temp.fp('d1'), pg_temp.fx('techu'));
  res := public.aw_decide_pricing((res->>'id')::bigint, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'discount', 'approve')), 'موافقة',
    gen_random_uuid(), pg_temp.fp('d2'), pg_temp.fx('acc'));
  if res->>'status' <> 'awaiting_payment' then raise exception 'discount decision %', res; end if;
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual',
    jsonb_build_array(jsonb_build_object('labelAr', 'فك مكيف قديم', 'unitAr', 'قطعة', 'quantity', '2')), null, gen_random_uuid(),
    pg_temp.fp('c1'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  res := public.aw_decide_pricing(rid, (res->>'version')::int,
    jsonb_build_array(jsonb_build_object('lineId', (res->'lines'->0->>'id')::bigint, 'customUnitPrice', '50.00')), '',
    gen_random_uuid(), pg_temp.fp('c2'), pg_temp.fx('acc'));
  res := public.aw_confirm_customer_price(rid, (res->>'version')::int, gen_random_uuid(), pg_temp.fp('c3'), pg_temp.fx('techu'));
  if res->>'status' <> 'awaiting_payment' then raise exception 'customer confirmation %', res; end if;
  raise notice 'privileges pricing: ok';
end;
$$;

-- Collection, remittance match (the Staging failure), payout batch cancel and confirm, installation offset.
do $$
declare x bigint; y bigint; px bigint; py bigint; b jsonb; res jsonb; t bigint; recv public.contractor_receivables%rowtype;
begin
  x := pg_temp.paid_individual('2'); y := pg_temp.paid_individual('1');
  if (select count(*) from public.contractor_remittances where request_id in (x, y)) <> 2 then raise exception 'remittances not matched'; end if;
  px := (select id from public.contractor_payables where request_id = x); py := (select id from public.contractor_payables where request_id = y);
  b := public.fin_create_payout_batch(pg_temp.fx('tm'), array[py], '[]', gen_random_uuid(), pg_temp.fp('pb1'), pg_temp.fx('acc'));
  res := public.fin_cancel_payout_batch((b->>'id')::bigint, (b->>'version')::int, 'wrong batch', gen_random_uuid(), pg_temp.fp('pb2'), pg_temp.fx('acc'));
  if res->>'status' <> 'canceled' then raise exception 'cancel batch %', res; end if;
  b := public.fin_create_payout_batch(pg_temp.fx('tm'), array[px, py], '[]', gen_random_uuid(), pg_temp.fp('pb3'), pg_temp.fx('acc'));
  t := pg_temp.bank('out', b->>'transferAmount', 'PRIV-PO-1', 'contractor_payout', null, pg_temp.fx('tm'));
  res := public.fin_confirm_payout_transfer((b->>'id')::bigint, (b->>'version')::int, t, gen_random_uuid(), pg_temp.fp('pb4'), pg_temp.fx('acc2'));
  if res->>'status' <> 'transferred' then raise exception 'confirm batch %', res; end if;
  -- One unit of x is not executed after the payout: a receivable, then a manual installation offset.
  res := public.aw_report_execution(x, (select version from public.aw_requests where id = x), jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = x), 'executedQuantity', '1', 'shortfallReason', 'متر واحد يكفي')),
    gen_random_uuid(), pg_temp.fp('ex1'), pg_temp.fx('techu'));
  res := public.aw_review_execution(x, (res->>'version')::int, 'approve', current_date, null, '', gen_random_uuid(), pg_temp.fp('ex2'), pg_temp.fx('acc'));
  select * into recv from public.contractor_receivables where request_id = x;
  if recv.id is null then raise exception 'receivable missing'; end if;
  res := public.fin_record_installation_offset(recv.id, '40.00', 'PRIV-INST-1', null, gen_random_uuid(), pg_temp.fp('of1'), pg_temp.fx('acc'));
  raise notice 'privileges collection and payouts: ok';
end;
$$;

-- Direct transfer, full cancellation by admin, company refund executed against an outgoing bank line.
do $$
declare res jsonb; rid bigint; t bigint; ref public.finance_refunds%rowtype;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('dt1'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  t := pg_temp.bank('in', res->>'grossTotal', 'PRIV-DT-1', 'customer_receipt', null, null);
  res := public.fin_verify_direct_transfer(rid, (res->>'version')::int, t, now(), gen_random_uuid(), pg_temp.fp('dt2'), pg_temp.fx('acc'));
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'إلغاء كامل', gen_random_uuid(), pg_temp.fp('dt3'), pg_temp.fx('adm'));
  select * into ref from public.finance_refunds where request_id = rid;
  if ref.payer <> 'company' then raise exception 'company refund %', ref; end if;
  t := pg_temp.bank('out', to_char(ref.amount, 'FM9999999990.00'), 'PRIV-RF-1', 'customer_refund', null, null);
  res := public.fin_execute_company_refund(ref.id, ref.version, t, gen_random_uuid(), pg_temp.fp('dt4'), pg_temp.fx('acc'));
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then raise exception 'company refund did not close'; end if;
  raise notice 'privileges direct transfer and company refund: ok';
end;
$$;

-- Custody cancellation: contractor refund proof (technician) and verification (accountant).
do $$
declare res jsonb; rid bigint; ref public.finance_refunds%rowtype; file_id bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('cr1'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('cr2'), pg_temp.fx('techu'));
  res := public.aw_cancel_request(rid, (select version from public.aw_requests where id = rid), 'العميل ألغى قبل البدء', gen_random_uuid(), pg_temp.fp('cr3'), pg_temp.fx('acc'));
  select * into ref from public.finance_refunds where request_id = rid;
  file_id := (public.fin_attach_file('refund_proof', 'finance/refund_proof/' || pg_temp.fx('techu') || '/' || gen_random_uuid() || '/' || repeat('a', 64) || '.pdf',
    'proof.pdf', 'application/pdf', 1000, repeat('a', 64), pg_temp.fx('techu'))->>'id')::bigint;
  res := public.fin_record_refund_proof(ref.id, ref.version, file_id, gen_random_uuid(), pg_temp.fp('cr4'), pg_temp.fx('techu'));
  res := public.fin_verify_contractor_refund(ref.id, ref.version + 1, gen_random_uuid(), pg_temp.fp('cr5'), pg_temp.fx('acc'));
  if (select status from public.aw_requests where id = rid) <> 'canceled_refunded' then raise exception 'contractor refund did not close'; end if;
  raise notice 'privileges contractor refund: ok';
end;
$$;

-- Cancellation request by the technician and its refusal by the accountant.
do $$
declare res jsonb; rid bigint;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '1')), null, gen_random_uuid(), pg_temp.fp('cq1'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(rid, (res->>'version')::int, res->>'grossTotal', now(), gen_random_uuid(), pg_temp.fp('cq2'), pg_temp.fx('techu'));
  res := public.aw_request_cancellation(rid, (select version from public.aw_requests where id = rid), 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('cq3'), pg_temp.fx('techu'));
  res := public.aw_decline_cancellation(rid, (res->>'version')::int, 'الطلب لا يزال قائماً', gen_random_uuid(), pg_temp.fp('cq4'), pg_temp.fx('acc'));
  if res->>'status' <> 'ready_to_execute' then raise exception 'decline %', res; end if;
  raise notice 'privileges cancellation request: ok';
end;
$$;

-- Company request: buyer and branch, approval, execution, external invoice, quantity correction, credit note (locks the
-- original invoice), allocation (locks the bank line and the invoice), close, then a credit refund of the remainder.
do $$
declare res jsonb; rid bigint; inv bigint; corr bigint; t bigint; rf jsonb; due numeric;
begin
  res := public.aw_submit_request(pg_temp.fx_order(), 'company', jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.fx('pipe'),
    'quantity', '10')), null, gen_random_uuid(), pg_temp.fp('co-s'), pg_temp.fx('techu'));
  rid := (res->>'id')::bigint;
  res := public.aw_assign_buyer(rid, (res->>'version')::int, pg_temp.fx('company'), pg_temp.fx('branch'), gen_random_uuid(), pg_temp.fp('co-b'), pg_temp.fx('acc'));
  res := public.aw_record_company_approval(rid, (res->>'version')::int, 'ممثل', res->>'grossTotal', 'PO-PRIV', null, gen_random_uuid(), pg_temp.fp('co-a'), pg_temp.fx('acc'));
  res := public.aw_report_execution(rid, (res->>'version')::int, jsonb_build_array(jsonb_build_object(
    'lineId', (select id from public.aw_request_lines where request_id = rid), 'executedQuantity', '10')),
    gen_random_uuid(), pg_temp.fp('co-e'), pg_temp.fx('techu'));
  res := public.aw_review_execution(rid, (res->>'version')::int, 'approve', pg_temp.today(), pg_temp.today() + 30, '', gen_random_uuid(), pg_temp.fp('co-r'), pg_temp.fx('acc'));
  inv := (public.aw_record_external_invoice(rid, 'invoice', 'PRIV-INV-1', pg_temp.today(),
    (select to_char(final_gross_total, 'FM9999999990.00') from public.aw_requests where id = rid), null, null, null, '',
    gen_random_uuid(), pg_temp.fp('co-i'), pg_temp.fx('acc'))->>'id')::bigint;
  res := public.aw_record_quantity_correction(rid, (select version from public.aw_requests where id = rid),
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.aw_request_lines where request_id = rid), 'quantity', '1')),
    'نقص متر بعد الإصدار', gen_random_uuid(), pg_temp.fp('co-q'), pg_temp.fx('acc'));
  corr := (res->>'correctionId')::bigint;
  perform public.aw_record_external_invoice(rid, 'credit_note', 'PRIV-CN-1', pg_temp.today(), res->>'grossAmount', inv, null, corr, '',
    gen_random_uuid(), pg_temp.fp('co-cn'), pg_temp.fx('acc'));
  due := public.aw_invoice_due(inv);
  t := pg_temp.bank('in', to_char(due + 50, 'FM9999999990.00'), 'PRIV-CO-T', 'customer_receipt', pg_temp.fx('company'), null);
  perform public.fin_allocate(jsonb_build_array(jsonb_build_object('kind', 'bank_transaction', 'id', t, 'amount', to_char(due, 'FM9999999990.00'))),
    jsonb_build_array(jsonb_build_object('externalInvoiceId', inv, 'amount', to_char(due, 'FM9999999990.00'))), gen_random_uuid(), pg_temp.fp('co-al'), pg_temp.fx('acc'));
  res := public.aw_close_request(rid, (select version from public.aw_requests where id = rid), gen_random_uuid(), pg_temp.fp('co-cl'), pg_temp.fx('acc'));
  if res->>'status' <> 'closed' then raise exception 'company close %', res; end if;
  rf := public.fin_approve_credit_refund('bank_transaction', t, '50.00', 'طلب العميل', gen_random_uuid(), pg_temp.fp('co-rf'), pg_temp.fx('acc'));
  if rf->>'status' <> 'approved' then raise exception 'credit refund %', rf; end if;
  insert into fx values ('company_request', rid);
  raise notice 'privileges company billing: ok';
end;
$$;

-- Alerts and reads.
do $$
declare res jsonb;
begin
  res := public.fin_claim_accountant_alerts(200);
  if (res->>'claimed')::int < 0 then raise exception 'alerts %', res; end if;
  if (public.fin_read_invariants()->>'ok') <> 'true' then raise exception 'invariants %', public.fin_read_invariants(); end if;
  perform public.fin_read_reconciliation();
  perform public.aw_read_queue_counts();
  perform public.aw_read_request(pg_temp.fx('company_request'), pg_temp.fx('acc'), 'accountant');
  perform public.aw_read_requests(pg_temp.fx('acc'), 'accountant', 'all', null, 50);
  perform public.fin_read_customer_statement(pg_temp.fx('company'), null);
  perform public.fin_read_bank_transactions(null, false, null, 50);
  perform public.fin_read_payout_batches(null, null, 50);
  perform public.fin_read_contractor_statement(pg_temp.fx('tm'), pg_temp.fx('acc'), 'accountant');
  perform public.fin_read_receivables_page(pg_temp.fx('tm'), false, null, 50);
  perform public.fin_read_refunds(null, null, 50);
  raise notice 'privileges reads: ok';
end;
$$;

-- (3) Append-only still holds for service_role. The UPDATE grant on these tables is the identity column only:
-- a data column is refused by privilege (42501), the only admissible statement (SET id = DEFAULT) by the trigger
-- (P0001 "... is append-only"), DELETE by privilege, and service_role cannot switch the triggers off.
do $$
declare t bigint := (select max(id) from public.finance_bank_transactions);
  i bigint := (select max(id) from public.aw_external_invoices); r record;
begin
  if t is null or i is null then raise exception 'no rows to probe'; end if;
  begin update public.finance_bank_transactions set amount = amount + 1 where id = t; raise exception 'bank amount updated';
  exception when insufficient_privilege then null; end;
  begin update public.finance_bank_transactions set bank_reference = 'x' where id = t; raise exception 'bank reference updated';
  exception when insufficient_privilege then null; end;
  begin update public.finance_bank_transactions set id = default where id = t; raise exception 'bank row updated';
  exception when raise_exception then if sqlerrm not like '%finance_bank_transactions is append-only%' then raise; end if; end;
  begin delete from public.finance_bank_transactions where id = t; raise exception 'bank row deleted';
  exception when insufficient_privilege then null; end;
  begin update public.aw_external_invoices set gross_amount = gross_amount + 1 where id = i; raise exception 'invoice amount updated';
  exception when insufficient_privilege then null; end;
  begin update public.aw_external_invoices set id = default where id = i; raise exception 'invoice row updated';
  exception when raise_exception then if sqlerrm not like '%aw_external_invoices is append-only%' then raise; end if; end;
  begin delete from public.aw_external_invoices where id = i; raise exception 'invoice row deleted';
  exception when insufficient_privilege then null; end;
  begin set local session_replication_role = replica; raise exception 'service_role switched replication role';
  exception when insufficient_privilege then null; end;
  -- A row lock itself is allowed.
  perform 1 from public.finance_bank_transactions where id = t for update;
  perform 1 from public.aw_external_invoices where id = i for update;
  -- Browser roles gained nothing.
  for r in select c from unnest(array['finance_bank_transactions', 'aw_external_invoices']) c loop
    if has_any_column_privilege('anon', ('public.' || r.c)::regclass, 'UPDATE')
       or has_any_column_privilege('authenticated', ('public.' || r.c)::regclass, 'UPDATE')
       or has_table_privilege('anon', ('public.' || r.c)::regclass, 'SELECT')
       or has_table_privilege('authenticated', ('public.' || r.c)::regclass, 'SELECT') then
      raise exception 'browser role privilege on %', r.c; end if;
  end loop;
  raise notice 'privileges append-only: ok';
end;
$$;

reset role;
rollback;
