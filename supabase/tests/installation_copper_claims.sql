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
rollback;
