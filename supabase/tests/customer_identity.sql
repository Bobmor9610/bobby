-- supabase/tests/customer_identity.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/customer_identity.sql
-- Billing identity (2026-12-19-billing-identity-design.md): approval, versions, link roles, outbox, snapshot.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert, update on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.aw_command_log, public.customer_account_events to service_role;

create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin execute p_sql; exception when others then caught := sqlerrm; end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
create function pg_temp.id(p text) returns bigint language sql stable as $$ select id from fx where name = p $$;
-- A valid approval payload; p_patch overrides top-level keys, p_identity overrides identity keys.
create function pg_temp.payload(p_patch jsonb default '{}', p_identity jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object(
    'identity', jsonb_build_object('legalName', 'شركة [CHECK] الهوية', 'legalNameEn', '[CHECK] Identity Co', 'tradeName', '',
      'vatNumber', '399990000000113', 'taxGroupVatNumber', null, 'crNumber', '7010000011',
      'nationalAddress', jsonb_build_object('buildingNumber', '4416', 'street', 'شارع 11', 'district', 'المدينة الصناعية الأولى',
        'city', 'الدمام', 'postalCode', '32234', 'additionalNumber', '7590', 'shortAddress', 'EDGA4416')) || p_identity,
    'invoiceBranchId', null, 'daftraClientId', 990001, 'duplicateDaftraClientIds', jsonb_build_array(990002),
    'sourceKeys', jsonb_build_array('chk_zamil'), 'evidenceFileId', pg_temp.id('file'), 'reason', 'PO from customer',
    'daftraPayload', jsonb_build_object('business_name', 'شركة [CHECK] الهوية', 'bn1', '399990000000113', 'bn2', '7010000011')) || p_patch
$$;
create function pg_temp.approve(p_patch jsonb default '{}', p_identity jsonb default '{}', p_version integer default null,
  p_key uuid default gen_random_uuid(), p_actor text default 'acc') returns jsonb language sql as $$
  select public.cust_approve_identity(pg_temp.id('company'),
    coalesce(p_version, (select version from public.customer_accounts where id = pg_temp.id('company'))),
    pg_temp.payload(p_patch, p_identity), jsonb_build_object('business_name', 'Old name', 'bn1', '399990000000113'),
    p_key, encode(sha256(convert_to(p_key::text, 'utf8')), 'hex'), pg_temp.id(p_actor), 'req-1')
$$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.payload(jsonb, jsonb),
  pg_temp.approve(jsonb, jsonb, integer, uuid, text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; adm bigint; tech bigint; x bigint; run bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'cid.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'cid.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'cid.tech@local.test', 'x', 'technician', 'active') returning id into tech;
  insert into fx values ('acc', acc), ('adm', adm), ('tech', tech);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Company', 'registered', '399990000000113', '{"city": "Dammam"}', acc, acc) returning id into x;
  insert into fx values ('company', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, address, created_by_user_id, updated_by_user_id)
    values ('individual', '[CHECK] Person', 'unknown', '{}', acc, acc) returning id into x;
  insert into fx values ('person', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Other', 'registered', '399990000000123', '{"city": "Dammam"}', acc, acc) returning id into x;
  insert into fx values ('other', x);
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('identity_evidence', 'finance/identity_evidence/' || acc || '/00000000-0000-4000-8000-000000000001/' || repeat('a', 64) || '.pdf',
      'po.pdf', 'application/pdf', 10, repeat('a', 64), acc) returning id into x;
  insert into fx values ('file', x);
  insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
    values ('bank_proof', 'finance/bank_proof/' || acc || '/00000000-0000-4000-8000-000000000002/' || repeat('b', 64) || '.pdf',
      'bank.pdf', 'application/pdf', 10, repeat('b', 64), acc) returning id into x;
  insert into fx values ('bankfile', x);
  insert into public.daftra_sync_runs (status, finished_at) values ('complete', now()) returning id into run;
  insert into public.daftra_clients (daftra_client_id, client_type, business_name, vat_number, fingerprint, first_seen_run_id, last_seen_run_id)
    values (990001, 3, '[CHECK] D primary', '399990000000113', repeat('c', 64), run, run),
           (990002, 3, '[CHECK] D duplicate', '399990000000113', repeat('d', 64), run, run),
           (990003, 3, '[CHECK] D other', '399990000000123', repeat('e', 64), run, run);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990001, (select id from fx where name = 'company'), 'M1', 'linked') returning id into x;
  insert into fx values ('link1', x);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990002, (select id from fx where name = 'company'), 'M1', 'needs_review') returning id into x;
  insert into fx values ('link2', x);
  insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
    values (990003, (select id from fx where name = 'other'), 'M1', 'linked') returning id into x;
  insert into fx values ('link3', x);
  insert into public.installation_entity_sources (source_key, customer_account_id, created_by_user_id, updated_by_user_id)
    values ('chk_taken', (select id from fx where name = 'other'), acc, acc);
end;
$$;
set local session_replication_role = origin;

-- 0. Grants: browsers never execute the new functions or read the new tables.
do $$
declare f text; t text;
begin
  foreach f in array array['public.cust_read_identity(bigint, bigint)',
    'public.cust_approve_identity(bigint, integer, jsonb, jsonb, uuid, text, bigint, text)',
    'public.cust_identity_state(bigint)', 'public.cust_statement_buyer(bigint)', 'public.daftra_outbox_claim_accounts(bigint[])',
    'public.daftra_outbox_record(bigint, integer, text, text, text, jsonb)',
    'public.daftra_outbox_retry(bigint, integer, jsonb, uuid, text, bigint, text)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception 'browser role can execute %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role cannot execute %', f; end if;
  end loop;
  foreach t in array array['public.customer_identity_versions', 'public.daftra_outbox'] loop
    if has_table_privilege('anon', t, 'select') or has_table_privilege('authenticated', t, 'select') then
      raise exception 'browser role can read %', t; end if;
    if not (select relrowsecurity from pg_class where oid = t::regclass) then raise exception 'RLS off on %', t; end if;
  end loop;
end;
$$;

set local role service_role;

-- 1. Badge before approval: a needs_review link (not yet marked duplicate) means a decision is needed.
do $$ begin
  if public.cust_identity_state(pg_temp.id('company')) <> 'needs_decision' then raise exception 'expected needs_decision'; end if;
  if public.cust_identity_state(pg_temp.id('other')) <> 'incomplete' then raise exception 'expected incomplete'; end if;
end $$;

-- 2. Refusals leave nothing behind.
select pg_temp.expect($q$ select pg_temp.approve(p_actor => 'tech') $q$, 'AW_ACTOR');
select pg_temp.expect($q$ select pg_temp.approve(p_version => 999) $q$, 'AW_VERSION_CONFLICT');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"vatNumber": "123"}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"crNumber": null}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"nationalAddress": {"buildingNumber": "44"}}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"nationalAddress": "x"}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{}', '{"nationalAddress": [1]}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"reason": "x"}') $q$, 'AW_REASON_REQUIRED');
select pg_temp.expect($q$ select pg_temp.approve(jsonb_build_object('evidenceFileId', pg_temp.id('bankfile'))) $q$, 'FIN_EVIDENCE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"daftraClientId": 990003}') $q$, 'DAFTRA_NOT_LINKED');
select pg_temp.expect($q$ select pg_temp.approve('{"duplicateDaftraClientIds": [990001]}') $q$, 'DAFTRA_DUPLICATE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"duplicateDaftraClientIds": [990003]}') $q$, 'DAFTRA_DUPLICATE_INVALID');
select pg_temp.expect($q$ select pg_temp.approve('{"sourceKeys": ["chk_taken"]}') $q$, 'FIN_SOURCE_KEY_TAKEN');
select pg_temp.expect($q$ select pg_temp.approve('{"sourceKeys": ["Bad Key"]}') $q$, 'FIN_IDENTITY_INVALID');
select pg_temp.expect($q$ select public.cust_approve_identity(pg_temp.id('person'), 1, pg_temp.payload(), null,
  gen_random_uuid(), repeat('a', 64), pg_temp.id('acc'), '') $q$, 'FIN_NOT_COMPANY');
do $$ begin
  if exists (select 1 from public.customer_identity_versions) or exists (select 1 from public.daftra_outbox) then
    raise exception 'a refused approval left rows behind'; end if;
end $$;

-- 3. A valid approval: one version, account updated, link roles, source key, outbox row, idempotent replay.
create temp table r (v jsonb) on commit drop;
grant select, insert on r to service_role;
insert into r select pg_temp.approve(p_key => '11111111-1111-4111-8111-111111111111');
do $$
declare a public.customer_accounts%rowtype; v public.customer_identity_versions%rowtype; o public.daftra_outbox%rowtype;
begin
  select * into a from public.customer_accounts where id = pg_temp.id('company');
  select * into v from public.customer_identity_versions where customer_account_id = a.id;
  if v.version_no <> 1 or a.identity_version_id <> v.id then raise exception 'version not applied'; end if;
  if a.legal_name <> 'شركة [CHECK] الهوية' or a.cr_number <> '7010000011' or a.national_address->>'buildingNumber' <> '4416'
     or a.vat_status <> 'registered' then raise exception 'account fields not copied'; end if;
  if (select role from public.daftra_client_links where id = pg_temp.id('link2')) <> 'duplicate' then raise exception 'duplicate not marked'; end if;
  if (select role from public.daftra_client_links where id = pg_temp.id('link1')) <> 'primary' then raise exception 'primary changed'; end if;
  if (select customer_account_id from public.installation_entity_sources where source_key = 'chk_zamil') <> a.id then
    raise exception 'source key not mapped'; end if;
  select * into o from public.daftra_outbox where identity_version_id = v.id;
  if o.status <> 'queued' or o.daftra_client_id <> 990001 or o.link_id <> pg_temp.id('link1') or o.before->>'business_name' <> 'Old name'
     or o.payload->>'bn2' <> '7010000011' then raise exception 'outbox row wrong'; end if;
  if public.cust_identity_state(a.id) <> 'approved' then raise exception 'badge should be approved'; end if;
  if (select fin_customer_account_json->>'identityState' from public.fin_customer_account_json(a.id)) <> 'approved' then
    raise exception 'account json lacks identityState'; end if;
end $$;
do $$
declare again jsonb;
begin
  again := public.cust_approve_identity(pg_temp.id('company'), 1, pg_temp.payload(), jsonb_build_object('business_name', 'Old name'),
    '11111111-1111-4111-8111-111111111111',
    encode(sha256(convert_to('11111111-1111-4111-8111-111111111111', 'utf8')), 'hex'), pg_temp.id('acc'), 'req-1');
  if (select count(*) from public.customer_identity_versions) <> 1 then raise exception 'replay created a second version'; end if;
end $$;

-- 4. The old expected version is now a conflict (a concurrent second approval fails the same way).
select pg_temp.expect($q$ select pg_temp.approve(p_version => 1) $q$, 'AW_VERSION_CONFLICT');

-- 5. Versions are append-only.
-- service_role has no UPDATE/DELETE privilege here (privilege refusal comes first), so the guard trigger is exercised as the table owner.
reset role;
select pg_temp.expect($q$ update public.customer_identity_versions set reason = 'changed' $q$, 'append');
select pg_temp.expect($q$ delete from public.customer_identity_versions $q$, 'append');
set local role service_role;
select pg_temp.expect($q$ delete from public.customer_identity_versions $q$, 'permission denied');

-- 5b. A statement issued through the guarded draft->issued UPDATE (triggers ON) snapshots the current identity version.
reset role;
set local session_replication_role = replica;
do $$
declare sid bigint;
begin
  insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
    values (pg_temp.id('company'), 'regular', '2026-11-01', '2026-11-15') returning id into sid;
  insert into public.installation_claim_lines (statement_id, customer_account_id, kind, accrual_id, approval_event_id, service_order_id,
    work_type, execution_date, quantity, basis, unit_amount, net_amount, vat_amount, gross_amount)
    values (sid, pg_temp.id('company'), 'charge', 1, 1, 1, 'Installation', '2026-11-05', 1, 'per_unit', 100, 100, 15, 115);
  insert into fx values ('stmt', sid);
end $$;
set local session_replication_role = origin;
do $$
declare s public.installation_claim_statements%rowtype; cur bigint;
begin
  select identity_version_id into cur from public.customer_accounts where id = pg_temp.id('company');
  if cur is null then raise exception 'fixture: account has no identity version'; end if;
  update public.installation_claim_statements set status = 'issued', number = 'CLM-2026-999002', vat_rate = 0.15, issued_at = now(),
    issued_by_user_id = pg_temp.id('acc'), line_count = 1, net_total = 100, vat_total = 15, gross_total = 115, content_sha256 = repeat('e', 64),
    version = version + 1 where id = pg_temp.id('stmt') returning * into s;
  if s.identity_version_id is distinct from cur then raise exception 'issue did not snapshot the identity version'; end if;
end $$;
set local role service_role;
do $$
declare b jsonb; s public.installation_claim_statements%rowtype;
begin
  select * into s from public.installation_claim_statements where id = pg_temp.id('stmt');
  b := public.cust_statement_buyer(s.id);
  if (b->>'snapshot') <> 'true' or (b->>'versionNo')::int <> 1 or b->>'id' <> s.identity_version_id::text then
    raise exception 'buyer should be the version-1 snapshot: %', b; end if;
end $$;

-- 6. A second approval: version 2 points at version 1; the first outbox row is superseded; no write to the duplicate.
do $$ begin perform pg_temp.approve('{"duplicateDaftraClientIds": []}', '{"legalNameEn": "[CHECK] Identity Co v2"}'); end $$;
do $$ begin
  if (select count(*) from public.customer_identity_versions) <> 2 then raise exception 'expected two versions'; end if;
  if (select previous_version_id from public.customer_identity_versions where version_no = 2)
     <> (select id from public.customer_identity_versions where version_no = 1) then raise exception 'previous link missing'; end if;
  if (select array_agg(status order by id) from public.daftra_outbox) <> array['superseded', 'queued'] then
    raise exception 'old row not superseded'; end if;
  if exists (select 1 from public.daftra_outbox where daftra_client_id = 990002) then raise exception 'duplicate queued'; end if;
end $$;

-- 6b. The issued statement keeps version 1 after version 2 is approved, and its version cannot be rewritten.
do $$
declare s public.installation_claim_statements%rowtype; b jsonb;
begin
  select * into s from public.installation_claim_statements where id = pg_temp.id('stmt');
  if s.identity_version_id <> (select id from public.customer_identity_versions where version_no = 1) then
    raise exception 'statement snapshot moved to a newer version'; end if;
  b := public.inst_read_claim_statement(s.id, pg_temp.id('acc'))->'buyer';
  if (b->>'versionNo')::int <> 1 or (b->>'snapshot')::boolean is not true or b->>'legalNameEn' <> '[CHECK] Identity Co' then
    raise exception 'statement read should show the version-1 buyer: %', b; end if;
end $$;
reset role;
select pg_temp.expect(format('update public.installation_claim_statements set identity_version_id = %s, version = version + 1 where id = %s',
  (select identity_version_id from public.customer_accounts where id = pg_temp.id('company')), pg_temp.id('stmt')), 'INST_FIELDS_IMMUTABLE');
set local role service_role;

-- 6c. Any approval is refused while a write is being sent, also one that names no Daftra client.
reset role;
update public.daftra_outbox set status = 'sending', claimed_at = now() where status = 'queued';
set local role service_role;
select pg_temp.expect($q$ select pg_temp.approve('{"daftraClientId": null, "duplicateDaftraClientIds": [], "daftraPayload": {}}') $q$,
  'DAFTRA_WRITE_IN_PROGRESS');
select pg_temp.expect($q$ select pg_temp.approve() $q$, 'DAFTRA_WRITE_IN_PROGRESS');
reset role;
update public.daftra_outbox set status = 'queued', claimed_at = null where status = 'sending';
set local role service_role;

-- 7. Reads: accountant and admin; technician refused.
do $$
declare v jsonb;
begin
  v := public.cust_read_identity(pg_temp.id('company'), pg_temp.id('adm'));
  if (v->'current'->>'versionNo')::int <> 2 or jsonb_array_length(v->'history') <> 2 or jsonb_array_length(v->'sources') < 2
     or v->>'state' <> 'approved' or jsonb_array_length(v->'outbox') <> 2 or not (v->'sourceKeys') ? 'chk_zamil' then
    raise exception 'read shape wrong: %', v; end if;
end $$;
select pg_temp.expect($q$ select public.cust_read_identity(pg_temp.id('company'), pg_temp.id('tech')) $q$, 'AW_ACTOR');

-- 8. Claim statement snapshot: set on issue, never changed after.
reset role;
set local session_replication_role = replica;
insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end, status, number, vat_rate, line_count,
  net_total, vat_total, gross_total, content_sha256, issued_at, issued_by_user_id)
  values (pg_temp.id('company'), 'regular', '2026-12-01', '2026-12-15', 'issued', 'CLM-2026-999001', 0.15, 1, 100, 15, 115, repeat('f', 64),
    now(), pg_temp.id('acc'));
set local session_replication_role = origin;
set local role service_role;
do $$
declare b jsonb;
begin
  b := public.cust_statement_buyer((select id from public.installation_claim_statements where number = 'CLM-2026-999001'));
  if (b->>'snapshot')::boolean then raise exception 'statement without snapshot must fall back to the live account'; end if;
end $$;
-- The snapshot on issue is checked in 5b/6b above through the guarded draft->issued UPDATE.
-- 9. Outbox: claim, retry schedule, needs_attention after 6 attempts, done, manual retry, never a duplicate.
reset role;
set local role service_role;
do $$
declare j jsonb; o public.daftra_outbox%rowtype; i integer;
begin
  j := public.daftra_outbox_claim_accounts(null);
  if j is null or j->>'status' <> 'sending' or (j->>'attempts')::int <> 1 or (j->>'daftraClientId')::bigint <> 990001 then
    raise exception 'claim wrong: %', j; end if;
  if public.daftra_outbox_claim_accounts(null) is not null then raise exception 'a second claim found work while one is sending'; end if;
  perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'retry', 'DAFTRA_HTTP_503', '', null);
  select * into o from public.daftra_outbox where id = (j->>'id')::bigint;
  if o.status <> 'retry' or o.claimed_at is not null or o.next_attempt_at < now() + interval '4 minutes 59 seconds'
     or o.next_attempt_at > now() + interval '5 minutes 1 second' then
    raise exception 'first retry should be 5 minutes'; end if;
  for i in 2..6 loop
    update public.daftra_outbox set next_attempt_at = now() - interval '1 second' where id = o.id;
    j := public.daftra_outbox_claim_accounts(null);
    -- a stale claim token is refused
    begin
      perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int - 1, 'retry', 'DAFTRA_TIMEOUT', '', null);
      raise exception 'stale version accepted';
    exception when others then
      if sqlerrm <> 'DAFTRA_OUTBOX_NOT_SENDING' then raise; end if;
    end;
    perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'retry', 'DAFTRA_TIMEOUT', '', null);
    select * into o from public.daftra_outbox where id = o.id;
    if i < 6 and (o.claimed_at is not null or o.status <> 'retry'
       or o.next_attempt_at < now() + (array['15 minutes', '1 hour', '6 hours', '6 hours'])[i - 1]::interval - interval '1 second'
       or o.next_attempt_at > now() + (array['15 minutes', '1 hour', '6 hours', '6 hours'])[i - 1]::interval + interval '1 second') then
      raise exception 'retry delay wrong after attempt %: %', i, o.next_attempt_at - now(); end if;
  end loop;
  select * into o from public.daftra_outbox where id = o.id;
  if o.status <> 'needs_attention' or o.attempts <> 6 or o.last_error <> 'DAFTRA_TIMEOUT' then
    raise exception 'after 6 attempts expected needs_attention, got % / %', o.status, o.attempts; end if;
end $$;
select pg_temp.expect($q$ select public.daftra_outbox_record((select id from public.daftra_outbox where status = 'needs_attention'),
  (select version from public.daftra_outbox where status = 'needs_attention'), 'done', '', '', null) $q$, 'DAFTRA_OUTBOX_NOT_SENDING');
select pg_temp.expect($q$ select public.daftra_outbox_record(1, 1, null, '', '', null) $q$, 'DAFTRA_OUTCOME_INVALID');
select pg_temp.expect($q$ select public.daftra_outbox_retry((select id from public.daftra_outbox where status = 'needs_attention'),
  1, null, gen_random_uuid(), repeat('a', 64), pg_temp.id('tech'), '') $q$, 'AW_ACTOR');
select pg_temp.expect($q$ select public.daftra_outbox_retry((select id from public.daftra_outbox where status = 'superseded'),
  (select version from public.daftra_outbox where status = 'superseded'), null, gen_random_uuid(), repeat('a', 64), pg_temp.id('acc'), '') $q$,
  'DAFTRA_OUTBOX_NOT_RETRYABLE');
select pg_temp.expect($q$ select public.daftra_outbox_retry((select id from public.daftra_outbox where status = 'needs_attention'),
  (select version + 7 from public.daftra_outbox where status = 'needs_attention'), null, gen_random_uuid(), repeat('a', 64), pg_temp.id('acc'), '') $q$,
  'AW_VERSION_CONFLICT');
do $$
declare o public.daftra_outbox%rowtype; j jsonb;
begin
  select * into o from public.daftra_outbox where status = 'needs_attention';
  perform public.daftra_outbox_retry(o.id, o.version, jsonb_build_object('business_name', 'Changed in Daftra'),
    gen_random_uuid(), repeat('b', 64), pg_temp.id('acc'), 'req-r');
  select * into o from public.daftra_outbox where id = o.id;
  if o.status <> 'queued' or o.attempts <> 0 or o.before->>'business_name' <> 'Changed in Daftra' then raise exception 'retry did not requeue'; end if;
  if (select count(*) from public.audit_logs where action = 'write_requeued' and target_type = 'daftra_outbox' and target_id = o.id::text) <> 1 then
    raise exception 'retry wrote no audit row'; end if;
  j := public.daftra_outbox_claim_accounts(null);
  perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'done', '', '', jsonb_build_object('bn2', '7010000011'));
  if (select status from public.daftra_outbox where id = o.id) <> 'done' then raise exception 'done not recorded'; end if;
end $$;

-- 10. A row whose link is no longer a linked primary is never claimed; it is parked as needs_attention.
--     (The superseded version-1 row is repointed at the duplicate link to simulate it.)
reset role;
update public.daftra_outbox set status = 'queued', daftra_client_id = 990002, link_id = pg_temp.id('link2'), next_attempt_at = now()
  where status = 'superseded';
set local role service_role;
do $$ begin
  if public.daftra_outbox_claim_accounts(null) is not null then raise exception 'claimed a duplicate link'; end if;
  if (select status || ':' || last_error from public.daftra_outbox where daftra_client_id = 990002) <> 'needs_attention:DAFTRA_LINK_NOT_PRIMARY' then
    raise exception 'duplicate row not parked'; end if;
end $$;

-- 11. A row stuck in sending for 15 minutes returns to retry.
reset role;
update public.daftra_outbox set status = 'sending', claimed_at = now() - interval '16 minutes' where daftra_client_id = 990001 and status = 'done';
set local role service_role;
do $$ begin
  perform public.daftra_outbox_claim_accounts(null);
  if (select last_error || ':' || attempts from public.daftra_outbox where daftra_client_id = 990001) <> 'DAFTRA_SENDING_STALE:2' then
    raise exception 'stale sending row not recovered'; end if;
  -- recovery returned the row to retry and the same call re-claimed it
  if (select status from public.daftra_outbox where daftra_client_id = 990001) <> 'sending' then raise exception 'stale row not re-claimed'; end if;
end $$;

-- 12. A stale row that already used its 6 attempts is parked, not retried.
reset role;
update public.daftra_outbox set status = 'sending', attempts = 6, claimed_at = now() - interval '16 minutes' where daftra_client_id = 990001;
set local role service_role;
do $$ begin
  perform public.daftra_outbox_claim_accounts(null);
  if (select status || ':' || last_error || ':' || attempts from public.daftra_outbox where daftra_client_id = 990001)
     <> 'needs_attention:DAFTRA_SENDING_STALE:6' then raise exception 'stale row at the limit not parked'; end if;
end $$;

rollback;
