-- supabase/tests/installation_accountant_reads.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_accountant_reads.sql
-- Phase 6 (2026-12-16-installation-accounting-phase6-design.md): admin reads, alert settings, screen reads, rule preview.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.technicians, public.service_orders, public.aw_command_log to service_role;

create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin execute p_sql; exception when others then caught := sqlerrm; end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
create function pg_temp.id(p text) returns bigint language sql stable as $$ select id from fx where name = p $$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; adm bigint; tu bigint; m1 bigint; a1 bigint; a2 bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'p6.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'p6.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'p6.tm@local.test', 'x', 'technician', 'active') returning id into tu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 1', tu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'p6.tech@local.test', 'x', 'technician', 'active') returning id into tu;
  insert into public.technicians (name, user_id, team_role, phone, zone, manager_technician_id) values ('[CHECK] member', tu, 'member', '0500000001', 'E2E', m1);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Alpha', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into a1;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Beta', 'registered', '300000000000013', '1010000002', '{"city": "Riyadh"}', acc, acc) returning id into a2;
  insert into fx values ('acc', acc), ('adm', adm), ('tech', tu), ('m1', m1), ('a1', a1), ('a2', a2);
end;
$$;
set local session_replication_role = origin;

-- Grants: browsers never execute the new functions.
do $$
declare f text;
begin
  foreach f in array array['public.inst_read_settings(bigint)', 'public.inst_save_settings(integer, jsonb, bigint)'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then raise exception 'browser executes %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role cannot execute %', f; end if;
  end loop;
end;
$$;

set local role service_role;

-- 1. Every installation read accepts the admin; a technician is refused; commands still refuse the admin.
select public.inst_read_exception_groups(pg_temp.id('adm'));
select public.inst_read_claim_overview(pg_temp.id('adm'));
select public.inst_read_bank_imports(pg_temp.id('adm'), 10);
select public.inst_read_open_receipts(pg_temp.id('adm'), null, 10);
select public.inst_read_settlement_overview(pg_temp.id('adm'));
select public.inst_read_contractor_pay(pg_temp.id('m1'), pg_temp.id('adm'), null, 10);
select public.inst_read_settings(pg_temp.id('adm'));
select pg_temp.expect(format('select public.inst_read_claim_overview(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_read_settings(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_set_claim_cycle(%s, ''weekly'', %s)', pg_temp.id('a1'), pg_temp.id('adm')), 'AW_ACTOR_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(1, ''{"alertReservedDays":5}'', %s)', pg_temp.id('adm')), 'AW_ACTOR_INVALID');
reset role;
do $$
declare bad text;
begin
  -- Exactly the ten widened reads (plus the new phase 6 reads) mention the admin; no command does.
  select string_agg(p.proname, ', ') into bad from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like 'inst\_%' and pg_get_functiondef(p.oid) like '%''admin''%'
    and p.proname not like 'inst\_read\_%' and p.proname not like 'inst\_list\_%' and p.proname <> 'inst_suggest_collection_matches';
  if bad is not null then raise exception 'installation commands accept admin: %', bad; end if;
  if (select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('inst_read_exception_groups',
      'inst_read_claim_overview', 'inst_read_claim_statement', 'inst_read_statement_collection', 'inst_read_open_receipts',
      'inst_read_bank_imports', 'inst_suggest_collection_matches', 'inst_read_settlement', 'inst_read_contractor_pay',
      'inst_read_settlement_overview') and pg_get_functiondef(p.oid) like '%array[''accountant'', ''admin'']%') <> 10 then
    raise exception 'not every phase 2-5 read was widened'; end if;
end;
$$;
set local role service_role;

-- 2. Settings: defaults, partial update, version conflict, range and keys.
do $$
declare s jsonb;
begin
  s := public.inst_read_settings(pg_temp.id('adm'));
  if (s->>'alertReservedDays', s->>'alertBankGapDays', s->>'alertExceptionDays', s->>'alertClaimOverdueDays') <> ('3', '7', '7', '2') then
    raise exception 'defaults %', s; end if;
  -- Ruling C20: the read also returns the VAT rate (read-only), four decimals as text.
  if s->>'vatRate' is distinct from '0.1500' or jsonb_typeof(s->'vatRate') <> 'string' then raise exception 'vatRate %', s; end if;
  s := public.inst_save_settings((s->>'version')::int, '{"alertReservedDays": 5}', pg_temp.id('acc'));
  if s->>'alertReservedDays' <> '5' or s->>'alertBankGapDays' <> '7' or s->>'startDate' <> '2026-12-01'
     or s->>'vatRate' is distinct from '0.1500' then raise exception 'save %', s; end if;
  insert into fx values ('settings_version', (s->>'version')::bigint);
end;
$$;
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"alertReservedDays":4}'', %s)', pg_temp.id('settings_version') - 1, pg_temp.id('acc')), 'INST_VERSION_CONFLICT');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"alertReservedDays":61}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"alertReservedDays":0}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"alertReservedDays":2.5}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"alertReservedDays":"4"}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{"startDate":"2026-01-01"}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_save_settings(%s, ''{}'', %s)', pg_temp.id('settings_version'), pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');

-- 3. Fixture for the screen reads: Alpha has claim rules, Beta has none (its claim is blocked PRICE_MISSING).
reset role;
create temp table base (name text primary key, v jsonb) on commit drop;
grant select, insert on base to service_role;
set local role service_role;
insert into base values ('box', public.inst_read_exception_box(pg_temp.id('acc'))),
  ('summary', public.inst_read_summary(pg_temp.id('acc'), date '2026-12-01', public.inst_riyadh_today()));
reset role;
set local session_replication_role = replica;
do $$
declare o bigint; i integer; src text[] := array['p6alpha', 'p6beta', 'p6alpha'];
begin
  for i in 1 .. 3 loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      provider_id, order_source_code, zamil_closure_status, completed_at, external_order_id)
      values ('[CHECK] p6 o' || i, '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', pg_temp.id('m1'), 'split', 2, 'Installation',
        src[i], src[i], 'none', ((date '2026-12-04' + i)::text || 'T09:00:00+03:00')::timestamptz, 'SO-P6-' || i) returning id into o;
    insert into fx values ('o' || i, o);
  end loop;
end;
$$;
set local session_replication_role = origin;
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); s public.installation_claim_statements; v jsonb;
begin
  perform public.inst_save_entity_source('p6alpha', pg_temp.id('a1'), acc);
  perform public.inst_save_entity_source('p6beta', pg_temp.id('a2'), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('a1'),
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'alpha agreement'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Delivery', 'customerAccountId', pg_temp.id('a1'),
    'basis', 'per_order', 'amount', '50.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'alpha delivery'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'contractorTechnicianId', pg_temp.id('m1'),
    'basis', 'per_unit', 'amount', '60.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'p6 contractor list'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_capture_accruals();
  -- o1 and o3 claims approved and issued on a weekly statement; o2 stays blocked.
  perform public.inst_approve_accruals((select jsonb_agg(jsonb_build_object('id', a.id, 'version', a.version)) from public.installation_accruals a
    where a.side = 'claim' and a.service_order_id in (pg_temp.id('o1'), pg_temp.id('o3'))), acc);
  perform public.inst_set_claim_cycle(pg_temp.id('a1'), 'weekly', acc);
  perform public.inst_prepare_claim_drafts();
  select * into strict s from public.installation_claim_statements where customer_account_id = pg_temp.id('a1') and status = 'draft';
  v := public.inst_issue_claim_statement(s.id, s.version,
    (select count(*)::int from public.inst_pending_claim_charges(s.customer_account_id, s.period_end)),
    (select public.inst_money(sum(p.amount + public.inst_claim_vat(p.amount, 0.15))) from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) p),
    gen_random_uuid(), repeat('b', 64), acc);
  insert into fx values ('st', s.id);
  perform public.inst_record_claim_delivery(s.id, 'email', 'ap@alpha.test', 'failed', '', acc);
  -- Two bank imports: 1-5 Dec (balances agree) and 9-12 Dec (closing off by 1.00); a 3-day gap 6-8 Dec.
  perform public.inst_import_bank_statement(jsonb_build_object('fileSha256', repeat('1', 64), 'fileName', 'a.csv', 'openingBalance', '0.00',
    'closingBalance', '460.00', 'lines', jsonb_build_array(
      jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-01', 'amount', '230.00', 'reference', 'P6-IN-1'),
      jsonb_build_object('lineNo', 2, 'direction', 'in', 'valueDate', '2026-12-05', 'amount', '230.00', 'reference', 'P6-IN-2'))),
    gen_random_uuid(), repeat('c', 64), acc);
  perform public.inst_import_bank_statement(jsonb_build_object('fileSha256', repeat('2', 64), 'fileName', 'b.csv', 'openingBalance', '460.00',
    'closingBalance', '561.00', 'lines', jsonb_build_array(
      jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-09', 'amount', '50.00', 'reference', 'P6-IN-3'),
      jsonb_build_object('lineNo', 2, 'direction', 'in', 'valueDate', '2026-12-12', 'amount', '50.00', 'reference', 'P6-IN-4'))),
    gen_random_uuid(), repeat('d', 64), acc);
  -- A third import starting the day after the second ends: adjacent periods are not a gap.
  perform public.inst_import_bank_statement(jsonb_build_object('fileSha256', repeat('3', 64), 'fileName', 'c.csv', 'lines', jsonb_build_array(
      jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-13', 'amount', '50.00', 'reference', 'P6-IN-5'))),
    gen_random_uuid(), repeat('f', 64), acc);
  -- o1's claim line collected in full from P6-IN-1.
  perform public.inst_allocate_collection((select id from public.finance_bank_transactions where bank_reference = public.inst_bank_reference('P6-IN-1')),
    s.id, (select jsonb_agg(l.id) from public.installation_claim_lines l where l.statement_id = s.id and l.service_order_id = pg_temp.id('o1')),
    '230.00', gen_random_uuid(), repeat('e', 64), acc);
end;
$$;

-- 4. Price rules: paging by id descending, side and status filters, usage counts.
do $$
declare r jsonb; first_id bigint;
begin
  r := public.inst_list_price_rules(pg_temp.id('adm'), 'claim', 'active', null, 1);
  if jsonb_array_length(r->'items') <> 1 or r->>'nextCursor' is null then raise exception 'rules page 1 %', r; end if;
  first_id := (r->'items'->0->>'ruleId')::bigint;
  if (r->>'nextCursor')::bigint <> first_id then raise exception 'cursor is the last id on the page %', r; end if;
  r := public.inst_list_price_rules(pg_temp.id('adm'), 'claim', 'active', first_id, 200);
  if exists (select 1 from jsonb_array_elements(r->'items') x where (x->>'ruleId')::bigint >= first_id) then raise exception 'page 2 overlaps %', r; end if;
  select x into r from jsonb_array_elements(public.inst_list_price_rules(pg_temp.id('acc'), 'claim', null, null, 200)->'items') x
    where x->>'sourceReference' = 'alpha agreement';
  if r->>'usedCount' <> '2' or r->>'amount' <> '100.00' or r->>'basis' <> 'per_unit' then raise exception 'alpha rule %', r; end if;
  if exists (select 1 from jsonb_array_elements(public.inst_list_price_rules(pg_temp.id('acc'), 'pay', null, null, 200)->'items') x
             where x->>'side' <> 'pay') then raise exception 'side filter'; end if;
end;
$$;
select pg_temp.expect(format('select public.inst_list_price_rules(%s, ''both'', null, null, 10)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_list_price_rules(%s, null, null, null, 10)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');

-- 5. Open accruals: filters, references, paging; approved and unknown filters refused.
do $$
declare r jsonb; one jsonb;
begin
  r := public.inst_list_accruals(pg_temp.id('acc'), jsonb_build_object('status', 'blocked', 'reason', 'PRICE_MISSING', 'sourceKey', 'p6beta'), null, 100);
  if jsonb_array_length(r->'items') <> 1 or r->'nextCursor' <> 'null'::jsonb then raise exception 'blocked %', r; end if;
  one := r->'items'->0;
  if one->>'orderReference' <> 'SO-P6-2' or one->>'side' <> 'claim' or one->'amount' <> 'null'::jsonb or one->>'quantity' <> '2' then
    raise exception 'blocked item %', one; end if;
  r := public.inst_list_accruals(pg_temp.id('adm'), jsonb_build_object('side', 'pay', 'status', 'suggested', 'contractorTechnicianId', pg_temp.id('m1'),
    'cityCode', 'riyadh'), null, 2);
  if jsonb_array_length(r->'items') <> 2 or r->>'nextCursor' is null or r->'items'->0->>'amount' <> '120.00' then raise exception 'pay page %', r; end if;
  r := public.inst_list_accruals(pg_temp.id('adm'), jsonb_build_object('side', 'pay', 'status', 'suggested', 'contractorTechnicianId', pg_temp.id('m1')),
    (r->>'nextCursor')::bigint, 2);
  if jsonb_array_length(r->'items') <> 1 or r->'nextCursor' <> 'null'::jsonb then raise exception 'pay page 2 %', r; end if;
  if jsonb_array_length(public.inst_list_accruals(pg_temp.id('acc'), '{"cityCode": null, "sourceKey": "p6alpha"}', null, 100)->'items') <> 0 then
    raise exception 'null city matched a city'; end if;
end;
$$;
select pg_temp.expect(format('select public.inst_list_accruals(%s, ''{"status":"approved"}'', null, 10)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_list_accruals(%s, ''{"nope":1}'', null, 10)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_list_accruals(%s, ''{"contractorTechnicianId":"1"}'', null, 10)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_list_accruals(%s, ''[]'', null, 10)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');

-- 6. Lookups: company accounts and top-level contractors by name; team members are not contractors.
do $$
declare r jsonb := public.inst_read_lookups(pg_temp.id('adm'));
begin
  if not r->'accounts' @> jsonb_build_array(jsonb_build_object('id', pg_temp.id('a1'), 'name', '[CHECK] Alpha'),
      jsonb_build_object('id', pg_temp.id('a2'), 'name', '[CHECK] Beta')) then raise exception 'accounts %', r->'accounts'; end if;
  if not r->'contractors' @> jsonb_build_array(jsonb_build_object('id', pg_temp.id('m1'), 'name', '[CHECK] contractor 1')) then
    raise exception 'contractors %', r->'contractors'; end if;
  if exists (select 1 from jsonb_array_elements(r->'contractors') x where x->>'name' = '[CHECK] member') then raise exception 'member listed'; end if;
  if jsonb_typeof(r->'bankProfiles') <> 'array' then raise exception 'profiles %', r; end if;
end;
$$;

-- 7. Exception box: all six kinds in order; the new blocked accrual, the failed delivery and two open receipts counted.
do $$
declare r jsonb := public.inst_read_exception_box(pg_temp.id('adm')); b jsonb := (select v from base where name = 'box');
  kinds text[]; delta integer;
begin
  select array_agg(c->>'kind' order by n) into kinds from jsonb_array_elements(r->'categories') with ordinality x(c, n);
  if kinds <> array['blocked_accruals', 'suggested_deductions', 'unallocated_receipts', 'unconfirmed_settlements', 'pending_corrections',
    'failed_deliveries'] then raise exception 'kinds %', kinds; end if;
  delta := (r->'categories'->0->>'count')::int - (b->'categories'->0->>'count')::int;
  if delta <> 1 then raise exception 'blocked delta %', delta; end if;
  if (r->'categories'->0->>'ageDays')::int < 0 or r->'categories'->0->>'oldestDate' is null then raise exception 'blocked age %', r; end if;
  -- P6-IN-1 is fully allocated; P6-IN-2 to -5 are open.
  delta := (r->'categories'->2->>'count')::int - (b->'categories'->2->>'count')::int;
  if delta <> 4 then raise exception 'receipts delta %', delta; end if;
  delta := (r->'categories'->5->>'count')::int - (b->'categories'->5->>'count')::int;
  if delta <> 1 then raise exception 'failed delivery delta %', delta; end if;
  -- A later successful delivery clears it.
  perform public.inst_record_claim_delivery(pg_temp.id('st'), 'email', 'ap@alpha.test', 'sent', '', pg_temp.id('acc'));
  r := public.inst_read_exception_box(pg_temp.id('adm'));
  if (r->'categories'->5->>'count')::int <> (b->'categories'->5->>'count')::int then raise exception 'failed delivery not cleared %', r; end if;
end;
$$;

-- 8. Summary: claimed = issued gross, collected = allocations, one 3-day bank gap, one mismatch of -1.00 (opening + movements - closing, the phase 4 convention).
do $$
declare r jsonb := public.inst_read_summary(pg_temp.id('adm'), date '2026-12-01', public.inst_riyadh_today());
  b jsonb := (select v from base where name = 'summary'); gross numeric;
begin
  select gross_total into gross from public.installation_claim_statements where id = pg_temp.id('st');
  if (r->>'claimed')::numeric - (b->>'claimed')::numeric <> gross or gross <> 460 then raise exception 'claimed % (gross %)', r, gross; end if;
  if (r->>'collected')::numeric - (b->>'collected')::numeric <> 230 then raise exception 'collected %', r; end if;
  if (r->>'unallocated')::numeric - (b->>'unallocated')::numeric <> 380 then raise exception 'unallocated %', r; end if;
  if not r->'bank'->'gaps' @> '[{"from": "2026-12-06", "to": "2026-12-08"}]' then raise exception 'gaps %', r->'bank'; end if;
  if exists (select 1 from jsonb_array_elements(r->'bank'->'gaps') g where g->>'from' in ('2026-12-01', '2026-12-09', '2026-12-10')) then
    raise exception 'covered days reported as gaps %', r->'bank'; end if;
  if exists (select 1 from jsonb_array_elements(r->'bank'->'gaps') g where (g->>'from')::date > (g->>'to')::date) then
    raise exception 'empty gap between adjacent imports %', r->'bank'; end if;
  if not r->'bank'->'mismatches' @> '[{"difference": "-1.00"}]' then raise exception 'mismatch %', r->'bank'; end if;
  if (r->>'oldestExceptionAgeDays') is null then raise exception 'age %', r; end if;
  r := public.inst_read_summary(pg_temp.id('acc'), null, null);
  if (r->>'to')::date <> public.inst_riyadh_today() or (r->>'to')::date - (r->>'from')::date <> 6 then raise exception 'default period %', r; end if;
end;
$$;
select pg_temp.expect(format('select public.inst_read_summary(%s, date ''2026-12-10'', date ''2026-12-01'')', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_read_summary(%s, date ''2025-01-01'', date ''2026-12-01'')', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_read_exception_box(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');

-- 9. Rule preview: forty Gamma orders blocked for a missing price are resolved by one rule; nothing persists.
reset role;
set local session_replication_role = replica;
do $$
declare acc bigint := pg_temp.id('acc'); g bigint; o bigint; i integer; tu bigint;
begin
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Gamma', 'registered', '300000000000023', '1010000003', '{"city": "Jeddah"}', acc, acc) returning id into g;
  insert into fx values ('a3', g);
  for i in 1 .. 40 loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      provider_id, order_source_code, zamil_closure_status, completed_at, external_order_id)
      values ('[CHECK] p6 g' || i, '0500000000', 'addr', 'Jeddah', 'jeddah', 'completed', pg_temp.id('m1'), 'split', 2, 'Installation',
        'p6gamma', 'p6gamma', 'none', timestamptz '2026-12-06 09:00:00+03' + make_interval(mins => i), 'SO-G-' || lpad(i::text, 2, '0'));
  end loop;
end;
$$;
set local session_replication_role = origin;
set local role service_role;
select public.inst_save_entity_source('p6gamma', pg_temp.id('a3'), pg_temp.id('acc'));
select public.inst_capture_accruals();
do $$
declare p jsonb; rule jsonb := jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('a3'),
  'basis', 'per_unit', 'amount', '150.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'gamma contract');
  rules_before bigint; acc_hash text; idem_before bigint;
begin
  if (select count(*) from public.installation_accruals where side = 'claim' and customer_account_id = pg_temp.id('a3') and block_reason = 'PRICE_MISSING') <> 40 then
    raise exception 'fixture: 40 blocked'; end if;
  select count(*) into rules_before from public.installation_price_rules;
  select md5(string_agg(a::text, ',' order by a.id)) into acc_hash from public.installation_accruals a;
  select count(*) into idem_before from public.aw_command_log;
  p := public.inst_preview_price_rule(rule, pg_temp.id('acc'));
  if p->'resolves' <> '{"count": 40, "total": "12000.00"}'::jsonb or (p->>'duplicate')::boolean or (p->'changes'->>'count')::int <> 0 then
    raise exception 'preview %', p; end if;
  if jsonb_array_length(p->'sample') <> 20 or p->'sample'->0->>'orderReference' <> 'SO-G-01' or p->'sample'->0->>'newAmount' <> '300.00'
     or p->'sample'->0->'oldAmount' <> 'null'::jsonb then raise exception 'sample %', p->'sample'->0; end if;
  if (select count(*) from public.installation_price_rules) <> rules_before
     or (select md5(string_agg(a::text, ',' order by a.id)) from public.installation_accruals a) <> acc_hash
     or (select count(*) from public.aw_command_log) <> idem_before then
    raise exception 'preview persisted something'; end if;
  -- The real rule and one capture agree with the preview.
  perform public.inst_create_price_rule(rule, gen_random_uuid(), repeat('a', 64), pg_temp.id('acc'));
  perform public.inst_capture_accruals(500);
  if (select (count(*), sum(amount)) from public.installation_accruals where side = 'claim' and customer_account_id = pg_temp.id('a3')
      and status = 'suggested') is distinct from (40::bigint, 12000.00::numeric) then raise exception 'capture differs from preview'; end if;
  -- Same scope and date again: reported as a duplicate, no counts.
  p := public.inst_preview_price_rule(rule, pg_temp.id('acc'));
  if not (p->>'duplicate')::boolean or p->'resolves' <> 'null'::jsonb then raise exception 'duplicate %', p; end if;
  -- A more specific pay rule (contractor + city) changes the three Riyadh pay prices from 120.00 to 140.00 each.
  p := public.inst_preview_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'contractorTechnicianId', pg_temp.id('m1'),
    'cityCode', 'riyadh', 'basis', 'per_unit', 'amount', '70.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'riyadh rate'), pg_temp.id('acc'));
  if p->'changes' <> '{"count": 3, "oldTotal": "360.00", "newTotal": "420.00"}'::jsonb or (p->'resolves'->>'count')::int <> 0 then
    raise exception 'changes %', p; end if;
end;
$$;
select pg_temp.expect(format('select public.inst_preview_price_rule(''{"side":"claim"}'', %s)', pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
select pg_temp.expect(format('select public.inst_preview_price_rule(%L, %s)', jsonb_build_object('side', 'claim', 'workType', 'Installation',
  'customerAccountId', pg_temp.id('a3'), 'basis', 'per_unit', 'amount', '-5.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'x y'), pg_temp.id('acc')),
  'AW_MONEY_FORMAT_INVALID');   -- the same refusal as inst_create_price_rule
select pg_temp.expect(format('select public.inst_preview_price_rule(''{}'', %s)', pg_temp.id('adm')), 'AW_ACTOR_INVALID');

select 'installation_accountant_reads ok';
rollback;
