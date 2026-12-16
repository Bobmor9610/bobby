-- supabase/migrations/20261216160000_installation_accountant_reads.sql
-- Installation accounting phase 6 (docs/superpowers/specs/2026-12-16-installation-accounting-phase6-design.md):
-- admin read access, alert settings, the reads behind the accountant screens, and a price rule preview.
-- No table holding money changes and no claim, collection or payout rule changes.

-- A. The admin reads installation data (read-only screens). Each read is redefined from its own current definition with
--    its single actor check widened; the bodies are otherwise unchanged and grants survive CREATE OR REPLACE.
--    Commands keep accountant only.
do $$
declare fname text; fid oid; def text; n integer;
  old_check constant text := 'array[''accountant'']'; new_check constant text := 'array[''accountant'', ''admin'']';
begin
  foreach fname in array array['inst_read_exception_groups', 'inst_read_claim_overview', 'inst_read_claim_statement',
    'inst_read_statement_collection', 'inst_read_open_receipts', 'inst_read_bank_imports', 'inst_suggest_collection_matches',
    'inst_read_settlement', 'inst_read_contractor_pay', 'inst_read_settlement_overview'] loop
    select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = fname;
    def := pg_get_functiondef(fid);
    n := (length(def) - length(replace(def, old_check, ''))) / length(old_check);
    if n <> 1 then raise exception 'expected one accountant check in %, found %', fname, n; end if;
    execute replace(def, old_check, new_check);
  end loop;
end;
$$;

-- B. Alert thresholds in days, editable by the accountant (used by the exception box and the phase 6c alerts).
alter table public.installation_settings
  add column alert_reserved_days integer not null default 3 check (alert_reserved_days between 1 and 60),
  add column alert_bank_gap_days integer not null default 7 check (alert_bank_gap_days between 1 and 60),
  add column alert_exception_days integer not null default 7 check (alert_exception_days between 1 and 60),
  add column alert_claim_overdue_days integer not null default 2 check (alert_claim_overdue_days between 1 and 60);
grant update (alert_reserved_days, alert_bank_gap_days, alert_exception_days, alert_claim_overdue_days, version, updated_at)
  on public.installation_settings to service_role;

create or replace function public.inst_settings_json(s public.installation_settings)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('startDate', s.start_date, 'alertReservedDays', s.alert_reserved_days,
    'alertBankGapDays', s.alert_bank_gap_days, 'alertExceptionDays', s.alert_exception_days,
    'alertClaimOverdueDays', s.alert_claim_overdue_days, 'version', s.version)
$$;

create or replace function public.inst_read_settings(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return (select public.inst_settings_json(s) from public.installation_settings s where s.id);
end;
$$;

-- Only the four alert keys, whole numbers 1-60; the start date and VAT rate stay migration decisions.
create or replace function public.inst_save_settings(p_expected_version integer, p_settings jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_settings%rowtype; k text; v numeric;
  keys constant text[] := array['alertReservedDays', 'alertBankGapDays', 'alertExceptionDays', 'alertClaimOverdueDays'];
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or p_settings = '{}'::jsonb then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_settings) loop
    if not k = any(keys) or jsonb_typeof(p_settings->k) <> 'number' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    v := (p_settings->>k)::numeric;
    if v <> trunc(v) or v not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  select * into s from public.installation_settings where id for update;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  update public.installation_settings set
    alert_reserved_days = coalesce((p_settings->>'alertReservedDays')::int, alert_reserved_days),
    alert_bank_gap_days = coalesce((p_settings->>'alertBankGapDays')::int, alert_bank_gap_days),
    alert_exception_days = coalesce((p_settings->>'alertExceptionDays')::int, alert_exception_days),
    alert_claim_overdue_days = coalesce((p_settings->>'alertClaimOverdueDays')::int, alert_claim_overdue_days),
    version = version + 1, updated_at = now()
    where id returning * into s;
  return public.inst_settings_json(s);
end;
$$;

-- C. Reads for the accountant screens (accountant and admin). Ids only where a lookup exists; money as text.
create or replace function public.inst_list_price_rules(p_actor_user_id bigint, p_side text, p_status text,
  p_after_id bigint, p_limit integer default 50)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 50), 1), 200); items jsonb; last_id bigint; more boolean;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if (p_side is not null and p_side not in ('claim', 'pay')) or (p_status is not null and p_status not in ('active', 'retired')) then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  with page as (
    select r.*, row_number() over (order by r.id desc) rn from public.installation_price_rules r
    where (p_side is null or r.side = p_side) and (p_status is null or r.status = p_status)
      and (p_after_id is null or r.id < p_after_id)
    order by r.id desc limit lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('ruleId', p.id, 'side', p.side, 'workType', p.work_type,
      'customerAccountId', p.customer_account_id, 'contractorTechnicianId', p.contractor_technician_id, 'cityCode', p.city_code,
      'basis', p.basis, 'amount', public.inst_money(p.amount), 'effectiveFrom', p.effective_from, 'sourceReference', p.source_reference,
      'autoApprove', p.auto_approve, 'status', p.status, 'version', p.version,
      'usedCount', (select count(*) from public.installation_accruals a where a.price_rule_id = p.id and a.status in ('suggested', 'approved')))
      order by p.id desc) filter (where p.rn <= lim), '[]'::jsonb),
    min(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from page p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

-- Open accruals (blocked or suggested) for bulk approval and for the detail of an exception group.
create or replace function public.inst_list_accruals(p_actor_user_id bigint, p_filter jsonb, p_after_id bigint, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 500); f jsonb := coalesce(p_filter, '{}'::jsonb);
  items jsonb; last_id bigint; more boolean; k text; contractor bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if jsonb_typeof(f) <> 'object' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(f) loop
    if k not in ('side', 'status', 'reason', 'workType', 'sourceKey', 'cityCode', 'contractorTechnicianId') then
      raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if k <> 'cityCode' and jsonb_typeof(f->k) = 'null' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  if f ? 'status' and f->>'status' not in ('blocked', 'suggested') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if f ? 'contractorTechnicianId' then
    if jsonb_typeof(f->'contractorTechnicianId') <> 'number' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    contractor := (f->>'contractorTechnicianId')::bigint;
  end if;
  with page as (
    select a.*, coalesce(so.external_order_id::text, '') ref, row_number() over (order by a.id) rn
    from public.installation_accruals a join public.service_orders so on so.id = a.service_order_id
    where a.status in ('blocked', 'suggested')
      and (not f ? 'side' or a.side = f->>'side') and (not f ? 'status' or a.status = f->>'status')
      and (not f ? 'reason' or a.block_reason = f->>'reason') and (not f ? 'workType' or a.work_type = f->>'workType')
      and (not f ? 'sourceKey' or a.source_key = f->>'sourceKey')
      and (not f ? 'cityCode' or a.city_code is not distinct from (f->>'cityCode'))
      and (not f ? 'contractorTechnicianId' or a.contractor_technician_id = contractor)
      and a.id > coalesce(p_after_id, 0)
    order by a.id limit lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.id, 'version', p.version, 'side', p.side, 'status', p.status,
      'blockReason', p.block_reason, 'workType', p.work_type, 'sourceKey', p.source_key, 'cityCode', p.city_code,
      'contractorTechnicianId', p.contractor_technician_id, 'customerAccountId', p.customer_account_id, 'orderReference', p.ref,
      'executionDate', p.execution_date, 'quantity', p.quantity,
      'amount', case when p.amount is null then null else public.inst_money(p.amount) end, 'pricingSource', p.pricing_source)
      order by p.id) filter (where p.rn <= lim), '[]'::jsonb),
    max(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from page p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

-- Names behind the ids the other reads return, and the saved bank import profiles (for the Worker's CSV parser).
create or replace function public.inst_read_lookups(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id)
      from public.customer_accounts c where c.kind = 'company' and c.status = 'active'), '[]'::jsonb),
    'contractors', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name, t.id)
      from public.technicians t where t.manager_technician_id is null), '[]'::jsonb),
    'bankProfiles', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'bank', b.bank, 'mapping', b.mapping,
      'version', b.version) order by b.name, b.id) from public.finance_bank_import_profiles b), '[]'::jsonb));
end;
$$;

-- One list for the exceptions screen: every kind is present (count 0 allowed); dates are Riyadh calendar dates.
create or replace function public.inst_read_exception_box(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare today date := public.inst_riyadh_today(); reserved_days integer;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select s.alert_reserved_days into reserved_days from public.installation_settings s where s.id;
  return jsonb_build_object('today', today, 'categories', (select jsonb_agg(jsonb_build_object('kind', k.kind, 'count', k.n,
      'oldestDate', k.oldest, 'ageDays', case when k.oldest is null then null else today - k.oldest end) order by k.ord)
    from (
      select 1 ord, 'blocked_accruals' kind, count(*) n, min((a.created_at at time zone 'Asia/Riyadh')::date) oldest
        from public.installation_accruals a where a.status = 'blocked'
      union all select 2, 'suggested_deductions', count(*), min((d.created_at at time zone 'Asia/Riyadh')::date)
        from public.installation_contractor_deductions d where d.status = 'suggested'
      union all select 3, 'unallocated_receipts', count(*), min(t.value_date)
        from public.finance_bank_transactions t where t.direction = 'in' and t.purpose in ('customer_receipt', 'unknown')
          and public.fin_source_available('bank_transaction', t.id) > 0
      union all select 4, 'unconfirmed_settlements', count(*), min((s.reserved_at at time zone 'Asia/Riyadh')::date)
        from public.installation_settlements s where s.status = 'reserved'
          and (s.reserved_at at time zone 'Asia/Riyadh')::date <= today - reserved_days
      union all select 5, 'pending_corrections', count(*), min((s.issued_at at time zone 'Asia/Riyadh')::date)
        from public.installation_claim_statements s where s.kind = 'regular' and s.status = 'issued'
          and exists (select 1 from public.inst_pending_claim_reversals(s.id))
      union all select 6, 'failed_deliveries', count(*), min((d.created_at at time zone 'Asia/Riyadh')::date)
        from public.installation_claim_deliveries d
        where d.outcome = 'failed' and not exists (select 1 from public.installation_claim_deliveries n
          where n.statement_id = d.statement_id and n.id > d.id)
    ) k));
end;
$$;

-- The periodic summary: amounts for a Riyadh date range (default the last 7 days), bank coverage and gaps,
-- balance mismatches, unallocated inbound money and the age of the oldest exception.
create or replace function public.inst_read_summary(p_actor_user_id bigint, p_from date, p_to date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare t date := coalesce(p_to, public.inst_riyadh_today()); f date := coalesce(p_from, coalesce(p_to, public.inst_riyadh_today()) - 6);
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if t < f or t - f > 366 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  return jsonb_build_object('from', f, 'to', t,
    'claimed', public.inst_money(coalesce((select sum(s.gross_total) from public.installation_claim_statements s
      where s.status = 'issued' and (s.issued_at at time zone 'Asia/Riyadh')::date between f and t), 0)),
    'collected', public.inst_money(coalesce((select sum(a.amount) from public.installation_collection_allocations a
      where (a.created_at at time zone 'Asia/Riyadh')::date between f and t), 0)),
    'paid', public.inst_money(coalesce((select sum(s.net_total) from public.installation_settlements s
      where s.status = 'paid' and (s.closed_at at time zone 'Asia/Riyadh')::date between f and t), 0)),
    'deducted', public.inst_money(coalesce((select sum(s.deduction_total) from public.installation_settlements s
      where s.status in ('paid', 'offset_settled') and (s.closed_at at time zone 'Asia/Riyadh')::date between f and t), 0)),
    'unallocated', public.inst_money(coalesce((select sum(public.fin_source_available('bank_transaction', x.id))
      from public.finance_bank_transactions x where x.direction = 'in' and x.purpose in ('customer_receipt', 'unknown')), 0)),
    'bank', jsonb_build_object(
      'coveredFrom', (select min(i.period_from) from public.finance_bank_imports i),
      'coveredTo', (select max(i.period_to) from public.finance_bank_imports i),
      'gaps', coalesce((select jsonb_agg(jsonb_build_object('from', g.prev_to + 1, 'to', g.period_from - 1) order by g.period_from)
        from (select i.period_from, max(i.period_to) over (order by i.period_from, i.id rows between unbounded preceding and 1 preceding) prev_to
              from public.finance_bank_imports i) g where g.period_from > g.prev_to + 1), '[]'::jsonb),
      'mismatches', coalesce((select jsonb_agg(jsonb_build_object('importId', i.id, 'periodTo', i.period_to,
        'difference', public.inst_money(i.balance_difference)) order by i.period_to desc, i.id desc)
        from public.finance_bank_imports i where i.balance_check = 'mismatch'), '[]'::jsonb)),
    'oldestExceptionAgeDays', (select max((c->>'ageDays')::int)
      from jsonb_array_elements(public.inst_read_exception_box(p_actor_user_id)->'categories') c));
end;
$$;

-- D. Preview a price rule. The rule is inserted by inst_create_price_rule itself (same validation) inside a
--    subtransaction; the open accruals of that side and work type are evaluated with inst_evaluate (what the sweep
--    uses), the result is kept in variables, and a private exception rolls the subtransaction back. Nothing persists,
--    including the idempotency record. Evaluates the stored accrual inputs; the sweep refreshes them from the order.
create or replace function public.inst_preview_price_rule(p_rule jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql volatile security invoker set search_path = '' set lock_timeout = '3s' as $$
declare result jsonb; open_count integer; a public.installation_accruals; e public.installation_accruals;
  res_n integer := 0; res_t numeric := 0; chg_n integer := 0; chg_old numeric := 0; chg_new numeric := 0; same integer := 0;
  sample jsonb := '[]'::jsonb; ref text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_rule is null or jsonb_typeof(p_rule) <> 'object' or coalesce(p_rule->>'side', '') not in ('claim', 'pay')
     or coalesce(p_rule->>'workType', '') not in ('Installation', 'Delivery') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select count(*) into open_count from public.installation_accruals x
    where x.status in ('blocked', 'suggested') and x.side = p_rule->>'side' and x.work_type = p_rule->>'workType';
  if open_count > 5000 then raise exception 'INST_PREVIEW_TOO_LARGE' using errcode = 'PT409'; end if;
  begin
    perform public.inst_create_price_rule(p_rule, gen_random_uuid(), repeat('0', 64), p_actor_user_id, 'preview');
    for a in select x.* from public.installation_accruals x
      where x.status in ('blocked', 'suggested') and x.side = p_rule->>'side' and x.work_type = p_rule->>'workType' order by x.id loop
      e := public.inst_evaluate(a);
      if a.status = 'blocked' and e.status = 'suggested' then res_n := res_n + 1; res_t := res_t + e.amount;
      elsif a.status = 'suggested' and e.status = 'suggested' and e.amount is distinct from a.amount then
        chg_n := chg_n + 1; chg_old := chg_old + a.amount; chg_new := chg_new + e.amount;
      else same := same + 1; continue;
      end if;
      if jsonb_array_length(sample) < 20 then
        select coalesce(so.external_order_id::text, '') into ref from public.service_orders so where so.id = a.service_order_id;
        sample := sample || jsonb_build_object('accrualId', a.id, 'orderReference', ref, 'status', a.status,
          'oldAmount', case when a.amount is null then null else public.inst_money(a.amount) end, 'newAmount', public.inst_money(e.amount));
      end if;
    end loop;
    result := jsonb_build_object('duplicate', false, 'resolves', jsonb_build_object('count', res_n, 'total', public.inst_money(res_t)),
      'changes', jsonb_build_object('count', chg_n, 'oldTotal', public.inst_money(chg_old), 'newTotal', public.inst_money(chg_new)),
      'unchanged', same, 'sample', sample);
    raise exception 'INST_PREVIEW_ROLLBACK' using errcode = 'P0001';
  exception
    when raise_exception then   -- P0001: the rollback marker, or a validation error from inst_create_price_rule
      if sqlerrm = 'INST_PREVIEW_ROLLBACK' then null; else raise; end if;
    when sqlstate 'PT409' then  -- INST_RULE_DUPLICATE is raised with PT409
      if sqlerrm = 'INST_RULE_DUPLICATE' then
        result := jsonb_build_object('duplicate', true, 'resolves', null, 'changes', null, 'unchanged', null, 'sample', '[]'::jsonb);
      else raise;
      end if;
  end;
  return result;
end;
$$;

-- Z. Grants: service_role only.
do $$
declare f text;
begin
  foreach f in array array['public.inst_settings_json(public.installation_settings)', 'public.inst_read_settings(bigint)',
    'public.inst_save_settings(integer, jsonb, bigint)', 'public.inst_list_price_rules(bigint, text, text, bigint, integer)',
    'public.inst_list_accruals(bigint, jsonb, bigint, integer)', 'public.inst_read_lookups(bigint)', 'public.inst_read_exception_box(bigint)',
    'public.inst_read_summary(bigint, date, date)', 'public.inst_preview_price_rule(jsonb, bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
