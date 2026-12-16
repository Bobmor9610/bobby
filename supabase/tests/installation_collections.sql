-- supabase/tests/installation_collections.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_collections.sql
-- Fixture dates are early December 2026; cycle periods use the real date (valid on any run from 2026-12-16 on).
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
create function pg_temp.txn(p_ref text) returns bigint language sql stable as $$
  select id from public.finance_bank_transactions where bank_reference = p_ref $$;
create function pg_temp.avail(p_ref text) returns numeric language sql stable as $$
  select public.fin_source_available('bank_transaction', pg_temp.txn(p_ref)) $$;
create function pg_temp.line(p_order text) returns bigint language sql stable as $$
  select l.id from public.installation_claim_lines l where l.service_order_id = pg_temp.id(p_order) and l.kind = 'charge'
    and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id) order by l.id desc limit 1 $$;
create function pg_temp.import(p_sha text, p_opening text, p_closing text, p_lines jsonb) returns jsonb language sql as $$
  select public.inst_import_bank_statement(jsonb_build_object('fileSha256', p_sha, 'fileName', 'statement.csv',
    'openingBalance', p_opening, 'closingBalance', p_closing, 'lines', p_lines), gen_random_uuid(), repeat('a', 64), pg_temp.id('acc')) $$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.acc(text), pg_temp.approve(text), pg_temp.txn(text),
  pg_temp.avail(text), pg_temp.line(text), pg_temp.import(text, text, text, jsonb) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; tmu bigint; m1 bigint; zamil bigint; acme bigint; o bigint; i integer;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'col.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'col.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 1', tmu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Zamil', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into zamil;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Acme', 'registered', '300000000000013', '1010000002', '{"city": "Riyadh"}', acc, acc) returning id into acme;
  insert into fx values ('acc', acc), ('tmu', tmu), ('zamil', zamil), ('acme', acme);
  -- o1 5 Dec x2 (230.00 gross), o2 7 Dec x1 (115.00 gross).
  foreach i in array array[1, 2] loop
    insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
      provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at, external_order_id)
      values ('[CHECK] o' || i, '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', m1, 'split', 3 - i, 'Installation', 'zamil', 'zamil', 'closed',
        ((date '2026-12-03' + 2 * i)::text || 'T10:00:00+03:00')::timestamptz, ((date '2026-12-03' + 2 * i)::text || 'T09:00:00+03:00')::timestamptz,
        'SO-COL-' || i) returning id into o;
    insert into fx values ('o' || i, o);
  end loop;
end;
$$;
set local session_replication_role = origin;

do $$
declare tbl text;
begin
  foreach tbl in array array['finance_bank_import_profiles', 'finance_bank_imports', 'finance_bank_import_lines', 'installation_bank_assignments',
                             'installation_collection_allocations', 'installation_claim_line_adjustments'] loop
    if has_table_privilege('anon', 'public.' || tbl, 'select') or has_table_privilege('authenticated', 'public.' || tbl, 'select') then raise exception 'browser reads %', tbl; end if;
    if has_table_privilege('service_role', 'public.' || tbl, 'delete') then raise exception 'service_role deletes %', tbl; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass) then raise exception 'RLS off on %', tbl; end if;
  end loop;
end;
$$;

set local role service_role;

-- An issued Zamil statement s1: o1 230.00 + o2 115.00 = 345.00.
do $$
declare acc bigint := pg_temp.id('acc'); s public.installation_claim_statements; v jsonb;
begin
  perform public.inst_save_entity_source('zamil', pg_temp.id('zamil'), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('zamil'),
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Zamil agreement'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_capture_accruals();
  perform pg_temp.approve('o1'); perform pg_temp.approve('o2');
  perform public.inst_set_claim_cycle(pg_temp.id('zamil'), 'weekly', acc);
  perform public.inst_prepare_claim_drafts();
  select * into s from public.installation_claim_statements where customer_account_id = pg_temp.id('zamil') and status = 'draft';
  v := public.inst_issue_claim_statement(s.id, s.version, 2, '345.00', gen_random_uuid(), repeat('b', 64), acc);
  if v->>'grossTotal' <> '345.00' then raise exception 'fixture statement %', v; end if;
  insert into fx values ('s1', s.id);
end;
$$;

-- Bank profile and import: new lines, a fee without a reference, the balance equation, a replayed file, an overlapping
-- file, and a line recorded by hand earlier (the same transfer is one row across all paths).
do $$
declare v jsonb; acc bigint := pg_temp.id('acc'); num text := (select number from public.installation_claim_statements where id = pg_temp.id('s1'));
begin
  v := public.inst_save_bank_profile('Al Rajhi business CSV', 'alrajhi', '{"columns": {"date": ["Date"]}}', acc);
  if (public.inst_save_bank_profile('Al Rajhi business CSV', 'alrajhi', '{"columns": {"date": ["Date"]}}', acc)->>'version')::int <> 1 then
    raise exception 'same profile must not advance'; end if;
  perform pg_temp.expect(format('select public.inst_save_bank_profile(%L, %L, %L, %s)', 'x', 'alrajhi', '{}', acc), 'INST_PAYLOAD_INVALID');

  v := pg_temp.import(repeat('1', 64), '1000.00', '1410.00', jsonb_build_array(
    jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-10', 'amount', '345.00', 'reference', 'TRF-001',
      'counterparty', 'ZAMIL', 'description', 'payment ' || num, 'balance', '1345.00'),
    jsonb_build_object('lineNo', 2, 'direction', 'out', 'valueDate', '2026-12-10', 'amount', '50.00', 'reference', '',
      'description', 'bank fee', 'balance', '1295.00'),
    jsonb_build_object('lineNo', 3, 'direction', 'in', 'valueDate', '2026-12-11', 'amount', '115.00', 'reference', 'TRF 002',
      'description', 'transfer', 'balance', '1410.00')));
  if (v->>'newCount')::int <> 3 or v->>'balanceCheck' <> 'ok' or v->>'periodFrom' <> '2026-12-10' or v->>'periodTo' <> '2026-12-11' then
    raise exception 'import %', v; end if;
  if (select count(*) from public.finance_bank_transactions where bank_reference like 'AUTO%') <> 1 then raise exception 'synthetic reference'; end if;
  if (select purpose from public.finance_bank_transactions where id = pg_temp.txn('TRF001')) <> 'unknown' then raise exception 'purpose'; end if;

  v := pg_temp.import(repeat('1', 64), '1000.00', '1410.00', '[{"lineNo": 1}]');
  if v->>'alreadyImported' <> 'true' or (v->>'newCount')::int <> 3 then raise exception 'same file must replay: %', v; end if;

  v := pg_temp.import(repeat('2', 64), '1295.00', '1500.00', jsonb_build_array(
    jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-11', 'amount', '115.00', 'reference', 'trf002', 'description', 'transfer'),
    jsonb_build_object('lineNo', 2, 'direction', 'in', 'valueDate', '2026-12-12', 'amount', '20.00', 'reference', 'DUP-1', 'description', 'x'),
    jsonb_build_object('lineNo', 3, 'direction', 'in', 'valueDate', '2026-12-12', 'amount', '20.00', 'reference', 'DUP1', 'description', 'x')));
  if (v->>'newCount')::int <> 1 or (v->>'existingCount')::int <> 2 or v->>'balanceCheck' <> 'mismatch' or v->>'balanceDifference' <> '-50.00' then
    raise exception 'overlap import %', v; end if;
  if (select count(distinct bank_transaction_id) from public.finance_bank_import_lines l join public.finance_bank_imports i on i.id = l.import_id
      where i.file_sha256 = repeat('2', 64) and l.line_no in (2, 3)) <> 1 then raise exception 'in-file duplicate made two transfers'; end if;
  v := pg_temp.import(repeat('3', 64), null, null, jsonb_build_array(
    jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-12', 'amount', '5.00', 'reference', 'R5')));
  if v->>'balanceCheck' <> 'unavailable' then raise exception 'no balances %', v; end if;

  perform pg_temp.expect(format($q$select pg_temp.import(%L, null, null, '[{"lineNo": 1, "direction": "in", "valueDate": "2099-01-01", "amount": "1.00", "reference": "F1"}]')$q$, repeat('4', 64)), 'INST_IMPORT_INVALID');
  perform pg_temp.expect(format($q$select pg_temp.import(%L, null, null, '[{"lineNo": 1, "direction": "in", "valueDate": "2026-12-01", "amount": "1.5", "reference": "F1"}]')$q$, repeat('4', 64)), 'INST_IMPORT_INVALID');
  perform pg_temp.expect(format($q$select pg_temp.import(%L, null, null, '[{"lineNo": 1, "direction": "in", "valueDate": "2026-12-01", "amount": "1.00", "reference": "F1"}, {"lineNo": 1, "direction": "in", "valueDate": "2026-12-01", "amount": "2.00", "reference": "F2"}]')$q$, repeat('4', 64)), 'INST_IMPORT_INVALID');
  -- The same transfer typed by hand after the import is refused by the existing command.
  perform pg_temp.expect(format($q$select public.fin_record_bank_transaction('in', '2026-12-10', '345.00', 'TRF001', 'Zamil', 'customer_receipt', %s, null, null, gen_random_uuid(), repeat('c', 64), %s)$q$, pg_temp.id('zamil'), acc), 'FIN_BANK_TRANSACTION_EXISTS');
  if jsonb_array_length(public.inst_read_bank_imports(acc)) <> 3 then raise exception 'imports read'; end if;
end;
$$;

-- Suggestions: the statement number in the text and the exact amount.
do $$
declare v jsonb;
begin
  v := public.inst_suggest_collection_matches(pg_temp.txn('TRF001'), pg_temp.id('acc'));
  if jsonb_array_length(v->'candidates') <> 1 or v->'candidates'->0->>'numberHit' <> 'true' or v->'candidates'->0->>'amountHit' <> 'true'
     or (v->'candidates'->0->>'statementId')::bigint <> pg_temp.id('s1') then raise exception 'suggestions %', v; end if;
  v := public.inst_suggest_collection_matches(pg_temp.txn('TRF002'), pg_temp.id('acc'));
  if jsonb_array_length(v->'candidates') <> 0 then raise exception 'a 115.00 transfer matches no statement due: %', v; end if;
end;
$$;

-- Allocation: 300.00 over s1 pays o1 (oldest) fully and o2 partly; only o1 counts as collected.
do $$
declare v jsonb; acc bigint := pg_temp.id('acc');
begin
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF001'), pg_temp.id('s1'), '346.00', repeat('d', 64), acc), 'INST_ALLOCATION_EXCEEDS_SOURCE');
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, %L, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF001'), pg_temp.id('s1'), '[999999]', '10.00', repeat('d', 64), acc), 'INST_LINE_NOT_FOUND');
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF001'), pg_temp.id('s1'), '10.00', repeat('d', 64), pg_temp.id('tmu')), 'AW_ACTOR_INVALID');
  v := public.inst_allocate_collection(pg_temp.txn('TRF001'), pg_temp.id('s1'), null, '300.00', gen_random_uuid(), repeat('d', 64), acc);
  if v->>'available' <> '45.00' or v->>'statementDue' <> '45.00' or jsonb_array_length(v->'allocations') <> 2 then raise exception 'allocate %', v; end if;
  if public.inst_order_collection_status(pg_temp.id('o1')) <> 'collected' or public.inst_order_collection_status(pg_temp.id('o2')) <> 'partial' then
    raise exception 'collection status % %', public.inst_order_collection_status(pg_temp.id('o1')), public.inst_order_collection_status(pg_temp.id('o2')); end if;
  if public.inst_bank_account_of(pg_temp.txn('TRF001')) <> pg_temp.id('zamil') then raise exception 'transfer not attached by the allocation'; end if;
  if pg_temp.avail('TRF001') <> 45.00 then raise exception 'shared available must include installation allocations'; end if;
  -- More than due is refused; the money already allocated cannot move to another account.
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF002'), pg_temp.id('s1'), '46.00', repeat('d', 64), acc), 'INST_ALLOCATION_EXCEEDS_DUE');
  perform pg_temp.expect(format('select public.inst_assign_bank_transaction(%s, %s, %s)', pg_temp.txn('TRF001'), pg_temp.id('acme'), acc), 'INST_SOURCE_IN_USE');
  perform public.inst_assign_bank_transaction(pg_temp.txn('TRF002'), pg_temp.id('acme'), acc);
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF002'), pg_temp.id('s1'), '10.00', repeat('d', 64), acc), 'INST_ACCOUNT_MISMATCH');
  perform public.inst_assign_bank_transaction(pg_temp.txn('TRF002'), pg_temp.id('zamil'), acc);
  -- An outgoing transfer is never a collection.
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', (select id from public.finance_bank_transactions where bank_reference like 'AUTO%'), pg_temp.id('s1'), '10.00', repeat('d', 64), acc), 'INST_SOURCE_NOT_FOUND');
end;
$$;

-- Short payment: a dispute keeps the line due; a write-off closes it (never more than due).
do $$
declare v jsonb; acc bigint := pg_temp.id('acc'); l bigint := pg_temp.line('o2');
begin
  perform pg_temp.expect(format('select public.inst_record_line_adjustment(%s, %L, %L, %L, %s)', l, 'dispute', '45.00', '', acc), 'INST_REASON_REQUIRED');
  v := public.inst_record_line_adjustment(l, 'dispute', '45.00', 'Zamil late-installation penalty', acc);
  if v->>'status' <> 'partial' or v->>'due' <> '45.00' or v->>'disputed' <> '45.00' then raise exception 'dispute %', v; end if;
  v := public.inst_record_line_adjustment(l, 'dispute_cleared', null, 'agreed with Zamil', acc);
  if v->>'disputed' <> '0.00' then raise exception 'cleared %', v; end if;
  perform pg_temp.expect(format('select public.inst_record_line_adjustment(%s, %L, %L, %L, %s)', l, 'write_off', '45.01', 'penalty accepted', acc), 'INST_ALLOCATION_EXCEEDS_DUE');
  v := public.inst_record_line_adjustment(l, 'write_off', '45.00', 'penalty accepted', acc);
  if v->>'status' <> 'written_off' or v->>'due' <> '0.00' then raise exception 'write-off %', v; end if;
  if public.inst_order_collection_status(pg_temp.id('o2')) <> 'written_off' then raise exception 'o2 must not count as collected'; end if;
  perform pg_temp.expect(format('select public.inst_allocate_collection(%s, %s, null, %L, gen_random_uuid(), %L, %s)', pg_temp.txn('TRF001'), pg_temp.id('s1'), '45.00', repeat('d', 64), acc), 'INST_NOTHING_DUE');
  v := public.inst_read_statement_collection(pg_temp.id('s1'), acc);
  if v->>'due' <> '0.00' or jsonb_array_length(v->'lines') <> 2 then raise exception 'statement collection %', v; end if;
end;
$$;

-- A paid order reopened: the correction credits it and releases its money to the entity's credit, insert-only.
do $$
declare v jsonb; acc bigint := pg_temp.id('acc');
begin
  reset role;
  update public.service_orders set status = 'in_transit', zamil_closure_status = 'requested', completed_at = null where id = pg_temp.id('o1');
  set local role service_role;
  perform public.inst_capture_accruals();
  v := public.inst_issue_claim_correction(pg_temp.id('s1'), 1, '230.00', gen_random_uuid(), repeat('e', 64), acc);
  if v->>'grossTotal' <> '-230.00' then raise exception 'correction %', v; end if;
  if pg_temp.avail('TRF001') <> 275.00 then raise exception 'release: available %', pg_temp.avail('TRF001'); end if;
  if (select count(*) from public.installation_collection_allocations where kind = 'release') <> 1 then raise exception 'release rows'; end if;
  if public.inst_order_collection_status(pg_temp.id('o1')) <> 'not_billed' then raise exception 'credited order status'; end if;
  -- Closed and approved again: billed in a new statement s2 (a past period that does not overlap s1's start).
  reset role;
  update public.service_orders set status = 'completed', zamil_closure_status = 'closed', completed_at = '2026-12-09T09:00:00+03:00',
    zamil_closed_at = '2026-12-09T10:00:00+03:00' where id = pg_temp.id('o1');
  set local role service_role;
  perform public.inst_capture_accruals();
  perform pg_temp.approve('o1');
end;
$$;

-- Automatic matching: off by default; when on, a transfer whose text names one statement due exactly its amount is
-- allocated in full, and nothing else is touched.
do $$
declare v jsonb; s2 bigint; num text; acc bigint := pg_temp.id('acc');
begin
  insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
    values (pg_temp.id('zamil'), 'regular', date '2026-12-07', date '2026-12-12') returning id into s2;
  v := public.inst_issue_claim_statement(s2, 1, 1, '230.00', gen_random_uuid(), repeat('f', 64), acc);
  num := v->>'number';
  insert into fx values ('s2', s2);
  perform pg_temp.import(repeat('5', 64), null, null, jsonb_build_array(
    jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-13', 'amount', '230.00', 'reference', 'TRF-777',
      'description', 'ZAMIL settlement ' || num)));
  v := public.inst_auto_match_collections();
  if v->>'enabled' <> 'false' or (v->>'matched')::int <> 0 then raise exception 'auto match must be off by default: %', v; end if;
  reset role;
  update public.installation_settings set auto_match_enabled = true, version = version + 1;
  set local role service_role;
  v := public.inst_auto_match_collections();
  if (v->>'matched')::int <> 1 then raise exception 'auto match %', v; end if;
  if public.inst_statement_due(s2) <> 0 or pg_temp.avail('TRF777') <> 0 then raise exception 'auto match did not pay s2'; end if;
  if pg_temp.avail('TRF001') <> 275.00 or pg_temp.avail('TRF002') <> 115.00 then raise exception 'auto match touched another transfer'; end if;
  if not (select automatic from public.installation_bank_assignments where bank_transaction_id = pg_temp.txn('TRF777')) then
    raise exception 'automatic assignment not marked'; end if;
  if (public.inst_auto_match_collections()->>'matched')::int <> 0 then raise exception 'second auto match changed something'; end if;
end;
$$;

-- Tampering as the Worker role.
do $$
declare a bigint := (select min(id) from public.installation_collection_allocations where kind = 'allocate');
  credited bigint := (select corrects_line_id from public.installation_claim_lines where kind = 'reversal' limit 1);
begin
  perform pg_temp.expect(format('update public.installation_collection_allocations set amount = 1 where id = %s', a), 'permission denied');
  perform pg_temp.expect(format('delete from public.installation_collection_allocations where id = %s', a), 'permission denied');
  perform pg_temp.expect(format('update public.finance_bank_imports set new_count = 0 where true'), 'permission denied');
  perform pg_temp.expect(format($q$insert into public.installation_collection_allocations (group_id, kind, bank_transaction_id, claim_line_id, amount, allocated_by_user_id)
    values (gen_random_uuid(), 'allocate', %s, %s, 1, %s)$q$, pg_temp.txn('TRF001'), credited, pg_temp.id('acc')), 'INST_NOTHING_DUE');
  perform pg_temp.expect(format($q$insert into public.installation_collection_allocations (group_id, kind, bank_transaction_id, claim_line_id, releases_allocation_id, amount, allocated_by_user_id)
    select gen_random_uuid(), 'release', bank_transaction_id, claim_line_id, id, -1, %s from public.installation_collection_allocations
    where kind = 'allocate' and not exists (select 1 from public.installation_collection_allocations r where r.releases_allocation_id = installation_collection_allocations.id) limit 1$q$,
    pg_temp.id('acc')), 'INST_PAYLOAD_INVALID');
end;
$$;

-- Invariants: no transfer used beyond its amount; no line allocated beyond its gross; releases cancel whole allocations.
do $$
begin
  if exists (select 1 from public.finance_bank_transactions t where t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) < 0) then
    raise exception 'transfer over-used'; end if;
  if exists (select 1 from public.installation_claim_lines l where l.kind = 'charge' and public.inst_live_allocated(l.id) > l.gross_amount) then
    raise exception 'line over-allocated'; end if;
  if exists (select 1 from public.installation_collection_allocations r join public.installation_collection_allocations a on a.id = r.releases_allocation_id
             where r.amount <> -a.amount) then raise exception 'partial release'; end if;
end;
$$;

reset role;
do $$
begin
  set constraints all immediate;
  perform pg_temp.expect('delete from public.installation_collection_allocations', 'append-only');
  perform pg_temp.expect('truncate public.finance_bank_import_lines cascade', 'append-only');
end;
$$;

select 'installation_collections: ok';
rollback;
