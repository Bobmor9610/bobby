-- 20261216140000_installation_contractor_settlements.sql
-- Installation accounting, phase 5: contractor settlements (owner approval 2026-12-16).
-- Spec: docs/superpowers/specs/2026-12-12-contractor-installation-pricing-design.md ("كشف التسوية وخصومات المقاول").
--
-- Owner decisions applied here:
--   * An approved pay accrual is ready when its order's live claim charge is fully collected and matched
--     (inst_order_collection_status = 'collected', phase 4). A written-off order is not ready; the accountant may release
--     one pay by hand, with a reason (installation_pay_releases).
--   * One statement per contractor across entities and work types (Installation and Delivery are totalled apart in reads).
--     Weekly cycle (Sunday-Saturday) by default, changeable per contractor. The system prepares a draft at the end of a
--     cycle; only the accountant reserves it.
--   * A deduction recorded by the accountant is effective at once; a wrong one is corrected by a counter entry
--     (installation_deduction_adjustments), never edited. AW receivables (contractor_receivables) can be used directly;
--     their balance is shared with AW batches (fin_receivable_remaining is redefined to subtract installation use).
--   * A paid pay whose order is later reversed produces a SUGGESTED deduction of exactly the paid amount, linked to the
--     order. It applies only after the accountant approves it. Dismissing it means the earlier payment stands for that
--     order, so a later approval of the same order is not paid again.
--   * No partial transfer: the transfer equals the net to the halala. Confirmation follows the AW payout rule 7
--     (second person with two accountants; the system owner above the threshold with one accountant).
--
-- Model:
--   * A draft is a header only; its plan (lines and deduction shares) is computed live by inst_settlement_plan.
--   * Reserving writes the lines and the deduction shares in one transaction, only if the accountant confirms the line
--     count and net they previewed. Net 0 closes at once as offset_settled. A positive net stays reserved until a matching
--     outgoing transfer is recorded (paid). Cancel (reserved only, before the transfer) deactivates lines and shares.
--   * Deduction order (spec): a deduction linked to an order goes to that order's line first; then each remaining
--     deduction, oldest first, goes to the lines, oldest approval first. Excess stays open for the next settlement.
--   * Lock order: settlement, contractor advisory lock, pay accruals (by id), deductions (by id), AW receivables (by id).
--     Confirmation: bank transaction, settlement, receivables (as AW payouts).
--
-- Errors (P0001 invalid input, PT409 state/concurrency): INST_PAYLOAD_INVALID, INST_CONTRACTOR_INVALID, INST_CYCLE_INVALID,
--   INST_SETTLEMENT_NOT_FOUND, INST_SETTLEMENT_STATE, INST_VERSION_CONFLICT, INST_PERIOD_OPEN, INST_SETTLEMENT_EMPTY,
--   INST_SETTLEMENT_CHANGED, INST_TRANSFER_INVALID, INST_TRANSFER_MISMATCH, INST_SOURCE_ALREADY_USED,
--   FIN_SECOND_CONFIRMATION_REQUIRED, FIN_OWNER_CONFIRMATION_REQUIRED, FIN_SETTINGS_MISSING, INST_DEDUCTION_NOT_FOUND,
--   INST_DEDUCTION_INVALID, INST_DEDUCTION_CONTRACTOR_MISMATCH, INST_DEDUCTION_EXCEEDS_OPEN, INST_DEDUCTION_DECIDED,
--   INST_RELEASE_INVALID, INST_FIELDS_IMMUTABLE, INST_TRANSITION_INVALID, INST_LINE_INVALID.

set lock_timeout = '5s';

alter table public.installation_claim_counters drop constraint installation_claim_counters_series_check,
  add constraint installation_claim_counters_series_check check (series in ('CLM', 'CLC', 'STL'));

create table public.installation_settlement_contractors (
  contractor_technician_id bigint primary key references public.technicians(id) on delete restrict,
  cycle text not null default 'weekly' check (cycle in ('weekly', 'semimonthly', 'monthly')),
  version integer not null default 1 check (version >= 1),
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table public.installation_settlements (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'reserved', 'paid', 'offset_settled', 'canceled')),
  number text unique check (number is null or number ~ '^STL-[0-9]{4}-[0-9]{6}$'),
  line_count integer check (line_count is null or line_count >= 1),
  pay_total numeric(14,2) check (pay_total is null or pay_total > 0),
  deduction_total numeric(14,2) check (deduction_total is null or deduction_total >= 0),
  net_total numeric(14,2) check (net_total is null or net_total >= 0),
  reserved_at timestamptz,
  reserved_by_user_id bigint references public.users(id) on delete restrict,
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  closed_at timestamptz,
  closed_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  canceled_at timestamptz,
  canceled_by_user_id bigint references public.users(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint installation_settlements_period check (period_end >= period_start),
  constraint installation_settlements_reserved check (
    (status = 'draft') = (number is null and reserved_at is null and reserved_by_user_id is null and line_count is null
      and pay_total is null and deduction_total is null and net_total is null)),
  constraint installation_settlements_totals check (net_total is null or net_total = pay_total - deduction_total),
  constraint installation_settlements_closed check (
    (status in ('paid', 'offset_settled')) = (closed_at is not null and closed_by_user_id is not null)),
  constraint installation_settlements_paid check (
    (status = 'paid') = (bank_transaction_id is not null) and (status <> 'paid' or net_total > 0)
    and (status <> 'offset_settled' or net_total = 0) and (status <> 'reserved' or net_total > 0)),
  constraint installation_settlements_canceled check (
    (status = 'canceled') = (canceled_at is not null and canceled_by_user_id is not null and length(btrim(cancel_reason)) >= 3))
);
create unique index installation_settlements_one_per_period on public.installation_settlements (contractor_technician_id, period_start)
  where status <> 'canceled';
create unique index installation_settlements_one_draft on public.installation_settlements (contractor_technician_id)
  where status = 'draft';

create table public.installation_settlement_lines (
  id bigint generated always as identity primary key,
  settlement_id bigint not null references public.installation_settlements(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  accrual_id bigint not null references public.installation_accruals(id) on delete restrict,
  approval_event_id bigint not null references public.installation_accrual_events(id) on delete restrict,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  order_reference text not null default '' check (length(order_reference) <= 80),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  work_type text not null check (work_type in ('Installation', 'Delivery')),
  execution_date date not null,
  released boolean not null default false,
  pay_amount numeric(12,2) not null check (pay_amount > 0),
  deduction_amount numeric(12,2) not null check (deduction_amount >= 0 and deduction_amount <= pay_amount),
  net_amount numeric(12,2) not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint installation_settlement_lines_net check (net_amount = pay_amount - deduction_amount)
);
-- One live line per approval of a pay accrual: two settlements cannot pay it twice.
create unique index installation_settlement_lines_one_active on public.installation_settlement_lines (accrual_id, approval_event_id)
  where active;
create index installation_settlement_lines_settlement_idx on public.installation_settlement_lines (settlement_id, id);
create index installation_settlement_lines_accrual_idx on public.installation_settlement_lines (accrual_id);

create table public.installation_contractor_deductions (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  kind text not null check (kind in ('manual', 'reversal_after_payment')),
  status text not null check (status in ('suggested', 'approved', 'dismissed')),
  service_order_id bigint references public.service_orders(id) on delete restrict,
  source_line_id bigint unique references public.installation_settlement_lines(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  reference text not null default '' check (length(reference) <= 200),
  created_by_user_id bigint references public.users(id) on delete restrict,
  decided_by_user_id bigint references public.users(id) on delete restrict,
  decided_at timestamptz,
  decision_note text not null default '' check (length(decision_note) <= 500),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint installation_contractor_deductions_kind check (
    (kind = 'manual' and source_line_id is null and created_by_user_id is not null)
    or (kind = 'reversal_after_payment' and source_line_id is not null and service_order_id is not null)),
  -- A manual deduction is approved when recorded; a suggested one is decided once, by a person.
  constraint installation_contractor_deductions_decided check (
    (kind = 'manual' and status = 'approved' and decided_at is null and decided_by_user_id is null)
    or (kind = 'reversal_after_payment' and (
      (status = 'suggested' and decided_at is null and decided_by_user_id is null)
      or (status in ('approved', 'dismissed') and decided_at is not null and decided_by_user_id is not null))))
);
create index installation_contractor_deductions_contractor_idx on public.installation_contractor_deductions (contractor_technician_id, status, id);

create table public.installation_deduction_adjustments (
  id bigint generated always as identity primary key,
  deduction_id bigint not null references public.installation_contractor_deductions(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index installation_deduction_adjustments_deduction_idx on public.installation_deduction_adjustments (deduction_id);

create table public.installation_settlement_deductions (
  id bigint generated always as identity primary key,
  settlement_id bigint not null references public.installation_settlements(id) on delete restrict,
  line_id bigint not null references public.installation_settlement_lines(id) on delete restrict,
  source_kind text not null check (source_kind in ('deduction', 'aw_receivable')),
  deduction_id bigint references public.installation_contractor_deductions(id) on delete restrict,
  receivable_id bigint references public.contractor_receivables(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint installation_settlement_deductions_source check (
    (source_kind = 'deduction' and deduction_id is not null and receivable_id is null)
    or (source_kind = 'aw_receivable' and receivable_id is not null and deduction_id is null))
);
create index installation_settlement_deductions_settlement_idx on public.installation_settlement_deductions (settlement_id, line_id);
create index installation_settlement_deductions_deduction_idx on public.installation_settlement_deductions (deduction_id) where deduction_id is not null;
create index installation_settlement_deductions_receivable_idx on public.installation_settlement_deductions (receivable_id) where receivable_id is not null;

create table public.installation_pay_releases (
  id bigint generated always as identity primary key,
  accrual_id bigint not null references public.installation_accruals(id) on delete restrict,
  approval_event_id bigint not null references public.installation_accrual_events(id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  released_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (accrual_id, approval_event_id)
);

-- Balances --------------------------------------------------------------------------------------------------------

create or replace function public.inst_deduction_open(p_deduction_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select case when d.status <> 'approved' then 0 else d.amount
    - coalesce((select sum(x.amount) from public.installation_deduction_adjustments x where x.deduction_id = d.id), 0)
    - coalesce((select sum(s.amount) from public.installation_settlement_deductions s where s.deduction_id = d.id and s.active), 0) end
  from public.installation_contractor_deductions d where d.id = p_deduction_id;
$$;

-- Shared with AW payouts (20261209101000): same signature; an AW receivable used by an installation settlement that is
-- not canceled is consumed (reserved while the settlement is reserved, applied once it is paid or offset-settled).
create or replace function public.fin_receivable_remaining(p_receivable_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select r.amount - coalesce((select sum(o.amount) from public.contractor_receivable_offsets o
      left join public.contractor_payout_batches b on b.id = o.batch_id
     where o.receivable_id = r.id and (o.kind = 'installation_manual' or b.status <> 'canceled')), 0)
    - coalesce((select sum(s.amount) from public.installation_settlement_deductions s
     where s.receivable_id = r.id and s.active), 0)
  from public.contractor_receivables r where r.id = p_receivable_id;
$$;

create or replace function public.fin_refresh_receivable(p_receivable_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.contractor_receivables%rowtype; applied numeric; new_status text;
begin
  select * into r from public.contractor_receivables where id = p_receivable_id for update;
  if not found then return; end if;
  select coalesce(sum(o.amount), 0) into applied from public.contractor_receivable_offsets o
    left join public.contractor_payout_batches b on b.id = o.batch_id
   where o.receivable_id = r.id and (o.kind = 'installation_manual' or b.status = 'transferred');
  applied := applied + coalesce((select sum(s.amount) from public.installation_settlement_deductions s
    join public.installation_settlements t on t.id = s.settlement_id
    where s.receivable_id = r.id and s.active and t.status in ('paid', 'offset_settled')), 0);
  new_status := case when applied >= r.amount then 'settled' when applied = 0 then 'open' else 'partially_offset' end;
  if new_status <> r.status then
    update public.contractor_receivables set status = new_status, version = version + 1 where id = r.id;
  end if;
end;
$$;

-- A paid line whose approval no longer holds is "corrected" once its suggested deduction is approved.
create or replace function public.inst_pay_line_corrected(p_line_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (select 1 from public.installation_contractor_deductions d where d.source_line_id = p_line_id and d.status = 'approved');
$$;

-- Approved pay accruals of a contractor, executed on or before a date, fully collected (or released by hand), and not
-- covered by a live line (an active line blocks unless it was corrected by an approved deduction). Oldest approval first.
create or replace function public.inst_pay_ready(p_contractor bigint, p_until date)
returns table (accrual_id bigint, approval_event_id bigint, service_order_id bigint, customer_account_id bigint, work_type text,
  execution_date date, amount numeric, released boolean)
language sql stable security invoker set search_path = '' as $$
  select a.id, ev.id, a.service_order_id, a.customer_account_id, a.work_type, a.execution_date, a.amount,
    public.inst_order_collection_status(a.service_order_id) <> 'collected'
  from public.installation_accruals a
  cross join lateral (select public.inst_current_approval_event(a.id) id) ev
  where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id = p_contractor and a.execution_date <= p_until
    and (public.inst_order_collection_status(a.service_order_id) = 'collected'
      or exists (select 1 from public.installation_pay_releases r where r.accrual_id = a.id and r.approval_event_id = ev.id))
    and not exists (select 1 from public.installation_settlement_lines l
                    where l.accrual_id = a.id and l.active and not public.inst_pay_line_corrected(l.id))
  order by ev.id, a.id;
$$;

-- The plan of a settlement: one 'line' row per ready accrual (amount = pay), then one 'apply' row per deduction share
-- (accrual_id = the line it goes to). Pure computation; the caller holds the locks when it writes the result.
create or replace function public.inst_settlement_plan(p_contractor bigint, p_until date)
returns table (row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric)
language plpgsql stable security invoker set search_path = '' as $$
declare l_acc bigint[]; l_order bigint[]; l_left numeric[]; l_pay numeric[];
  d_kind text[]; d_id bigint[]; d_order bigint[]; d_left numeric[];
  a_line integer[] := '{}'; a_dk text[] := '{}'; a_di bigint[] := '{}'; a_amt numeric[] := '{}';
  i integer; j integer; take numeric; n_l integer; n_d integer; r record;
begin
  select coalesce(array_agg(p.accrual_id order by p.approval_event_id, p.accrual_id), '{}'),
         coalesce(array_agg(p.service_order_id order by p.approval_event_id, p.accrual_id), '{}'),
         coalesce(array_agg(p.amount order by p.approval_event_id, p.accrual_id), '{}')
    into l_acc, l_order, l_pay from public.inst_pay_ready(p_contractor, p_until) p;
  l_left := l_pay;
  n_l := coalesce(array_length(l_acc, 1), 0);
  for r in
    select * from (
      select 'deduction'::text k, d.id, d.service_order_id o, public.inst_deduction_open(d.id) open_, coalesce(d.decided_at, d.created_at) t
        from public.installation_contractor_deductions d where d.contractor_technician_id = p_contractor and d.status = 'approved'
      union all
      select 'aw_receivable', v.id, null::bigint, public.fin_receivable_remaining(v.id), v.created_at
        from public.contractor_receivables v where v.contractor_technician_id = p_contractor and v.status <> 'settled') x
    where x.open_ > 0 order by x.t, x.k, x.id
  loop
    d_kind := d_kind || r.k; d_id := d_id || r.id; d_order := d_order || r.o; d_left := d_left || r.open_;
  end loop;
  n_d := coalesce(array_length(d_id, 1), 0);
  -- Priority 1: a deduction linked to an order goes to that order's line first.
  for i in 1 .. n_d loop
    if d_order[i] is null then continue; end if;
    for j in 1 .. n_l loop
      if l_order[j] = d_order[i] and l_left[j] > 0 and d_left[i] > 0 then
        take := least(l_left[j], d_left[i]);
        l_left[j] := l_left[j] - take; d_left[i] := d_left[i] - take;
        a_line := a_line || j; a_dk := a_dk || d_kind[i]; a_di := a_di || d_id[i]; a_amt := a_amt || take;
      end if;
    end loop;
  end loop;
  -- Priority 2: what is left of every deduction, oldest first, over the lines, oldest approval first.
  for i in 1 .. n_d loop
    for j in 1 .. n_l loop
      exit when d_left[i] = 0;
      if l_left[j] > 0 then
        take := least(l_left[j], d_left[i]);
        l_left[j] := l_left[j] - take; d_left[i] := d_left[i] - take;
        a_line := a_line || j; a_dk := a_dk || d_kind[i]; a_di := a_di || d_id[i]; a_amt := a_amt || take;
      end if;
    end loop;
  end loop;
  for j in 1 .. n_l loop
    row_kind := 'line'; accrual_id := l_acc[j]; source_kind := null; source_id := null; amount := l_pay[j]; return next;
  end loop;
  for i in 1 .. coalesce(array_length(a_line, 1), 0) loop
    row_kind := 'apply'; accrual_id := l_acc[a_line[i]]; source_kind := a_dk[i]; source_id := a_di[i]; amount := a_amt[i]; return next;
  end loop;
end;
$$;

create or replace function public.inst_settlement_cycle(p_contractor bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce((select c.cycle from public.installation_settlement_contractors c where c.contractor_technician_id = p_contractor), 'weekly');
$$;

create or replace function public.inst_lock_settlement_contractor(p_contractor bigint)
returns void language sql security invoker set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('installation_settlement_contractor:' || p_contractor, 0));
$$;

-- Guards ----------------------------------------------------------------------------------------------------------

create or replace function public.guard_installation_settlement()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare c integer; p numeric; d numeric; n numeric;
begin
  if tg_op = 'DELETE' then raise exception 'installation_settlements rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.contractor_technician_id, new.period_start, new.period_end, new.created_at)
     is distinct from (old.id, old.contractor_technician_id, old.period_start, old.period_end, old.created_at) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_settlements version must advance by one' using errcode = 'P0001'; end if;
  if old.status = 'draft' then
    if new.status not in ('reserved', 'offset_settled') then raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
    select count(*), coalesce(sum(pay_amount), 0), coalesce(sum(deduction_amount), 0), coalesce(sum(net_amount), 0) into c, p, d, n
      from public.installation_settlement_lines where settlement_id = new.id and active;
    if (c, p, d, n) is distinct from (new.line_count, new.pay_total, new.deduction_total, new.net_total)
       or exists (select 1 from public.installation_settlement_lines l where l.settlement_id = new.id and l.active
                  and l.deduction_amount <> coalesce((select sum(s.amount) from public.installation_settlement_deductions s
                                                      where s.line_id = l.id and s.active), 0)) then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'totals do not match lines'; end if;
    return new;
  end if;
  if (new.number, new.line_count, new.pay_total, new.deduction_total, new.net_total, new.reserved_at, new.reserved_by_user_id)
     is distinct from (old.number, old.line_count, old.pay_total, old.deduction_total, old.net_total, old.reserved_at, old.reserved_by_user_id) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.status = 'reserved' and new.status in ('paid', 'canceled') then return new; end if;
  raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409';
end;
$$;

-- Lines are written only into a draft being reserved, and must agree with the pay accrual they settle.
create or replace function public.guard_installation_settlement_line()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; a public.installation_accruals%rowtype;
begin
  if tg_op = 'DELETE' then raise exception 'installation_settlement_lines rows are never deleted' using errcode = 'P0001'; end if;
  select * into s from public.installation_settlements where id = new.settlement_id;
  if tg_op = 'UPDATE' then
    -- Only a cancel deactivates a line; nothing else changes.
    if not (old.active and not new.active and s.status = 'canceled')
       or (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
      raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
    return new;
  end if;
  select * into a from public.installation_accruals where id = new.accrual_id;
  if s.status is distinct from 'draft' or not new.active or s.contractor_technician_id <> new.contractor_technician_id
     or a.side <> 'pay' or a.status <> 'approved' or a.contractor_technician_id <> new.contractor_technician_id
     or a.service_order_id <> new.service_order_id or a.amount <> new.pay_amount
     or public.inst_current_approval_event(a.id) is distinct from new.approval_event_id then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  return new;
end;
$$;

create or replace function public.guard_installation_settlement_deduction()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; l public.installation_settlement_lines%rowtype; owner_ bigint; open_ numeric;
begin
  if tg_op = 'DELETE' then raise exception 'installation_settlement_deductions rows are never deleted' using errcode = 'P0001'; end if;
  select * into s from public.installation_settlements where id = new.settlement_id;
  if tg_op = 'UPDATE' then
    if not (old.active and not new.active and s.status = 'canceled')
       or (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
      raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
    return new;
  end if;
  select * into l from public.installation_settlement_lines where id = new.line_id;
  if s.status is distinct from 'draft' or not new.active or l.settlement_id is distinct from s.id or not l.active then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  if new.source_kind = 'deduction' then
    select contractor_technician_id into owner_ from public.installation_contractor_deductions where id = new.deduction_id;
    open_ := public.inst_deduction_open(new.deduction_id);
  else
    select contractor_technician_id into owner_ from public.contractor_receivables where id = new.receivable_id;
    open_ := public.fin_receivable_remaining(new.receivable_id);
  end if;
  if owner_ is distinct from s.contractor_technician_id then raise exception 'INST_DEDUCTION_CONTRACTOR_MISMATCH' using errcode = 'P0001'; end if;
  if new.amount > coalesce(open_, 0) then raise exception 'INST_DEDUCTION_EXCEEDS_OPEN' using errcode = 'PT409'; end if;
  return new;
end;
$$;

-- At commit, no line or share is left in a draft.
create or replace function public.check_installation_settlement_reserved()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from public.installation_settlements s where s.id = new.settlement_id and s.status = 'draft') then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'line in a settlement that was not reserved'; end if;
  return null;
end;
$$;

create or replace function public.guard_installation_contractor_deduction()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'installation_contractor_deductions rows are never deleted' using errcode = 'P0001'; end if;
  if tg_op = 'INSERT' then
    if (new.kind = 'manual') <> (new.status = 'approved') then raise exception 'INST_DEDUCTION_INVALID' using errcode = 'P0001'; end if;
    return new;
  end if;
  if (to_jsonb(new) - array['status', 'decided_by_user_id', 'decided_at', 'decision_note', 'version'])
     is distinct from (to_jsonb(old) - array['status', 'decided_by_user_id', 'decided_at', 'decision_note', 'version']) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.status <> 'suggested' or new.status not in ('approved', 'dismissed') or new.version <> old.version + 1 then
    raise exception 'INST_DEDUCTION_DECIDED' using errcode = 'PT409'; end if;
  return new;
end;
$$;

create or replace function public.guard_installation_deduction_adjustment()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.amount > coalesce(public.inst_deduction_open(new.deduction_id), 0) then
    raise exception 'INST_DEDUCTION_EXCEEDS_OPEN' using errcode = 'PT409'; end if;
  return new;
end;
$$;

create or replace function public.guard_installation_pay_release()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare a public.installation_accruals%rowtype;
begin
  select * into a from public.installation_accruals where id = new.accrual_id;
  if a.side is distinct from 'pay' or a.status <> 'approved' or public.inst_current_approval_event(a.id) is distinct from new.approval_event_id then
    raise exception 'INST_RELEASE_INVALID' using errcode = 'P0001'; end if;
  return new;
end;
$$;

create or replace function public.guard_installation_settlement_contractor()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'installation_settlement_contractors rows are never deleted' using errcode = 'P0001'; end if;
  if new.contractor_technician_id <> old.contractor_technician_id then raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_settlement_contractors version must advance by one' using errcode = 'P0001'; end if;
  new.updated_at := now();
  return new;
end;
$$;

-- An outgoing transfer pays one thing: an AW batch may not take one that settles an installation statement (the
-- installation command checks AW batches under the same bank-transaction row lock).
create or replace function public.guard_payout_batch_installation_transfer()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.bank_transaction_id is not null and new.bank_transaction_id is distinct from old.bank_transaction_id
     and exists (select 1 from public.installation_settlements s where s.bank_transaction_id = new.bank_transaction_id) then
    raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  return new;
end;
$$;

create trigger installation_settlements_guard before update or delete on public.installation_settlements
  for each row execute function public.guard_installation_settlement();
create trigger installation_settlement_lines_guard before insert or update or delete on public.installation_settlement_lines
  for each row execute function public.guard_installation_settlement_line();
create constraint trigger installation_settlement_lines_reserved after insert on public.installation_settlement_lines
  deferrable initially deferred for each row execute function public.check_installation_settlement_reserved();
create trigger installation_settlement_deductions_guard before insert or update or delete on public.installation_settlement_deductions
  for each row execute function public.guard_installation_settlement_deduction();
create constraint trigger installation_settlement_deductions_reserved after insert on public.installation_settlement_deductions
  deferrable initially deferred for each row execute function public.check_installation_settlement_reserved();
create trigger installation_contractor_deductions_guard before insert or update or delete on public.installation_contractor_deductions
  for each row execute function public.guard_installation_contractor_deduction();
create trigger installation_deduction_adjustments_guard before insert on public.installation_deduction_adjustments
  for each row execute function public.guard_installation_deduction_adjustment();
create trigger installation_deduction_adjustments_append_only before update or delete on public.installation_deduction_adjustments
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_pay_releases_guard before insert on public.installation_pay_releases
  for each row execute function public.guard_installation_pay_release();
create trigger installation_pay_releases_append_only before update or delete on public.installation_pay_releases
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_settlement_contractors_guard before update or delete on public.installation_settlement_contractors
  for each row execute function public.guard_installation_settlement_contractor();
create trigger contractor_payout_batches_installation_transfer before update on public.contractor_payout_batches
  for each row execute function public.guard_payout_batch_installation_transfer();
do $$
declare t text;
begin
  foreach t in array array['installation_settlements', 'installation_settlement_lines', 'installation_settlement_deductions',
    'installation_contractor_deductions', 'installation_deduction_adjustments', 'installation_pay_releases', 'installation_settlement_contractors'] loop
    execute format('create trigger %I before truncate on public.%I for each statement execute function public.guard_aw_finance_append_only()',
      t || '_no_truncate', t);
  end loop;
end;
$$;

-- System: suggested deductions and drafts at the end of a cycle ------------------------------------------------------

-- 1. A paid (or offset-settled) line whose approval no longer holds gets a suggested deduction of exactly its pay.
-- 2. Each contractor with ready pay in the last completed cycle and no draft gets one. Idempotent.
create or replace function public.inst_prepare_settlement_drafts()
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c bigint; cyc text; cur record; prev record; today date := public.inst_riyadh_today(); drafted integer := 0; suggested integer := 0; n integer;
begin
  insert into public.installation_contractor_deductions (contractor_technician_id, kind, status, service_order_id, source_line_id, amount, reason,
    reference)
  select l.contractor_technician_id, 'reversal_after_payment', 'suggested', l.service_order_id, l.id, l.pay_amount,
    'reversed after payment', s.number
  from public.installation_settlement_lines l
  join public.installation_settlements s on s.id = l.settlement_id and s.status in ('paid', 'offset_settled')
  join public.installation_accruals a on a.id = l.accrual_id
  where l.active and not (a.status = 'approved' and public.inst_current_approval_event(a.id) = l.approval_event_id)
    and not exists (select 1 from public.installation_contractor_deductions d where d.source_line_id = l.id)
  order by l.id
  on conflict (source_line_id) do nothing;
  get diagnostics suggested = row_count;

  for c in
    select distinct a.contractor_technician_id from public.installation_accruals a
    where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id is not null order by 1
  loop
    if exists (select 1 from public.installation_settlements s where s.contractor_technician_id = c and s.status = 'draft') then continue; end if;
    cyc := public.inst_settlement_cycle(c);
    select * into cur from public.inst_claim_period(cyc, today);
    select * into prev from public.inst_claim_period(cyc, cur.period_start - 1);
    if not exists (select 1 from public.inst_pay_ready(c, prev.period_end)) then continue; end if;
    insert into public.installation_settlements (contractor_technician_id, period_start, period_end)
      values (c, prev.period_start, prev.period_end) on conflict do nothing;
    get diagnostics n = row_count;
    drafted := drafted + n;
  end loop;
  return jsonb_build_object('drafted', drafted, 'suggested', suggested);
end;
$$;

-- Accountant commands ---------------------------------------------------------------------------------------------

create or replace function public.inst_set_settlement_cycle(p_contractor_technician_id bigint, p_cycle text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c public.installation_settlement_contractors%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_cycle is null or p_cycle not in ('weekly', 'semimonthly', 'monthly') then raise exception 'INST_CYCLE_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.technicians t where t.id = p_contractor_technician_id) then
    raise exception 'INST_CONTRACTOR_INVALID' using errcode = 'P0001'; end if;
  insert into public.installation_settlement_contractors as x (contractor_technician_id, cycle, updated_by_user_id)
    values (p_contractor_technician_id, p_cycle, p_actor_user_id)
    on conflict (contractor_technician_id) do update set cycle = excluded.cycle, updated_by_user_id = excluded.updated_by_user_id,
      version = x.version + 1
    where x.cycle <> excluded.cycle
    returning * into c;
  if not found then select * into c from public.installation_settlement_contractors where contractor_technician_id = p_contractor_technician_id; end if;
  return jsonb_build_object('contractorTechnicianId', c.contractor_technician_id, 'cycle', c.cycle, 'version', c.version);
end;
$$;

-- Reserve a draft. The accountant confirms the line count and net they previewed; anything that changed since refuses
-- with INST_SETTLEMENT_CHANGED and writes nothing. Net 0 closes at once as offset_settled.
create or replace function public.inst_reserve_settlement(p_settlement_id bigint, p_expected_version integer,
  p_expected_line_count integer, p_expected_net text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s public.installation_settlements%rowtype; expected numeric; c integer; pay numeric; ded numeric; num text;
  r record; lid bigint; ids jsonb := '{}'::jsonb; rv bigint; plan jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_reserve_settlement', p_fingerprint);
  if replay is not null then return replay; end if;
  expected := public.aw_parse_money(p_expected_net, 1000000000);
  select * into s from public.installation_settlements where id = p_settlement_id for update;
  if not found then raise exception 'INST_SETTLEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status <> 'draft' then raise exception 'INST_SETTLEMENT_STATE' using errcode = 'PT409'; end if;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if s.period_end >= public.inst_riyadh_today() then raise exception 'INST_PERIOD_OPEN' using errcode = 'PT409'; end if;
  perform public.inst_lock_settlement_contractor(s.contractor_technician_id);
  perform 1 from public.installation_accruals a where a.side = 'pay' and a.contractor_technician_id = s.contractor_technician_id
    and a.status = 'approved' order by a.id for update;
  perform 1 from public.installation_contractor_deductions d where d.contractor_technician_id = s.contractor_technician_id
    and d.status = 'approved' order by d.id for update;
  perform 1 from public.contractor_receivables v where v.contractor_technician_id = s.contractor_technician_id
    and v.status <> 'settled' order by v.id for update;
  -- Computed once, after the locks.
  select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into plan from public.inst_settlement_plan(s.contractor_technician_id, s.period_end) p;
  select count(*) filter (where row_kind = 'line'), coalesce(sum(amount) filter (where row_kind = 'line'), 0),
         coalesce(sum(amount) filter (where row_kind = 'apply'), 0) into c, pay, ded
    from jsonb_to_recordset(plan) as q(row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric);
  if c = 0 then raise exception 'INST_SETTLEMENT_EMPTY' using errcode = 'PT409'; end if;
  if (c, pay - ded) is distinct from (p_expected_line_count, expected) then raise exception 'INST_SETTLEMENT_CHANGED' using errcode = 'PT409'; end if;
  for r in
    select p.accrual_id, p.amount, coalesce((select sum(x.amount) from jsonb_to_recordset(plan) as x(row_kind text, accrual_id bigint, amount numeric)
        where x.row_kind = 'apply' and x.accrual_id = p.accrual_id), 0) d,
      a.service_order_id, a.customer_account_id, a.work_type, a.execution_date,
      coalesce(left(nullif(btrim(so.external_order_id::text), ''), 80), '') ref,
      public.inst_order_collection_status(a.service_order_id) <> 'collected' released
    from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, amount numeric)
    join public.installation_accruals a on a.id = p.accrual_id join public.service_orders so on so.id = a.service_order_id
    where p.row_kind = 'line' order by public.inst_current_approval_event(p.accrual_id), p.accrual_id
  loop
    insert into public.installation_settlement_lines (settlement_id, contractor_technician_id, accrual_id, approval_event_id, service_order_id,
      order_reference, customer_account_id, work_type, execution_date, released, pay_amount, deduction_amount, net_amount)
    values (s.id, s.contractor_technician_id, r.accrual_id, public.inst_current_approval_event(r.accrual_id), r.service_order_id, r.ref,
      r.customer_account_id, r.work_type, r.execution_date, r.released, r.amount, r.d, r.amount - r.d)
    returning id into lid;
    ids := ids || jsonb_build_object(r.accrual_id::text, lid);
  end loop;
  insert into public.installation_settlement_deductions (settlement_id, line_id, source_kind, deduction_id, receivable_id, amount)
  select s.id, (ids->>p.accrual_id::text)::bigint, p.source_kind,
    case when p.source_kind = 'deduction' then p.source_id end, case when p.source_kind = 'aw_receivable' then p.source_id end, p.amount
  from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric)
  where p.row_kind = 'apply' order by p.source_kind, p.source_id, p.accrual_id;
  num := public.inst_next_claim_number('STL');
  update public.installation_settlements x set status = case when pay - ded = 0 then 'offset_settled' else 'reserved' end,
    number = num, line_count = c, pay_total = pay, deduction_total = ded, net_total = pay - ded,
    reserved_at = now(), reserved_by_user_id = p_actor_user_id,
    closed_at = case when pay - ded = 0 then now() end, closed_by_user_id = case when pay - ded = 0 then p_actor_user_id end,
    version = x.version + 1
  where x.id = s.id returning x.* into s;
  if s.status = 'offset_settled' then
    for rv in select distinct receivable_id from public.installation_settlement_deductions where settlement_id = s.id and receivable_id is not null
      order by 1 loop perform public.fin_refresh_receivable(rv); end loop;
  end if;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_reserve_settlement', p_fingerprint,
    jsonb_build_object('settlementId', s.id, 'number', s.number, 'status', s.status, 'lineCount', s.line_count,
      'payTotal', public.inst_money(s.pay_total), 'deductionTotal', public.inst_money(s.deduction_total),
      'netTotal', public.inst_money(s.net_total), 'version', s.version));
end;
$$;

-- Record the outgoing transfer of a reserved settlement: an outgoing bank line equal to the net, recorded as a contractor
-- payout to this contractor or imported unclassified ('unknown'), not used by another settlement or an AW batch.
-- Confirmation follows AW payout rule 7 (20261209101000).
create or replace function public.inst_confirm_settlement_transfer(p_settlement_id bigint, p_expected_version integer,
  p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; is_owner boolean; s public.installation_settlements%rowtype; t public.finance_bank_transactions%rowtype;
  accountants integer; threshold numeric; rv bigint;
begin
  is_owner := public.aw_actor_is_system_owner(p_actor_user_id);
  if not is_owner then perform public.aw_require_actor(p_actor_user_id, array['accountant']); end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_confirm_settlement_transfer', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_settlement_id is null or p_expected_version is null or p_bank_transaction_id is null then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found then raise exception 'INST_TRANSFER_INVALID' using errcode = 'P0001'; end if;
  select * into s from public.installation_settlements where id = p_settlement_id for update;
  if not found then raise exception 'INST_SETTLEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.version <> p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if s.status <> 'reserved' then raise exception 'INST_SETTLEMENT_STATE' using errcode = 'PT409'; end if;
  if t.direction <> 'out' or not ((t.purpose = 'contractor_payout' and t.contractor_technician_id = s.contractor_technician_id)
                                  or (t.purpose = 'unknown' and t.contractor_technician_id is null)) then
    raise exception 'INST_TRANSFER_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.contractor_payout_batches b where b.bank_transaction_id = t.id)
     or exists (select 1 from public.installation_settlements x where x.bank_transaction_id = t.id) then
    raise exception 'INST_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> s.net_total then raise exception 'INST_TRANSFER_MISMATCH' using errcode = 'P0001'; end if;
  select count(*) into accountants from public.users u where u.status = 'active'
    and (u.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'accountant'));
  select payout_owner_threshold into threshold from public.finance_settings where id;
  if threshold is null then raise exception 'FIN_SETTINGS_MISSING' using errcode = 'P0001'; end if;
  if accountants >= 2 then
    if s.reserved_by_user_id = p_actor_user_id then raise exception 'FIN_SECOND_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
  elsif s.net_total > threshold then
    if not is_owner then raise exception 'FIN_OWNER_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
    if s.reserved_by_user_id = p_actor_user_id then raise exception 'FIN_SECOND_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
  end if;
  update public.installation_settlements set status = 'paid', bank_transaction_id = t.id, closed_at = now(),
    closed_by_user_id = p_actor_user_id, version = version + 1
  where id = s.id returning * into s;
  for rv in select distinct receivable_id from public.installation_settlement_deductions where settlement_id = s.id and active
    and receivable_id is not null order by 1 loop perform public.fin_refresh_receivable(rv); end loop;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_confirm_settlement_transfer', p_fingerprint,
    jsonb_build_object('settlementId', s.id, 'number', s.number, 'status', s.status, 'bankTransactionId', t.id,
      'netTotal', public.inst_money(s.net_total), 'version', s.version));
end;
$$;

-- Cancel a reserved settlement before its transfer: its lines and deduction shares are released.
create or replace function public.inst_cancel_settlement(p_settlement_id bigint, p_expected_version integer, p_reason text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_settlements%rowtype; why text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into s from public.installation_settlements where id = p_settlement_id for update;
  if not found then raise exception 'INST_SETTLEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if s.status <> 'reserved' then raise exception 'INST_SETTLEMENT_STATE' using errcode = 'PT409'; end if;
  update public.installation_settlements set status = 'canceled', cancel_reason = why, canceled_at = now(),
    canceled_by_user_id = p_actor_user_id, version = version + 1 where id = s.id returning * into s;
  update public.installation_settlement_deductions set active = false where settlement_id = s.id and active;
  update public.installation_settlement_lines set active = false where settlement_id = s.id and active;
  return jsonb_build_object('settlementId', s.id, 'status', s.status, 'version', s.version);
end;
$$;

-- A manual deduction: positive amount, a reason, optionally the order it concerns (its pay must be this contractor's).
create or replace function public.inst_record_deduction(p_contractor_technician_id bigint, p_service_order_id bigint, p_amount text,
  p_reason text, p_reference text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; amt numeric; d public.installation_contractor_deductions%rowtype; why text := btrim(coalesce(p_reason, ''));
  ref text := btrim(coalesce(p_reference, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_deduction', p_fingerprint);
  if replay is not null then return replay; end if;
  amt := public.aw_parse_money(p_amount, 1000000);
  if amt <= 0 or length(why) not between 3 and 500 or length(ref) > 200 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.technicians t where t.id = p_contractor_technician_id) then
    raise exception 'INST_CONTRACTOR_INVALID' using errcode = 'P0001'; end if;
  if p_service_order_id is not null and not exists (select 1 from public.installation_accruals a where a.service_order_id = p_service_order_id
       and a.side = 'pay' and a.contractor_technician_id = p_contractor_technician_id) then
    raise exception 'INST_DEDUCTION_CONTRACTOR_MISMATCH' using errcode = 'P0001'; end if;
  insert into public.installation_contractor_deductions (contractor_technician_id, kind, status, service_order_id, amount, reason, reference,
    created_by_user_id)
  values (p_contractor_technician_id, 'manual', 'approved', p_service_order_id, amt, why, ref, p_actor_user_id) returning * into d;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_deduction', p_fingerprint,
    jsonb_build_object('deductionId', d.id, 'status', d.status, 'amount', public.inst_money(d.amount), 'version', d.version));
end;
$$;

create or replace function public.inst_decide_deduction(p_deduction_id bigint, p_expected_version integer, p_decision text, p_note text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare d public.installation_contractor_deductions%rowtype; note_ text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_decision is null or p_decision not in ('approve', 'dismiss') or length(note_) > 500 or (p_decision = 'dismiss' and length(note_) < 3) then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into d from public.installation_contractor_deductions where id = p_deduction_id for update;
  if not found then raise exception 'INST_DEDUCTION_NOT_FOUND' using errcode = 'P0001'; end if;
  if d.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if d.status <> 'suggested' then raise exception 'INST_DEDUCTION_DECIDED' using errcode = 'PT409'; end if;
  update public.installation_contractor_deductions set status = case p_decision when 'approve' then 'approved' else 'dismissed' end,
    decided_by_user_id = p_actor_user_id, decided_at = now(), decision_note = note_, version = version + 1
  where id = d.id returning * into d;
  return jsonb_build_object('deductionId', d.id, 'status', d.status, 'version', d.version);
end;
$$;

-- Correct a deduction by a counter entry that lowers its open balance (never below what is already used or reserved).
create or replace function public.inst_adjust_deduction(p_deduction_id bigint, p_amount text, p_reason text, p_idempotency_key uuid,
  p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; amt numeric; d public.installation_contractor_deductions%rowtype; why text := btrim(coalesce(p_reason, '')); aid bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_adjust_deduction', p_fingerprint);
  if replay is not null then return replay; end if;
  amt := public.aw_parse_money(p_amount, 1000000);
  if amt <= 0 or length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Contractor lock before the row lock, as inst_reserve_settlement does (the contractor never changes).
  select * into d from public.installation_contractor_deductions where id = p_deduction_id;
  if not found then raise exception 'INST_DEDUCTION_NOT_FOUND' using errcode = 'P0001'; end if;
  perform public.inst_lock_settlement_contractor(d.contractor_technician_id);
  select * into d from public.installation_contractor_deductions where id = p_deduction_id for update;
  if d.status <> 'approved' then raise exception 'INST_DEDUCTION_INVALID' using errcode = 'PT409'; end if;
  insert into public.installation_deduction_adjustments (deduction_id, amount, reason, created_by_user_id)
    values (d.id, amt, why, p_actor_user_id) returning id into aid;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_adjust_deduction', p_fingerprint,
    jsonb_build_object('deductionId', d.id, 'adjustmentId', aid, 'open', public.inst_money(public.inst_deduction_open(d.id))));
end;
$$;

-- Release one approved pay whose order is not fully collected (for example written off), with a reason.
create or replace function public.inst_release_pay(p_accrual_id bigint, p_reason text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare a public.installation_accruals%rowtype; why text := btrim(coalesce(p_reason, '')); ev bigint; rid bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into a from public.installation_accruals where id = p_accrual_id for update;
  if not found or a.side <> 'pay' or a.status <> 'approved' then raise exception 'INST_RELEASE_INVALID' using errcode = 'P0001'; end if;
  ev := public.inst_current_approval_event(a.id);
  insert into public.installation_pay_releases (accrual_id, approval_event_id, reason, released_by_user_id)
    values (a.id, ev, why, p_actor_user_id) on conflict (accrual_id, approval_event_id) do nothing returning id into rid;
  if rid is null then select id into rid from public.installation_pay_releases where accrual_id = a.id and approval_event_id = ev; end if;
  return jsonb_build_object('accrualId', a.id, 'releaseId', rid);
end;
$$;

-- Reads -----------------------------------------------------------------------------------------------------------

-- Pay status of one pay accrual, for the contractor statement.
create or replace function public.inst_pay_status(p_accrual_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when a.status <> 'approved' then a.status
    when exists (select 1 from public.installation_settlement_lines l join public.installation_settlements s on s.id = l.settlement_id
                 where l.accrual_id = a.id and l.active and l.approval_event_id = public.inst_current_approval_event(a.id)
                   and s.status in ('paid', 'offset_settled')) then 'paid'
    when exists (select 1 from public.installation_settlement_lines l
                 where l.accrual_id = a.id and l.active and l.approval_event_id = public.inst_current_approval_event(a.id)) then 'reserved'
    when exists (select 1 from public.installation_settlement_lines l where l.accrual_id = a.id and l.active
                 and not public.inst_pay_line_corrected(l.id)) then 'covered'
    when public.inst_order_collection_status(a.service_order_id) = 'collected'
      or exists (select 1 from public.installation_pay_releases r where r.accrual_id = a.id
                 and r.approval_event_id = public.inst_current_approval_event(a.id)) then 'ready'
    else 'awaiting_collection' end
  from public.installation_accruals a where a.id = p_accrual_id and a.side = 'pay';
$$;

create or replace function public.inst_read_settlement(p_settlement_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; lines jsonb; shares jsonb; candidates jsonb := '[]'::jsonb; plan jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into s from public.installation_settlements where id = p_settlement_id;
  if not found then raise exception 'INST_SETTLEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status = 'draft' then
    select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into plan from public.inst_settlement_plan(s.contractor_technician_id, s.period_end) p;
    select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.accrual_id, 'serviceOrderId', a.service_order_id,
        'orderReference', coalesce(so.external_order_id::text, ''), 'customerAccountId', a.customer_account_id, 'workType', a.work_type,
        'executionDate', a.execution_date, 'payAmount', public.inst_money(p.amount),
        'deductionAmount', public.inst_money(coalesce(x.d, 0)), 'netAmount', public.inst_money(p.amount - coalesce(x.d, 0)),
        'released', public.inst_order_collection_status(a.service_order_id) <> 'collected')
        order by public.inst_current_approval_event(p.accrual_id), p.accrual_id), '[]'::jsonb)
      into lines
      from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, amount numeric)
      join public.installation_accruals a on a.id = p.accrual_id join public.service_orders so on so.id = a.service_order_id
      left join lateral (select sum(q.amount) d from jsonb_to_recordset(plan) as q(row_kind text, accrual_id bigint, amount numeric)
                         where q.row_kind = 'apply' and q.accrual_id = p.accrual_id) x on true
      where p.row_kind = 'line';
    select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.accrual_id, 'sourceKind', p.source_kind, 'sourceId', p.source_id,
        'amount', public.inst_money(p.amount))), '[]'::jsonb)
      into shares from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric)
      where p.row_kind = 'apply';
  else
    select coalesce(jsonb_agg(jsonb_build_object('lineId', l.id, 'accrualId', l.accrual_id, 'serviceOrderId', l.service_order_id,
        'orderReference', l.order_reference, 'customerAccountId', l.customer_account_id, 'workType', l.work_type,
        'executionDate', l.execution_date, 'payAmount', public.inst_money(l.pay_amount), 'deductionAmount', public.inst_money(l.deduction_amount),
        'netAmount', public.inst_money(l.net_amount), 'released', l.released, 'active', l.active,
        'approvalHolds', a.status = 'approved' and public.inst_current_approval_event(a.id) = l.approval_event_id) order by l.id), '[]'::jsonb)
      into lines from public.installation_settlement_lines l join public.installation_accruals a on a.id = l.accrual_id
      where l.settlement_id = s.id;
    select coalesce(jsonb_agg(jsonb_build_object('lineId', d.line_id, 'sourceKind', d.source_kind,
        'sourceId', coalesce(d.deduction_id, d.receivable_id), 'amount', public.inst_money(d.amount), 'active', d.active) order by d.id), '[]'::jsonb)
      into shares from public.installation_settlement_deductions d where d.settlement_id = s.id;
    if s.status = 'reserved' then
      select coalesce(jsonb_agg(jsonb_build_object('bankTransactionId', t.id, 'valueDate', t.value_date, 'bankReference', t.bank_reference,
          'purpose', t.purpose, 'numberHit', position(public.inst_bank_reference(s.number) in public.inst_bank_reference(t.bank_reference)) > 0)
          order by t.value_date, t.id), '[]'::jsonb)
        into candidates from public.finance_bank_transactions t
        where t.direction = 'out' and t.amount = s.net_total
          and ((t.purpose = 'contractor_payout' and t.contractor_technician_id = s.contractor_technician_id)
               or (t.purpose = 'unknown' and t.contractor_technician_id is null))
          and not exists (select 1 from public.contractor_payout_batches b where b.bank_transaction_id = t.id)
          and not exists (select 1 from public.installation_settlements x where x.bank_transaction_id = t.id);
    end if;
  end if;
  return jsonb_build_object('settlementId', s.id, 'contractorTechnicianId', s.contractor_technician_id, 'status', s.status, 'number', s.number,
    'periodStart', s.period_start, 'periodEnd', s.period_end, 'periodOpen', s.period_end >= public.inst_riyadh_today(),
    'lineCount', coalesce(s.line_count, jsonb_array_length(lines)),
    'payTotal', public.inst_money(coalesce(s.pay_total, (select coalesce(sum((e->>'payAmount')::numeric), 0) from jsonb_array_elements(lines) e))),
    'deductionTotal', public.inst_money(coalesce(s.deduction_total, (select coalesce(sum((e->>'deductionAmount')::numeric), 0) from jsonb_array_elements(lines) e))),
    'netTotal', public.inst_money(coalesce(s.net_total, (select coalesce(sum((e->>'netAmount')::numeric), 0) from jsonb_array_elements(lines) e))),
    'byWorkType', (select coalesce(jsonb_object_agg(w, public.inst_money(v)), '{}'::jsonb) from (
        select e->>'workType' w, sum((e->>'netAmount')::numeric) v from jsonb_array_elements(lines) e
        where coalesce((e->>'active')::boolean, true) group by 1) z),
    'bankTransactionId', s.bank_transaction_id, 'reservedByUserId', s.reserved_by_user_id, 'closedByUserId', s.closed_by_user_id,
    'cancelReason', s.cancel_reason, 'version', s.version, 'lines', lines, 'deductions', shares, 'transferCandidates', candidates);
end;
$$;

-- A contractor's pay (page by accrual id) with each pay's status, and its open deductions and AW receivables.
create or replace function public.inst_read_contractor_pay(p_contractor_technician_id bigint, p_actor_user_id bigint,
  p_after_id bigint default 0, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return jsonb_build_object('contractorTechnicianId', p_contractor_technician_id,
    'cycle', public.inst_settlement_cycle(p_contractor_technician_id),
    'pay', coalesce((select jsonb_agg(x.j order by x.id) from (
        select a.id, jsonb_build_object('accrualId', a.id, 'serviceOrderId', a.service_order_id, 'workType', a.work_type,
          'customerAccountId', a.customer_account_id, 'executionDate', a.execution_date, 'amount', public.inst_money(a.amount),
          'status', public.inst_pay_status(a.id), 'collection', public.inst_order_collection_status(a.service_order_id)) j
        from public.installation_accruals a
        where a.side = 'pay' and a.contractor_technician_id = p_contractor_technician_id and a.id > coalesce(p_after_id, 0)
          and a.status in ('approved', 'reversed')
        order by a.id limit lim) x), '[]'::jsonb),
    'deductions', coalesce((select jsonb_agg(jsonb_build_object('deductionId', d.id, 'kind', d.kind, 'status', d.status,
        'serviceOrderId', d.service_order_id, 'amount', public.inst_money(d.amount), 'open', public.inst_money(public.inst_deduction_open(d.id)),
        'reason', d.reason, 'reference', d.reference, 'version', d.version) order by d.id)
      from public.installation_contractor_deductions d where d.contractor_technician_id = p_contractor_technician_id
        and (d.status = 'suggested' or public.inst_deduction_open(d.id) > 0)), '[]'::jsonb),
    'awReceivables', coalesce((select jsonb_agg(jsonb_build_object('receivableId', v.id, 'requestId', v.request_id,
        'remaining', public.inst_money(public.fin_receivable_remaining(v.id))) order by v.id)
      from public.contractor_receivables v where v.contractor_technician_id = p_contractor_technician_id and v.status <> 'settled'
        and public.fin_receivable_remaining(v.id) > 0), '[]'::jsonb));
end;
$$;

create or replace function public.inst_read_settlement_overview(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return jsonb_build_object(
    'settlements', coalesce((select jsonb_agg(jsonb_build_object('settlementId', s.id, 'contractorTechnicianId', s.contractor_technician_id,
        'status', s.status, 'number', s.number, 'periodStart', s.period_start, 'periodEnd', s.period_end,
        'netTotal', public.inst_money(s.net_total), 'version', s.version) order by s.id desc)
      from public.installation_settlements s where s.status in ('draft', 'reserved')), '[]'::jsonb),
    'suggestedDeductions', (select count(*) from public.installation_contractor_deductions d where d.status = 'suggested'),
    'contractors', coalesce((select jsonb_agg(jsonb_build_object('contractorTechnicianId', c.c, 'cycle', public.inst_settlement_cycle(c.c),
        'awaitingCount', c.awaiting, 'readyCount', c.ready) order by c.c) from (
        select a.contractor_technician_id c,
          count(*) filter (where public.inst_pay_status(a.id) = 'awaiting_collection') awaiting,
          count(*) filter (where public.inst_pay_status(a.id) = 'ready') ready
        from public.installation_accruals a where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id is not null
        group by 1) c), '[]'::jsonb));
end;
$$;

-- Open outgoing bank lines (20261209101500, same signature): a line that pays an installation settlement is no longer open.
create or replace function public.fin_read_bank_transactions(p_purpose text, p_open_only boolean, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select t.*, case when t.direction = 'in' then public.fin_source_available('bank_transaction', t.id) end as available
      from public.finance_bank_transactions t
     where (p_purpose is null or t.purpose = p_purpose) and (p_cursor_id is null or t.id < p_cursor_id)
       and (not coalesce(p_open_only, false) or (t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) > 0)
            or (t.direction = 'out' and not exists (select 1 from public.contractor_payout_batches b where b.bank_transaction_id = t.id)
                and not exists (select 1 from public.finance_refunds f where f.bank_transaction_id = t.id)
                and not exists (select 1 from public.installation_settlements s where s.bank_transaction_id = t.id)))
     order by t.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'direction', direction, 'valueDate', value_date,
      'amount', public.aw_money(amount), 'bankReference', bank_reference, 'counterparty', counterparty, 'purpose', purpose,
      'customerAccountId', customer_account_id, 'contractorTechnicianId', contractor_technician_id, 'available', public.aw_money(available),
      'recordedAt', recorded_at) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

-- Grants ----------------------------------------------------------------------------------------------------------

do $$
declare t text; f regprocedure;
begin
  foreach t in array array['installation_settlement_contractors', 'installation_settlements', 'installation_settlement_lines',
    'installation_contractor_deductions', 'installation_deduction_adjustments', 'installation_settlement_deductions', 'installation_pay_releases'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert on public.%I to service_role', t);
  end loop;
  grant update on public.installation_settlement_contractors, public.installation_settlements, public.installation_settlement_lines,
    public.installation_settlement_deductions, public.installation_contractor_deductions to service_role;
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('inst_deduction_open', 'fin_receivable_remaining', 'fin_refresh_receivable',
      'inst_pay_line_corrected', 'inst_pay_ready', 'inst_settlement_plan', 'inst_settlement_cycle', 'inst_lock_settlement_contractor',
      'inst_prepare_settlement_drafts', 'inst_set_settlement_cycle', 'inst_reserve_settlement', 'inst_confirm_settlement_transfer',
      'inst_cancel_settlement', 'inst_record_deduction', 'inst_decide_deduction', 'inst_adjust_deduction', 'inst_release_pay',
      'inst_pay_status', 'inst_read_settlement', 'inst_read_contractor_pay', 'inst_read_settlement_overview', 'fin_read_bank_transactions',
      'guard_installation_settlement', 'guard_installation_settlement_line', 'guard_installation_settlement_deduction',
      'check_installation_settlement_reserved', 'guard_installation_contractor_deduction', 'guard_installation_deduction_adjustment',
      'guard_installation_pay_release', 'guard_installation_settlement_contractor', 'guard_payout_batch_installation_transfer')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    if f::text not like 'guard\_%' and f::text not like 'check\_%' then execute format('grant execute on function %s to service_role', f); end if;
  end loop;
end;
$$;
