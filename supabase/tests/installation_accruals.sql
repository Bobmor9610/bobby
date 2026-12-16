-- supabase/tests/installation_accruals.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/installation_accruals.sql
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert on fx to service_role;
-- Hosted Supabase gives service_role SELECT on these base tables; the local stack does not (see
-- docs/AW_FINANCE_CUTOVER_RUNBOOK.md, privilege pre-check). Granted only inside this rolled-back run.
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
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.acc(text, text) to service_role;

-- Fixture orders bypass the Zamil import guard (they are not imported); triggers are back on right after.
set local session_replication_role = replica;
do $$
declare acc bigint; tmu bigint; u2 bigint; u3 bigint; u4 bigint; m1 bigint; m2 bigint; t1 bigint; t2 bigint; zamil bigint; acme bigint; o bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'inst.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'inst.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 1', tmu, 'manager', '0500000000', 'E2E') returning id into m1;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] c2', 'inst.c2@local.test', 'x', 'technician', 'active') returning id into u2;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] t1', 'inst.t1@local.test', 'x', 'technician', 'active') returning id into u3;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] t2', 'inst.t2@local.test', 'x', 'technician', 'active') returning id into u4;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] contractor 2', u2, 'manager', '0500000000', 'E2E') returning id into m2;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech 1', u3, 'member', m1, '0500000000', 'E2E') returning id into t1;
  insert into public.technicians (name, user_id, team_role, manager_technician_id, phone, zone) values ('[CHECK] tech 2', u4, 'member', m2, '0500000000', 'E2E') returning id into t2;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Zamil', 'registered', '300000000000003', '1010000001', '{"city": "Dammam"}', acc, acc) returning id into zamil;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Acme', 'registered', '300000000000013', '1010000002', '{"city": "Riyadh"}', acc, acc) returning id into acme;
  insert into fx values ('acc', acc), ('tmu', tmu), ('m1', m1), ('m2', m2), ('t1', t1), ('t2', t2), ('zamil', zamil), ('acme', acme);

  -- o1: Zamil, closed 5 Dec, Installation x2, Riyadh, tech 1 (contractor 1).
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at)
    values ('[CHECK] o1', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t1, 'split', 2, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-12-05T10:00:00+03:00', '2026-12-05T09:00:00+03:00') returning id into o; insert into fx values ('o1', o);
  -- o2: Zamil, completed locally but not closed at Zamil: never accrues.
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, completed_at)
    values ('[CHECK] o2', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t1, 'split', 1, 'Installation', 'zamil', 'zamil', 'idle',
      '2026-12-05T09:00:00+03:00') returning id into o; insert into fx values ('o2', o);
  -- o3: Zamil, closed 20 Nov: before the start date.
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at)
    values ('[CHECK] o3', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t1, 'split', 1, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-11-20T10:00:00+03:00', '2026-11-20T09:00:00+03:00') returning id into o; insert into fx values ('o3', o);
  -- o4: another entity (acme), completed 6 Dec, Delivery x1, tech 2 (contractor 2).
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    order_source_code, completed_at)
    values ('[CHECK] o4', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', t2, 'split', 1, 'Delivery', 'acme',
      '2026-12-06T09:00:00+03:00') returning id into o; insert into fx values ('o4', o);
  -- o5: Zamil, closed, no technician.
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at)
    values ('[CHECK] o5', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', null, 'split', 1, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-12-07T10:00:00+03:00', '2026-12-07T09:00:00+03:00') returning id into o; insert into fx values ('o5', o);
  -- o6: Zamil, closed 7 Dec in Jeddah, tech 1: no pay rule for Jeddah.
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at)
    values ('[CHECK] o6', '0500000000', 'addr', 'Jeddah', 'jeddah', 'completed', t1, 'split', 3, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-12-07T10:00:00+03:00', '2026-12-07T09:00:00+03:00') returning id into o; insert into fx values ('o6', o);
end;
$$;

set local session_replication_role = origin;

-- Browser roles see nothing; the Worker cannot delete.
do $$
declare tbl text;
begin
  foreach tbl in array array['installation_settings', 'installation_entity_sources', 'installation_price_rules', 'installation_accruals', 'installation_accrual_events'] loop
    if has_table_privilege('anon', 'public.' || tbl, 'select') or has_table_privilege('authenticated', 'public.' || tbl, 'select') then raise exception 'browser reads %', tbl; end if;
    if has_table_privilege('service_role', 'public.' || tbl, 'delete') then raise exception 'service_role deletes %', tbl; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || tbl)::regclass) then raise exception 'RLS off on %', tbl; end if;
  end loop;
end;
$$;

set local role service_role;

-- Capture before any mapping or price: one claim and one pay row per qualifying order, all blocked with a cause.
do $$
declare v jsonb;
begin
  v := public.inst_capture_accruals();
  if (v->>'created')::int <> 8 then raise exception 'expected 8 accruals (o1, o4, o5, o6 x 2), got %', v; end if;
  if exists (select 1 from public.installation_accruals where service_order_id in (pg_temp.id('o2'), pg_temp.id('o3'))) then
    raise exception 'an unclosed or pre-start order accrued'; end if;
  if (pg_temp.acc('o1', 'claim')).block_reason <> 'ENTITY_UNMAPPED' then raise exception 'o1 claim should be unmapped'; end if;
  if (pg_temp.acc('o1', 'pay')).block_reason <> 'PRICE_MISSING' then raise exception 'o1 pay should miss a price'; end if;
  if (pg_temp.acc('o5', 'pay')).block_reason <> 'CONTRACTOR_UNKNOWN' then raise exception 'o5 pay should miss the contractor'; end if;
  if (pg_temp.acc('o1', 'pay')).contractor_technician_id <> pg_temp.id('m1') then raise exception 'contractor not captured'; end if;
  if (pg_temp.acc('o1', 'claim')).execution_date <> date '2026-12-05' then raise exception 'execution date'; end if;
  v := public.inst_capture_accruals();
  if (v->>'created')::int <> 0 or (v->>'repriced')::int <> 0 then raise exception 'second capture changed something: %', v; end if;
end;
$$;

-- Mapping, rules, and the spec example: region 100/unit, contractor 1 in Riyadh 90/unit -> 180 for two units.
do $$
declare v jsonb; acc bigint := pg_temp.id('acc');
begin
  perform pg_temp.expect(format('select public.inst_save_entity_source(%L, %s, %s)', 'zamil', pg_temp.id('zamil'), pg_temp.id('tmu')), 'AW_ACTOR_INVALID');
  perform public.inst_save_entity_source('zamil', pg_temp.id('zamil'), acc);
  perform public.inst_save_entity_source('acme', pg_temp.id('acme'), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('zamil'),
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Zamil agreement 2026'), gen_random_uuid(), repeat('a', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'cityCode', 'riyadh',
    'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Riyadh contractor list'), gen_random_uuid(), repeat('b', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'cityCode', 'riyadh',
    'contractorTechnicianId', pg_temp.id('m1'), 'basis', 'per_unit', 'amount', '90.00', 'effectiveFrom', '2026-12-01',
    'sourceReference', 'Contractor 1 agreement'), gen_random_uuid(), repeat('c', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Delivery', 'customerAccountId', pg_temp.id('acme'),
    'basis', 'per_order', 'amount', '50.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Acme delivery'), gen_random_uuid(), repeat('d', 64), acc);
  perform public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Delivery',
    'basis', 'per_order', 'amount', '30.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'Delivery pay'), gen_random_uuid(), repeat('e', 64), acc);
  -- Same scope and date twice is refused; a sub-contractor (member) cannot carry a pay rule; a non-company account cannot be billed.
  perform pg_temp.expect(format($q$select public.inst_create_price_rule('{"side": "pay", "workType": "Installation", "cityCode": "riyadh", "basis": "per_unit", "amount": "95.00", "effectiveFrom": "2026-12-01", "sourceReference": "dup"}', gen_random_uuid(), repeat('f', 64), %s)$q$, acc), 'INST_RULE_DUPLICATE');
  perform pg_temp.expect(format($q$select public.inst_create_price_rule('{"side": "pay", "workType": "Installation", "contractorTechnicianId": %s, "basis": "per_unit", "amount": "95.00", "effectiveFrom": "2026-12-01", "sourceReference": "member"}', gen_random_uuid(), repeat('f', 64), %s)$q$, pg_temp.id('t1'), acc), 'INST_PAYLOAD_INVALID');
  perform pg_temp.expect(format($q$select public.inst_create_price_rule('{"side": "claim", "workType": "Installation", "basis": "per_unit", "amount": "95.00", "effectiveFrom": "2026-12-01", "sourceReference": "no account"}', gen_random_uuid(), repeat('f', 64), %s)$q$, acc), 'INST_ACCOUNT_INVALID');

  v := public.inst_capture_accruals();
  if (pg_temp.acc('o1', 'pay')).amount <> 180.00 or (pg_temp.acc('o1', 'pay')).status <> 'suggested' then raise exception 'o1 pay should be 180 suggested: %', pg_temp.acc('o1', 'pay'); end if;
  if (pg_temp.acc('o1', 'claim')).amount <> 200.00 then raise exception 'o1 claim should be 200'; end if;
  if (pg_temp.acc('o4', 'claim')).amount <> 50.00 or (pg_temp.acc('o4', 'pay')).amount <> 30.00 then raise exception 'delivery prices'; end if;
  if (pg_temp.acc('o6', 'claim')).amount <> 300.00 then raise exception 'o6 claim (all cities) should be 300'; end if;
  if (pg_temp.acc('o6', 'pay')).block_reason <> 'PRICE_MISSING' then raise exception 'o6 pay has no Jeddah rule'; end if;
  -- A missing pay price does not hold back the claim, and the other way round.
  if (pg_temp.acc('o5', 'claim')).status <> 'suggested' then raise exception 'o5 claim held back by the missing contractor'; end if;
end;
$$;

-- Bulk approval, version checked per item.
do $$
declare v jsonb; c public.installation_accruals := pg_temp.acc('o1', 'claim'); p public.installation_accruals := pg_temp.acc('o1', 'pay');
begin
  v := public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', c.id, 'version', c.version),
    jsonb_build_object('id', p.id, 'version', p.version), jsonb_build_object('id', (pg_temp.acc('o4', 'claim')).id, 'version', 99),
    jsonb_build_object('id', (pg_temp.acc('o6', 'pay')).id, 'version', (pg_temp.acc('o6', 'pay')).version)), pg_temp.id('acc'));
  if (v->>'approved')::int <> 2 or jsonb_array_length(v->'skipped') <> 2 then raise exception 'bulk approve: %', v; end if;
  if (pg_temp.acc('o1', 'pay')).approved_by_user_id <> pg_temp.id('acc') then raise exception 'approver missing'; end if;
end;
$$;

-- A later price does not touch what was approved; a new order after its date uses it.
do $$
declare o bigint;
begin
  perform public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', pg_temp.id('zamil'),
    'basis', 'per_unit', 'amount', '120.00', 'effectiveFrom', '2026-12-10', 'sourceReference', 'Zamil 2026 revision'), gen_random_uuid(), repeat('1', 64), pg_temp.id('acc'));
  reset role;
  set local session_replication_role = replica;
  insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type,
    provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at)
    values ('[CHECK] o7', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', pg_temp.id('t1'), 'split', 1, 'Installation', 'zamil', 'zamil', 'closed',
      '2026-12-11T10:00:00+03:00', '2026-12-11T09:00:00+03:00') returning id into o;
  insert into fx values ('o7', o);
  set local session_replication_role = origin;
  set local role service_role;
  perform public.inst_capture_accruals();
  if (pg_temp.acc('o1', 'claim')).amount <> 200.00 or (pg_temp.acc('o1', 'claim')).status <> 'approved' then raise exception 'approved claim changed'; end if;
  if (pg_temp.acc('o6', 'claim')).amount <> 300.00 then raise exception 'o6 (7 Dec) must keep the 100 price'; end if;
  if (pg_temp.acc('o7', 'claim')).amount <> 120.00 then raise exception 'o7 (11 Dec) must use the 120 price'; end if;
end;
$$;

-- Manual price: the exception path needs a reason and a known payee.
do $$
declare p public.installation_accruals := pg_temp.acc('o6', 'pay'); v jsonb;
begin
  perform pg_temp.expect(format('select public.inst_set_manual_price(%s, %s, %L, %L, %L, %s)', p.id, p.version, 'per_order', '250.00', '', pg_temp.id('acc')), 'INST_REASON_REQUIRED');
  perform pg_temp.expect(format('select public.inst_set_manual_price(%s, %s, %L, %L, %L, %s)', (pg_temp.acc('o5', 'pay')).id, (pg_temp.acc('o5', 'pay')).version, 'per_order', '250.00', 'special', pg_temp.id('acc')), 'INST_CONTRACTOR_UNKNOWN');
  v := public.inst_set_manual_price(p.id, p.version, 'per_order', '250.00', 'Jeddah special agreement', pg_temp.id('acc'));
  if v->>'amount' <> '250.00' or v->>'status' <> 'approved' then raise exception 'manual price: %', v; end if;
  if (select from_status from public.installation_accrual_events where accrual_id = p.id and kind = 'manual_priced') <> 'blocked' then raise exception 'manual event from_status'; end if;
  perform pg_temp.expect(format('select public.inst_set_manual_price(%s, %s, %L, %L, %L, %s)', p.id, p.version + 1, 'per_order', '260.00', 'again', pg_temp.id('acc')), 'INST_ACCRUAL_NOT_PRICEABLE');
end;
$$;

-- Reopen after approval reverses; re-closing requalifies for a new approval; the captured contractor stays.
do $$
declare v jsonb;
begin
  reset role;
  update public.service_orders set status = 'in_transit', zamil_closure_status = 'requested', completed_at = null where id = pg_temp.id('o1');
  update public.technicians set manager_technician_id = pg_temp.id('m2') where id = pg_temp.id('t1');
  set local role service_role;
  v := public.inst_capture_accruals();
  if (v->>'reversed')::int <> 2 or (pg_temp.acc('o1', 'claim')).status <> 'reversed' or (pg_temp.acc('o1', 'pay')).status <> 'reversed' then raise exception 'reopen should reverse both: %', v; end if;
  if (pg_temp.acc('o1', 'claim')).amount <> 200.00 then raise exception 'reversal must keep the approved amount'; end if;
  reset role;
  update public.service_orders set status = 'completed', zamil_closure_status = 'closed', completed_at = '2026-12-08T09:00:00+03:00',
    zamil_closed_at = '2026-12-08T10:00:00+03:00' where id = pg_temp.id('o1');
  set local role service_role;
  v := public.inst_capture_accruals();
  if (v->>'requalified')::int <> 2 then raise exception 'requalify: %', v; end if;
  if (pg_temp.acc('o1', 'pay')).status <> 'suggested' or (pg_temp.acc('o1', 'pay')).approved_at is not null then raise exception 'requalified pay must wait for approval'; end if;
  if (pg_temp.acc('o1', 'pay')).contractor_technician_id <> pg_temp.id('m1') then raise exception 'team change moved earned pay'; end if;
  if (pg_temp.acc('o1', 'pay')).amount <> 180.00 then raise exception 'requalified pay should keep contractor 1 price'; end if;
end;
$$;

-- Automatic approval only where the rule allows it, with no user.
do $$
declare r public.installation_price_rules; v jsonb;
begin
  select * into r from public.installation_price_rules where side = 'pay' and work_type = 'Delivery';
  perform public.inst_update_price_rule(r.id, r.version, 'auto_approve_on', pg_temp.id('acc'));
  perform pg_temp.expect(format('select public.inst_update_price_rule(%s, %s, %L, %s)', r.id, r.version, 'retire', pg_temp.id('acc')), 'INST_VERSION_CONFLICT');
  v := public.inst_capture_accruals();
  if (v->>'autoApproved')::int <> 1 or (pg_temp.acc('o4', 'pay')).status <> 'approved' or (pg_temp.acc('o4', 'pay')).approved_by_user_id is not null then
    raise exception 'auto approval: % %', v, pg_temp.acc('o4', 'pay'); end if;
  if (pg_temp.acc('o4', 'claim')).status <> 'suggested' then raise exception 'claim rule without auto approval was approved'; end if;
end;
$$;

-- Exceptions grouped by cause.
do $$
declare g jsonb := public.inst_read_exception_groups(pg_temp.id('acc'));
begin
  if not exists (select 1 from jsonb_array_elements(g) e where e->>'reason' = 'CONTRACTOR_UNKNOWN' and (e->>'count')::int = 1) then raise exception 'groups: %', g; end if;
  perform pg_temp.expect(format('select public.inst_read_exception_groups(%s)', pg_temp.id('tmu')), 'AW_ACTOR_INVALID');
end;
$$;

-- Reopening an order whose pay side is blocked reverses both sides and does not break the sweep (fixed in
-- 20261216100000: the reversal clears block_reason).
do $$
declare v jsonb;
begin
  reset role;
  update public.service_orders set status = 'in_transit', zamil_closure_status = 'requested', completed_at = null where id = pg_temp.id('o5');
  set local role service_role;
  v := public.inst_capture_accruals();
  if (pg_temp.acc('o5', 'pay')).status <> 'reversed' or (pg_temp.acc('o5', 'pay')).block_reason is not null
     or (pg_temp.acc('o5', 'claim')).status <> 'reversed' then raise exception 'blocked reversal: %', v; end if;
end;
$$;

-- Tampering as the Worker role.
do $$
declare c public.installation_accruals := pg_temp.acc('o6', 'pay'); r bigint := (select id from public.installation_price_rules order by id limit 1);
begin
  perform pg_temp.expect(format('update public.installation_accruals set amount = 1, version = version + 1 where id = %s', c.id), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format($q$update public.installation_accruals set status = 'suggested', version = version + 1 where id = %s$q$, c.id), 'INST_TRANSITION_INVALID');
  perform pg_temp.expect(format('delete from public.installation_accruals where id = %s', c.id), 'permission denied');
  perform pg_temp.expect(format('update public.installation_price_rules set amount = 1, version = version + 1 where id = %s', r), 'INST_FIELDS_IMMUTABLE');
  perform pg_temp.expect(format('update public.installation_accrual_events set kind = %L where accrual_id = %s', 'approved', c.id), 'permission denied');
  perform pg_temp.expect(format('update public.installation_accruals set side = %L, version = version + 1 where id = %s', 'claim', (pg_temp.acc('o5', 'pay')).id), 'INST_FIELDS_IMMUTABLE');
end;
$$;

-- Invariants: one row per order and side; every suggested or approved amount matches its basis.
do $$
begin
  if exists (select 1 from public.installation_accruals group by service_order_id, side having count(*) > 1) then raise exception 'duplicate accrual'; end if;
  if exists (select 1 from public.installation_accruals where status in ('suggested', 'approved')
      and amount <> case when basis = 'per_unit' then unit_amount * quantity else unit_amount end) then raise exception 'amount != basis'; end if;
  if exists (select 1 from public.installation_accruals a where not exists (select 1 from public.installation_accrual_events e where e.accrual_id = a.id and e.kind = 'captured')) then
    raise exception 'accrual without capture event'; end if;
end;
$$;

reset role;
do $$
begin
  perform pg_temp.expect('delete from public.installation_accruals', 'never deleted');
  perform pg_temp.expect('truncate public.installation_accrual_events cascade', 'append-only');
end;
$$;

select 'installation_accruals: ok';
rollback;
