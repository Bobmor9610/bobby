-- supabase/tests/daftra_operations_guardrails.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/daftra_operations_guardrails.sql
-- 20261223100000: write allowlist on the claim, identity check state and episodes, accountant alerts for Daftra.
-- Fixtures are the same as customer_identity.sql.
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
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'dog.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'dog.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'dog.tech@local.test', 'x', 'technician', 'active') returning id into tech;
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

-- 0. Grants, RLS, and the old claim is gone.
do $$
declare f text;
begin
  foreach f in array array['public.daftra_outbox_claim_accounts(bigint[])', 'public.daftra_identity_check_targets(integer)',
    'public.daftra_identity_check_record(bigint, bigint, bigint, text, text[])', 'public.fin_claim_accountant_alerts(integer)'] loop
    if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then
      raise exception 'browser role can execute %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role cannot execute %', f; end if;
  end loop;
  if to_regprocedure('public.daftra_outbox_claim()') is not null then raise exception 'old claim still exists'; end if;
  if has_table_privilege('anon', 'public.daftra_identity_checks', 'select')
     or has_table_privilege('authenticated', 'public.daftra_identity_checks', 'select') then raise exception 'browser reads checks'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.daftra_identity_checks'::regclass) then raise exception 'RLS off'; end if;
  -- 20261224100000: service_role has exactly the intended table privileges (Production default privileges grant ALL).
  foreach f in array array['public.daftra_sync_runs', 'public.daftra_clients', 'public.daftra_client_links', 'public.daftra_sync_events',
    'public.customer_identity_versions', 'public.daftra_outbox', 'public.daftra_identity_checks'] loop
    if has_table_privilege('service_role', f, 'delete') or has_table_privilege('service_role', f, 'truncate')
       or has_table_privilege('service_role', f, 'references') or has_table_privilege('service_role', f, 'trigger') then
      raise exception 'service_role has delete/truncate/references/trigger on %', f; end if;
    if not has_table_privilege('service_role', f, 'select') or not has_table_privilege('service_role', f, 'insert') then
      raise exception 'service_role cannot read or insert %', f; end if;
  end loop;
  if has_table_privilege('service_role', 'public.daftra_sync_events', 'update')
     or has_table_privilege('service_role', 'public.customer_identity_versions', 'update') then raise exception 'append-only table updatable'; end if;
end $$;

set local role service_role;
select pg_temp.approve();

-- 1. Allowlist: another account, an empty list and nothing at all hand out no job; the account itself does.
do $$
declare j jsonb;
begin
  if public.daftra_outbox_claim_accounts(array[pg_temp.id('other')]) is not null then raise exception 'claimed for another account'; end if;
  if public.daftra_outbox_claim_accounts('{}'::bigint[]) is not null then raise exception 'claimed with an empty list'; end if;
  if (select status from public.daftra_outbox where customer_account_id = pg_temp.id('company')) <> 'queued' then
    raise exception 'refused claims changed the job'; end if;
  j := public.daftra_outbox_claim_accounts(array[pg_temp.id('company')]);
  if j is null or (j->>'customerAccountId')::bigint is distinct from pg_temp.id('company') or j->>'status' <> 'sending' then
    raise exception 'allowed account got no job: %', j; end if;
  perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'needs_attention', 'DAFTRA_CHANGED_IN_DAFTRA', '', null);
end $$;

-- 2. Alerts: one claim per needs_attention episode; re-entering the state opens a new one.
do $$
declare j jsonb; n integer;
begin
  perform public.fin_claim_accountant_alerts(50);
  perform public.fin_claim_accountant_alerts(50);
  select count(*) into n from public.finance_alert_claims where kind = 'daftra_update_needs_attention';
  if n <> 1 then raise exception 'expected 1 needs_attention claim, got %', n; end if;
  if not exists (select 1 from public.notifications where title = 'تحديث بيانات عميل في دفترة يحتاج مراجعة'
                 and user_id = pg_temp.id('acc')) then raise exception 'accountant not notified'; end if;
  update public.daftra_outbox set status = 'queued', next_attempt_at = now() where customer_account_id = pg_temp.id('company');
  j := public.daftra_outbox_claim_accounts(null);
  perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'needs_attention', 'DAFTRA_VERIFY_MISMATCH', '', null);
  perform public.fin_claim_accountant_alerts(50);
  select count(*) into n from public.finance_alert_claims where kind = 'daftra_update_needs_attention';
  if n <> 2 then raise exception 'expected a second episode, got %', n; end if;
end $$;

-- 3. Targets: only a done job of the current identity through a linked primary link, once per 20 hours.
do $$
declare j jsonb; t jsonb; v bigint := (select identity_version_id from public.customer_accounts where id = pg_temp.id('company'));
begin
  if jsonb_array_length(public.daftra_identity_check_targets(20)) <> 0 then raise exception 'needs_attention job is a target'; end if;
  update public.daftra_outbox set status = 'queued', next_attempt_at = now() where customer_account_id = pg_temp.id('company');
  j := public.daftra_outbox_claim_accounts(null);
  perform public.daftra_outbox_record((j->>'id')::bigint, (j->>'version')::int, 'done', '', '', null);
  t := public.daftra_identity_check_targets(20);
  if jsonb_array_length(t) <> 1 or (t->0->>'customerAccountId')::bigint <> pg_temp.id('company')
     or (t->0->>'identityVersionId')::bigint <> v or (t->0->>'daftraClientId')::bigint <> 990001
     or t->0->'payload'->>'bn2' <> '7010000011' then raise exception 'target wrong: %', t; end if;
  if public.daftra_identity_check_record(pg_temp.id('company'), v, 990001, 'match', '{}')->>'episode' <> 'none' then
    raise exception 'first match should open nothing'; end if;
  if jsonb_array_length(public.daftra_identity_check_targets(20)) <> 0 then raise exception 'checked account is still a target'; end if;
  update public.daftra_identity_checks set checked_at = now() - interval '21 hours';
  if jsonb_array_length(public.daftra_identity_check_targets(20)) <> 1 then raise exception 'account not due after 21 hours'; end if;
end $$;

-- 4. Drift episodes: open, continue, clear, reopen; one alert per episode; the events are logged.
do $$
declare v bigint := (select identity_version_id from public.customer_accounts where id = pg_temp.id('company')); r jsonb; first_event bigint; n integer;
begin
  r := public.daftra_identity_check_record(pg_temp.id('company'), v, 990001, 'drift', array['address1', 'building_no']);
  if r->>'episode' <> 'new' then raise exception 'drift should open an episode: %', r; end if;
  select drift_event_id into first_event from public.daftra_identity_checks where customer_account_id = pg_temp.id('company');
  if (select action || ':' || reason from public.daftra_sync_events where id = first_event) <> 'identity_drift:address1,building_no' then
    raise exception 'drift event wrong'; end if;
  if public.daftra_identity_check_record(pg_temp.id('company'), v, 990001, 'drift', array['address1'])->>'episode' <> 'same' then
    raise exception 'continuing drift should keep the episode'; end if;
  perform public.fin_claim_accountant_alerts(50);
  perform public.fin_claim_accountant_alerts(50);
  select count(*) into n from public.finance_alert_claims where kind = 'daftra_identity_drift';
  if n <> 1 then raise exception 'expected 1 drift claim, got %', n; end if;
  if public.daftra_identity_check_record(pg_temp.id('company'), v, 990001, 'match', '{}')->>'episode' <> 'cleared' then
    raise exception 'match should clear the drift'; end if;
  if (select drift_event_id from public.daftra_identity_checks where customer_account_id = pg_temp.id('company')) is not null
     or not exists (select 1 from public.daftra_sync_events where action = 'identity_drift_cleared') then raise exception 'not cleared'; end if;
  perform public.fin_claim_accountant_alerts(50);
  if (select count(*) from public.finance_alert_claims where kind = 'daftra_identity_drift') <> 1 then raise exception 'cleared drift alerted'; end if;
  r := public.daftra_identity_check_record(pg_temp.id('company'), v, 990001, 'drift', array['state']);
  if r->>'episode' <> 'new' then raise exception 'second drift should open a new episode'; end if;
  perform public.fin_claim_accountant_alerts(50);
  if (select count(*) from public.finance_alert_claims where kind = 'daftra_identity_drift') <> 2 then raise exception 'second episode not alerted'; end if;
end $$;

-- 5. Refusals and stale targets.
select pg_temp.expect($q$ select public.daftra_identity_check_record(1, 1, 1, 'drift', '{}') $q$, 'DAFTRA_CHECK_INVALID');
select pg_temp.expect($q$ select public.daftra_identity_check_record(1, 1, 1, 'match', array['address1']) $q$, 'DAFTRA_CHECK_INVALID');
select pg_temp.expect($q$ select public.daftra_identity_check_record(1, 1, 1, 'drift', array['Address 1']) $q$, 'DAFTRA_CHECK_INVALID');
select pg_temp.expect($q$ select public.daftra_identity_check_record(1, 1, 1, 'unknown', '{}') $q$, 'DAFTRA_CHECK_INVALID');
do $$
declare v bigint := (select identity_version_id from public.customer_accounts where id = pg_temp.id('company'));
begin
  if public.daftra_identity_check_record(pg_temp.id('company'), v + 1000, 990001, 'match', '{}')->>'result' <> 'stale' then
    raise exception 'another version should be stale'; end if;
  if public.daftra_identity_check_record(pg_temp.id('company'), v, 990003, 'match', '{}')->>'result' <> 'stale' then
    raise exception 'another client should be stale'; end if;
  if (select result from public.daftra_identity_checks where customer_account_id = pg_temp.id('company')) <> 'drift' then
    raise exception 'a stale record changed the state'; end if;
end $$;

rollback;
