-- supabase/tests/installation_accountant_reads.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_accountant_reads.sql
-- Phase 6 (2026-12-16-installation-accounting-phase6-design.md): admin reads, alert settings, screen reads, rule preview.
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
  s := public.inst_save_settings((s->>'version')::int, '{"alertReservedDays": 5}', pg_temp.id('acc'));
  if s->>'alertReservedDays' <> '5' or s->>'alertBankGapDays' <> '7' or s->>'startDate' <> '2026-12-01' then raise exception 'save %', s; end if;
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

-- @@TASK2@@

select 'installation_accountant_reads ok';
rollback;
