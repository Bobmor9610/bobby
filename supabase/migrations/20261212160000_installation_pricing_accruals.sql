-- 20261212160000_installation_pricing_accruals.sql
-- Installation accounting, phase 2 (docs/superpowers/plans/2026-12-12-installation-accounting-phase1-findings.md,
-- owner decisions 2026-12-12): entity mapping, versioned price rules, and one entity-claim accrual plus one
-- contractor-pay accrual per qualifying service order. No claims, collections or payouts yet (phases 3-5).
--
-- Owner decisions applied here:
--   * Ledger start 2026-12-01 (installation_settings.start_date); earlier orders never accrue.
--   * Zamil orders accrue at Zamil closure (zamil_closure_status = 'closed'); local completion can be reopened.
--     Other entities accrue at local completion.
--   * Delivery has its own price rules (work_type is part of every rule).
--   * The contractor (top-level manager, aw_contractor_for_technician) is captured when the accrual is created.
--   * Entities are company customer_accounts, mapped from the order source.
--   * Automatic approval is a per-rule setting, off by default.
-- Amounts are before VAT. Money is numeric(12,2); quantities are whole units.
--
-- Errors (P0001 invalid input, PT409 state/concurrency): INST_ACTOR_INVALID via AW_ACTOR_INVALID, INST_PAYLOAD_INVALID,
--   INST_ACCOUNT_INVALID, INST_RULE_NOT_FOUND, INST_RULE_RETIRED, INST_RULE_DUPLICATE, INST_ACCRUAL_NOT_FOUND,
--   INST_VERSION_CONFLICT, INST_ACCRUAL_NOT_PRICEABLE, INST_CONTRACTOR_UNKNOWN, INST_REASON_REQUIRED,
--   INST_FIELDS_IMMUTABLE, INST_TRANSITION_INVALID.

set lock_timeout = '5s';

create table public.installation_settings (
  id boolean primary key default true check (id),
  start_date date not null default date '2026-12-01',
  version integer not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);
insert into public.installation_settings (id) values (true);

-- Order source (the entity key on service_orders) -> the company account that is billed.
create table public.installation_entity_sources (
  source_key text primary key check (source_key ~ '^[a-z0-9_]{2,40}$'),
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- A rule is never edited: a new price is a new row with its own effective date. Only retirement and the
-- automatic-approval setting change, and each change advances version.
create table public.installation_price_rules (
  id bigint generated always as identity primary key,
  side text not null check (side in ('claim', 'pay')),
  work_type text not null check (work_type in ('Installation', 'Delivery')),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  contractor_technician_id bigint references public.technicians(id) on delete restrict,
  city_code text check (city_code is null or length(btrim(city_code)) between 1 and 40),
  basis text not null check (basis in ('per_unit', 'per_order')),
  amount numeric(12,2) not null check (amount > 0),
  effective_from date not null,
  source_reference text not null check (length(btrim(source_reference)) between 2 and 200),
  auto_approve boolean not null default false,
  status text not null default 'active' check (status in ('active', 'retired')),
  version integer not null default 1 check (version >= 1),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  retired_by_user_id bigint references public.users(id) on delete restrict,
  retired_at timestamptz,
  constraint installation_price_rules_side_scope check (
    (side = 'claim' and customer_account_id is not null and contractor_technician_id is null)
    or (side = 'pay' and customer_account_id is null)),
  constraint installation_price_rules_retired check ((status = 'retired') = (retired_at is not null and retired_by_user_id is not null))
);
-- Two active rules for the same scope and date would be ambiguous: refuse them at the source.
create unique index installation_price_rules_one_per_scope_date on public.installation_price_rules
  (side, work_type, coalesce(customer_account_id, 0), coalesce(contractor_technician_id, 0), coalesce(city_code, ''), effective_from)
  where status = 'active';
create index installation_price_rules_lookup on public.installation_price_rules (side, work_type, effective_from desc) where status = 'active';

create table public.installation_accruals (
  id bigint generated always as identity primary key,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  side text not null check (side in ('claim', 'pay')),
  work_type text not null check (work_type in ('Installation', 'Delivery')),
  source_key text not null check (length(source_key) between 1 and 40),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  technician_id bigint references public.technicians(id) on delete restrict,
  contractor_technician_id bigint references public.technicians(id) on delete restrict,
  city_code text,
  quantity integer,
  closed_at timestamptz not null,
  execution_date date not null,
  status text not null check (status in ('blocked', 'suggested', 'approved', 'reversed')),
  block_reason text check (block_reason is null or block_reason in (
    'ENTITY_UNMAPPED', 'CONTRACTOR_UNKNOWN', 'QUANTITY_INVALID', 'PRICE_MISSING', 'PRICE_CONFLICT')),
  price_rule_id bigint references public.installation_price_rules(id) on delete restrict,
  basis text check (basis is null or basis in ('per_unit', 'per_order')),
  unit_amount numeric(12,2) check (unit_amount is null or unit_amount > 0),
  amount numeric(12,2) check (amount is null or amount > 0),
  pricing_source text check (pricing_source is null or pricing_source in ('rule', 'manual')),
  manual_reason text not null default '' check (length(manual_reason) <= 500),
  approved_by_user_id bigint references public.users(id) on delete restrict,
  approved_at timestamptz,
  reversal_reason text not null default '' check (length(reversal_reason) <= 200),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (service_order_id, side),
  constraint installation_accruals_blocked check ((status = 'blocked') = (block_reason is not null)),
  constraint installation_accruals_priced check (
    status not in ('suggested', 'approved')
    or (basis is not null and unit_amount is not null and amount is not null and pricing_source is not null)),
  constraint installation_accruals_rule check (pricing_source is distinct from 'rule' or price_rule_id is not null),
  constraint installation_accruals_manual check (pricing_source is distinct from 'manual' or length(btrim(manual_reason)) >= 3),
  -- A reversed accrual keeps the record of its earlier approval; open ones carry none.
  constraint installation_accruals_approved check (
    (status <> 'approved' or approved_at is not null) and (status not in ('blocked', 'suggested') or (approved_at is null and approved_by_user_id is null))),
  -- Automatic approval has no user; a manual price always has its approver.
  constraint installation_accruals_manual_approver check (pricing_source is distinct from 'manual' or status <> 'approved' or approved_by_user_id is not null),
  constraint installation_accruals_pay_contractor check (side <> 'pay' or status not in ('suggested', 'approved') or contractor_technician_id is not null),
  constraint installation_accruals_claim_account check (side <> 'claim' or status not in ('suggested', 'approved') or customer_account_id is not null)
);
create index installation_accruals_open_idx on public.installation_accruals (status, id) where status in ('blocked', 'suggested');
create index installation_accruals_contractor_idx on public.installation_accruals (contractor_technician_id, status) where side = 'pay';
create index installation_accruals_account_idx on public.installation_accruals (customer_account_id, status) where side = 'claim';

create table public.installation_accrual_events (
  id bigint generated always as identity primary key,
  accrual_id bigint not null references public.installation_accruals(id) on delete restrict,
  kind text not null check (kind in ('captured', 'repriced', 'approved', 'auto_approved', 'manual_priced', 'reversed', 'requalified')),
  from_status text,
  to_status text not null,
  actor_user_id bigint references public.users(id) on delete restrict,
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);
create index installation_accrual_events_accrual_idx on public.installation_accrual_events (accrual_id, id);

-- Guards --------------------------------------------------------------------------------------------------------

create or replace function public.guard_installation_price_rule()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'installation_price_rules rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.side, new.work_type, new.customer_account_id, new.contractor_technician_id, new.city_code, new.basis, new.amount,
      new.effective_from, new.source_reference, new.created_by_user_id, new.created_at)
     is distinct from
     (old.id, old.side, old.work_type, old.customer_account_id, old.contractor_technician_id, old.city_code, old.basis, old.amount,
      old.effective_from, old.source_reference, old.created_by_user_id, old.created_at) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.status = 'retired' then raise exception 'INST_RULE_RETIRED' using errcode = 'PT409'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_price_rules version must advance by one' using errcode = 'P0001'; end if;
  return new;
end;
$$;

-- Identity and captured inputs are fixed once approved; approved moves only to reversed; reversed may requalify.
create or replace function public.guard_installation_accrual()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'installation_accruals rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.service_order_id, new.side, new.created_at) is distinct from (old.id, old.service_order_id, old.side, old.created_at) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_accruals version must advance by one' using errcode = 'P0001'; end if;
  if old.status = 'approved' then
    if new.status not in ('approved', 'reversed') then raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
    if (new.work_type, new.source_key, new.customer_account_id, new.technician_id, new.contractor_technician_id, new.city_code,
        new.quantity, new.closed_at, new.execution_date, new.price_rule_id, new.basis, new.unit_amount, new.amount,
        new.pricing_source, new.manual_reason, new.approved_by_user_id, new.approved_at)
       is distinct from
       (old.work_type, old.source_key, old.customer_account_id, old.technician_id, old.contractor_technician_id, old.city_code,
        old.quantity, old.closed_at, old.execution_date, old.price_rule_id, old.basis, old.unit_amount, old.amount,
        old.pricing_source, old.manual_reason, old.approved_by_user_id, old.approved_at) then
      raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger installation_price_rules_guard before update or delete on public.installation_price_rules
  for each row execute function public.guard_installation_price_rule();
create trigger installation_accruals_guard before update or delete on public.installation_accruals
  for each row execute function public.guard_installation_accrual();
create trigger installation_accrual_events_append_only before update or delete on public.installation_accrual_events
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_price_rules_no_truncate before truncate on public.installation_price_rules
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_accruals_no_truncate before truncate on public.installation_accruals
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_accrual_events_no_truncate before truncate on public.installation_accrual_events
  for each statement execute function public.guard_aw_finance_append_only();

-- Helpers -------------------------------------------------------------------------------------------------------

-- Production stores service_orders completion times as text while the migrations declare timestamptz (drift found
-- 2026-12-12); callers pass ::text so both work. An unparsable value never accrues.
create or replace function public.inst_parse_ts(p_value text)
returns timestamptz language plpgsql immutable security invoker set search_path = '' as $$
begin
  if p_value is null or btrim(p_value) !~ '^\d{4}-\d{2}-\d{2}' then return null; end if;
  return btrim(p_value)::timestamptz;
exception when others then return null;
end;
$$;

-- The source key and closure moment that make an order accrue, or no row when it does not qualify.
create or replace function public.inst_order_qualification(p_order public.service_orders)
returns table (source_key text, closed_at timestamptz) language sql stable security invoker set search_path = '' as $$
  select q.source_key, q.closed_at
  from (
    select case when p_order.provider_id = 'zamil' or p_order.order_source_code = 'zamil' then 'zamil'
                else coalesce(nullif(btrim(p_order.order_source_code), ''), 'unknown') end as source_key,
           case when p_order.status <> 'completed' then null
                when p_order.provider_id = 'zamil' or p_order.order_source_code = 'zamil' then
                  case when p_order.zamil_closure_status = 'closed'
                       then coalesce(public.inst_parse_ts(p_order.zamil_closed_at::text), public.inst_parse_ts(p_order.completed_at::text)) end
                else public.inst_parse_ts(p_order.completed_at::text) end as closed_at
  ) q
  where q.closed_at is not null and p_order.work_type in ('Installation', 'Delivery');
$$;

-- Most specific active rule in force on the date: contractor (pay) > city > general; latest effective date within a
-- scope. Two candidates with the same specificity and date cannot exist (unique index), so ties are only reported for
-- safety. Returns (rule_id, conflict).
create or replace function public.inst_resolve_rule(p_side text, p_work_type text, p_account bigint, p_contractor bigint,
  p_city text, p_on date)
returns table (rule_id bigint, conflict boolean) language sql stable security invoker set search_path = '' as $$
  with c as (
    select r.id, r.effective_from,
      (case when r.contractor_technician_id is not null then 2 else 0 end) + (case when r.city_code is not null then 1 else 0 end) as rank
    from public.installation_price_rules r
    where r.status = 'active' and r.side = p_side and r.work_type = p_work_type and r.effective_from <= p_on
      and (p_side <> 'claim' or r.customer_account_id = p_account)
      and (r.contractor_technician_id is null or r.contractor_technician_id = p_contractor)
      and (r.city_code is null or r.city_code = p_city)
  ), best as (select * from c order by rank desc, effective_from desc, id limit 2)
  select (select id from best order by rank desc, effective_from desc, id limit 1),
         coalesce((select count(*) = 2 and min(rank) = max(rank) and min(effective_from) = max(effective_from) from best), false);
$$;

-- Price one accrual row from rules (not approved, not reversed). Returns the evaluated row; the caller writes it.
create or replace function public.inst_evaluate(p_a public.installation_accruals)
returns public.installation_accruals language plpgsql stable security invoker set search_path = '' as $$
declare a public.installation_accruals := p_a; rid bigint; conflict boolean; r public.installation_price_rules%rowtype;
begin
  a.block_reason := null; a.price_rule_id := null; a.basis := null; a.unit_amount := null; a.amount := null; a.pricing_source := null;
  if a.side = 'claim' and a.customer_account_id is null then a.status := 'blocked'; a.block_reason := 'ENTITY_UNMAPPED'; return a; end if;
  if a.side = 'pay' and a.contractor_technician_id is null then a.status := 'blocked'; a.block_reason := 'CONTRACTOR_UNKNOWN'; return a; end if;
  select x.rule_id, x.conflict into rid, conflict
    from public.inst_resolve_rule(a.side, a.work_type, a.customer_account_id, a.contractor_technician_id, a.city_code, a.execution_date) x;
  if conflict then a.status := 'blocked'; a.block_reason := 'PRICE_CONFLICT'; return a; end if;
  if rid is null then a.status := 'blocked'; a.block_reason := 'PRICE_MISSING'; return a; end if;
  select * into r from public.installation_price_rules where id = rid;
  if r.basis = 'per_unit' and (a.quantity is null or a.quantity < 1) then a.status := 'blocked'; a.block_reason := 'QUANTITY_INVALID'; return a; end if;
  a.status := 'suggested'; a.price_rule_id := r.id; a.basis := r.basis; a.unit_amount := r.amount; a.pricing_source := 'rule';
  a.amount := case when r.basis = 'per_unit' then r.amount * a.quantity else r.amount end;
  return a;
end;
$$;

-- Capture (system, every few minutes) -----------------------------------------------------------------------------

-- Creates missing accruals for qualifying orders since the start date, re-prices open ones, reverses accruals whose
-- order no longer qualifies, requalifies reversed ones, and applies automatic approval where the rule allows it.
-- Safe to run concurrently and repeatedly: (service_order_id, side) is unique and every row change locks the row.
create or replace function public.inst_capture_accruals(p_limit integer default 500)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare start_on date; lim integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  o public.service_orders%rowtype; q record; a public.installation_accruals%rowtype; e public.installation_accruals;
  side_ text; acct bigint; contractor bigint; created integer := 0; repriced integer := 0; reversed integer := 0;
  requalified integer := 0; auto_approved integer := 0; prev text; rule_auto boolean;
begin
  select s.start_date into start_on from public.installation_settings s where s.id;

  -- 1. New accruals. Each side is inserted with on conflict do nothing, so a parallel run adds nothing twice.
  for o in
    select so.* from public.service_orders so
    cross join lateral public.inst_order_qualification(so) qq
    where so.status = 'completed' and so.work_type in ('Installation', 'Delivery')
      and (qq.closed_at at time zone 'Asia/Riyadh')::date >= start_on
      and (not exists (select 1 from public.installation_accruals x where x.service_order_id = so.id and x.side = 'claim')
        or not exists (select 1 from public.installation_accruals x where x.service_order_id = so.id and x.side = 'pay'))
    order by so.id limit lim
  loop
    select * into q from public.inst_order_qualification(o);
    if not found then continue; end if;
    select es.customer_account_id into acct from public.installation_entity_sources es where es.source_key = q.source_key;
    contractor := case when o.technician_id is null then null else public.aw_contractor_for_technician(o.technician_id) end;
    foreach side_ in array array['claim', 'pay'] loop
      e := null;
      e.service_order_id := o.id; e.side := side_; e.work_type := o.work_type; e.source_key := q.source_key;
      e.customer_account_id := acct; e.technician_id := o.technician_id; e.contractor_technician_id := contractor;
      e.city_code := nullif(btrim(o.city_code), ''); e.quantity := o.ac_count; e.closed_at := q.closed_at;
      e.execution_date := (q.closed_at at time zone 'Asia/Riyadh')::date;
      e := public.inst_evaluate(e);
      insert into public.installation_accruals (service_order_id, side, work_type, source_key, customer_account_id, technician_id,
        contractor_technician_id, city_code, quantity, closed_at, execution_date, status, block_reason, price_rule_id, basis,
        unit_amount, amount, pricing_source)
      values (e.service_order_id, e.side, e.work_type, e.source_key, e.customer_account_id, e.technician_id,
        e.contractor_technician_id, e.city_code, e.quantity, e.closed_at, e.execution_date, e.status, e.block_reason,
        e.price_rule_id, e.basis, e.unit_amount, e.amount, e.pricing_source)
      on conflict (service_order_id, side) do nothing
      returning * into a;
      if found then
        created := created + 1;
        insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
          values (a.id, 'captured', null, a.status, jsonb_build_object('blockReason', a.block_reason, 'ruleId', a.price_rule_id));
      end if;
    end loop;
  end loop;

  -- 2. Reverse accruals whose order no longer qualifies (reopened, canceled, moved out of Zamil closure).
  for a in
    select x.* from public.installation_accruals x join public.service_orders so on so.id = x.service_order_id
    where x.status <> 'reversed' and not exists (select 1 from public.inst_order_qualification(so))
    order by x.id limit lim for update of x skip locked
  loop
    update public.installation_accruals set status = 'reversed', reversal_reason = 'order_no_longer_qualifies', version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, 'reversed', a.status, 'reversed', jsonb_build_object('reason', 'order_no_longer_qualifies'));
    reversed := reversed + 1;
  end loop;

  -- 3. Re-price open accruals and requalify reversed ones whose order qualifies again. Inputs are refreshed from the
  --    order, except the contractor once captured (owner decision: later team changes do not move pay).
  for a in
    select x.* from public.installation_accruals x join public.service_orders so on so.id = x.service_order_id
    where x.status in ('blocked', 'suggested')
       or (x.status = 'reversed' and exists (select 1 from public.inst_order_qualification(so)))
    order by x.id for update of x skip locked
  loop
    select * into o from public.service_orders where id = a.service_order_id;
    select * into q from public.inst_order_qualification(o);
    if not found then continue; end if;
    prev := a.status;
    e := a;
    e.work_type := o.work_type; e.technician_id := coalesce(a.technician_id, o.technician_id);
    e.contractor_technician_id := coalesce(a.contractor_technician_id,
      case when o.technician_id is null then null else public.aw_contractor_for_technician(o.technician_id) end);
    select es.customer_account_id into e.customer_account_id from public.installation_entity_sources es where es.source_key = a.source_key;
    e.city_code := nullif(btrim(o.city_code), ''); e.quantity := o.ac_count; e.closed_at := q.closed_at;
    e.execution_date := (q.closed_at at time zone 'Asia/Riyadh')::date; e.reversal_reason := '';
    if e.manual_reason <> '' then e.manual_reason := ''; end if;
    e := public.inst_evaluate(e);
    if (e.status, e.block_reason, e.price_rule_id, e.amount, e.customer_account_id, e.contractor_technician_id, e.technician_id,
        e.city_code, e.quantity, e.closed_at, e.work_type)
       is not distinct from
       (a.status, a.block_reason, a.price_rule_id, a.amount, a.customer_account_id, a.contractor_technician_id, a.technician_id,
        a.city_code, a.quantity, a.closed_at, a.work_type) then continue; end if;
    update public.installation_accruals set work_type = e.work_type, customer_account_id = e.customer_account_id,
      technician_id = e.technician_id, contractor_technician_id = e.contractor_technician_id, city_code = e.city_code,
      quantity = e.quantity, closed_at = e.closed_at, execution_date = e.execution_date, status = e.status,
      block_reason = e.block_reason, price_rule_id = e.price_rule_id, basis = e.basis, unit_amount = e.unit_amount,
      amount = e.amount, pricing_source = e.pricing_source, manual_reason = e.manual_reason, reversal_reason = '',
      approved_at = null, approved_by_user_id = null, version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, case when prev = 'reversed' then 'requalified' else 'repriced' end, prev, e.status,
        jsonb_build_object('blockReason', e.block_reason, 'ruleId', e.price_rule_id, 'amount', to_char(e.amount, 'FM9999999990.00')));
    if prev = 'reversed' then requalified := requalified + 1; else repriced := repriced + 1; end if;
  end loop;

  -- 4. Automatic approval, only for suggested accruals whose rule has it switched on.
  for a in
    select x.* from public.installation_accruals x join public.installation_price_rules r on r.id = x.price_rule_id
    where x.status = 'suggested' and x.pricing_source = 'rule' and r.auto_approve and r.status = 'active'
    order by x.id limit lim for update of x skip locked
  loop
    update public.installation_accruals set status = 'approved', approved_at = now(), approved_by_user_id = null, version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, 'auto_approved', 'suggested', 'approved', jsonb_build_object('ruleId', a.price_rule_id));
    auto_approved := auto_approved + 1;
  end loop;

  return jsonb_build_object('created', created, 'repriced', repriced, 'reversed', reversed, 'requalified', requalified,
    'autoApproved', auto_approved);
end;
$$;

-- Accountant commands --------------------------------------------------------------------------------------------

create or replace function public.inst_save_entity_source(p_source_key text, p_customer_account_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare es public.installation_entity_sources%rowtype; key_ text := lower(btrim(coalesce(p_source_key, '')));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if key_ !~ '^[a-z0-9_]{2,40}$' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customer_accounts c where c.id = p_customer_account_id and c.kind = 'company' and c.status = 'active') then
    raise exception 'INST_ACCOUNT_INVALID' using errcode = 'P0001'; end if;
  insert into public.installation_entity_sources (source_key, customer_account_id, created_by_user_id, updated_by_user_id)
    values (key_, p_customer_account_id, p_actor_user_id, p_actor_user_id)
    on conflict (source_key) do update set customer_account_id = excluded.customer_account_id,
      updated_by_user_id = excluded.updated_by_user_id, updated_at = now(),
      version = public.installation_entity_sources.version + 1
    where public.installation_entity_sources.customer_account_id <> excluded.customer_account_id
    returning * into es;
  if not found then select * into es from public.installation_entity_sources where source_key = key_; end if;
  return jsonb_build_object('sourceKey', es.source_key, 'customerAccountId', es.customer_account_id, 'version', es.version);
end;
$$;

-- p_rule: {side, workType, customerAccountId?, contractorTechnicianId?, cityCode?, basis, amount "100.00", effectiveFrom
-- "YYYY-MM-DD", sourceReference, autoApprove?}. Idempotent per (actor, key, fingerprint).
create or replace function public.inst_create_price_rule(p_rule jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.installation_price_rules%rowtype; amt numeric; eff date; contractor bigint; acct bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_create_price_rule', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_rule is null or jsonb_typeof(p_rule) <> 'object' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_rule->>'amount');
  begin eff := (p_rule->>'effectiveFrom')::date; exception when others then eff := null; end;
  if eff is null or p_rule->>'side' not in ('claim', 'pay') or p_rule->>'workType' not in ('Installation', 'Delivery')
     or p_rule->>'basis' not in ('per_unit', 'per_order') or amt is null or amt <= 0
     or length(btrim(coalesce(p_rule->>'sourceReference', ''))) not between 2 and 200 then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  acct := nullif(p_rule->>'customerAccountId', '')::bigint;
  contractor := nullif(p_rule->>'contractorTechnicianId', '')::bigint;
  if p_rule->>'side' = 'claim' and (acct is null or contractor is not null
     or not exists (select 1 from public.customer_accounts c where c.id = acct and c.kind = 'company' and c.status = 'active')) then
    raise exception 'INST_ACCOUNT_INVALID' using errcode = 'P0001'; end if;
  if p_rule->>'side' = 'pay' and (acct is not null or (contractor is not null
     and not exists (select 1 from public.technicians t where t.id = contractor and t.manager_technician_id is null))) then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  begin
    insert into public.installation_price_rules (side, work_type, customer_account_id, contractor_technician_id, city_code, basis,
      amount, effective_from, source_reference, auto_approve, created_by_user_id)
    values (p_rule->>'side', p_rule->>'workType', acct, contractor, nullif(btrim(coalesce(p_rule->>'cityCode', '')), ''),
      p_rule->>'basis', amt, eff, btrim(p_rule->>'sourceReference'), coalesce((p_rule->>'autoApprove')::boolean, false), p_actor_user_id)
    returning * into r;
  exception when unique_violation then raise exception 'INST_RULE_DUPLICATE' using errcode = 'PT409';
  end;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_create_price_rule', p_fingerprint,
    jsonb_build_object('ruleId', r.id, 'version', r.version));
end;
$$;

create or replace function public.inst_update_price_rule(p_rule_id bigint, p_expected_version integer, p_action text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare r public.installation_price_rules%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into r from public.installation_price_rules where id = p_rule_id for update;
  if not found then raise exception 'INST_RULE_NOT_FOUND' using errcode = 'P0001'; end if;
  if r.status = 'retired' then raise exception 'INST_RULE_RETIRED' using errcode = 'PT409'; end if;
  if p_expected_version is distinct from r.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if p_action = 'retire' then
    update public.installation_price_rules set status = 'retired', retired_at = now(), retired_by_user_id = p_actor_user_id,
      version = version + 1 where id = r.id returning * into r;
  elsif p_action in ('auto_approve_on', 'auto_approve_off') then
    update public.installation_price_rules set auto_approve = (p_action = 'auto_approve_on'), version = version + 1
      where id = r.id returning * into r;
  else raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('ruleId', r.id, 'status', r.status, 'autoApprove', r.auto_approve, 'version', r.version);
end;
$$;

-- Approve several suggested accruals at once: p_items = [{"id": 1, "version": 2}, ...] (at most 500). Each item is
-- approved only if it is still suggested at that version; the others are reported, nothing fails as a whole.
create or replace function public.inst_approve_accruals(p_items jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare item jsonb; a public.installation_accruals%rowtype; approved integer := 0; skipped jsonb := '[]'::jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 500 then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Lock in id order so two overlapping approvals cannot deadlock.
  for item in select value from jsonb_array_elements(p_items) order by (value->>'id')::bigint loop
    select * into a from public.installation_accruals where id = (item->>'id')::bigint for update;
    if not found then skipped := skipped || jsonb_build_object('id', item->'id', 'reason', 'INST_ACCRUAL_NOT_FOUND');
    elsif a.version is distinct from (item->>'version')::integer then
      skipped := skipped || jsonb_build_object('id', a.id, 'reason', 'INST_VERSION_CONFLICT');
    elsif a.status <> 'suggested' then skipped := skipped || jsonb_build_object('id', a.id, 'reason', 'INST_ACCRUAL_NOT_PRICEABLE');
    else
      update public.installation_accruals set status = 'approved', approved_at = now(), approved_by_user_id = p_actor_user_id,
        version = version + 1 where id = a.id;
      insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, actor_user_id)
        values (a.id, 'approved', 'suggested', 'approved', p_actor_user_id);
      approved := approved + 1;
    end if;
  end loop;
  return jsonb_build_object('approved', approved, 'skipped', skipped);
end;
$$;

-- Price one accrual by hand (the exception path): an amount and a reason; the accrual is approved by this act.
create or replace function public.inst_set_manual_price(p_accrual_id bigint, p_expected_version integer, p_basis text,
  p_amount text, p_reason text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare a public.installation_accruals%rowtype; amt numeric; total numeric; prev text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into a from public.installation_accruals where id = p_accrual_id for update;
  if not found then raise exception 'INST_ACCRUAL_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_expected_version is distinct from a.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if a.status not in ('blocked', 'suggested') then raise exception 'INST_ACCRUAL_NOT_PRICEABLE' using errcode = 'PT409'; end if;
  if a.side = 'pay' and a.contractor_technician_id is null then raise exception 'INST_CONTRACTOR_UNKNOWN' using errcode = 'PT409'; end if;
  if a.side = 'claim' and a.customer_account_id is null then raise exception 'INST_ACCOUNT_INVALID' using errcode = 'PT409'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INST_REASON_REQUIRED' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_amount);
  if amt is null or amt <= 0 or p_basis not in ('per_unit', 'per_order') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_basis = 'per_unit' and (a.quantity is null or a.quantity < 1) then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  total := case when p_basis = 'per_unit' then amt * a.quantity else amt end;
  prev := a.status;
  update public.installation_accruals set status = 'approved', block_reason = null, price_rule_id = null, basis = p_basis,
    unit_amount = amt, amount = total, pricing_source = 'manual', manual_reason = btrim(p_reason),
    approved_at = now(), approved_by_user_id = p_actor_user_id, version = version + 1
    where id = a.id returning * into a;
  insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, actor_user_id, detail)
    values (a.id, 'manual_priced', prev, 'approved', p_actor_user_id,
      jsonb_build_object('amount', to_char(a.amount, 'FM9999999990.00'), 'reason', a.manual_reason));
  return jsonb_build_object('accrualId', a.id, 'status', a.status, 'amount', to_char(a.amount, 'FM9999999990.00'), 'version', a.version);
end;
$$;

-- Exceptions grouped by cause, so one fix (a missing price, a mapping) resolves the whole group.
create or replace function public.inst_read_exception_groups(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return coalesce((select jsonb_agg(g order by g->>'side', (g->>'count')::int desc) from (
    select jsonb_build_object('side', side, 'reason', block_reason, 'workType', work_type, 'sourceKey', source_key,
      'cityCode', city_code, 'contractorTechnicianId', contractor_technician_id, 'count', count(*),
      'oldestExecutionDate', min(execution_date)) g
    from public.installation_accruals where status = 'blocked'
    group by side, block_reason, work_type, source_key, city_code, contractor_technician_id) x), '[]'::jsonb);
end;
$$;

-- Privileges --------------------------------------------------------------------------------------------------------

alter table public.installation_settings enable row level security;
alter table public.installation_entity_sources enable row level security;
alter table public.installation_price_rules enable row level security;
alter table public.installation_accruals enable row level security;
alter table public.installation_accrual_events enable row level security;

revoke all on public.installation_settings, public.installation_entity_sources, public.installation_price_rules,
  public.installation_accruals, public.installation_accrual_events from public, anon, authenticated, service_role;
grant select on public.installation_settings to service_role;
grant select, insert, update on public.installation_entity_sources, public.installation_price_rules, public.installation_accruals to service_role;
grant select, insert on public.installation_accrual_events to service_role;
revoke all on sequence public.installation_price_rules_id_seq, public.installation_accruals_id_seq,
  public.installation_accrual_events_id_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.installation_price_rules_id_seq, public.installation_accruals_id_seq,
  public.installation_accrual_events_id_seq to service_role;

do $grants$
declare f text;
begin
  foreach f in array array[
    'public.guard_installation_price_rule()', 'public.guard_installation_accrual()', 'public.inst_parse_ts(text)',
    'public.inst_order_qualification(public.service_orders)', 'public.inst_resolve_rule(text, text, bigint, bigint, text, date)',
    'public.inst_evaluate(public.installation_accruals)', 'public.inst_capture_accruals(integer)',
    'public.inst_save_entity_source(text, bigint, bigint)', 'public.inst_create_price_rule(jsonb, uuid, text, bigint, text)',
    'public.inst_update_price_rule(bigint, integer, text, bigint)', 'public.inst_approve_accruals(jsonb, bigint)',
    'public.inst_set_manual_price(bigint, integer, text, text, text, bigint)', 'public.inst_read_exception_groups(bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array[
    'public.inst_parse_ts(text)', 'public.inst_order_qualification(public.service_orders)',
    'public.inst_resolve_rule(text, text, bigint, bigint, text, date)', 'public.inst_evaluate(public.installation_accruals)',
    'public.inst_capture_accruals(integer)', 'public.inst_save_entity_source(text, bigint, bigint)',
    'public.inst_create_price_rule(jsonb, uuid, text, bigint, text)', 'public.inst_update_price_rule(bigint, integer, text, bigint)',
    'public.inst_approve_accruals(jsonb, bigint)', 'public.inst_set_manual_price(bigint, integer, text, text, text, bigint)',
    'public.inst_read_exception_groups(bigint)'] loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$grants$;
