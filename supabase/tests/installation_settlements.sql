-- supabase/tests/installation_settlements.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_settlements.sql
-- Fixture dates are early December 2026; settlement periods end on or before 2026-12-13 (valid on any run from 2026-12-16 on).
-- Spec cases (2026-12-12-contractor-installation-pricing-design.md): 600 + 400 with 150 on the first -> one transfer of 850;
-- pay 300 with a 450 deduction -> offset-settled, 150 carried, next pay 200 -> 50; a 100 receivable with 70 already offset
-- in additional works -> 30 available; invalid deductions refused.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.technicians, public.service_orders to service_role;

create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin execute p_sql; exception when others then caught := sqlerrm; end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
create function pg_temp.id(p text) returns bigint language sql stable as $$ select id from fx where name = p $$;
create function pg_temp.acc(p_order text, p_side text) returns public.installation_accruals language sql stable as $$
  select a from public.installation_accruals a where a.service_order_id = pg_temp.id(p_order) and a.side = p_side $$;
create function pg_temp.approve(p_order text, p_side text) returns void language sql as $$
  select public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', (pg_temp.acc(p_order, p_side)).id,
    'version', (pg_temp.acc(p_order, p_side)).version)), pg_temp.id('acc')) $$;
create function pg_temp.status(p_order text) returns text language sql stable as $$
  select public.inst_pay_status((pg_temp.acc(p_order, 'pay')).id) $$;
create function pg_temp.line(p_order text) returns bigint language sql stable as $$
  select l.id from public.installation_claim_lines l where l.service_order_id = pg_temp.id(p_order) and l.kind = 'charge'
    and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id) order by l.id desc limit 1 $$;
create function pg_temp.import(p_sha text, p_lines jsonb) returns jsonb language sql as $$
  select public.inst_import_bank_statement(jsonb_build_object('fileSha256', p_sha, 'fileName', 'statement.csv', 'lines', p_lines),
    gen_random_uuid(), repeat('a', 64), pg_temp.id('acc')) $$;
create function pg_temp.txn(p_ref text) returns bigint language sql stable as $$
  select id from public.finance_bank_transactions where bank_reference = public.inst_bank_reference(p_ref) $$;
-- Collect one order in full: an incoming transfer of its gross, allocated to its claim line.
create function pg_temp.collect(p_order text) returns void language plpgsql as $$
declare l public.installation_claim_lines;
begin
  select * into l from public.installation_claim_lines where id = pg_temp.line(p_order);
  perform pg_temp.import(encode(sha256(convert_to('in-' || p_order, 'UTF8')), 'hex'), jsonb_build_array(jsonb_build_object('lineNo', 1,
    'direction', 'in', 'valueDate', '2026-12-10', 'amount', public.inst_money(l.gross_amount), 'reference', 'IN-' || upper(p_order))));
  perform public.inst_allocate_collection(pg_temp.txn('IN-' || upper(p_order)), l.statement_id, jsonb_build_array(l.id),
    public.inst_money(l.gross_amount), gen_random_uuid(), repeat('c', 64), pg_temp.id('acc'));
end;
$$;
create function pg_temp.draft(p_start date) returns bigint language sql as $$
  insert into public.installation_settlements (contractor_technician_id, period_start, period_end)
    values (pg_temp.id('m1'), p_start, date '2026-12-13') returning id $$;
create function pg_temp.st(p_id bigint) returns public.installation_settlements language sql stable as $$
  select s from public.installation_settlements s where s.id = p_id $$;
create function pg_temp.reserve(p_id bigint, p_count integer, p_net text) returns jsonb language sql as $$
  select public.inst_reserve_settlement(p_id, (pg_temp.st(p_id)).version, p_count, p_net, gen_random_uuid(), repeat('d', 64), pg_temp.id('acc')) $$;
create function pg_temp.confirm(p_id bigint, p_txn bigint, p_actor text) returns jsonb language sql as $$
  select public.inst_confirm_settlement_transfer(p_id, (pg_temp.st(p_id)).version, p_txn, gen_random_uuid(), repeat('e', 64), pg_temp.id(p_actor)) $$;
create function pg_temp.payout(p_ref text, p_amount text) returns bigint language sql as $$
  select (public.fin_record_bank_transaction('out', date '2026-12-14', p_amount, p_ref, 'contractor', 'contractor_payout', null,
    pg_temp.id('m1'), null, gen_random_uuid(), repeat('f', 64), pg_temp.id('acc'))->>'id')::bigint $$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.acc(text, text), pg_temp.approve(text, text),
  pg_temp.status(text), pg_temp.line(text), pg_temp.import(text, jsonb), pg_temp.txn(text), pg_temp.collect(text), pg_temp.draft(date),
  pg_temp.st(bigint), pg_temp.reserve(bigint, integer, text), pg_temp.confirm(bigint, bigint, text), pg_temp.payout(text, text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; acc2 bigint; tmu bigint; m1 bigint; m2 bigint; zamil bigint; acme bigint; o bigint; i integer;
  qty integer[] := array[6, 4, 3, 2, 1, 1]; src text[] := array['zamil', 'acme', 'zamil', 'zamil', 'zamil', 'zamil'];
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'stl.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'stl.acc2@local.test', 'x', 'accountant', 'active') returning id into acc2;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'stl.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 1', tmu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm2', 'stl.tm2@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 2', tmu, 'manager', '0500000001', 'E2E') returning id into m2;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Zamil', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into zamil;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Acme', 'registered', '300000000000013', '1010000002', '{"city": "Riyadh"}', acc, acc) returning id into acme;
  insert into fx values ('acc', acc), ('acc2', acc2), ('m1', m1), ('m2', m2), ('zamil', zamil), ('acme', acme);
  -- o1..o6 executed 5-8 Dec; pay 100 per unit, claim 100 per unit + VAT.
  for i in 1 .. 6 loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at, external_order_id)
      values ('[CHECK] o' || i, '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', m1, 'split', qty[i], 'Installation', src[i], src[i],
        case when src[i] = 'zamil' then 'closed' else 'none' end,
        case when src[i] = 'zamil' then ((date '2026-12-04' + least(i, 4))::text || 'T10:00:00+03:00')::timestamptz end,
        ((date '2026-12-04' + least(i, 4))::text || 'T09:00:00+03:00')::timestamptz, 'SO-STL-' || i) returning id into o;
    insert into fx values ('o' || i, o);
  end loop;
end;
$$;
set local session_replication_role = origin;

do $$
declare tbl text;
begin
  foreach tbl in array array['installation_settlement_contractors', 'installation_settlements', 'installation_settlement_lines',
    'installation_contractor_deductions', 'installation_deduction_adjustments', 'installation_settlement_deductions', 'installation_pay_releases'] loop
    if has_table_privilege('anon', 'public.' || tbl, 'select') or has_table_privilege('authenticated', 'public.' || tbl, 'select') then raise exception 'browser reads %', tbl; end if;
    if has_table_privilege('service_role', 'public.' || tbl, 'delete') then raise exception 'service_role deletes %', tbl; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass) then raise exception 'RLS off on %', tbl; end if;
  end loop;
  if has_function_privilege('authenticated', 'public.inst_reserve_settlement(bigint, integer, integer, text, uuid, text, bigint, text)', 'execute') then
    raise exception 'browser executes inst_reserve_settlement'; end if;
end;
$$;

set local role service_role;

-- Accruals, claim statements (Zamil: o1 690, o3 345, o4 230, o5 115, o6 115; Acme: o2 460), nothing collected yet.
do $$
declare acc bigint := pg_temp.id('acc'); s public.installation_claim_statements; v jsonb; o text; acct text;
begin
  perform public.inst_save_entity_source('zamil', pg_temp.id('zamil'), acc);
  perform public.inst_save_entity_source('acme', pg_temp.id('acme'), acc);
  foreach acct in array array['zamil', 'acme'] loop
    perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id(acct),
      'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', acct || ' agreement'), gen_random_uuid(), repeat('a', 64), acc);
    perform public.inst_set_claim_cycle(pg_temp.id(acct), 'weekly', acc);
  end loop;
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'basis', 'per_unit', 'amount', '100.00',
    'effectiveFrom', '2026-12-01', 'sourceReference', 'contractor list'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_capture_accruals();
  -- o2's pay is the oldest approval, so a deduction linked to o1 reaching o1 shows the linked-order priority (not age).
  perform pg_temp.approve('o2', 'pay');
  foreach o in array array['o1', 'o2', 'o3', 'o4', 'o5', 'o6'] loop perform pg_temp.approve(o, 'claim'); perform pg_temp.approve(o, 'pay'); end loop;
  if (pg_temp.acc('o1', 'pay')).amount <> 600 or (pg_temp.acc('o2', 'pay')).amount <> 400 then raise exception 'fixture pay'; end if;
  perform public.inst_prepare_claim_drafts();
  for s in select * from public.installation_claim_statements where status = 'draft' order by customer_account_id loop
    v := public.inst_issue_claim_statement(s.id, s.version,
      (select count(*)::int from public.inst_pending_claim_charges(s.customer_account_id, s.period_end)),
      (select public.inst_money(sum(p.amount + public.inst_claim_vat(p.amount, 0.15))) from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) p),
      gen_random_uuid(), repeat('b', 64), acc);
  end loop;
  if (select count(*) from public.installation_claim_statements where status = 'issued') <> 2 then raise exception 'fixture statements'; end if;

  -- Nothing is collected: every pay waits and no settlement draft opens.
  if pg_temp.status('o1') <> 'awaiting_collection' then raise exception 'o1 before collection: %', pg_temp.status('o1'); end if;
  v := public.inst_prepare_settlement_drafts();
  if (v->>'drafted')::int <> 0 then raise exception 'draft without collected pay: %', v; end if;
end;
$$;

-- Fixture only: o2's pay shows as a manual price, so the settlement read must return both price sources.
set local role postgres;
set local session_replication_role = replica;
update public.installation_accruals set pricing_source = 'manual', manual_reason = 'agreed by phone'
  where side = 'pay' and service_order_id = (select id from fx where name = 'o2');
set local session_replication_role = origin;
set local role service_role;

-- Case 1: o1 (600, Zamil) and o2 (400, Acme) collected; deduction 150 linked to o1 -> lines 450 and 400, one transfer of 850.
do $$
declare acc bigint := pg_temp.id('acc'); m1 bigint := pg_temp.id('m1'); v jsonb; sid bigint; r jsonb; t bigint; bad bigint;
begin
  perform pg_temp.collect('o1'); perform pg_temp.collect('o2');
  if pg_temp.status('o1') <> 'ready' or pg_temp.status('o3') <> 'awaiting_collection' then raise exception 'ready after collection'; end if;

  perform pg_temp.expect(format('select public.inst_record_deduction(%s, %s, %L, %L, %L, gen_random_uuid(), %L, %s)',
    pg_temp.id('m2'), pg_temp.id('o1'), '150.00', 'duplicate payment', 'PAY-1', repeat('a', 64), acc), 'INST_DEDUCTION_CONTRACTOR_MISMATCH');
  perform pg_temp.expect(format('select public.inst_record_deduction(%s, null, %L, %L, %L, gen_random_uuid(), %L, %s)',
    m1, '150.00', 'x', '', repeat('a', 64), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_deduction(%s, null, %L, %L, %L, gen_random_uuid(), %L, %s)',
    m1, '0.00', 'zero amount', '', repeat('a', 64), acc), 'INST_PAYLOAD_INVALID');
  v := public.inst_record_deduction(m1, pg_temp.id('o1'), '150.00', 'duplicate installation payment', 'PAY-OLD-1', gen_random_uuid(), repeat('a', 64), acc);
  insert into fx values ('d1', (v->>'deductionId')::bigint);

  v := public.inst_prepare_settlement_drafts();
  if (v->>'drafted')::int <> 1 then raise exception 'prepare: %', v; end if;
  if (public.inst_prepare_settlement_drafts()->>'drafted')::int <> 0 then raise exception 'prepare must be idempotent'; end if;
  select id into sid from public.installation_settlements where contractor_technician_id = m1 and status = 'draft';
  insert into fx values ('s1', sid);
  r := public.inst_read_settlement(sid, acc);
  if (r->>'lineCount')::int <> 2 or r->>'payTotal' <> '1000.00' or r->>'deductionTotal' <> '150.00' or r->>'netTotal' <> '850.00' then
    raise exception 'draft preview %', r; end if;
  if (select e->>'netAmount' from jsonb_array_elements(r->'lines') e where (e->>'serviceOrderId')::bigint = pg_temp.id('o1')) <> '450.00' then
    raise exception 'deduction must go to the linked order first: %', r->'lines'; end if;

  if (select e->>'pricingSource' || '/' || (e->>'manualReason') from jsonb_array_elements(r->'lines') e where (e->>'serviceOrderId')::bigint = pg_temp.id('o1')) <> 'rule/'
     or (select e->>'pricingSource' || '/' || (e->>'manualReason') from jsonb_array_elements(r->'lines') e where (e->>'serviceOrderId')::bigint = pg_temp.id('o2')) <> 'manual/agreed by phone' then
    raise exception 'draft price sources: %', r->'lines'; end if;
  if (select s2->>'reason' from jsonb_array_elements(r->'deductions') s2 where s2->>'sourceKind' = 'deduction') <> 'duplicate installation payment' then
    raise exception 'draft share reason: %', r->'deductions'; end if;
  perform pg_temp.expect(format('select pg_temp.reserve(%s, 2, %L)', sid, '800.00'), 'INST_SETTLEMENT_CHANGED');
  perform pg_temp.expect(format('select public.inst_reserve_settlement(%s, 99, 2, %L, gen_random_uuid(), %L, %s)', sid, '850.00', repeat('d', 64), acc),
    'INST_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.inst_reserve_settlement(%s, 1, 2, %L, gen_random_uuid(), %L, %s)', sid, '850.00', repeat('d', 64),
    pg_temp.id('m1')), 'AW_');
  v := pg_temp.reserve(sid, 2, '850.00');
  if v->>'status' <> 'reserved' or v->>'number' !~ '^STL-[0-9]{4}-[0-9]{6}$' or v->>'netTotal' <> '850.00' then raise exception 'reserve %', v; end if;
  if pg_temp.status('o1') <> 'reserved' or public.inst_deduction_open(pg_temp.id('d1')) <> 0 then raise exception 'reserved state'; end if;
  perform pg_temp.expect(format('select pg_temp.reserve(%s, 2, %L)', sid, '850.00'), 'INST_SETTLEMENT_STATE');

  -- Transfer: wrong amount, the reserving accountant, then a second accountant.
  bad := pg_temp.payout('WRONG-800', '800.00');
  perform pg_temp.expect(format('select pg_temp.confirm(%s, %s, %L)', sid, bad, 'acc2'), 'INST_TRANSFER_MISMATCH');
  t := pg_temp.payout('PAY ' || (v->>'number'), '850.00');
  r := public.inst_read_settlement(sid, acc);
  if not exists (select 1 from jsonb_array_elements(r->'transferCandidates') e where (e->>'bankTransactionId')::bigint = t and (e->>'numberHit')::boolean) then
    raise exception 'transfer candidate %', r->'transferCandidates'; end if;
  if (select e->>'pricingSource' || '/' || (e->>'manualReason') from jsonb_array_elements(r->'lines') e where (e->>'serviceOrderId')::bigint = pg_temp.id('o2')) <> 'manual/agreed by phone'
     or (select s2->>'reason' from jsonb_array_elements(r->'deductions') s2 where s2->>'sourceKind' = 'deduction') <> 'duplicate installation payment' then
    raise exception 'reserved price source or share reason: %', r; end if;
  perform pg_temp.expect(format('select pg_temp.confirm(%s, %s, %L)', sid, t, 'acc'), 'FIN_SECOND_CONFIRMATION_REQUIRED');
  v := pg_temp.confirm(sid, t, 'acc2');
  if v->>'status' <> 'paid' then raise exception 'confirm %', v; end if;
  if pg_temp.status('o1') <> 'paid' or pg_temp.status('o2') <> 'paid' then raise exception 'paid state'; end if;
  if exists (select 1 from jsonb_array_elements(public.fin_read_bank_transactions(null, true, null, 100)->'items') e where (e->>'id')::bigint = t) then
    raise exception 'a used payout transfer is still listed as open'; end if;
  insert into fx values ('t1', t);
end;
$$;

-- Case 2: pay 300 (o3) with a 450 deduction -> offset-settled, 150 carried; next pay 200 (o4) -> 50. A cancel releases.
do $$
declare acc bigint := pg_temp.id('acc'); m1 bigint := pg_temp.id('m1'); v jsonb; sid bigint; d2 bigint;
begin
  perform pg_temp.collect('o3');
  d2 := (public.inst_record_deduction(m1, null, '450.00', 'equipment damage', 'DMG-7', gen_random_uuid(), repeat('a', 64), acc)->>'deductionId')::bigint;
  sid := pg_temp.draft(date '2026-12-01');
  v := pg_temp.reserve(sid, 1, '0.00');
  if v->>'status' <> 'offset_settled' or v->>'deductionTotal' <> '300.00' then raise exception 'offset settlement %', v; end if;
  if public.inst_deduction_open(d2) <> 150 or pg_temp.status('o3') <> 'paid' then raise exception 'carry forward %', public.inst_deduction_open(d2); end if;

  perform pg_temp.collect('o4');
  sid := pg_temp.draft(date '2026-12-02');
  v := pg_temp.reserve(sid, 1, '50.00');
  if v->>'status' <> 'reserved' then raise exception 'second %', v; end if;
  perform pg_temp.expect(format('select public.inst_cancel_settlement(%s, %s, %L, %s)', sid, (pg_temp.st(sid)).version, 'no', acc), 'INST_PAYLOAD_INVALID');
  v := public.inst_cancel_settlement(sid, (pg_temp.st(sid)).version, 'transfer was not sent', acc);
  if v->>'status' <> 'canceled' or public.inst_deduction_open(d2) <> 150 or pg_temp.status('o4') <> 'ready' then raise exception 'cancel %', v; end if;
  perform pg_temp.expect(format('select public.inst_cancel_settlement(%s, %s, %L, %s)', sid, (pg_temp.st(sid)).version, 'again please', acc), 'INST_SETTLEMENT_STATE');

  sid := pg_temp.draft(date '2026-12-03');
  v := pg_temp.reserve(sid, 1, '50.00');
  -- The transfer imported from the bank statement (unclassified) settles it.
  perform pg_temp.import(repeat('9', 64), jsonb_build_array(jsonb_build_object('lineNo', 1, 'direction', 'out', 'valueDate', '2026-12-14',
    'amount', '50.00', 'reference', 'OUT-' || (v->>'number'))));
  v := pg_temp.confirm(sid, pg_temp.txn('OUT-' || (v->>'number')), 'acc2');
  if v->>'status' <> 'paid' or public.inst_deduction_open(d2) <> 0 then raise exception 'imported transfer %', v; end if;
  -- A transfer pays one settlement only.
  sid := pg_temp.draft(date '2026-12-04');
  insert into fx values ('s4', sid);
end;
$$;

-- Case 3: an AW receivable of 100 with 70 already offset by hand -> 30 available to the installation settlement.
set local role postgres;
set local session_replication_role = replica;
-- Fixture only: an AW receivable needs a paid AW batch; the 70 manual offset stands for an earlier AW-side recovery.
-- Only the receivable's own foreign keys are re-checked when it is updated, so its request and batch item rows exist;
-- their parents do not matter here.
insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id, buyer_kind,
  execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
  values ('AWR-2026-990001', (select id from fx where name = 'o1'), (select id from fx where name = 'm1'), (select id from fx where name = 'm1'),
    (select id from fx where name = 'acc'), 'individual', '{}', 'pricing_pending', 1, 0.15, 0, 0, 0);
insert into public.contractor_payout_batch_items (batch_id, payable_id, amount) values (-1, -1, 100.00);
insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind, status)
  values ((select id from fx where name = 'm1'), (select max(id) from public.aw_requests), (select max(id) from public.contractor_payout_batch_items),
    100.00, 'full_cancel', 'partially_offset');
insert into fx select 'rcv', max(id) from public.contractor_receivables;
insert into public.contractor_receivable_offsets (receivable_id, kind, external_reference, amount, created_by_user_id)
  values ((select id from fx where name = 'rcv'), 'installation_manual', 'INST-MANUAL-1', 70.00, (select id from fx where name = 'acc'));
set local session_replication_role = origin;
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); v jsonb; sid bigint := pg_temp.id('s4'); r jsonb;
begin
  if public.fin_receivable_remaining(pg_temp.id('rcv')) <> 30 then raise exception 'receivable remaining before'; end if;
  perform pg_temp.collect('o5');
  r := public.inst_read_settlement(sid, acc);
  if r->>'netTotal' <> '70.00' or (r->'deductions'->0->>'sourceKind') <> 'aw_receivable' then raise exception 'receivable plan %', r; end if;
  v := pg_temp.reserve(sid, 1, '70.00');
  if public.fin_receivable_remaining(pg_temp.id('rcv')) <> 0 then raise exception 'reserved receivable must be consumed'; end if;
  if (select status from public.contractor_receivables where id = pg_temp.id('rcv')) <> 'partially_offset' then raise exception 'reserved is not applied'; end if;
  perform pg_temp.expect(format('select pg_temp.confirm(%s, %s, %L)', sid, pg_temp.id('t1'), 'acc2'), 'INST_SOURCE_ALREADY_USED');
  v := pg_temp.confirm(sid, pg_temp.payout('PAY-RCV', '70.00'), 'acc2');
  if (select status from public.contractor_receivables where id = pg_temp.id('rcv')) <> 'settled' then raise exception 'applied receivable'; end if;
end;
$$;

-- Case 4: o1 was paid and its order is reopened -> a suggested deduction of exactly 600; until it is decided the order is
-- covered by the earlier payment; once approved, the re-approved pay is settled against it (net 0, no second payment).
set local role postgres;
update public.service_orders set zamil_closure_status = 'open' where id = (select id from fx where name = 'o1');
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); v jsonb; d record;
begin
  perform public.inst_capture_accruals();
  if (pg_temp.acc('o1', 'pay')).status <> 'reversed' then raise exception 'reopen must reverse the pay'; end if;
  v := public.inst_prepare_settlement_drafts();
  if (v->>'suggested')::int <> 1 then raise exception 'suggestion %', v; end if;
  if (public.inst_prepare_settlement_drafts()->>'suggested')::int <> 0 then raise exception 'one suggestion per paid line'; end if;
  select * into d from public.installation_contractor_deductions where kind = 'reversal_after_payment';
  if d.amount <> 600 or d.service_order_id <> pg_temp.id('o1') or d.status <> 'suggested' or public.inst_deduction_open(d.id) <> 0 then
    raise exception 'suggested deduction %', to_jsonb(d); end if;
  insert into fx values ('dsug', d.id);
end;
$$;
set local role postgres;
update public.service_orders set zamil_closure_status = 'closed' where id = (select id from fx where name = 'o1');
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); d public.installation_contractor_deductions; v jsonb; sid bigint; r jsonb;
begin
  perform public.inst_capture_accruals();
  perform pg_temp.approve('o1', 'pay');
  if pg_temp.status('o1') <> 'covered' then raise exception 'undecided reversal must cover the order: %', pg_temp.status('o1'); end if;
  select * into d from public.installation_contractor_deductions where id = pg_temp.id('dsug');
  perform pg_temp.expect(format('select public.inst_decide_deduction(%s, %s, %L, %L, %s)', d.id, d.version, 'dismiss', '', acc), 'INST_PAYLOAD_INVALID');
  v := public.inst_decide_deduction(d.id, d.version, 'approve', '', acc);
  perform pg_temp.expect(format('select public.inst_decide_deduction(%s, %s, %L, %L, %s)', d.id, d.version + 1, 'dismiss', 'too late', acc), 'INST_DEDUCTION_DECIDED');
  if pg_temp.status('o1') <> 'ready' then raise exception 'approved reversal frees the order: %', pg_temp.status('o1'); end if;
  sid := pg_temp.draft(date '2026-12-05');
  r := public.inst_read_settlement(sid, acc);
  if r->>'netTotal' <> '0.00' or r->>'deductionTotal' <> '600.00' then raise exception 'repaid order must net to zero: %', r; end if;
  v := pg_temp.reserve(sid, 1, '0.00');
  if v->>'status' <> 'offset_settled' then raise exception 'reversal settlement %', v; end if;
end;
$$;

-- Case 5: release a pay whose order is not collected; adjust a deduction; tampering; invariants.
do $$
declare acc bigint := pg_temp.id('acc'); v jsonb; d3 bigint; sid bigint := pg_temp.id('s1');
begin
  if pg_temp.status('o6') <> 'awaiting_collection' then raise exception 'o6 waits'; end if;
  perform pg_temp.expect(format('select public.inst_release_pay(%s, %L, %s)', (pg_temp.acc('o6', 'pay')).id, 'x', acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_release_pay(%s, %L, %s)', (pg_temp.acc('o6', 'claim')).id, 'written off', acc), 'INST_RELEASE_INVALID');
  v := public.inst_release_pay((pg_temp.acc('o6', 'pay')).id, 'written off by agreement', acc);
  if (public.inst_release_pay((pg_temp.acc('o6', 'pay')).id, 'written off by agreement', acc)->>'releaseId') <> v->>'releaseId' then
    raise exception 'release must be idempotent'; end if;
  if pg_temp.status('o6') <> 'ready' then raise exception 'released pay is ready'; end if;

  d3 := (public.inst_record_deduction(pg_temp.id('m2'), null, '100.00', 'tool loan', '', gen_random_uuid(), repeat('a', 64), acc)->>'deductionId')::bigint;
  v := public.inst_adjust_deduction(d3, '30.00', 'partly returned', gen_random_uuid(), repeat('a', 64), acc);
  if v->>'open' <> '70.00' then raise exception 'adjust %', v; end if;
  perform pg_temp.expect(format('select public.inst_adjust_deduction(%s, %L, %L, gen_random_uuid(), %L, %s)', d3, '80.00', 'too much', repeat('a', 64), acc),
    'INST_DEDUCTION_EXCEEDS_OPEN');

  perform pg_temp.expect(format('update public.installation_settlements set net_total = 1, version = version + 1 where id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_settlements set status = %L, version = version + 1 where id = %s', 'reserved', sid), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('update public.installation_settlement_lines set pay_amount = 1 where settlement_id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_settlement_lines set active = false where settlement_id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_contractor_deductions set amount = 1 where id = %s', d3), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_deduction_adjustments set amount = 1 where deduction_id = %s', d3), 'permission denied');
  perform pg_temp.expect(format('insert into public.installation_contractor_deductions (contractor_technician_id, kind, status, amount, reason, created_by_user_id) values (%s, %L, %L, 5, %L, %s)',
    pg_temp.id('m2'), 'manual', 'suggested', 'skip approval', acc), 'INST_DEDUCTION_INVALID');
  perform pg_temp.expect(format('insert into public.installation_settlement_lines (settlement_id, contractor_technician_id, accrual_id, approval_event_id, service_order_id, work_type, execution_date, pay_amount, deduction_amount, net_amount) values (%s, %s, %s, %s, %s, %L, %L, 100, 0, 100)',
    sid, pg_temp.id('m1'), (pg_temp.acc('o6', 'pay')).id, public.inst_current_approval_event((pg_temp.acc('o6', 'pay')).id), pg_temp.id('o6'),
    'Installation', '2026-12-08'), 'INST_LINE_INVALID');

  -- Invariants: totals equal lines; one live line per approval; no negative balance.
  if exists (select 1 from public.installation_settlements s
      cross join lateral (select count(*)::int c, sum(l.pay_amount) p, sum(l.deduction_amount) d, sum(l.net_amount) n
                          from public.installation_settlement_lines l where l.settlement_id = s.id and l.active) t
      where s.status not in ('draft', 'canceled') and (s.line_count, s.pay_total, s.deduction_total, s.net_total) is distinct from (t.c, t.p, t.d, t.n)) then
    raise exception 'totals invariant'; end if;
  if exists (select 1 from public.installation_settlement_lines group by accrual_id, approval_event_id having count(*) filter (where active) > 1) then
    raise exception 'double pay invariant'; end if;
  if exists (select 1 from public.installation_contractor_deductions d where public.inst_deduction_open(d.id) < 0)
     or exists (select 1 from public.contractor_receivables v where public.fin_receivable_remaining(v.id) < 0) then raise exception 'balance invariant'; end if;
  if (select count(*) from public.installation_settlements where status in ('paid', 'offset_settled')) <> 5 then raise exception 'closed count'; end if;
end;
$$;

-- A line written into a draft that is never reserved is refused at commit.
do $$
declare sid bigint;
begin
  if exists (select 1 from public.installation_settlements where status = 'draft') then raise exception 'unexpected open draft'; end if;
  sid := (select id from public.installation_settlements where period_start = date '2026-12-05');
  insert into public.installation_settlements (contractor_technician_id, period_start, period_end) values (pg_temp.id('m1'), date '2026-11-29', date '2026-12-13')
    returning id into sid;
  insert into public.installation_settlement_lines (settlement_id, contractor_technician_id, accrual_id, approval_event_id, service_order_id, work_type,
    execution_date, pay_amount, deduction_amount, net_amount)
  values (sid, pg_temp.id('m1'), (pg_temp.acc('o6', 'pay')).id, public.inst_current_approval_event((pg_temp.acc('o6', 'pay')).id), pg_temp.id('o6'),
    'Installation', '2026-12-08', 100, 0, 100);
  begin
    set constraints installation_settlement_lines_reserved immediate;
    raise exception 'a line left in a draft was accepted';
  exception when others then
    if sqlerrm not like '%INST_LINE_INVALID%' then raise; end if;
  end;
end;
$$;

do $$ begin raise notice 'installation_settlements: ok'; end $$;
rollback;
