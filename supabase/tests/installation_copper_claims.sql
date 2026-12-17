-- supabase/tests/installation_copper_claims.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   bash supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_copper_claims.sql
-- Task 1 (copper A): claim tables, record and cancel.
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
grant execute on function pg_temp.expect(text, text), pg_temp.id(text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; adm bigint; tu bigint; tu2 bigint; m1 bigint; t1 bigint; t2 bigint; zacct bigint; z1 bigint; n1 bigint; rc bigint; z2 bigint; z3 bigint; rc2 bigint; rbad bigint; roth bigint; rc3 bigint; z4 bigint; z5 bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'cu.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'cu.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cm', 'cu.cm@local.test', 'x', 'technician', 'active') returning id into tu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor', tu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'cu.tech@local.test', 'x', 'technician', 'active') returning id into tu;
  insert into public.technicians (name, user_id, team_role, phone, zone, manager_technician_id) values ('[CHECK] member', tu, 'member', '0500000001', 'E2E', m1) returning id into t1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech2', 'cu.tech2@local.test', 'x', 'technician', 'active') returning id into tu2;
  insert into public.technicians (name, user_id, team_role, phone, zone, manager_technician_id) values ('[CHECK] member2', tu2, 'member', '0500000002', 'E2E', m1) returning id into t2;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Zamil', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into zacct;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at, external_order_id)
    values ('[CHECK] z1', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t1, 'split', 2, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-12-05T10:00:00+03:00'::timestamptz, '2026-12-05T09:00:00+03:00'::timestamptz, 'SO-CU-1') returning id into z1;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, completed_at, external_order_id)
    values ('[CHECK] n1', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t1, 'split', 2, 'Installation', 'acme', 'acme', 'none',
      '2026-12-05T09:00:00+03:00'::timestamptz, 'SO-CU-2') returning id into n1;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/1/' || gen_random_uuid() || '/' || repeat('a', 64) || '.jpg', 'receipt.jpg', 'image/jpeg', 1000,
      repeat('a', 64), tu) returning id into rc;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, external_order_id)
    values ('[CHECK] z2', '0500000000', 'addr', 'Riyadh', 'riyadh', 'in_progress', t1, 'split', 2, 'Installation', 'zamil', 'zamil', 'none', 'SO-CU-3') returning id into z2;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, external_order_id)
    values ('[CHECK] z3', '0500000000', 'addr', 'Riyadh', 'riyadh', 'in_progress', null, 'split', 2, 'Installation', 'zamil', 'zamil', 'none', 'SO-CU-4') returning id into z3;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/2/' || gen_random_uuid() || '/' || repeat('b', 64) || '.jpg', 'r2.jpg', 'image/jpeg', 1000, repeat('b', 64), tu) returning id into rc2;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('bank_proof', 'finance/bank_proof/3/' || gen_random_uuid() || '/' || repeat('c', 64) || '.jpg', 'r3.jpg', 'image/jpeg', 1000, repeat('c', 64), tu) returning id into rbad;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/4/' || gen_random_uuid() || '/' || repeat('d', 64) || '.jpg', 'r4.jpg', 'image/jpeg', 1000, repeat('d', 64), tu2) returning id into roth;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/5/' || gen_random_uuid() || '/' || repeat('e', 64) || '.jpg', 'r5.jpg', 'image/jpeg', 1000, repeat('e', 64), tu) returning id into rc3;
  -- F13: cancelled Zamil orders of the technician ('canceled' is the order status; 'cancelled' the legacy spelling)
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, external_order_id)
    values ('[CHECK] z4', '0500000000', 'addr', 'Riyadh', 'riyadh', 'canceled', t1, 'split', 2, 'Installation', 'zamil', 'zamil', 'none', 'SO-CU-5') returning id into z4;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, external_order_id)
    values ('[CHECK] z5', '0500000000', 'addr', 'Riyadh', 'riyadh', 'cancelled', t1, 'split', 2, 'Installation', 'zamil', 'zamil', 'none', 'SO-CU-6') returning id into z5;
  insert into fx values ('z4', z4), ('z5', z5);
  insert into fx values ('z2', z2), ('z3', z3), ('rcpt2', rc2), ('rbad', rbad), ('roth', roth), ('rcpt3', rc3);
  insert into fx values ('acc', acc), ('adm', adm), ('tech', tu), ('tech2', tu2), ('contractor', m1), ('zacct', zacct), ('z1', z1), ('n1', n1), ('rcpt', rc);
end;
$$;
set local session_replication_role = origin;

do $$
begin
  if has_table_privilege('anon', 'public.installation_copper_claims', 'select') or has_table_privilege('authenticated', 'public.installation_copper_claims', 'select') then
    raise exception 'browser reads installation_copper_claims'; end if;
  if has_table_privilege('service_role', 'public.installation_copper_claims', 'delete') then raise exception 'service_role deletes claims'; end if;
  if has_table_privilege('service_role', 'public.installation_copper_claim_events', 'update') then raise exception 'service_role updates events'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.installation_copper_claims'::regclass) then raise exception 'RLS off on claims'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.installation_copper_claim_events'::regclass) then raise exception 'RLS off on events'; end if;
  if has_function_privilege('authenticated', 'public.inst_record_copper_claim(bigint, text, text, bigint, text, uuid, text, bigint, text)', 'execute') then
    raise exception 'browser executes inst_record_copper_claim'; end if;
  if has_function_privilege('authenticated', 'public.inst_copper_order_parties(bigint)', 'execute') then raise exception 'browser executes inst_copper_order_parties'; end if;
  if has_function_privilege('authenticated', 'public.inst_copper_record_preflight(bigint, bigint)', 'execute')
     or has_function_privilege('anon', 'public.inst_copper_record_preflight(bigint, bigint)', 'execute')
     or not has_function_privilege('service_role', 'public.inst_copper_record_preflight(bigint, bigint)', 'execute') then
    raise exception 'inst_copper_record_preflight grants'; end if;
  if has_function_privilege('authenticated', 'public.inst_cancel_copper_claim(bigint, integer, text, bigint)', 'execute') then
    raise exception 'browser executes inst_cancel_copper_claim'; end if;
end;
$$;

set local role service_role;
do $$
declare v jsonb; cid bigint; k uuid := gen_random_uuid(); c public.installation_copper_claims;
begin
  -- No 'zamil' entity source yet: no account to bill.
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''9'',64), %s)',
    pg_temp.id('z2'), pg_temp.id('rcpt2'), pg_temp.id('tech')), 'INST_COPPER_NO_ACCOUNT');
  -- Ruling C11: the preflight raises the same code, writes nothing.
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z2'), pg_temp.id('tech')), 'INST_COPPER_NO_ACCOUNT');
  perform public.inst_save_entity_source('zamil', pg_temp.id('zacct'), pg_temp.id('acc'));
  -- Preflight (C11): one pass and every reachable refusal, with no claim, event or file written.
  v := public.inst_copper_record_preflight(pg_temp.id('z1'), pg_temp.id('tech'));
  if not (v ->> 'ok')::boolean or (v ->> 'serviceOrderId')::bigint <> pg_temp.id('z1') or (v ->> 'contractorTechnicianId')::bigint <> pg_temp.id('contractor')
     or (v ->> 'customerAccountId')::bigint <> pg_temp.id('zacct') then raise exception 'preflight pass: %', v; end if;
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', 0, pg_temp.id('tech')), 'INST_COPPER_NOT_FOUND');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', 9007199254740991, pg_temp.id('tech')), 'INST_COPPER_NOT_FOUND');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('n1'), pg_temp.id('tech')), 'INST_COPPER_NOT_ZAMIL');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z1'), pg_temp.id('tech2')), 'INST_COPPER_NOT_YOURS');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z3'), pg_temp.id('tech')), 'INST_COPPER_NOT_YOURS');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z1'), pg_temp.id('acc')), 'AW_ACTOR_INVALID');
  -- F13: a cancelled order (either spelling) is refused; another technician still gets NOT_YOURS first
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z4'), pg_temp.id('tech')), 'INST_COPPER_ORDER_CLOSED');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z5'), pg_temp.id('tech')), 'INST_COPPER_ORDER_CLOSED');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z4'), pg_temp.id('tech2')), 'INST_COPPER_NOT_YOURS');
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''1'',64), %s)',
    pg_temp.id('z4'), pg_temp.id('rcpt3'), pg_temp.id('tech')), 'INST_COPPER_ORDER_CLOSED');
  perform pg_temp.expect(format('select public.inst_copper_record_preflight(%s, %s)', pg_temp.id('z1'), pg_temp.id('adm')), 'AW_ACTOR_INVALID');
  if (select count(*) from public.installation_copper_claims) <> 0 or (select count(*) from public.installation_copper_claim_events) <> 0 then
    raise exception 'preflight wrote a claim'; end if;

  v := public.inst_record_copper_claim(pg_temp.id('z1'), '12.50', '300.00', pg_temp.id('rcpt'), 'pipe 1/4+1/2', k, repeat('a', 64), pg_temp.id('tech'));
  if v ->> 'status' <> 'recorded' or (v ->> 'version')::int <> 1 then raise exception 'record failed: %', v; end if;
  cid := (v ->> 'claimId')::bigint;
  insert into fx values ('c1', cid);
  -- replay with the same key returns the same claim
  v := public.inst_record_copper_claim(pg_temp.id('z1'), '12.50', '300.00', pg_temp.id('rcpt'), 'pipe 1/4+1/2', k, repeat('a', 64), pg_temp.id('tech'));
  if (v ->> 'claimId')::bigint <> cid or not (v ->> 'replayed')::boolean then raise exception 'replay failed: %', v; end if;
  if (select count(*) from public.installation_copper_claims) <> 1 then raise exception 'replay created a second claim'; end if;

  select * into c from public.installation_copper_claims where id = cid;
  if c.contractor_technician_id <> pg_temp.id('contractor') then raise exception 'contractor not resolved: %', c.contractor_technician_id; end if;
  if c.customer_account_id <> pg_temp.id('zacct') then raise exception 'account not resolved: %', c.customer_account_id; end if;
  if c.meters <> 12.50 or c.receipt_amount <> 300.00 or c.status <> 'recorded' or c.version <> 1 then raise exception 'claim row wrong'; end if;
  if (select count(*) from public.installation_copper_claim_events where claim_id = cid and kind = 'recorded') <> 1 then raise exception 'recorded event missing'; end if;

  -- refusals
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''b'',64), %s)',
    pg_temp.id('n1'), pg_temp.id('rcpt'), pg_temp.id('tech')), 'INST_COPPER_NOT_ZAMIL');
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''c'',64), %s)',
    pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('tech2')), 'INST_COPPER_NOT_YOURS');
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''0.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''d'',64), %s)',
    pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('tech')), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''e'',64), %s)',
    pg_temp.id('z1'), pg_temp.id('rcpt'), pg_temp.id('adm')), 'AW_ACTOR_INVALID');

  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''8'',64), %s)',
    pg_temp.id('z2'), pg_temp.id('rbad'), pg_temp.id('tech')), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''7'',64), %s)',
    pg_temp.id('z2'), pg_temp.id('roth'), pg_temp.id('tech')), 'INST_PAYLOAD_INVALID');
  -- the order's technician is null: the technician is not on it (NO_CONTRACTOR is unreachable through record; see parties below)
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''6'',64), %s)',
    pg_temp.id('z3'), pg_temp.id('rcpt3'), pg_temp.id('tech')), 'INST_COPPER_NOT_YOURS');
  if (select p.contractor_technician_id from public.inst_copper_order_parties(pg_temp.id('z3')) p) is not null then raise exception 'z3 has a contractor'; end if;
  -- in-progress Zamil order (not closed, no accruals): recorded, account from the zamil entity source
  v := public.inst_record_copper_claim(pg_temp.id('z2'), '3.00', '90.00', pg_temp.id('rcpt2'), '', gen_random_uuid(), repeat('5', 64), pg_temp.id('tech'));
  insert into fx values ('c2', (v ->> 'claimId')::bigint);
  if (select customer_account_id from public.installation_copper_claims where id = pg_temp.id('c2')) <> pg_temp.id('zacct') then raise exception 'in-progress account'; end if;
  -- one receipt backs one live claim
  perform pg_temp.expect(format('select public.inst_record_copper_claim(%s, ''1.00'', ''10.00'', %s, '''', gen_random_uuid(), repeat(''4'',64), %s)',
    pg_temp.id('z1'), pg_temp.id('rcpt2'), pg_temp.id('tech')), 'INST_PAYLOAD_INVALID');
  -- another technician cannot cancel it; the accountant can
  perform pg_temp.expect(format('select public.inst_cancel_copper_claim(%s, 1, ''not mine to cancel'', %s)', pg_temp.id('c2'), pg_temp.id('tech2')), 'INST_COPPER_NOT_FOUND');
  v := public.inst_cancel_copper_claim(pg_temp.id('c2'), 1, 'accountant cancels', pg_temp.id('acc'));
  if v ->> 'status' <> 'cancelled' then raise exception 'accountant cancel failed: %', v; end if;

  -- Ruling C9: the technician attaches the receipt through fin_attach_file (the Worker's key: finance/<purpose>/<user>/<key>/<sha>.<ext>),
  -- then records the claim with the returned file id. Other accountant-only purposes stay refused for a technician.
  v := public.fin_attach_file('copper_receipt', format('finance/copper_receipt/%s/%s/%s.png', pg_temp.id('tech'), gen_random_uuid(), repeat('3', 64)),
    'receipt.png', 'image/png', 2048, repeat('3', 64), pg_temp.id('tech'), 'req-c9');
  if (v ->> 'replayed')::boolean or (select purpose from public.finance_files where id = (v ->> 'id')::bigint) <> 'copper_receipt'
     or (select uploaded_by_user_id from public.finance_files where id = (v ->> 'id')::bigint) <> pg_temp.id('tech') then
    raise exception 'technician copper receipt attach failed: %', v; end if;
  perform pg_temp.expect(format('select public.fin_attach_file(''bank_proof'', %L, ''p.png'', ''image/png'', 2048, repeat(''2'', 64), %s)',
    format('finance/bank_proof/%s/%s/%s.png', pg_temp.id('tech'), gen_random_uuid(), repeat('2', 64)), pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.fin_attach_file(''company_approval'', %L, ''p.pdf'', ''application/pdf'', 2048, repeat(''2'', 64), %s)',
    format('finance/company_approval/%s/%s/%s.pdf', pg_temp.id('tech'), gen_random_uuid(), repeat('2', 64)), pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  v := public.inst_record_copper_claim(pg_temp.id('z1'), '2.00', '60.00', (v ->> 'id')::bigint, 'attached via fin_attach_file',
    gen_random_uuid(), repeat('3', 64), pg_temp.id('tech'));
  if v ->> 'status' <> 'recorded' then raise exception 'record with attached receipt failed: %', v; end if;
  v := public.inst_cancel_copper_claim((v ->> 'claimId')::bigint, 1, 'C9 check cleanup', pg_temp.id('tech'));

  -- cancel: wrong version refused, then by the technician while recorded, then again refused
  perform pg_temp.expect(format('select public.inst_cancel_copper_claim(%s, 5, ''recorded by mistake'', %s)', cid, pg_temp.id('tech')), 'INST_VERSION_CONFLICT');
  v := public.inst_cancel_copper_claim(cid, 1, 'recorded by mistake', pg_temp.id('tech'));
  if v ->> 'status' <> 'cancelled' or (v ->> 'version')::int <> 2 then raise exception 'cancel failed: %', v; end if;
  perform pg_temp.expect(format('select public.inst_cancel_copper_claim(%s, 2, ''again please'', %s)', cid, pg_temp.id('tech')), 'INST_COPPER_STATE');
end;
$$;

-- Task 2: submit, Zamil decision, final decision.
reset role;
create function pg_temp.claim(p_name text) returns bigint language plpgsql as $$
declare j jsonb; rf bigint;
begin
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/9/' || gen_random_uuid() || '/' || repeat('f', 64) || '.jpg', 'r.jpg', 'image/jpeg', 1000,
      repeat('f', 64), pg_temp.id('tech')) returning id into rf;
  j := public.inst_record_copper_claim(pg_temp.id('z1'), '10.00', '300.00', rf, '', gen_random_uuid(), repeat('f', 64), pg_temp.id('tech'));
  insert into fx values (p_name, (j->>'claimId')::bigint);
  return (j->>'claimId')::bigint;
end;
$$;
create function pg_temp.v(p_name text) returns integer language sql stable as $$
  select version from public.installation_copper_claims where id = pg_temp.id(p_name) $$;
grant execute on function pg_temp.claim(text), pg_temp.v(text) to service_role;
grant insert on public.finance_files to service_role;
grant usage on all sequences in schema public to service_role;
set local role service_role;
do $$
declare
  a text := repeat('a', 64); acc bigint := pg_temp.id('acc'); j jsonb; c public.installation_copper_claims; k uuid := gen_random_uuid();
begin
  -- a: approved 300 of 300 -> final approved, reimburse 300, bearer none
  perform pg_temp.claim('a');
  perform public.inst_submit_copper_claim(pg_temp.id('a'), pg_temp.v('a'), 'ZM-1001', gen_random_uuid(), a, acc);
  j := public.inst_record_copper_decision(pg_temp.id('a'), pg_temp.v('a'), 'approved', '300.00', '', gen_random_uuid(), a, acc);
  if j ->> 'status' <> 'zamil_approved' then raise exception 'decision approved: %', j; end if;
  perform pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''company'', ''why not'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('a'), pg_temp.v('a'), acc), 'INST_PAYLOAD_INVALID');
  j := public.inst_finalize_copper_claim(pg_temp.id('a'), pg_temp.v('a'), 'receipt', '', gen_random_uuid(), a, acc);
  if j ->> 'reimbursementAmount' <> '300.00' or j ->> 'bearer' <> 'none' or j ->> 'outcome' <> 'approved' then raise exception 'approved final wrong: %', j; end if;

  -- p: partial 200 of 300, choice approved -> reimburse 200, bearer technician; reason required
  perform pg_temp.claim('p');
  perform public.inst_submit_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'ZM-1002', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('p'), pg_temp.v('p'), 'partial', '200.00', 'only 8 m', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''approved'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('p'), pg_temp.v('p'), acc), 'INST_PAYLOAD_INVALID');
  j := public.inst_submit_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'ZM-1002-B', gen_random_uuid(), a, acc);
  if j ->> 'status' <> 'submitted' then raise exception 'resubmit failed: %', j; end if;
  select * into c from public.installation_copper_claims where id = pg_temp.id('p');
  if c.zamil_approved_amount is not null or c.zamil_request_number <> 'ZM-1002-B' then raise exception 'resubmit did not clear approved amount'; end if;
  if (select count(*) from public.installation_copper_claim_events where claim_id = c.id and kind = 'resubmitted') <> 1 then raise exception 'resubmitted event missing'; end if;
  perform public.inst_record_copper_decision(pg_temp.id('p'), pg_temp.v('p'), 'partial', '200.00', '', gen_random_uuid(), a, acc);
  j := public.inst_finalize_copper_claim(pg_temp.id('p'), pg_temp.v('p'), 'approved', 'Zamil final: 8 m', gen_random_uuid(), a, acc);
  if j ->> 'reimbursementAmount' <> '200.00' or j ->> 'bearer' <> 'technician' or j ->> 'outcome' <> 'partial' then raise exception 'partial final wrong: %', j; end if;

  -- q: partial, choice receipt -> reimburse 300, bearer company
  perform pg_temp.claim('q');
  perform public.inst_submit_copper_claim(pg_temp.id('q'), pg_temp.v('q'), 'ZM-1004', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('q'), pg_temp.v('q'), 'partial', '100.00', '', gen_random_uuid(), a, acc);
  j := public.inst_finalize_copper_claim(pg_temp.id('q'), pg_temp.v('q'), 'receipt', 'company absorbs', gen_random_uuid(), a, acc);
  if j ->> 'reimbursementAmount' <> '300.00' or j ->> 'bearer' <> 'company' then raise exception 'partial receipt final wrong: %', j; end if;

  -- r: rejected, choice company -> reimburse 300, bearer company; decision amount stored as 0
  perform pg_temp.claim('r');
  perform public.inst_submit_copper_claim(pg_temp.id('r'), pg_temp.v('r'), 'ZM-1003', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('r'), pg_temp.v('r'), 'rejected', null, 'no photo', gen_random_uuid(), a, acc);
  if (select zamil_approved_amount from public.installation_copper_claims where id = pg_temp.id('r')) <> 0 then raise exception 'rejected amount not 0'; end if;
  j := public.inst_finalize_copper_claim(pg_temp.id('r'), pg_temp.v('r'), 'company', 'site needed it', gen_random_uuid(), a, acc);
  if j ->> 'bearer' <> 'company' or j ->> 'reimbursementAmount' <> '300.00' then raise exception 'rejected final wrong: %', j; end if;

  -- s: rejected, choice technician -> reimburse 0
  perform pg_temp.claim('s');
  perform public.inst_submit_copper_claim(pg_temp.id('s'), pg_temp.v('s'), 'ZM-1005', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('s'), pg_temp.v('s'), 'rejected', null, '', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''technician'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('s'), pg_temp.v('s'), acc), 'INST_PAYLOAD_INVALID');
  j := public.inst_finalize_copper_claim(pg_temp.id('s'), pg_temp.v('s'), 'technician', 'technician error', gen_random_uuid(), a, acc);
  if j ->> 'bearer' <> 'technician' or j ->> 'reimbursementAmount' <> '0.00' then raise exception 'rejected technician final wrong: %', j; end if;

  -- refusals
  perform pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, ''company'', ''again'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('r'), pg_temp.v('r'), acc), 'INST_COPPER_FINAL');
  perform pg_temp.claim('t');
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), pg_temp.v('t'), pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(%s, 99, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), acc), 'INST_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''approved'', ''10.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), pg_temp.v('t'), acc), 'INST_COPPER_STATE');
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), pg_temp.v('t'), acc), 'INST_PAYLOAD_INVALID');
  perform public.inst_submit_copper_claim(pg_temp.id('t'), pg_temp.v('t'), 'ZM-1006', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''approved'', ''0.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), pg_temp.v('t'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''bogus'', ''10.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('t'), pg_temp.v('t'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_cancel_copper_claim(%s, %s, ''too late now'', %s)', pg_temp.id('t'), pg_temp.v('t'), acc), 'INST_COPPER_STATE');
  -- replay of a submit returns the same result without a second event
  perform pg_temp.claim('u');
  j := public.inst_submit_copper_claim(pg_temp.id('u'), pg_temp.v('u'), 'ZM-1007', k, repeat('b',64), acc);
  j := public.inst_submit_copper_claim(pg_temp.id('u'), 1, 'ZM-1007', k, repeat('b',64), acc);
  if not (j ->> 'replayed')::boolean or (select count(*) from public.installation_copper_claim_events where claim_id = pg_temp.id('u') and kind = 'submitted') <> 1 then
    raise exception 'submit replay wrong: %', j; end if;
  -- fix round 1
  perform pg_temp.claim('w');
  perform public.inst_submit_copper_claim(pg_temp.id('w'), pg_temp.v('w'), 'ZM-1008', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, null, ''10.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''approved'', ''299.99'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''partial'', ''300.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''partial'', ''350.00'', '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_PAYLOAD_INVALID');
  perform public.inst_record_copper_decision(pg_temp.id('w'), pg_temp.v('w'), 'approved', '350.00', '', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_finalize_copper_claim(%s, %s, null, ''reason here'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_PAYLOAD_INVALID');
  j := public.inst_finalize_copper_claim(pg_temp.id('w'), pg_temp.v('w'), 'receipt', '', gen_random_uuid(), a, acc);
  if j ->> 'reimbursementAmount' <> '300.00' or j ->> 'bearer' <> 'none' then raise exception 'approved above receipt wrong: %', j; end if;
  -- final claims refuse submit and decision; unknown id
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_COPPER_FINAL');
  perform pg_temp.expect(format('select public.inst_record_copper_decision(%s, %s, ''rejected'', null, '''', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('w'), pg_temp.v('w'), acc), 'INST_COPPER_FINAL');
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(999999999, 1, ''ZM-9'', gen_random_uuid(), repeat(''a'',64), %s)', acc), 'INST_COPPER_NOT_FOUND');
  -- resubmit after rejected clears the amount and logs resubmitted
  perform pg_temp.claim('x');
  perform public.inst_submit_copper_claim(pg_temp.id('x'), pg_temp.v('x'), 'ZM-1009', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('x'), pg_temp.v('x'), 'rejected', null, '', gen_random_uuid(), a, acc);
  j := public.inst_submit_copper_claim(pg_temp.id('x'), pg_temp.v('x'), 'ZM-1009-B', gen_random_uuid(), a, acc);
  if j ->> 'status' <> 'submitted' or (select zamil_approved_amount from public.installation_copper_claims where id = pg_temp.id('x')) is not null
     or (select count(*) from public.installation_copper_claim_events where claim_id = pg_temp.id('x') and kind = 'resubmitted') <> 1 then
    raise exception 'resubmit after rejected wrong: %', j; end if;
  if has_function_privilege('authenticated', 'public.inst_submit_copper_claim(bigint, integer, text, uuid, text, bigint, text)', 'execute')
     or has_function_privilege('authenticated', 'public.inst_record_copper_decision(bigint, integer, text, text, text, uuid, text, bigint, text)', 'execute')
     or has_function_privilege('authenticated', 'public.inst_finalize_copper_claim(bigint, integer, text, text, uuid, text, bigint, text)', 'execute') then
    raise exception 'browser executes a copper command'; end if;
end;
$$;
-- Task 3: final reimbursements enter the contractor's settlement as additions; net = pay + additions - deductions.
-- Final claims of the contractor with reimbursement > 0 from Task 2: a 300, p 200, q 300, r 300, w 300 = 1400 (s is 0).
-- Fixture: z1 (executed 2026-12-05) gets an approved pay of 500 (250 per unit x 2), released by hand so it is ready without
-- collection; drafts are inserted directly for the week 2026-12-06..2026-12-12, as installation_settlements.sql does.
-- Claims finalize "now", after that week: they are backdated to 2026-12-10 as postgres (no guard on claims).
reset role;
create function pg_temp.sdraft(p_contractor bigint, p_start date, p_end date) returns bigint language sql as $$
  insert into public.installation_settlements (contractor_technician_id, period_start, period_end) values (p_contractor, p_start, p_end) returning id $$;
create function pg_temp.sver(p_id bigint) returns integer language sql stable as $$
  select version from public.installation_settlements where id = p_id $$;
grant execute on function pg_temp.sdraft(bigint, date, date), pg_temp.sver(bigint) to service_role;
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); m1 bigint := pg_temp.id('contractor'); pa public.installation_accruals; sid bigint; r jsonb;
begin
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'basis', 'per_unit', 'amount', '250.00',
    'effectiveFrom', '2026-12-01', 'sourceReference', 'contractor list'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_capture_accruals();
  select * into pa from public.installation_accruals where service_order_id = pg_temp.id('z1') and side = 'pay';
  if pa.amount is distinct from 500 or pa.contractor_technician_id is distinct from m1 then raise exception 'fixture pay: %', to_jsonb(pa); end if;
  perform public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', pa.id, 'version', pa.version)), acc);
  perform public.inst_release_pay(pa.id, 'copper settlement fixture', acc);
  sid := pg_temp.sdraft(m1, date '2026-12-06', date '2026-12-12');
  insert into fx values ('sd1', sid);
  -- Finalized after the period end: not an addition of this settlement yet.
  r := public.inst_read_settlement(sid, acc);
  if r->>'additionTotal' is distinct from '0.00' or jsonb_array_length(r->'additions') <> 0 or r->>'netTotal' <> '500.00' then
    raise exception 'claims finalized after the period must wait: %', r; end if;
end;
$$;

reset role;
update public.installation_copper_claims set finalized_at = '2026-12-10T12:00:00+03:00'::timestamptz where status = 'final';
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); sid bigint := pg_temp.id('sd1'); r jsonb; v jsonb; e jsonb;
begin
  -- (a) the draft read shows the additions
  r := public.inst_read_settlement(sid, acc);
  if r->>'additionTotal' is distinct from '1400.00' or r->>'payTotal' <> '500.00' or r->>'deductionTotal' <> '0.00' or r->>'netTotal' <> '1900.00'
     or (r->>'lineCount')::int <> 1 or jsonb_array_length(r->'additions') <> 5 then raise exception 'draft additions: %', r; end if;
  select x into e from jsonb_array_elements(r->'additions') x where (x->>'claimId')::bigint = pg_temp.id('p');
  if e->>'amount' <> '200.00' or e->>'additionId' is not null or not (e->>'active')::boolean or e->>'zamilRequestNumber' <> 'ZM-1002-B'
     or (e->>'serviceOrderId')::bigint <> pg_temp.id('z1') or e->>'orderReference' <> 'SO-CU-1' then raise exception 'draft addition row: %', e; end if;
  if exists (select 1 from jsonb_array_elements(r->'additions') x where (x->>'claimId')::bigint = pg_temp.id('s')) then
    raise exception 'a zero reimbursement is not an addition'; end if;
  -- (c) the old net without additions is refused
  perform pg_temp.expect(format('select public.inst_reserve_settlement(%s, %s, 1, %L, gen_random_uuid(), repeat(''d'',64), %s)',
    sid, pg_temp.sver(sid), '500.00', acc), 'INST_SETTLEMENT_CHANGED');
  -- (b) reserve with pay + additions - deductions
  v := public.inst_reserve_settlement(sid, pg_temp.sver(sid), 1, '1900.00', gen_random_uuid(), repeat('d', 64), acc);
  if v->>'status' <> 'reserved' or v->>'netTotal' <> '1900.00' or v->>'additionTotal' is distinct from '1400.00' or (v->>'lineCount')::int <> 1 then
    raise exception 'reserve with additions: %', v; end if;
  if (select (net_total, addition_total, pay_total, line_count) from public.installation_settlements where id = sid)
     is distinct from (1900.00::numeric(14,2), 1400.00::numeric(14,2), 500.00::numeric(14,2), 1) then raise exception 'reserved totals'; end if;
  if (select count(*) from public.installation_settlement_additions where settlement_id = sid and active) <> 5 then raise exception 'addition rows'; end if;
  if exists (select 1 from public.inst_copper_additions_ready(pg_temp.id('contractor'), date '2026-12-12')) then raise exception 'reserved additions still ready'; end if;
  r := public.inst_read_settlement(sid, acc);
  if r->>'additionTotal' is distinct from '1400.00' or r->>'netTotal' <> '1900.00' or jsonb_array_length(r->'additions') <> 5
     or exists (select 1 from jsonb_array_elements(r->'additions') x where x->>'additionId' is null or not (x->>'active')::boolean) then
    raise exception 'reserved read: %', r; end if;
end;
$$;

-- (f) totals of a reserved settlement are immutable; addition rows only deactivate on cancel; none enter a non-draft.
reset role;
do $$
declare sid bigint := pg_temp.id('sd1');
begin
  perform pg_temp.expect(format('update public.installation_settlements set addition_total = 0, version = version + 1 where id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_settlement_additions set amount = 1 where settlement_id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_settlement_additions set active = false where settlement_id = %s', sid), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('delete from public.installation_settlement_additions where settlement_id = %s', sid), 'never deleted');
  perform pg_temp.expect(format('insert into public.installation_settlement_additions (settlement_id, copper_claim_id, amount) values (%s, %s, 1)',
    sid, pg_temp.id('s')), 'INST_LINE_INVALID');
  if has_table_privilege('authenticated', 'public.installation_settlement_additions', 'select') or has_table_privilege('anon', 'public.installation_settlement_additions', 'select')
     or has_table_privilege('service_role', 'public.installation_settlement_additions', 'delete') then raise exception 'additions privileges'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.installation_settlement_additions'::regclass) then raise exception 'RLS off on additions'; end if;
  if has_function_privilege('authenticated', 'public.inst_copper_additions_ready(bigint, date)', 'execute') then raise exception 'browser executes additions_ready'; end if;
end;
$$;

set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); sid bigint := pg_temp.id('sd1'); r jsonb; v jsonb; sid2 bigint;
begin
  -- (d) cancel: the additions are released and the next draft shows them again
  v := public.inst_cancel_settlement(sid, pg_temp.sver(sid), 'wrong copper amounts', acc);
  if v->>'status' <> 'canceled' then raise exception 'cancel: %', v; end if;
  if (select count(*) from public.installation_settlement_additions where settlement_id = sid and active) <> 0 then raise exception 'additions stay active'; end if;
  r := public.inst_read_settlement(sid, acc);
  if exists (select 1 from jsonb_array_elements(r->'additions') x where (x->>'active')::boolean) or r->>'additionTotal' is distinct from '1400.00' then
    raise exception 'canceled read: %', r; end if;
  sid2 := pg_temp.sdraft(pg_temp.id('contractor'), date '2026-12-06', date '2026-12-12');
  r := public.inst_read_settlement(sid2, acc);
  if r->>'additionTotal' is distinct from '1400.00' or r->>'netTotal' <> '1900.00' or jsonb_array_length(r->'additions') <> 5 then raise exception 'next draft: %', r; end if;
end;
$$;

-- (e) a contractor with no pay and one final reimbursement of 150 reserves with lineCount 0.
reset role;
do $$
declare u bigint; m2 bigint; rf bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cm2', 'cu.cm2@local.test', 'x', 'technician', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 2', u, 'manager', '0500000003', 'E2E') returning id into m2;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/8/' || gen_random_uuid() || '/' || repeat('9', 64) || '.jpg', 'r8.jpg', 'image/jpeg', 1000,
      repeat('9', 64), u) returning id into rf;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
    receipt_amount, receipt_file_id, status, zamil_request_number, zamil_approved_amount, final_outcome, reimbursement_amount, bearer,
    finalized_at, finalized_by_user_id)
    values (pg_temp.id('z1'), m2, pg_temp.id('zacct'), u, 5, 150, rf, 'final', 'ZM-2001', 150, 'approved', 150, 'none',
      '2026-12-09T12:00:00+03:00', pg_temp.id('acc'));
  insert into fx values ('contractor2', m2);
  -- a second accountant confirms the transfer (AW payout rule 7)
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'cu.acc2@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into fx values ('acc2', u);
end;
$$;
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); m2 bigint := pg_temp.id('contractor2'); sid bigint; r jsonb; v jsonb; t bigint;
begin
  sid := pg_temp.sdraft(m2, date '2026-12-06', date '2026-12-12');
  r := public.inst_read_settlement(sid, acc);
  if (r->>'lineCount')::int <> 0 or r->>'payTotal' <> '0.00' or r->>'additionTotal' is distinct from '150.00' or r->>'netTotal' <> '150.00' then
    raise exception 'additions-only draft: %', r; end if;
  v := public.inst_reserve_settlement(sid, pg_temp.sver(sid), 0, '150.00', gen_random_uuid(), repeat('d', 64), acc);
  if v->>'status' <> 'reserved' or (v->>'lineCount')::int <> 0 or v->>'payTotal' <> '0.00' or v->>'netTotal' <> '150.00' then
    raise exception 'additions-only reserve: %', v; end if;
  -- the transfer equals the net, additions included
  t := (public.fin_record_bank_transaction('out', date '2026-12-14', '150.00', 'COPPER-150', 'contractor', 'contractor_payout', null,
    m2, null, gen_random_uuid(), repeat('f', 64), acc)->>'id')::bigint;
  v := public.inst_confirm_settlement_transfer(sid, pg_temp.sver(sid), t, gen_random_uuid(), repeat('e', 64), pg_temp.id('acc2'));
  if v->>'status' <> 'paid' or v->>'netTotal' <> '150.00' then raise exception 'additions-only transfer: %', v; end if;
  -- nothing left: empty when both pay and additions are zero
  sid := pg_temp.sdraft(m2, date '2026-12-13', date '2026-12-13');
  perform pg_temp.expect(format('select public.inst_reserve_settlement(%s, %s, 0, %L, gen_random_uuid(), repeat(''d'',64), %s)',
    sid, pg_temp.sver(sid), '0.00', acc), 'INST_SETTLEMENT_EMPTY');
end;
$$;
-- Fix round 1.
-- F2: service_role holds only what the Worker needs on the copper tables (no delete, truncate, references or trigger).
do $$
declare t text; pr text;
begin
  foreach t in array array['installation_copper_claims', 'installation_copper_claim_events', 'installation_settlement_additions'] loop
    foreach pr in array array['delete', 'truncate', 'references', 'trigger'] loop
      if has_table_privilege('service_role', 'public.' || t, pr) then raise exception 'service_role has % on %', pr, t; end if;
    end loop;
    if not has_table_privilege('service_role', 'public.' || t, 'select') or not has_table_privilege('service_role', 'public.' || t, 'insert') then
      raise exception 'service_role lost select/insert on %', t; end if;
  end loop;
  if has_table_privilege('service_role', 'public.installation_copper_claim_events', 'update') then raise exception 'service_role updates events'; end if;
  if not has_table_privilege('service_role', 'public.installation_copper_claims', 'update')
     or not has_table_privilege('service_role', 'public.installation_settlement_additions', 'update') then raise exception 'service_role lost update'; end if;
end;
$$;

-- F1: a contractor with copper only gets a draft at the end of a cycle, and it reserves. The claim is finalized 40 days ago,
-- so it falls in the last completed cycle (weekly by default; also before any monthly cycle end) on any run day.
reset role;
do $$
declare u bigint; m3 bigint; rf bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] cm3', 'cu.cm3@local.test', 'x', 'technician', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 3', u, 'manager', '0500000004', 'E2E') returning id into m3;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/7/' || gen_random_uuid() || '/' || repeat('7', 64) || '.jpg', 'r7.jpg', 'image/jpeg', 1000,
      repeat('7', 64), u) returning id into rf;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
    receipt_amount, receipt_file_id, status, zamil_request_number, zamil_approved_amount, final_outcome, reimbursement_amount, bearer,
    finalized_at, finalized_by_user_id)
    values (pg_temp.id('z1'), m3, pg_temp.id('zacct'), u, 4, 120, rf, 'final', 'ZM-3001', 120, 'approved', 120, 'none',
      now() - interval '40 days', pg_temp.id('acc'));
  insert into fx values ('contractor3', m3);
end;
$$;
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); m3 bigint := pg_temp.id('contractor3'); sid bigint; r jsonb; v jsonb;
begin
  if exists (select 1 from public.installation_settlements where contractor_technician_id = m3) then raise exception 'm3 settlement before prepare'; end if;
  -- Final review F9: a copper-only contractor is in the overview and its pay read before any draft exists (admin reads too).
  select x into r from jsonb_array_elements(public.inst_read_settlement_overview(pg_temp.id('adm'))->'contractors') x
    where (x->>'contractorTechnicianId')::bigint = m3;
  if r is null or (r->>'readyCount')::int <> 0 or (r->>'awaitingCount')::int <> 0 or (r->>'copperReadyCount')::int <> 1
     or r->>'copperReadyTotal' <> '120.00' then raise exception 'overview copper-only contractor: %', r; end if;
  r := public.inst_read_contractor_pay(m3, pg_temp.id('adm'), null, 10);
  if jsonb_array_length(r->'pay') <> 0 or jsonb_array_length(r->'copper') <> 1 or r->'copper'->0->>'amount' <> '120.00'
     or r->'copper'->0->>'status' <> 'ready' or r->'copper'->0->'settlementId' <> 'null'::jsonb or r->'copper'->0->>'zamilRequestNumber' <> 'ZM-3001'
     or r->'copper'->0->>'orderReference' <> 'SO-CU-1' then raise exception 'contractor pay copper ready: %', r; end if;
  -- contractor 1 (pay and copper): sd1 was cancelled, so its five reimbursements (1400) are ready again
  -- contractor 2: its only reimbursement is in a paid settlement, so it is no longer open
  if jsonb_array_length(public.inst_read_contractor_pay(pg_temp.id('contractor2'), acc, null, 10)->'copper') <> 0 then
    raise exception 'paid copper still listed'; end if;
  select x into r from jsonb_array_elements(public.inst_read_settlement_overview(acc)->'contractors') x
    where (x->>'contractorTechnicianId')::bigint = pg_temp.id('contractor');
  if r is null or (r->>'copperReadyCount')::int <> 5 or r->>'copperReadyTotal' <> '1400.00' then raise exception 'overview contractor 1: %', r; end if;
  perform public.inst_prepare_settlement_drafts();
  if (select count(*) from public.installation_settlements where contractor_technician_id = m3 and status = 'draft') <> 1 then
    raise exception 'copper-only contractor got no draft'; end if;
  select id into sid from public.installation_settlements where contractor_technician_id = m3 and status = 'draft';
  perform public.inst_prepare_settlement_drafts();
  if (select count(*) from public.installation_settlements where contractor_technician_id = m3) <> 1 then raise exception 'prepare not idempotent for m3'; end if;
  r := public.inst_read_settlement(sid, acc);
  if (r->>'lineCount')::int <> 0 or r->>'additionTotal' is distinct from '120.00' or r->>'netTotal' <> '120.00' then raise exception 'copper-only draft read: %', r; end if;
  v := public.inst_reserve_settlement(sid, pg_temp.sver(sid), 0, '120.00', gen_random_uuid(), repeat('d', 64), acc);
  if v->>'status' <> 'reserved' or v->>'netTotal' <> '120.00' or v->>'additionTotal' is distinct from '120.00' then raise exception 'copper-only reserve: %', v; end if;
  -- F9: reserved, the reimbursement stays in the pay read (awaiting the transfer) and leaves the overview's ready copper
  r := public.inst_read_contractor_pay(m3, acc, null, 10);
  if jsonb_array_length(r->'copper') <> 1 or r->'copper'->0->>'status' <> 'reserved' or (r->'copper'->0->>'settlementId')::bigint <> sid then
    raise exception 'contractor pay copper reserved: %', r; end if;
  if exists (select 1 from jsonb_array_elements(public.inst_read_settlement_overview(acc)->'contractors') x
             where (x->>'contractorTechnicianId')::bigint = m3) then raise exception 'reserved copper still ready in the overview'; end if;
  perform pg_temp.expect(format('select public.inst_read_contractor_pay(%s, %s, null, 10)', m3, pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.inst_read_settlement_overview(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
end;
$$;

-- F3: each refusal of the additions guard, one cause at a time, against the open draft of contractor 2 (period ending 2026-12-13).
reset role;
create function pg_temp.final_claim(p_contractor bigint, p_amount numeric, p_finalized timestamptz) returns bigint language plpgsql as $$
declare rf bigint; cid bigint;
begin
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/6/' || gen_random_uuid() || '/' || repeat('6', 64) || '.jpg', 'r6.jpg', 'image/jpeg', 1000,
      repeat('6', 64), pg_temp.id('tech')) returning id into rf;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
    receipt_amount, receipt_file_id, status, zamil_request_number, zamil_approved_amount, final_outcome, reimbursement_amount, bearer,
    finalized_at, finalized_by_user_id)
    values (pg_temp.id('z1'), p_contractor, pg_temp.id('zacct'), pg_temp.id('tech'), 1, p_amount, rf, 'final', 'ZM-4001', p_amount, 'approved',
      p_amount, 'none', p_finalized, pg_temp.id('acc')) returning id into cid;
  return cid;
end;
$$;
do $$
declare m2 bigint := pg_temp.id('contractor2'); d bigint; ok bigint; late bigint; rec bigint; rf bigint;
  ins constant text := 'insert into public.installation_settlement_additions (settlement_id, copper_claim_id, amount, active) values (%s, %s, %s, %L)';
  msg text; det text;
begin
  select id into strict d from public.installation_settlements where contractor_technician_id = m2 and status = 'draft';
  ok := pg_temp.final_claim(m2, 100, '2026-12-09T12:00:00+03:00');
  late := pg_temp.final_claim(m2, 100, '2026-12-14T12:00:00+03:00');   -- finalized the day after the period end
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/5/' || gen_random_uuid() || '/' || repeat('5', 64) || '.jpg', 'r5.jpg', 'image/jpeg', 1000,
      repeat('5', 64), pg_temp.id('tech')) returning id into rf;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
    receipt_amount, receipt_file_id) values (pg_temp.id('z1'), m2, pg_temp.id('zacct'), pg_temp.id('tech'), 1, 100, rf) returning id into rec;
  -- another contractor's final claim (claim a: contractor 1, 300, finalized in the period, not active anywhere)
  perform pg_temp.expect(format(ins, d, pg_temp.id('a'), 300, true), 'INST_LINE_INVALID');
  -- finalized after the period end
  perform pg_temp.expect(format(ins, d, late, 100, true), 'INST_LINE_INVALID');
  -- not final (a recorded claim has no reimbursement, so the amount cannot match either)
  perform pg_temp.expect(format(ins, d, rec, 100, true), 'INST_LINE_INVALID');
  -- amount differs from the reimbursement
  perform pg_temp.expect(format(ins, d, ok, 101, true), 'INST_LINE_INVALID');
  -- inactive on insert
  perform pg_temp.expect(format(ins, d, ok, 100, false), 'INST_LINE_INVALID');
  -- the same claim with every field right is accepted, so each refusal above had a single cause
  execute format(ins, d, ok, 100, true);
  -- a claim already active in a settlement cannot be added twice
  perform pg_temp.expect(format(ins, d, ok, 100, true), 'installation_settlement_additions_one_active');
  -- guard_installation_settlement: reserving with totals that do not match the active additions
  foreach msg in array array['addition_total = 50, net_total = 50', 'addition_total = 100, net_total = 99'] loop
    det := null;
    begin
      execute format('update public.installation_settlements set status = ''reserved'', number = ''STL-2026-999999'', line_count = 0, pay_total = 0,
        deduction_total = 0, %s, reserved_at = now(), reserved_by_user_id = %s, version = version + 1 where id = %s', msg, pg_temp.id('acc'), d);
    exception when others then get stacked diagnostics det = pg_exception_detail; msg := sqlerrm;
    end;
    if det is distinct from 'additions do not match' or msg <> 'INST_LINE_INVALID' then raise exception 'additions mismatch not refused: % / %', msg, det; end if;
  end loop;
end;
$$;
-- Task 4: copper invoices to Zamil and the reads. Billable claims of the fixture (Zamil account): a 300, p 200, q 100, w 350
-- (contractor 1, final), plus the contractor 2 and 3 claims; r and s are final with 0 approved (not billable).
reset role;
do $$
declare u bigint; other bigint; rf bigint;
begin
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Other', 'registered', '300000000100003', '1010000002', '{"city": "Riyadh"}', pg_temp.id('acc'), pg_temp.id('acc'))
    returning id into other;
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('copper_receipt', 'finance/copper_receipt/4/' || gen_random_uuid() || '/' || repeat('4', 64) || '.jpg', 'r4.jpg', 'image/jpeg', 1000,
      repeat('4', 64), pg_temp.id('tech')) returning id into rf;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
    receipt_amount, receipt_file_id, status, zamil_request_number, zamil_approved_amount)
    values (pg_temp.id('z1'), pg_temp.id('contractor'), other, pg_temp.id('tech'), 2, 80, rf, 'zamil_approved', 'ZM-5001', 80) returning id into u;
  insert into fx values ('other_acct_claim', u);
end;
$$;
create function pg_temp.iver(p_id bigint) returns integer language sql stable as $$
  select version from public.installation_copper_invoices where id = p_id $$;
grant execute on function pg_temp.iver(bigint) to service_role;
do $$
declare t text; pr text; fn text;
begin
  foreach t in array array['installation_copper_invoices', 'installation_copper_invoice_lines'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS off on %', t; end if;
    foreach pr in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege('anon', 'public.' || t, pr) or has_table_privilege('authenticated', 'public.' || t, pr) then
        raise exception 'browser has % on %', pr, t; end if;
    end loop;
    foreach pr in array array['delete', 'truncate', 'references', 'trigger'] loop
      if has_table_privilege('service_role', 'public.' || t, pr) then raise exception 'service_role has % on %', pr, t; end if;
    end loop;
    foreach pr in array array['select', 'insert', 'update'] loop
      if not has_table_privilege('service_role', 'public.' || t, pr) then raise exception 'service_role lacks % on %', pr, t; end if;
    end loop;
  end loop;
  foreach fn in array array['inst_create_copper_invoice(jsonb, text, uuid, text, bigint, text)',
    'inst_record_copper_invoice_number(bigint, integer, text, uuid, text, bigint, text)',
    'inst_cancel_copper_invoice(bigint, integer, text, bigint)', 'inst_read_copper_claims(bigint, jsonb, bigint, integer)',
    'inst_read_copper_claim(bigint, bigint)', 'inst_read_technician_copper_claims(bigint, bigint)',
    'inst_read_copper_invoices(bigint, bigint, integer)', 'inst_read_copper_invoice(bigint, bigint)'] loop
    if has_function_privilege('authenticated', 'public.' || fn, 'execute') or has_function_privilege('anon', 'public.' || fn, 'execute') then
      raise exception 'browser executes %', fn; end if;
    if not has_function_privilege('service_role', 'public.' || fn, 'execute') then raise exception 'service_role cannot execute %', fn; end if;
  end loop;
end;
$$;

set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); adm bigint := pg_temp.id('adm'); f text := repeat('c', 64); k uuid := gen_random_uuid();
  v jsonb; r jsonb; e jsonb; inv1 bigint; inv2 bigint; inv3 bigint; ids jsonb;
begin
  -- create from a (300) and p (200): net 500.00, VAT 75.00, gross 575.00
  ids := jsonb_build_array(pg_temp.id('a'), pg_temp.id('p'));
  v := public.inst_create_copper_invoice(ids, '500.00', k, f, acc);
  if v->>'status' <> 'draft' or (v->>'lineCount')::int <> 2 or v->>'netTotal' <> '500.00' or v->>'vatTotal' <> '75.00'
     or v->>'grossTotal' <> '575.00' or (v->>'version')::int <> 1 then raise exception 'create invoice: %', v; end if;
  inv1 := (v->>'invoiceId')::bigint;
  insert into fx values ('inv1', inv1);
  v := public.inst_create_copper_invoice(ids, '500.00', k, f, acc);
  if (v->>'invoiceId')::bigint <> inv1 or not (v->>'replayed')::boolean then raise exception 'create replay: %', v; end if;
  if (select count(*) from public.installation_copper_invoices) <> 1 then raise exception 'replay created a second invoice'; end if;
  if (select (count(*), sum(net_amount), sum(vat_amount), sum(gross_amount)) from public.installation_copper_invoice_lines where invoice_id = inv1 and active)
     is distinct from (2::bigint, 500.00::numeric, 75.00::numeric, 575.00::numeric) then raise exception 'invoice lines'; end if;
  if (select (net_amount, vat_amount, gross_amount) from public.installation_copper_invoice_lines where claim_id = pg_temp.id('p'))
     is distinct from (200.00::numeric(12,2), 30.00::numeric(12,2), 230.00::numeric(12,2)) then raise exception 'line p'; end if;

  -- refusals
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''400.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('a'), pg_temp.id('q')), acc), 'INST_COPPER_BILLED');
  perform pg_temp.claim('k');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''300.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('k')), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''0.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('r')), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''100.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''200.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('q'), pg_temp.id('q')), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''100.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(999999999), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''180.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('q'), pg_temp.id('other_acct_claim')), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''99.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('q')), acc), 'INST_COPPER_CHANGED');

  -- the number moves the invoice to issued; the same number on another invoice is refused
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, 9, ''DFT-CU-1'', gen_random_uuid(), repeat(''c'',64), %s)', inv1, acc),
    'INST_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, %s, ''  '', gen_random_uuid(), repeat(''c'',64), %s)', inv1, pg_temp.iver(inv1), acc),
    'INST_PAYLOAD_INVALID');
  v := public.inst_record_copper_invoice_number(inv1, pg_temp.iver(inv1), 'DFT-CU-1', gen_random_uuid(), f, acc);
  if v->>'status' <> 'issued' or v->>'invoiceNumber' <> 'DFT-CU-1' or (v->>'version')::int <> 2 then raise exception 'record number: %', v; end if;
  if (select issued_at is null or issued_by_user_id <> acc from public.installation_copper_invoices where id = inv1) then raise exception 'issued fields'; end if;
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, %s, ''DFT-CU-9'', gen_random_uuid(), repeat(''c'',64), %s)', inv1, pg_temp.iver(inv1), acc),
    'INST_COPPER_INVOICE_STATE');
  perform pg_temp.expect(format('select public.inst_cancel_copper_invoice(%s, %s, ''issued already'', %s)', inv1, pg_temp.iver(inv1), acc), 'INST_COPPER_INVOICE_STATE');
  v := public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('q')), '100.00', gen_random_uuid(), f, acc);
  inv2 := (v->>'invoiceId')::bigint;
  if v->>'vatTotal' <> '15.00' or v->>'grossTotal' <> '115.00' then raise exception 'invoice 2: %', v; end if;
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, %s, ''DFT-CU-1'', gen_random_uuid(), repeat(''c'',64), %s)', inv2, pg_temp.iver(inv2), acc),
    'INST_INVOICE_DUPLICATE');

  -- cancelling a draft frees its claims
  perform pg_temp.expect(format('select public.inst_cancel_copper_invoice(%s, %s, '' '', %s)', inv2, pg_temp.iver(inv2), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_cancel_copper_invoice(%s, 9, ''wrong claims'', %s)', inv2, acc), 'INST_VERSION_CONFLICT');
  v := public.inst_cancel_copper_invoice(inv2, pg_temp.iver(inv2), 'wrong claims', acc);
  if v->>'status' <> 'cancelled' or (v->>'version')::int <> 2 then raise exception 'cancel invoice: %', v; end if;
  if (select cancel_reason <> 'wrong claims' or cancelled_at is null from public.installation_copper_invoices where id = inv2) then raise exception 'cancel fields'; end if;
  if exists (select 1 from public.installation_copper_invoice_lines where invoice_id = inv2 and active) then raise exception 'cancelled lines stay active'; end if;
  perform pg_temp.expect(format('select public.inst_cancel_copper_invoice(%s, %s, ''again please'', %s)', inv2, pg_temp.iver(inv2), acc), 'INST_COPPER_INVOICE_STATE');
  v := public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('q')), '100.00', gen_random_uuid(), f, acc);
  inv3 := (v->>'invoiceId')::bigint;
  if v->>'status' <> 'draft' then raise exception 'rebill after cancel: %', v; end if;
  insert into fx values ('inv2', inv2), ('inv3', inv3);

  -- an admin reads but cannot write; a technician cannot bill
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''350.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('w')), adm), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''350.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('w')), pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, %s, ''DFT-CU-3'', gen_random_uuid(), repeat(''c'',64), %s)', inv3, pg_temp.iver(inv3), adm),
    'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.inst_cancel_copper_invoice(%s, %s, ''admin cancels'', %s)', inv3, pg_temp.iver(inv3), adm), 'AW_ACTOR_INVALID');
  r := public.inst_read_copper_invoices(adm, null, 10);
  if jsonb_array_length(r->'items') <> 3 or (r->'items'->0->>'invoiceId')::bigint <> inv3 or r->'nextCursor' <> 'null'::jsonb then raise exception 'admin invoices: %', r; end if;
  r := public.inst_read_copper_invoice(inv1, adm);
  if r->>'status' <> 'issued' or r->>'invoiceNumber' <> 'DFT-CU-1' or r->>'grossTotal' <> '575.00' or jsonb_array_length(r->'lines') <> 2 then
    raise exception 'admin invoice: %', r; end if;
  select x into e from jsonb_array_elements(r->'lines') x where (x->>'claimId')::bigint = pg_temp.id('a');
  if e->>'netAmount' <> '300.00' or e->>'vatAmount' <> '45.00' or e->>'grossAmount' <> '345.00' or not (e->>'active')::boolean
     or e->>'zamilRequestNumber' <> 'ZM-1001' or e->>'orderReference' <> 'SO-CU-1' then raise exception 'invoice line a: %', e; end if;
  r := public.inst_read_copper_invoice(inv2, acc);
  if r->>'status' <> 'cancelled' or r->>'cancelReason' <> 'wrong claims' or (r->'lines'->0->>'active')::boolean then raise exception 'cancelled invoice read: %', r; end if;
  perform pg_temp.expect(format('select public.inst_read_copper_invoice(999999999, %s)', acc), 'INST_COPPER_INVOICE_NOT_FOUND');
  perform pg_temp.expect(format('select public.inst_read_copper_invoices(%s, null, 10)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
end;
$$;

do $$
declare acc bigint := pg_temp.id('acc'); adm bigint := pg_temp.id('adm'); r jsonb; e jsonb; p1 jsonb; p2 jsonb; ids bigint[]; okc bigint;
begin
  -- the list: admin reads; billable excludes billed claims (a, p in the issued invoice, q in the draft) and zero approvals
  r := public.inst_read_copper_claims(adm, '{"billable": true}', null, 100);
  select array_agg((x->>'claimId')::bigint) into ids from jsonb_array_elements(r->'items') x;
  if pg_temp.id('a') = any(ids) or pg_temp.id('p') = any(ids) or pg_temp.id('q') = any(ids)
     or pg_temp.id('r') = any(ids) or pg_temp.id('k') = any(ids) then raise exception 'billable filter: %', ids; end if;
  if not (pg_temp.id('w') = any(ids)) then raise exception 'w is billable: %', ids; end if;
  r := public.inst_read_copper_claims(acc, jsonb_build_object('billable', false, 'contractorTechnicianId', pg_temp.id('contractor')), null, 100);
  select array_agg((x->>'claimId')::bigint) into ids from jsonb_array_elements(r->'items') x;
  if not (pg_temp.id('a') = any(ids) and pg_temp.id('r') = any(ids) and pg_temp.id('k') = any(ids)) or pg_temp.id('w') = any(ids) then
    raise exception 'not billable: %', ids; end if;
  r := public.inst_read_copper_claims(acc, jsonb_build_object('status', 'final', 'serviceOrderId', pg_temp.id('z1')), null, 100);
  select x into e from jsonb_array_elements(r->'items') x where (x->>'claimId')::bigint = pg_temp.id('a');
  if (e->>'invoiceId')::bigint <> pg_temp.id('inv1') or e->>'approvedAmount' <> '300.00' or e->>'receiptAmount' <> '300.00' or e->>'meters' <> '10.00'
     or e->>'status' <> 'final' or e->>'outcome' <> 'approved' or e->>'reimbursementAmount' <> '300.00' or e->>'bearer' <> 'none'
     or e->>'zamilRequestNumber' <> 'ZM-1001' or e->>'orderReference' <> 'SO-CU-1' or (e->>'contractorTechnicianId')::bigint <> pg_temp.id('contractor')
     or e->>'createdAt' is null or e->>'finalizedAt' is null or (e->>'version')::int <> pg_temp.v('a') then raise exception 'claim row a: %', e; end if;
  if exists (select 1 from jsonb_array_elements(r->'items') x where x->>'status' <> 'final') then raise exception 'status filter'; end if;
  -- billed: in an active invoice line (a, p issued; q in the draft); not billed: the rest
  r := public.inst_read_copper_claims(acc, '{"billed": true}', null, 100);
  select array_agg((x->>'claimId')::bigint) into ids from jsonb_array_elements(r->'items') x;
  if not (pg_temp.id('a') = any(ids) and pg_temp.id('p') = any(ids) and pg_temp.id('q') = any(ids)) or pg_temp.id('w') = any(ids)
     or pg_temp.id('k') = any(ids) or exists (select 1 from jsonb_array_elements(r->'items') x where x->>'invoiceId' is null) then
    raise exception 'billed filter: %', ids; end if;
  r := public.inst_read_copper_claims(acc, '{"billed": false}', null, 100);
  select array_agg((x->>'claimId')::bigint) into ids from jsonb_array_elements(r->'items') x;
  if pg_temp.id('a') = any(ids) or pg_temp.id('q') = any(ids) or not (pg_temp.id('w') = any(ids) and pg_temp.id('k') = any(ids))
     or exists (select 1 from jsonb_array_elements(r->'items') x where x->>'invoiceId' is not null) then raise exception 'not billed filter: %', ids; end if;
  perform pg_temp.expect(format('select public.inst_read_copper_claims(%s, ''{"billed": 1}'', null, 10)', acc), 'INST_PAYLOAD_INVALID');
  r := public.inst_read_copper_claims(acc, '{"status": "open"}', null, 100);
  if exists (select 1 from jsonb_array_elements(r->'items') x where x->>'status' in ('final', 'cancelled'))
     or not exists (select 1 from jsonb_array_elements(r->'items') x where (x->>'claimId')::bigint = pg_temp.id('t')) then raise exception 'open filter: %', r; end if;
  -- paging: id desc, the cursor continues below the last id
  p1 := public.inst_read_copper_claims(acc, '{}', null, 2);
  if jsonb_array_length(p1->'items') <> 2 or (p1->'items'->0->>'claimId')::bigint <= (p1->'items'->1->>'claimId')::bigint
     or (p1->>'nextCursor')::bigint <> (p1->'items'->1->>'claimId')::bigint then raise exception 'page 1: %', p1; end if;
  p2 := public.inst_read_copper_claims(acc, '{}', (p1->>'nextCursor')::bigint, 2);
  if (p2->'items'->0->>'claimId')::bigint >= (p1->>'nextCursor')::bigint then raise exception 'page 2: %', p2; end if;
  if jsonb_array_length(public.inst_read_copper_claims(acc, '{}', null, 1000)->'items') > 100 then raise exception 'limit not capped'; end if;
  perform pg_temp.expect(format('select public.inst_read_copper_claims(%s, ''{"color": "red"}'', null, 10)', acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_read_copper_claims(%s, ''{"status": "bogus"}'', null, 10)', acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_read_copper_claims(%s, ''{"billable": "yes"}'', null, 10)', acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.inst_read_copper_claims(%s, ''{}'', null, 10)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');

  -- one claim: receipt file id (never the storage path), events, and the settlement of an active addition
  r := public.inst_read_copper_claim(pg_temp.id('p'), adm);
  if (r->>'receiptFileId')::bigint is distinct from (select receipt_file_id from public.installation_copper_claims where id = pg_temp.id('p'))
     or (r->>'invoiceId')::bigint <> pg_temp.id('inv1') or r->>'approvedAmount' <> '200.00' or r->'settlementId' <> 'null'::jsonb then raise exception 'claim p: %', r; end if;
  if position('finance/copper_receipt' in r::text) > 0 or r ? 'objectKey' then raise exception 'claim read leaks the storage path'; end if;
  if (select array_agg(x->>'kind' order by (x->>'eventId')::bigint) from jsonb_array_elements(r->'events') x)
     is distinct from array['recorded', 'submitted', 'decision', 'resubmitted', 'decision', 'final'] then raise exception 'claim p events: %', r->'events'; end if;
  select copper_claim_id into okc from public.installation_settlement_additions where active order by id limit 1;
  r := public.inst_read_copper_claim(okc, acc);
  if (r->>'settlementId')::bigint is distinct from (select settlement_id from public.installation_settlement_additions where copper_claim_id = okc and active) then
    raise exception 'claim settlement: %', r; end if;
  perform pg_temp.expect(format('select public.inst_read_copper_claim(999999999, %s)', acc), 'INST_COPPER_NOT_FOUND');

  -- the technician sees only the claims they recorded
  r := public.inst_read_technician_copper_claims(pg_temp.id('tech'), null);
  if jsonb_array_length(r->'items') <> (select count(*) from public.installation_copper_claims where recorded_by_user_id = pg_temp.id('tech'))
     or jsonb_array_length(r->'items') < 10 then raise exception 'tech claims: %', jsonb_array_length(r->'items'); end if;
  select x into e from jsonb_array_elements(r->'items') x where (x->>'claimId')::bigint = pg_temp.id('p');
  if e->>'status' <> 'final' or e->>'outcome' <> 'partial' or e->>'reimbursementAmount' <> '200.00' or e->>'receiptAmount' <> '300.00'
     or e->>'zamilRequestNumber' <> 'ZM-1002-B' or e->>'orderReference' <> 'SO-CU-1' or e ? 'receiptFileId' then raise exception 'tech row: %', e; end if;
  r := public.inst_read_technician_copper_claims(pg_temp.id('tech'), pg_temp.id('z2'));
  if jsonb_array_length(r->'items') <> 1 or (r->'items'->0->>'claimId')::bigint <> pg_temp.id('c2') then raise exception 'tech order filter: %', r; end if;
  r := public.inst_read_technician_copper_claims(pg_temp.id('tech2'), null);
  if jsonb_array_length(r->'items') <> 0 then raise exception 'tech2 sees claims: %', r; end if;
  perform pg_temp.expect(format('select public.inst_read_technician_copper_claims(%s, null)', acc), 'AW_ACTOR_INVALID');
end;
$$;

-- Ruling C13 (final review F1): a zamil_partial claim stays open for appeal, so it is not billable; it is billed once Zamil
-- approves it on appeal (or once it is finalized). Ruling C6 still holds: a billed claim cannot go back to Zamil.
do $$
declare acc bigint := pg_temp.id('acc'); a text := repeat('a', 64); v jsonb; ids bigint[];
begin
  perform pg_temp.claim('pb');
  perform public.inst_submit_copper_claim(pg_temp.id('pb'), pg_temp.v('pb'), 'ZM-1010', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('pb'), pg_temp.v('pb'), 'partial', '150.00', '', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''150.00'', gen_random_uuid(), repeat(''a'',64), %s)',
    jsonb_build_array(pg_temp.id('pb')), acc), 'INST_PAYLOAD_INVALID');
  if exists (select 1 from public.installation_copper_invoice_lines where claim_id = pg_temp.id('pb')) then raise exception 'partial claim billed'; end if;
  select array_agg((x->>'claimId')::bigint) into ids from jsonb_array_elements(public.inst_read_copper_claims(acc, '{"billable": true}', null, 100)->'items') x;
  if pg_temp.id('pb') = any(ids) then raise exception 'a partial claim is listed as billable'; end if;
  select array_agg((x->>'claimId')::bigint) into ids
    from jsonb_array_elements(public.inst_read_copper_claims(acc, '{"billable": false, "status": "zamil_partial"}', null, 100)->'items') x;
  if not (pg_temp.id('pb') = any(ids)) then raise exception 'a partial claim is not listed as not billable'; end if;
  -- the appeal: the partial claim goes back to Zamil, which approves the whole receipt; now it is billable
  v := public.inst_submit_copper_claim(pg_temp.id('pb'), pg_temp.v('pb'), 'ZM-1010-B', gen_random_uuid(), a, acc);
  if v->>'status' <> 'submitted' then raise exception 'appeal resubmit: %', v; end if;
  perform public.inst_record_copper_decision(pg_temp.id('pb'), pg_temp.v('pb'), 'approved', '300.00', 'appeal accepted', gen_random_uuid(), a, acc);
  v := public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('pb')), '300.00', gen_random_uuid(), a, acc);
  if v->>'netTotal' <> '300.00' or v->>'status' <> 'draft' then raise exception 'bill after appeal: %', v; end if;
  insert into fx values ('inv4', (v->>'invoiceId')::bigint);
  -- C6: a billed (zamil_approved) claim is refused by submit
  perform pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, ''ZM-1010-C'', gen_random_uuid(), repeat(''a'',64), %s)',
    pg_temp.id('pb'), pg_temp.v('pb'), acc), 'INST_COPPER_STATE');
end;
$$;
-- The submit backstop: if a billed claim were ever in a submittable status, submit still refuses it with INST_COPPER_BILLED.
-- Forced here as postgres (claims have no row guard; F4 is parked), then restored. The line guard refuses a partial claim.
reset role;
update public.installation_copper_claims set status = 'zamil_partial' where id = pg_temp.id('pb');
set local role service_role;
select pg_temp.expect(format('select public.inst_submit_copper_claim(%s, %s, ''ZM-1010-C'', gen_random_uuid(), repeat(''a'',64), %s)',
  pg_temp.id('pb'), pg_temp.v('pb'), pg_temp.id('acc')), 'INST_COPPER_BILLED');
reset role;
update public.installation_copper_claims set status = 'zamil_approved' where id = pg_temp.id('pb');
set local role service_role;
do $$
declare acc bigint := pg_temp.id('acc'); a text := repeat('a', 64); i4 bigint := pg_temp.id('inv4');
begin
  perform pg_temp.claim('pc');
  perform public.inst_submit_copper_claim(pg_temp.id('pc'), pg_temp.v('pc'), 'ZM-1011', gen_random_uuid(), a, acc);
  perform public.inst_record_copper_decision(pg_temp.id('pc'), pg_temp.v('pc'), 'partial', '120.00', '', gen_random_uuid(), a, acc);
  perform pg_temp.expect(format('insert into public.installation_copper_invoice_lines (invoice_id, claim_id, net_amount, vat_amount, gross_amount)
    values (%s, %s, 120, 18, 138)', i4, pg_temp.id('pc')), 'INST_LINE_INVALID');
  -- finalized (approved part), the same claim is billable
  perform public.inst_finalize_copper_claim(pg_temp.id('pc'), pg_temp.v('pc'), 'approved', 'Zamil final: 4 m', gen_random_uuid(), a, acc);
  if (public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('pc')), '120.00', gen_random_uuid(), a, acc)->>'netTotal') <> '120.00' then
    raise exception 'final partial claim not billable'; end if;
  -- cancelling the draft frees the claim
  perform public.inst_cancel_copper_invoice(i4, pg_temp.iver(i4), 'Zamil reviews again', acc);
  if exists (select 1 from public.installation_copper_invoice_lines where claim_id = pg_temp.id('pb') and active) then raise exception 'pb still billed'; end if;
end;
$$;

-- The guards: totals are fixed at creation, only draft->issued and draft->cancelled, rows never deleted; lines only deactivate on cancel.
reset role;
do $$
declare i1 bigint := pg_temp.id('inv1'); i3 bigint := pg_temp.id('inv3');
begin
  perform pg_temp.expect(format('update public.installation_copper_invoices set net_total = 1, version = version + 1 where id = %s', i3), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_copper_invoices set created_by_user_id = %s, version = version + 1 where id = %s',
    pg_temp.id('adm'), i3), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_copper_invoices set status = ''draft'', invoice_number = null, issued_at = null,
    issued_by_user_id = null, version = version + 1 where id = %s', i1), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('update public.installation_copper_invoices set status = ''cancelled'', cancel_reason = ''late'', cancelled_at = now(),
    version = version + 1 where id = %s', i1), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('update public.installation_copper_invoices set invoice_number = ''X-1'', version = version + 1 where id = %s', i1), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('delete from public.installation_copper_invoices where id = %s', i3), 'never deleted');
  perform pg_temp.expect(format('update public.installation_copper_invoice_lines set net_amount = 1 where invoice_id = %s', i3), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_copper_invoice_lines set active = false where invoice_id = %s', i1), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('delete from public.installation_copper_invoice_lines where invoice_id = %s', i3), 'never deleted');
  perform pg_temp.expect(format('insert into public.installation_copper_invoice_lines (invoice_id, claim_id, net_amount, vat_amount, gross_amount)
    values (%s, %s, 350, 52.50, 402.50)', i1, pg_temp.id('w')), 'INST_LINE_INVALID');
  perform pg_temp.expect(format('insert into public.installation_copper_invoice_lines (invoice_id, claim_id, net_amount, vat_amount, gross_amount)
    values (%s, %s, 1, 0.15, 1.15)', i3, pg_temp.id('w')), 'INST_LINE_INVALID');
end;
$$;
-- Fix round 1.
-- F2: VAT is rounded per line. Three claims of 0.10 at 15%: 3 x round(0.015, 2) = 0.06, while round(0.30 x 0.15, 2) = 0.05.
reset role;
do $$
declare rf bigint; cid bigint; i integer;
begin
  for i in 1..3 loop
    insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
      values ('copper_receipt', 'finance/copper_receipt/3/' || gen_random_uuid() || '/' || repeat('3', 64) || '.jpg', 'r3.jpg', 'image/jpeg', 1000,
        repeat('3', 64), pg_temp.id('tech')) returning id into rf;
    insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id, meters,
      receipt_amount, receipt_file_id, status, zamil_request_number, zamil_approved_amount)
      values (pg_temp.id('z1'), pg_temp.id('contractor'), pg_temp.id('zacct'), pg_temp.id('tech'), 0.5, 0.10, rf, 'zamil_approved', 'ZM-600' || i, 0.10)
      returning id into cid;
    insert into fx values ('dime' || i, cid);
  end loop;
end;
$$;
set local role service_role;
do $$
declare v jsonb;
begin
  v := public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('dime1'), pg_temp.id('dime2'), pg_temp.id('dime3')), '0.30',
    gen_random_uuid(), repeat('c', 64), pg_temp.id('acc'));
  if v->>'netTotal' <> '0.30' or v->>'vatTotal' <> '0.06' or v->>'grossTotal' <> '0.36' then raise exception 'per-line VAT: %', v; end if;
  if public.inst_money(round(0.30 * (v->>'vatRate')::numeric, 2)) = v->>'vatTotal' then raise exception 'VAT on the total would agree: %', v; end if;
  if exists (select 1 from public.installation_copper_invoice_lines where invoice_id = (v->>'invoiceId')::bigint and vat_amount <> 0.02) then
    raise exception 'line VAT not 0.02'; end if;
end;
$$;

-- F2: the unique index backstop. A concurrent create that passed the exists check meets the index on insert; that race is simulated
-- with a temporary trigger raising unique_violation on the line insert. The error must be INST_COPPER_BILLED, not a raw 23505.
reset role;
create function pg_temp.raise_unique() returns trigger language plpgsql as $$
begin raise exception 'duplicate key value violates unique constraint "installation_copper_invoice_lines_one_active"' using errcode = 'unique_violation'; end;
$$;
create trigger zz_race before insert on public.installation_copper_invoice_lines for each row execute function pg_temp.raise_unique();
do $$
declare caught text; st text;
begin
  begin
    perform public.inst_create_copper_invoice(jsonb_build_array(pg_temp.id('other_acct_claim')), '80.00', gen_random_uuid(), repeat('c', 64), pg_temp.id('acc'));
  exception when others then caught := sqlerrm; st := sqlstate;
  end;
  if caught is distinct from 'INST_COPPER_BILLED' or st <> 'PT409' then raise exception 'race not mapped: % / %', st, caught; end if;
end;
$$;
drop trigger zz_race on public.installation_copper_invoice_lines;

-- F4 and F1, against the draft inv3 (claim q, 100.00).
do $$
declare i3 bigint := pg_temp.id('inv3'); acc bigint := pg_temp.id('acc');
begin
  -- F4: a number only with issued, cancel fields only with cancelled
  perform pg_temp.expect(format('update public.installation_copper_invoices set status = ''cancelled'', cancel_reason = ''wrong claims'', cancelled_at = now(),
    cancelled_by_user_id = %s, invoice_number = ''DFT-CU-7'', version = version + 1 where id = %s', acc, i3), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('update public.installation_copper_invoices set status = ''issued'', invoice_number = ''DFT-CU-7'', issued_at = now(),
    issued_by_user_id = %s, cancel_reason = ''stray reason'', version = version + 1 where id = %s', acc, i3), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('update public.installation_copper_invoices set status = ''issued'', invoice_number = ''DFT-CU-7'', issued_at = now(),
    issued_by_user_id = %s, cancelled_at = now(), version = version + 1 where id = %s', acc, i3), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('insert into public.installation_copper_invoices (customer_account_id, line_count, net_total, vat_rate, vat_total,
    gross_total, created_by_user_id, invoice_number) values (%s, 1, 10, 0.15, 1.50, 11.50, %s, ''DFT-CU-8'')', pg_temp.id('zacct'), acc),
    'installation_copper_invoices_state');
  perform pg_temp.expect(format('insert into public.installation_copper_invoices (customer_account_id, line_count, net_total, vat_rate, vat_total,
    gross_total, created_by_user_id, cancel_reason) values (%s, 1, 10, 0.15, 1.50, 11.50, %s, ''early'')', pg_temp.id('zacct'), acc),
    'installation_copper_invoices_state');
  -- F1 (the reviewer's probe): a valid extra line inserted directly into the draft; the line is accepted, the create path still
  -- refuses the claim as billed, and issuing is refused because the lines no longer add up to the header.
  insert into public.installation_copper_invoice_lines (invoice_id, claim_id, net_amount, vat_amount, gross_amount) values (i3, pg_temp.id('w'), 350, 52.50, 402.50);
  perform pg_temp.expect(format('select public.inst_create_copper_invoice(%L, ''350.00'', gen_random_uuid(), repeat(''c'',64), %s)',
    jsonb_build_array(pg_temp.id('w')), acc), 'INST_COPPER_BILLED');
  perform pg_temp.expect(format('select public.inst_record_copper_invoice_number(%s, %s, ''DFT-CU-7'', gen_random_uuid(), repeat(''c'',64), %s)',
    i3, pg_temp.iver(i3), acc), 'INST_LINE_INVALID');
  if (select status from public.installation_copper_invoices where id = i3) <> 'draft' then raise exception 'mismatched draft issued'; end if;
end;
$$;
rollback;
