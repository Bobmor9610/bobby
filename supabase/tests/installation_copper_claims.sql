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
declare acc bigint; adm bigint; tu bigint; tu2 bigint; m1 bigint; t1 bigint; t2 bigint; zacct bigint; z1 bigint; n1 bigint; rc bigint; z2 bigint; z3 bigint; rc2 bigint; rbad bigint; roth bigint; rc3 bigint;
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
  perform public.inst_save_entity_source('zamil', pg_temp.id('zacct'), pg_temp.id('acc'));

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
rollback;
