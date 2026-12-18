-- supabase/tests/installation_claims.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_claims.sql
-- Cycle periods are computed from the real date (Riyadh); fixtures are early December 2026, so the checks hold on any
-- run from 2026-12-16 on.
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
create function pg_temp.acc(p_order text) returns public.installation_accruals language sql stable as $$
  select a from public.installation_accruals a where a.service_order_id = pg_temp.id(p_order) and a.side = 'claim' $$;
create function pg_temp.approve(p_order text) returns void language sql as $$
  select public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', (pg_temp.acc(p_order)).id,
    'version', (pg_temp.acc(p_order)).version)), pg_temp.id('acc')) $$;
create function pg_temp.draft(p_account text) returns public.installation_claim_statements language sql stable as $$
  select s from public.installation_claim_statements s where s.customer_account_id = pg_temp.id(p_account) and s.status = 'draft' and s.kind = 'regular' $$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.acc(text), pg_temp.approve(text), pg_temp.draft(text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; tmu bigint; m1 bigint; zamil bigint; acme bigint; o bigint; i integer;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'clm.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'clm.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 1', tmu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Zamil', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into zamil;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Acme', 'registered', '300000000000013', '1010000002', '{"city": "Riyadh"}', acc, acc) returning id into acme;
  insert into fx values ('acc', acc), ('tmu', tmu), ('m1', m1), ('zamil', zamil), ('acme', acme);
  -- Zamil: o1 5 Dec x2, o2 7 Dec x1, o3 8 Dec x3 (Installation, contractor 1).
  foreach i in array array[1, 2, 3] loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at, external_order_id)
      values ('[CHECK] o' || i, '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', m1, 'split', case i when 1 then 2 when 2 then 1 else 3 end,
        'Installation', 'zamil', 'zamil', 'closed', ((date '2026-12-04' + i + (i / 3))::text || 'T10:00:00+03:00')::timestamptz,
        ((date '2026-12-04' + i + (i / 3))::text || 'T09:00:00+03:00')::timestamptz, 'SO-CHECK-' || i) returning id into o;
    insert into fx values ('o' || i, o);
  end loop;
  -- Acme: a1..a3 Delivery on 3, 4, 6 Dec at 10.03 per order (VAT per line 1.50; on the total it would be 4.51).
  foreach i in array array[1, 2, 3] loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      order_source_code, completed_at)
      values ('[CHECK] a' || i, '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', m1, 'split', 1, 'Delivery', 'acme',
        ((date '2026-12-02' + i + (i / 3))::text || 'T09:00:00+03:00')::timestamptz) returning id into o;
    insert into fx values ('a' || i, o);
  end loop;
end;
$$;
set local session_replication_role = origin;

do $$
declare tbl text;
begin
  foreach tbl in array array['installation_claim_accounts', 'installation_claim_counters', 'installation_claim_statements',
                             'installation_claim_lines', 'installation_claim_deliveries'] loop
    if has_table_privilege('anon', 'public.' || tbl, 'select') or has_table_privilege('authenticated', 'public.' || tbl, 'select') then raise exception 'browser reads %', tbl; end if;
    if has_table_privilege('service_role', 'public.' || tbl, 'delete') then raise exception 'service_role deletes %', tbl; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass) then raise exception 'RLS off on %', tbl; end if;
  end loop;
end;
$$;

set local role service_role;

-- Periods.
do $$
declare p record;
begin
  select * into p from public.inst_claim_period('weekly', date '2026-12-16');
  if (p.period_start, p.period_end) is distinct from (date '2026-12-13', date '2026-12-19') then raise exception 'weekly %', p; end if;
  select * into p from public.inst_claim_period('semimonthly', date '2026-12-16');
  if (p.period_start, p.period_end) is distinct from (date '2026-12-16', date '2026-12-31') then raise exception 'semimonthly %', p; end if;
  select * into p from public.inst_claim_period('semimonthly', date '2026-02-15');
  if (p.period_start, p.period_end) is distinct from (date '2026-02-01', date '2026-02-15') then raise exception 'semimonthly early %', p; end if;
  select * into p from public.inst_claim_period('monthly', date '2028-02-10');
  if (p.period_start, p.period_end) is distinct from (date '2028-02-01', date '2028-02-29') then raise exception 'monthly %', p; end if;
end;
$$;

-- Accruals: map, price, capture, approve o1, o2 and the three Acme orders (o3 stays suggested).
do $$
declare acc bigint := pg_temp.id('acc'); v jsonb;
begin
  perform public.inst_save_entity_source('zamil', pg_temp.id('zamil'), acc);
  perform public.inst_save_entity_source('acme', pg_temp.id('acme'), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('zamil'),
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Zamil agreement'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Delivery', 'customerAccountId', pg_temp.id('acme'),
    'basis', 'per_order', 'amount', '10.03', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Acme delivery'), gen_random_uuid(), repeat('b', 64), acc);
  perform public.inst_capture_accruals();
  perform pg_temp.approve('o1'); perform pg_temp.approve('o2');
  perform pg_temp.approve('a1'); perform pg_temp.approve('a2'); perform pg_temp.approve('a3');
  if (pg_temp.acc('o3')).status <> 'suggested' then raise exception 'o3 should wait for approval'; end if;

  perform pg_temp.expect(format('select public.inst_set_claim_cycle(%s, %L, %s)', pg_temp.id('zamil'), 'daily', acc), 'INST_CYCLE_INVALID');
  perform pg_temp.expect(format('select public.inst_set_claim_cycle(%s, %L, %s)', pg_temp.id('zamil'), 'weekly', pg_temp.id('tmu')), 'AW_ACTOR_INVALID');
  v := public.inst_set_claim_cycle(pg_temp.id('zamil'), 'weekly', acc);
  if v->>'cycle' <> 'weekly' then raise exception 'cycle %', v; end if;
  v := public.inst_set_claim_cycle(pg_temp.id('zamil'), 'weekly', acc);
  if (v->>'version')::int <> 1 then raise exception 'same cycle must not advance the version: %', v; end if;
  perform public.inst_set_claim_cycle(pg_temp.id('acme'), 'semimonthly', acc);
end;
$$;

-- Drafts at the end of a cycle: one per account, idempotent.
do $$
declare v jsonb;
begin
  v := public.inst_prepare_claim_drafts();
  if (v->>'drafted')::int <> 2 then raise exception 'expected 2 drafts, got %', v; end if;
  v := public.inst_prepare_claim_drafts();
  if (v->>'drafted')::int <> 0 then raise exception 'second preparation drafted again: %', v; end if;
  if (pg_temp.draft('zamil')).period_end >= public.inst_riyadh_today() then raise exception 'draft of an open period'; end if;
end;
$$;

-- Preview and issue. Totals are confirmed; a changed draft refuses; a retry replays.
do $$
declare s public.installation_claim_statements := pg_temp.draft('zamil'); r jsonb; v jsonb; v2 jsonb; k uuid := gen_random_uuid(); acc bigint := pg_temp.id('acc');
begin
  r := public.inst_read_claim_statement(s.id, acc);
  if r->'totals'->>'lineCount' <> '2' or r->'totals'->>'netTotal' <> '300.00' or r->'totals'->>'vatTotal' <> '45.00'
     or r->'totals'->>'grossTotal' <> '345.00' then raise exception 'draft totals %', r->'totals'; end if;
  if jsonb_array_length(r->'lines') <> 2 or r->'lines'->0->>'orderReference' <> 'SO-CHECK-1' then raise exception 'draft lines %', r->'lines'; end if;
  if jsonb_array_length(public.inst_read_claim_statement(s.id, acc, (r->'lines'->0->>'accrualId')::bigint, 1)->'lines') <> 1 then
    raise exception 'line paging'; end if;
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, %s, 2, %L, gen_random_uuid(), %L, %s)', s.id, s.version, '344.00', repeat('c', 64), acc), 'INST_STATEMENT_CHANGED');
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, %s, 2, %L, gen_random_uuid(), %L, %s)', s.id, s.version + 1, '345.00', repeat('c', 64), acc), 'INST_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, %s, 2, %L, gen_random_uuid(), %L, %s)', s.id, s.version, '345.00', repeat('c', 64), pg_temp.id('tmu')), 'AW_ACTOR_INVALID');
  v := public.inst_issue_claim_statement(s.id, s.version, 2, '345.00', k, repeat('c', 64), acc);
  if v->>'number' !~ '^CLM-[0-9]{4}-000001$' or v->>'grossTotal' <> '345.00' or v->>'vatTotal' <> '45.00' then raise exception 'issue %', v; end if;
  v2 := public.inst_issue_claim_statement(s.id, s.version, 2, '345.00', k, repeat('c', 64), acc);
  if (v2 - 'replayed') <> (v - 'replayed') or v2->>'replayed' <> 'true' then raise exception 'retry did not replay: % vs %', v2, v; end if;
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, %s, 2, %L, gen_random_uuid(), %L, %s)', s.id, s.version, '345.00', repeat('c', 64), acc), 'INST_STATEMENT_ISSUED');
  insert into fx values ('s1', s.id);
  if (select content_sha256 from public.installation_claim_statements where id = s.id) <> public.inst_claim_content_sha256(s.id, v->>'number') then
    raise exception 'content hash'; end if;
end;
$$;

-- VAT is per line: three lines of 10.03 carry 1.50 each (4.50), not 4.51 on the total. Second number in the series.
do $$
declare s public.installation_claim_statements := pg_temp.draft('acme'); v jsonb;
begin
  v := public.inst_issue_claim_statement(s.id, s.version, 3, '34.59', gen_random_uuid(), repeat('d', 64), pg_temp.id('acc'));
  if v->>'netTotal' <> '30.09' or v->>'vatTotal' <> '4.50' or v->>'number' !~ '-000002$' then raise exception 'acme %', v; end if;
  insert into fx values ('s2', s.id);
end;
$$;

-- A late approval is not added to the issued statement; it waits for the next cycle.
do $$
declare ov jsonb; z jsonb;
begin
  perform pg_temp.approve('o3');
  if exists (select 1 from public.installation_claim_lines where accrual_id = (pg_temp.acc('o3')).id) then raise exception 'late approval billed'; end if;
  if (public.inst_prepare_claim_drafts()->>'drafted')::int <> 0 then raise exception 'the issued period was drafted again'; end if;
  ov := public.inst_read_claim_overview(pg_temp.id('acc'));
  select e into z from jsonb_array_elements(ov) e where (e->>'customerAccountId')::bigint = pg_temp.id('zamil');
  if z->'unbilled'->>'count' <> '1' or z->'unbilled'->>'netTotal' <> '300.00' or z->'openDraft' <> 'null'::jsonb then raise exception 'overview %', z; end if;
end;
$$;

-- Invoice reference (once) and delivery attempts (same document each time).
do $$
declare v jsonb; s public.installation_claim_statements; acc bigint := pg_temp.id('acc');
begin
  select * into s from public.installation_claim_statements where id = pg_temp.id('s1');
  v := public.inst_record_claim_invoice(s.id, s.version, 'DFT-1001', acc);
  if v->>'replayed' <> 'false' then raise exception 'invoice %', v; end if;
  v := public.inst_record_claim_invoice(s.id, s.version, 'DFT-1001', acc);
  if v->>'replayed' <> 'true' then raise exception 'invoice replay %', v; end if;
  perform pg_temp.expect(format('select public.inst_record_claim_invoice(%s, %s, %L, %s)', s.id, s.version + 1, 'DFT-1002', acc), 'INST_INVOICE_RECORDED');
  select * into s from public.installation_claim_statements where id = pg_temp.id('s2');
  perform pg_temp.expect(format('select public.inst_record_claim_invoice(%s, %s, %L, %s)', s.id, s.version, 'DFT-1001', acc), 'INST_INVOICE_DUPLICATE');
  perform public.inst_record_claim_delivery(pg_temp.id('s1'), 'email', 'ap@zamil.example', 'failed', 'mailbox full', acc);
  v := public.inst_record_claim_delivery(pg_temp.id('s1'), 'email', 'ap@zamil.example', 'sent', '', acc);
  if (v->>'attempt')::int <> 2 then raise exception 'delivery %', v; end if;
  if (select count(distinct content_sha256) from public.installation_claim_deliveries where statement_id = pg_temp.id('s1')) <> 1 then
    raise exception 'a retry sent another document'; end if;
  perform pg_temp.expect(format('select public.inst_record_claim_delivery(%s, %L, %L, %L, %L, %s)', pg_temp.id('s1'), 'fax', 'x', 'sent', '', acc), 'INST_PAYLOAD_INVALID');
end;
$$;

-- Reopen after billing: the statement stays; a correction credits the charge; the re-approved order bills again later.
do $$
declare r jsonb; v jsonb; acc bigint := pg_temp.id('acc'); before_total numeric;
begin
  select gross_total into before_total from public.installation_claim_statements where id = pg_temp.id('s1');
  reset role;
  update public.service_orders set status = 'in_transit', zamil_closure_status = 'requested', completed_at = null where id = pg_temp.id('o1');
  set local role service_role;
  perform public.inst_capture_accruals();
  if (pg_temp.acc('o1')).status <> 'reversed' then raise exception 'o1 not reversed'; end if;
  r := public.inst_read_claim_statement(pg_temp.id('s1'), acc);
  if r->'pendingCorrection'->>'lineCount' <> '1' or r->'pendingCorrection'->>'grossTotal' <> '230.00' then raise exception 'pending correction %', r->'pendingCorrection'; end if;
  if (select gross_total from public.installation_claim_statements where id = pg_temp.id('s1')) <> before_total then raise exception 'issued statement changed'; end if;
  -- Closed again and re-approved before the correction: it must not bill twice.
  reset role;
  update public.service_orders set status = 'completed', zamil_closure_status = 'closed', completed_at = '2026-12-09T09:00:00+03:00',
    zamil_closed_at = '2026-12-09T10:00:00+03:00' where id = pg_temp.id('o1');
  set local role service_role;
  perform public.inst_capture_accruals();
  perform pg_temp.approve('o1');
  if exists (select 1 from public.inst_pending_claim_charges(pg_temp.id('zamil'), date '9999-12-31') p where p.id = (pg_temp.acc('o1')).id) then
    raise exception 're-approved o1 is billable before its correction'; end if;
  if (public.inst_read_claim_statement(pg_temp.id('s1'), acc)->'pendingCorrection'->>'lineCount') <> '1' then raise exception 're-approval hid the correction'; end if;

  perform pg_temp.expect(format('select public.inst_issue_claim_correction(%s, 1, %L, gen_random_uuid(), %L, %s)', pg_temp.id('s1'), '200.00', repeat('e', 64), acc), 'INST_STATEMENT_CHANGED');
  v := public.inst_issue_claim_correction(pg_temp.id('s1'), 1, '230.00', gen_random_uuid(), repeat('e', 64), acc);
  if v->>'number' !~ '^CLC-[0-9]{4}-000001$' or v->>'netTotal' <> '-200.00' or v->>'vatTotal' <> '-30.00' or v->>'grossTotal' <> '-230.00' then
    raise exception 'correction %', v; end if;
  perform pg_temp.expect(format('select public.inst_issue_claim_correction(%s, 1, %L, gen_random_uuid(), %L, %s)', pg_temp.id('s1'), '230.00', repeat('e', 64), acc), 'INST_STATEMENT_EMPTY');
  if not exists (select 1 from public.inst_pending_claim_charges(pg_temp.id('zamil'), date '9999-12-31') p where p.id = (pg_temp.acc('o1')).id) then
    raise exception 'o1 should bill again after the correction'; end if;
  perform pg_temp.expect(format('select public.inst_issue_claim_correction(%s, 1, %L, gen_random_uuid(), %L, %s)', (v->>'statementId')::bigint, '230.00', repeat('e', 64), acc), 'INST_STATEMENT_NOT_FOUND');
end;
$$;

-- Tampering as the Worker role.
do $$
declare s1 bigint := pg_temp.id('s1'); a public.installation_accruals := pg_temp.acc('o3'); l bigint := (select min(id) from public.installation_claim_lines);
begin
  perform pg_temp.expect(format('update public.installation_claim_statements set net_total = 1, version = version + 1 where id = %s', s1), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_claim_statements set period_end = period_end + 1, version = version + 1 where id = %s', s1), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('delete from public.installation_claim_statements where id = %s', s1), 'permission denied');
  perform pg_temp.expect(format('update public.installation_claim_lines set net_amount = 1 where id = %s', l), 'permission denied');
  perform pg_temp.expect(format($q$insert into public.installation_claim_lines (statement_id, customer_account_id, kind, accrual_id, approval_event_id,
      service_order_id, work_type, execution_date, quantity, basis, unit_amount, net_amount, vat_amount, gross_amount)
    values (%s, %s, 'charge', %s, %s, %s, 'Installation', '2026-12-08', 3, 'per_unit', 100, 300, 45, 345)$q$,
    s1, pg_temp.id('zamil'), a.id, public.inst_current_approval_event(a.id), a.service_order_id), 'INST_LINE_INVALID');
  perform pg_temp.expect(format('update public.installation_claim_deliveries set outcome = %L where statement_id = %s', 'sent', s1), 'permission denied');
end;
$$;

-- A line left in a draft is refused at commit (checked here by making the deferred check immediate).
do $$
declare d bigint; a public.installation_accruals := pg_temp.acc('o3'); caught text := '';
begin
  insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
    values (pg_temp.id('zamil'), 'regular', date '2026-11-01', date '2026-11-07') returning id into d;
  begin
    insert into public.installation_claim_lines (statement_id, customer_account_id, kind, accrual_id, approval_event_id, service_order_id,
      work_type, execution_date, quantity, basis, unit_amount, net_amount, vat_amount, gross_amount)
      values (d, pg_temp.id('zamil'), 'charge', a.id, public.inst_current_approval_event(a.id), a.service_order_id, 'Installation',
        a.execution_date, a.quantity, a.basis, a.unit_amount, a.amount, 45, a.amount + 45);
    set constraints installation_claim_lines_issued immediate;
  exception when others then caught := sqlerrm;
  end;
  set constraints installation_claim_lines_issued deferred;
  if position('INST_LINE_INVALID' in caught) = 0 then raise exception 'line in a draft accepted: %', caught; end if;
  -- That draft is in the past but has nothing to bill.
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, 1, 1, %L, gen_random_uuid(), %L, %s)', d, '345.00', repeat('f', 64), pg_temp.id('acc')), 'INST_STATEMENT_EMPTY');
end;
$$;

-- A draft of a period that has not ended cannot be issued.
do $$
declare d bigint; p record;
begin
  select * into p from public.inst_claim_period('semimonthly', public.inst_riyadh_today());
  insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
    values (pg_temp.id('acme'), 'regular', p.period_start, p.period_end) returning id into d;
  perform pg_temp.expect(format('select public.inst_issue_claim_statement(%s, 1, 1, %L, gen_random_uuid(), %L, %s)', d, '11.53', repeat('f', 64), pg_temp.id('acc')), 'INST_PERIOD_OPEN');
  perform pg_temp.expect(format($q$insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
    values (%s, 'regular', '2027-01-01', '2027-01-15')$q$, pg_temp.id('acme')), 'installation_claim_statements_one_open_draft');
end;
$$;

-- Invariants: per accrual the billed net is 0 or its amount; at most one live charge; lines sum to headers.
do $$
begin
  if exists (select 1 from public.installation_claim_lines l where l.kind = 'charge'
             and (select count(*) from public.installation_claim_lines c where c.accrual_id = l.accrual_id and c.kind = 'charge'
                  and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = c.id)) > 1) then
    raise exception 'two live charges for one accrual'; end if;
  if exists (select 1 from public.installation_claim_lines l join public.installation_accruals a on a.id = l.accrual_id
             group by l.accrual_id, a.amount having sum(l.net_amount) not in (0, a.amount)) then raise exception 'billed net differs'; end if;
  if exists (select 1 from public.installation_claim_statements s
             cross join lateral (select count(*)::int c, sum(net_amount) n, sum(vat_amount) v, sum(gross_amount) g
                                 from public.installation_claim_lines where statement_id = s.id) t
             where s.status = 'issued' and (s.line_count, s.net_total, s.vat_total, s.gross_total) is distinct from (t.c, t.n, t.v, t.g)) then
    raise exception 'header totals differ from lines'; end if;
end;
$$;

reset role;
do $$
begin
  perform pg_temp.expect('delete from public.installation_claim_statements', 'never deleted');
  set constraints all immediate; -- flush the deferred line checks so truncate reaches its guard
  perform pg_temp.expect('truncate public.installation_claim_lines cascade', 'append-only');
  perform pg_temp.expect('delete from public.installation_claim_lines', 'append-only');
end;
$$;

-- Billing identity (20261219100000): an issued statement keeps the account's identity version at issue time.
do $$
declare s public.installation_claim_statements%rowtype;
begin
  select * into s from public.installation_claim_statements where status = 'issued' order by id limit 1;
  if s.identity_version_id is distinct from (select identity_version_id from public.customer_accounts where id = s.customer_account_id) then
    raise exception 'issued statement did not snapshot the identity version'; end if;
end $$;

select 'installation_claims: ok';
rollback;
