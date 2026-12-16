-- 20261216100000_installation_claim_statements.sql
-- Installation accounting, phase 3: entity claim statements (owner approval 2026-12-16).
-- Approved claim accruals (20261212160000) are billed to their company account in a statement per account and cycle.
--
-- Owner decisions applied here:
--   * Cycle per account: weekly (Sunday-Saturday), semimonthly (1-15, 16-end) or monthly; monthly by default.
--   * Price rules are before VAT; VAT is computed per line (rounded to the halala) and summed.
--   * One invoice per statement (recorded as a reference; Daftra number until the switch, RentIT e-invoice later).
--   * The system prepares a draft at the end of a cycle; only the accountant issues it. No automatic issue.
--
-- Model:
--   * A draft is a header only. Its lines are computed live from approved, unbilled claim accruals executed on or before
--     the period end (earlier ones roll forward). Issuing writes the lines, a locked number and the totals in one
--     transaction, and only if the accountant confirms the line count and gross total they previewed.
--   * An issued statement never changes, except that its invoice reference is recorded once.
--   * A claim accrual is billed by a "charge" line tied to the approval it had (approval_event_id: the accrual event that approved it,
--     unique per approval even within one transaction). When that
--     approval no longer holds (reversed, or reversed and approved again), the charge is cancelled by a "reversal" line
--     in a correction statement linked to the original. A re-approved accrual is billed again only after that.
--   * Deliveries are insert-only attempts that carry the statement's content hash: a retry resends the same document.
--
-- Errors (P0001 invalid input, PT409 state/concurrency): INST_PAYLOAD_INVALID, INST_ACCOUNT_INVALID,
--   INST_CYCLE_INVALID, INST_STATEMENT_NOT_FOUND, INST_STATEMENT_ISSUED, INST_STATEMENT_NOT_ISSUED,
--   INST_VERSION_CONFLICT, INST_PERIOD_OPEN, INST_STATEMENT_EMPTY, INST_STATEMENT_CHANGED, INST_INVOICE_RECORDED,
--   INST_INVOICE_DUPLICATE, INST_FIELDS_IMMUTABLE, INST_TRANSITION_INVALID, INST_LINE_INVALID.

set lock_timeout = '5s';

alter table public.installation_settings
  add column vat_rate numeric(5,4) not null default 0.1500 check (vat_rate >= 0 and vat_rate < 1);

create table public.installation_claim_accounts (
  customer_account_id bigint primary key references public.customer_accounts(id) on delete restrict,
  cycle text not null default 'monthly' check (cycle in ('weekly', 'semimonthly', 'monthly')),
  version integer not null default 1 check (version >= 1),
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table public.installation_claim_counters (
  series text not null check (series in ('CLM', 'CLC')),
  year integer not null check (year between 2026 and 2200),
  last_number integer not null check (last_number >= 1),
  primary key (series, year)
);

create table public.installation_claim_statements (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  kind text not null check (kind in ('regular', 'correction')),
  corrects_statement_id bigint references public.installation_claim_statements(id) on delete restrict,
  period_start date,
  period_end date,
  status text not null default 'draft' check (status in ('draft', 'issued')),
  number text unique check (number is null or number ~ '^CL[MC]-[0-9]{4}-[0-9]{6}$'),
  vat_rate numeric(5,4),
  line_count integer check (line_count is null or line_count >= 1),
  net_total numeric(14,2),
  vat_total numeric(14,2),
  gross_total numeric(14,2),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz,
  issued_by_user_id bigint references public.users(id) on delete restrict,
  invoice_number text check (invoice_number is null or length(btrim(invoice_number)) between 1 and 60),
  invoice_recorded_at timestamptz,
  invoice_recorded_by_user_id bigint references public.users(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint installation_claim_statements_kind check (
    (kind = 'regular' and corrects_statement_id is null and period_start is not null and period_end >= period_start)
    or (kind = 'correction' and corrects_statement_id is not null and period_start is null and period_end is null)),
  constraint installation_claim_statements_issued check (
    (status = 'issued') = (number is not null and issued_at is not null and issued_by_user_id is not null and vat_rate is not null
      and line_count is not null and net_total is not null and vat_total is not null and gross_total is not null
      and content_sha256 is not null)),
  constraint installation_claim_statements_sign check (
    status = 'draft' or (kind = 'regular' and net_total > 0) or (kind = 'correction' and net_total < 0)),
  constraint installation_claim_statements_invoice check (
    (invoice_number is null) = (invoice_recorded_at is null) and (invoice_number is null) = (invoice_recorded_by_user_id is null)
    and (invoice_number is null or status = 'issued'))
);
create unique index installation_claim_statements_one_per_period on public.installation_claim_statements (customer_account_id, period_start)
  where kind = 'regular';
create unique index installation_claim_statements_one_open_draft on public.installation_claim_statements (customer_account_id)
  where status = 'draft' and kind = 'regular';
create unique index installation_claim_statements_invoice_once on public.installation_claim_statements (kind, invoice_number)
  where invoice_number is not null;
create index installation_claim_statements_corrects_idx on public.installation_claim_statements (corrects_statement_id)
  where corrects_statement_id is not null;

create table public.installation_claim_lines (
  id bigint generated always as identity primary key,
  statement_id bigint not null references public.installation_claim_statements(id) on delete restrict,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  kind text not null check (kind in ('charge', 'reversal')),
  accrual_id bigint not null references public.installation_accruals(id) on delete restrict,
  approval_event_id bigint not null references public.installation_accrual_events(id) on delete restrict,
  corrects_line_id bigint unique references public.installation_claim_lines(id) on delete restrict,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  order_reference text not null default '' check (length(order_reference) <= 80),
  work_type text not null check (work_type in ('Installation', 'Delivery')),
  execution_date date not null,
  quantity integer,
  basis text not null check (basis in ('per_unit', 'per_order')),
  unit_amount numeric(12,2) not null check (unit_amount > 0),
  net_amount numeric(12,2) not null,
  vat_amount numeric(12,2) not null,
  gross_amount numeric(12,2) not null,
  created_at timestamptz not null default now(),
  constraint installation_claim_lines_gross check (gross_amount = net_amount + vat_amount),
  constraint installation_claim_lines_sign check (
    (kind = 'charge' and corrects_line_id is null and net_amount > 0 and vat_amount >= 0)
    or (kind = 'reversal' and corrects_line_id is not null and net_amount < 0 and vat_amount <= 0))
);
-- One charge per approval of an accrual: a parallel issue cannot bill it twice.
create unique index installation_claim_lines_one_charge on public.installation_claim_lines (accrual_id, approval_event_id)
  where kind = 'charge';
create index installation_claim_lines_statement_idx on public.installation_claim_lines (statement_id, accrual_id);
create index installation_claim_lines_accrual_idx on public.installation_claim_lines (accrual_id);

create table public.installation_claim_deliveries (
  id bigint generated always as identity primary key,
  statement_id bigint not null references public.installation_claim_statements(id) on delete restrict,
  content_sha256 text not null check (content_sha256 ~ '^[0-9a-f]{64}$'),
  channel text not null check (channel in ('email', 'whatsapp', 'portal', 'other')),
  recipient text not null check (length(btrim(recipient)) between 1 and 300),
  outcome text not null check (outcome in ('sent', 'failed')),
  note text not null default '' check (length(note) <= 500),
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index installation_claim_deliveries_statement_idx on public.installation_claim_deliveries (statement_id, id);

-- The event of the approval an approved accrual currently carries (approved, auto_approved or manual_priced).
create or replace function public.inst_current_approval_event(p_accrual_id bigint)
returns bigint language sql stable security invoker set search_path = '' as $$
  select max(e.id) from public.installation_accrual_events e
  where e.accrual_id = p_accrual_id and e.kind in ('approved', 'auto_approved', 'manual_priced');
$$;

-- Guards --------------------------------------------------------------------------------------------------------

-- A draft only becomes issued, with totals equal to its lines; an issued statement only gains its invoice reference.
create or replace function public.guard_installation_claim_statement()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare c integer; n numeric; v numeric; g numeric;
begin
  if tg_op = 'DELETE' then raise exception 'installation_claim_statements rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.customer_account_id, new.kind, new.corrects_statement_id, new.period_start, new.period_end, new.created_at)
     is distinct from (old.id, old.customer_account_id, old.kind, old.corrects_statement_id, old.period_start, old.period_end, old.created_at) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_claim_statements version must advance by one' using errcode = 'P0001'; end if;
  if old.status = 'draft' then
    if new.status <> 'issued' or new.invoice_number is not null then raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
    select count(*), coalesce(sum(net_amount), 0), coalesce(sum(vat_amount), 0), coalesce(sum(gross_amount), 0) into c, n, v, g
      from public.installation_claim_lines where statement_id = new.id;
    if (c, n, v, g) is distinct from (new.line_count, new.net_total, new.vat_total, new.gross_total) then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'totals do not match lines'; end if;
    return new;
  end if;
  if new.status <> 'issued' then raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
  if (new.number, new.vat_rate, new.line_count, new.net_total, new.vat_total, new.gross_total, new.content_sha256, new.issued_at,
      new.issued_by_user_id)
     is distinct from (old.number, old.vat_rate, old.line_count, old.net_total, old.vat_total, old.gross_total, old.content_sha256,
      old.issued_at, old.issued_by_user_id) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.invoice_number is not null then raise exception 'INST_INVOICE_RECORDED' using errcode = 'PT409'; end if;
  return new;
end;
$$;

-- Lines are written only into a draft being issued, and must agree with the statement and the accrual they bill.
create or replace function public.guard_installation_claim_line()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare s public.installation_claim_statements%rowtype; a public.installation_accruals%rowtype; o public.installation_claim_lines%rowtype;
begin
  select * into s from public.installation_claim_statements where id = new.statement_id;
  if s.status is distinct from 'draft' or s.customer_account_id <> new.customer_account_id
     or (s.kind = 'regular') <> (new.kind = 'charge') then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  select * into a from public.installation_accruals where id = new.accrual_id;
  if a.side <> 'claim' or a.service_order_id <> new.service_order_id then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  if new.kind = 'charge' then
    -- A reversal keeps the original account even if the accrual was later mapped to another one.
    if a.status <> 'approved' or a.customer_account_id <> new.customer_account_id or public.inst_current_approval_event(a.id) is distinct from new.approval_event_id or a.amount <> new.net_amount then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  else
    select * into o from public.installation_claim_lines where id = new.corrects_line_id;
    if o.kind is distinct from 'charge' or o.accrual_id <> new.accrual_id or o.approval_event_id <> new.approval_event_id
       or (o.net_amount, o.vat_amount, o.gross_amount) is distinct from (-new.net_amount, -new.vat_amount, -new.gross_amount)
       or o.statement_id <> s.corrects_statement_id then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  end if;
  return new;
end;
$$;

-- At commit every line belongs to an issued statement: lines cannot be left in a draft.
create or replace function public.check_installation_claim_line_issued()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.installation_claim_statements s where s.id = new.statement_id and s.status = 'issued') then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'line in a statement that was not issued'; end if;
  return null;
end;
$$;

create or replace function public.guard_installation_claim_delivery()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.installation_claim_statements s
                 where s.id = new.statement_id and s.status = 'issued' and s.content_sha256 = new.content_sha256) then
    raise exception 'INST_STATEMENT_NOT_ISSUED' using errcode = 'PT409'; end if;
  return new;
end;
$$;

create or replace function public.guard_installation_claim_account()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'installation_claim_accounts rows are never deleted' using errcode = 'P0001'; end if;
  if new.customer_account_id <> old.customer_account_id then raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_claim_accounts version must advance by one' using errcode = 'P0001'; end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger installation_claim_statements_guard before update or delete on public.installation_claim_statements
  for each row execute function public.guard_installation_claim_statement();
create trigger installation_claim_lines_guard before insert on public.installation_claim_lines
  for each row execute function public.guard_installation_claim_line();
create constraint trigger installation_claim_lines_issued after insert on public.installation_claim_lines
  deferrable initially deferred for each row execute function public.check_installation_claim_line_issued();
create trigger installation_claim_lines_append_only before update or delete on public.installation_claim_lines
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_claim_deliveries_guard before insert on public.installation_claim_deliveries
  for each row execute function public.guard_installation_claim_delivery();
create trigger installation_claim_deliveries_append_only before update or delete on public.installation_claim_deliveries
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_claim_accounts_guard before update or delete on public.installation_claim_accounts
  for each row execute function public.guard_installation_claim_account();
create trigger installation_claim_statements_no_truncate before truncate on public.installation_claim_statements
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_claim_lines_no_truncate before truncate on public.installation_claim_lines
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_claim_deliveries_no_truncate before truncate on public.installation_claim_deliveries
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_claim_counters_no_truncate before truncate on public.installation_claim_counters
  for each statement execute function public.guard_aw_finance_append_only();

-- Helpers -------------------------------------------------------------------------------------------------------

create or replace function public.inst_riyadh_today()
returns date language sql stable security invoker set search_path = '' as $$
  select (now() at time zone 'Asia/Riyadh')::date;
$$;

-- The cycle period that contains a date. Weeks run Sunday to Saturday.
create or replace function public.inst_claim_period(p_cycle text, p_on date)
returns table (period_start date, period_end date) language sql immutable security invoker set search_path = '' as $$
  select case p_cycle
           when 'weekly' then p_on - extract(dow from p_on)::integer
           when 'semimonthly' then case when extract(day from p_on) <= 15 then date_trunc('month', p_on)::date
                                        else date_trunc('month', p_on)::date + 15 end
           else date_trunc('month', p_on)::date end,
         case p_cycle
           when 'weekly' then p_on - extract(dow from p_on)::integer + 6
           when 'semimonthly' then case when extract(day from p_on) <= 15 then date_trunc('month', p_on)::date + 14
                                        else (date_trunc('month', p_on) + interval '1 month')::date - 1 end
           else (date_trunc('month', p_on) + interval '1 month')::date - 1 end
  where p_cycle in ('weekly', 'semimonthly', 'monthly');
$$;

create or replace function public.inst_claim_cycle(p_account bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce((select c.cycle from public.installation_claim_accounts c where c.customer_account_id = p_account), 'monthly');
$$;

-- Approved claim accruals of an account, executed on or before a date, with no live charge. A live charge (one not
-- cancelled by a reversal) blocks a new one even when it bills an earlier approval: it must be corrected first.
create or replace function public.inst_pending_claim_charges(p_account bigint, p_until date)
returns setof public.installation_accruals language sql stable security invoker set search_path = '' as $$
  select a.* from public.installation_accruals a
  where a.side = 'claim' and a.status = 'approved' and a.customer_account_id = p_account and a.execution_date <= p_until
    and not exists (select 1 from public.installation_claim_lines l
                    where l.accrual_id = a.id and l.kind = 'charge'
                      and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id))
  order by a.id;
$$;

-- Live charges of an issued statement whose approval no longer holds.
create or replace function public.inst_pending_claim_reversals(p_statement_id bigint)
returns setof public.installation_claim_lines language sql stable security invoker set search_path = '' as $$
  select l.* from public.installation_claim_lines l join public.installation_accruals a on a.id = l.accrual_id
  where l.statement_id = p_statement_id and l.kind = 'charge'
    and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id)
    and not (a.status = 'approved' and public.inst_current_approval_event(a.id) = l.approval_event_id)
  order by l.accrual_id, l.id;
$$;

create or replace function public.inst_claim_vat(p_net numeric, p_rate numeric)
returns numeric language sql immutable security invoker set search_path = '' as $$
  select round(p_net * p_rate, 2);
$$;

create or replace function public.inst_next_claim_number(p_series text)
returns text language plpgsql security invoker set search_path = '' as $$
declare y integer := extract(year from public.inst_riyadh_today())::integer; n integer;
begin
  insert into public.installation_claim_counters as c (series, year, last_number) values (p_series, y, 1)
    on conflict (series, year) do update set last_number = c.last_number + 1
    returning last_number into n;
  return p_series || '-' || y || '-' || lpad(n::text, 6, '0');
end;
$$;

create or replace function public.inst_claim_content_sha256(p_statement_id bigint, p_number text)
returns text language sql stable security invoker set search_path = '' as $$
  select encode(sha256(convert_to(p_number || E'\n' || coalesce(string_agg(
    concat_ws('|', l.kind, l.accrual_id, l.service_order_id, l.order_reference, l.execution_date, l.quantity, l.basis,
      l.unit_amount, l.net_amount, l.vat_amount, l.gross_amount), E'\n' order by l.accrual_id, l.id), ''), 'UTF8')), 'hex')
  from public.installation_claim_lines l where l.statement_id = p_statement_id;
$$;

create or replace function public.inst_money(p numeric)
returns text language sql immutable security invoker set search_path = '' as $$
  select to_char(p, 'FM999999999990.00');
$$;

create or replace function public.inst_lock_claim_account(p_account bigint)
returns void language sql security invoker set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('installation_claim_account:' || p_account, 0));
$$;

-- Fix to 20261212160000 (found by these checks): reversing a blocked accrual kept its block_reason and broke
-- installation_accruals_blocked, so one reopened order with a blocked side made every capture sweep fail. The function
-- is the same except that reversal clears block_reason (requalification evaluates it again).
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
    update public.installation_accruals set status = 'reversed', block_reason = null, reversal_reason = 'order_no_longer_qualifies',
      version = version + 1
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

-- System: drafts at the end of a cycle ---------------------------------------------------------------------------

-- For each account with unbilled approved claims and no open draft, opens the draft of the last completed cycle if
-- it has something to bill. Idempotent (one draft per account and period, one open draft per account).
create or replace function public.inst_prepare_claim_drafts()
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare acct bigint; cyc text; cur record; prev record; today date := public.inst_riyadh_today(); drafted integer := 0; n integer;
begin
  for acct in
    select distinct a.customer_account_id from public.installation_accruals a
    where a.side = 'claim' and a.status = 'approved' and a.customer_account_id is not null
    order by 1
  loop
    if exists (select 1 from public.installation_claim_statements s
               where s.customer_account_id = acct and s.kind = 'regular' and s.status = 'draft') then continue; end if;
    cyc := public.inst_claim_cycle(acct);
    select * into cur from public.inst_claim_period(cyc, today);
    select * into prev from public.inst_claim_period(cyc, cur.period_start - 1);
    if not exists (select 1 from public.inst_pending_claim_charges(acct, prev.period_end)) then continue; end if;
    insert into public.installation_claim_statements (customer_account_id, kind, period_start, period_end)
      values (acct, 'regular', prev.period_start, prev.period_end)
      on conflict do nothing;
    get diagnostics n = row_count;
    drafted := drafted + n;
  end loop;
  return jsonb_build_object('drafted', drafted);
end;
$$;

-- Accountant commands --------------------------------------------------------------------------------------------

create or replace function public.inst_set_claim_cycle(p_customer_account_id bigint, p_cycle text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c public.installation_claim_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_cycle is null or p_cycle not in ('weekly', 'semimonthly', 'monthly') then raise exception 'INST_CYCLE_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customer_accounts a where a.id = p_customer_account_id and a.kind = 'company' and a.status = 'active') then
    raise exception 'INST_ACCOUNT_INVALID' using errcode = 'P0001'; end if;
  insert into public.installation_claim_accounts as x (customer_account_id, cycle, updated_by_user_id)
    values (p_customer_account_id, p_cycle, p_actor_user_id)
    on conflict (customer_account_id) do update set cycle = excluded.cycle, updated_by_user_id = excluded.updated_by_user_id,
      version = x.version + 1
    where x.cycle <> excluded.cycle
    returning * into c;
  if not found then select * into c from public.installation_claim_accounts where customer_account_id = p_customer_account_id; end if;
  return jsonb_build_object('customerAccountId', c.customer_account_id, 'cycle', c.cycle, 'version', c.version);
end;
$$;

-- Issue a draft. The accountant confirms the line count and gross total they previewed; anything that changed since
-- (a new approval, a reversal) refuses with INST_STATEMENT_CHANGED and writes nothing.
create or replace function public.inst_issue_claim_statement(p_statement_id bigint, p_expected_version integer,
  p_expected_line_count integer, p_expected_gross text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s public.installation_claim_statements%rowtype; rate numeric; expected numeric; c integer; g numeric; num text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_issue_claim_statement', p_fingerprint);
  if replay is not null then return replay; end if;
  expected := public.aw_parse_money(p_expected_gross, 1000000000);
  select * into s from public.installation_claim_statements where id = p_statement_id for update;
  if not found or s.kind <> 'regular' then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status <> 'draft' then raise exception 'INST_STATEMENT_ISSUED' using errcode = 'PT409'; end if;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if s.period_end >= public.inst_riyadh_today() then raise exception 'INST_PERIOD_OPEN' using errcode = 'PT409'; end if;
  perform public.inst_lock_claim_account(s.customer_account_id);
  select x.vat_rate into rate from public.installation_settings x where x.id;
  select count(*), coalesce(sum(p.amount + public.inst_claim_vat(p.amount, rate)), 0) into c, g
    from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) p;
  if c = 0 then raise exception 'INST_STATEMENT_EMPTY' using errcode = 'PT409'; end if;
  if (c, g) is distinct from (p_expected_line_count, expected) then raise exception 'INST_STATEMENT_CHANGED' using errcode = 'PT409'; end if;
  insert into public.installation_claim_lines (statement_id, customer_account_id, kind, accrual_id, approval_event_id, service_order_id,
    order_reference, work_type, execution_date, quantity, basis, unit_amount, net_amount, vat_amount, gross_amount)
  select s.id, s.customer_account_id, 'charge', p.id, public.inst_current_approval_event(p.id), p.service_order_id,
    coalesce(left(nullif(btrim(so.external_order_id::text), ''), 80), ''), p.work_type, p.execution_date, p.quantity, p.basis,
    p.unit_amount, p.amount, public.inst_claim_vat(p.amount, rate), p.amount + public.inst_claim_vat(p.amount, rate)
  from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) p
  join public.service_orders so on so.id = p.service_order_id
  order by p.id;
  num := public.inst_next_claim_number('CLM');
  update public.installation_claim_statements x set status = 'issued', number = num, vat_rate = rate, issued_at = now(),
    issued_by_user_id = p_actor_user_id,
    line_count = t.c, net_total = t.n, vat_total = t.v, gross_total = t.g,
    content_sha256 = public.inst_claim_content_sha256(s.id, num), version = x.version + 1
  from (select count(*) c, sum(net_amount) n, sum(vat_amount) v, sum(gross_amount) g from public.installation_claim_lines
        where statement_id = s.id) t
  where x.id = s.id returning x.* into s;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_issue_claim_statement', p_fingerprint,
    jsonb_build_object('statementId', s.id, 'number', s.number, 'lineCount', s.line_count, 'netTotal', public.inst_money(s.net_total),
      'vatTotal', public.inst_money(s.vat_total), 'grossTotal', public.inst_money(s.gross_total), 'contentSha256', s.content_sha256,
      'version', s.version));
end;
$$;

-- Issue a correction statement for an issued statement: one reversal line per charge whose approval no longer holds.
-- p_expected_gross is the credited amount, positive ("230.00").
create or replace function public.inst_issue_claim_correction(p_statement_id bigint, p_expected_line_count integer,
  p_expected_gross text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; o public.installation_claim_statements%rowtype; s public.installation_claim_statements%rowtype;
  expected numeric; c integer; g numeric; num text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_issue_claim_correction', p_fingerprint);
  if replay is not null then return replay; end if;
  expected := public.aw_parse_money(p_expected_gross, 1000000000);
  select * into o from public.installation_claim_statements where id = p_statement_id for update;
  if not found or o.kind <> 'regular' then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status <> 'issued' then raise exception 'INST_STATEMENT_NOT_ISSUED' using errcode = 'PT409'; end if;
  perform public.inst_lock_claim_account(o.customer_account_id);
  select count(*), coalesce(sum(r.gross_amount), 0) into c, g from public.inst_pending_claim_reversals(o.id) r;
  if c = 0 then raise exception 'INST_STATEMENT_EMPTY' using errcode = 'PT409'; end if;
  if (c, g) is distinct from (p_expected_line_count, expected) then raise exception 'INST_STATEMENT_CHANGED' using errcode = 'PT409'; end if;
  insert into public.installation_claim_statements (customer_account_id, kind, corrects_statement_id)
    values (o.customer_account_id, 'correction', o.id) returning * into s;
  insert into public.installation_claim_lines (statement_id, customer_account_id, kind, accrual_id, approval_event_id, corrects_line_id,
    service_order_id, order_reference, work_type, execution_date, quantity, basis, unit_amount, net_amount, vat_amount, gross_amount)
  select s.id, r.customer_account_id, 'reversal', r.accrual_id, r.approval_event_id, r.id, r.service_order_id, r.order_reference,
    r.work_type, r.execution_date, r.quantity, r.basis, r.unit_amount, -r.net_amount, -r.vat_amount, -r.gross_amount
  from public.inst_pending_claim_reversals(o.id) r order by r.accrual_id, r.id;
  num := public.inst_next_claim_number('CLC');
  update public.installation_claim_statements x set status = 'issued', number = num, vat_rate = o.vat_rate, issued_at = now(),
    issued_by_user_id = p_actor_user_id,
    line_count = t.c, net_total = t.n, vat_total = t.v, gross_total = t.g,
    content_sha256 = public.inst_claim_content_sha256(s.id, num), version = x.version + 1
  from (select count(*) c, sum(net_amount) n, sum(vat_amount) v, sum(gross_amount) g from public.installation_claim_lines
        where statement_id = s.id) t
  where x.id = s.id returning x.* into s;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_issue_claim_correction', p_fingerprint,
    jsonb_build_object('statementId', s.id, 'number', s.number, 'correctsStatementId', o.id, 'lineCount', s.line_count,
      'netTotal', public.inst_money(s.net_total), 'vatTotal', public.inst_money(s.vat_total),
      'grossTotal', public.inst_money(s.gross_total), 'contentSha256', s.content_sha256, 'version', s.version));
end;
$$;

-- Record the invoice (or, for a correction, the credit note) issued for a statement. Once only.
create or replace function public.inst_record_claim_invoice(p_statement_id bigint, p_expected_version integer, p_invoice_number text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_claim_statements%rowtype; num text := btrim(coalesce(p_invoice_number, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if length(num) not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into s from public.installation_claim_statements where id = p_statement_id for update;
  if not found then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status <> 'issued' then raise exception 'INST_STATEMENT_NOT_ISSUED' using errcode = 'PT409'; end if;
  if s.invoice_number is not null then
    if s.invoice_number = num then
      return jsonb_build_object('statementId', s.id, 'invoiceNumber', s.invoice_number, 'version', s.version, 'replayed', true); end if;
    raise exception 'INST_INVOICE_RECORDED' using errcode = 'PT409'; end if;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  begin
    update public.installation_claim_statements set invoice_number = num, invoice_recorded_at = now(),
      invoice_recorded_by_user_id = p_actor_user_id, version = version + 1 where id = s.id returning * into s;
  exception when unique_violation then raise exception 'INST_INVOICE_DUPLICATE' using errcode = 'PT409';
  end;
  return jsonb_build_object('statementId', s.id, 'invoiceNumber', s.invoice_number, 'version', s.version, 'replayed', false);
end;
$$;

-- Record one delivery attempt of the issued document (the same content hash every time).
create or replace function public.inst_record_claim_delivery(p_statement_id bigint, p_channel text, p_recipient text, p_outcome text,
  p_note text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_claim_statements%rowtype; d public.installation_claim_deliveries%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_channel is null or p_channel not in ('email', 'whatsapp', 'portal', 'other') or p_outcome is null or p_outcome not in ('sent', 'failed')
     or length(btrim(coalesce(p_recipient, ''))) not between 1 and 300 or length(coalesce(p_note, '')) > 500 then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into s from public.installation_claim_statements where id = p_statement_id;
  if not found then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status <> 'issued' then raise exception 'INST_STATEMENT_NOT_ISSUED' using errcode = 'PT409'; end if;
  insert into public.installation_claim_deliveries (statement_id, content_sha256, channel, recipient, outcome, note, recorded_by_user_id)
    values (s.id, s.content_sha256, p_channel, btrim(p_recipient), p_outcome, coalesce(p_note, ''), p_actor_user_id) returning * into d;
  return jsonb_build_object('deliveryId', d.id, 'statementId', s.id, 'contentSha256', d.content_sha256, 'outcome', d.outcome,
    'attempt', (select count(*) from public.installation_claim_deliveries x where x.statement_id = s.id));
end;
$$;

-- Reads ----------------------------------------------------------------------------------------------------------

-- One statement with a page of lines (ordered by accrual id). A draft is computed live: its totals are what
-- inst_issue_claim_statement expects back.
create or replace function public.inst_read_claim_statement(p_statement_id bigint, p_actor_user_id bigint,
  p_after_accrual_id bigint default 0, p_limit integer default 200)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare s public.installation_claim_statements%rowtype; rate numeric; lim integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  totals jsonb; lines jsonb; deliveries jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into s from public.installation_claim_statements where id = p_statement_id;
  if not found then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status = 'draft' then
    select x.vat_rate into rate from public.installation_settings x where x.id;
    select jsonb_build_object('lineCount', count(*), 'netTotal', public.inst_money(coalesce(sum(p.amount), 0)),
        'vatTotal', public.inst_money(coalesce(sum(public.inst_claim_vat(p.amount, rate)), 0)),
        'grossTotal', public.inst_money(coalesce(sum(p.amount + public.inst_claim_vat(p.amount, rate)), 0)), 'vatRate', rate)
      into totals from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) p;
    select coalesce(jsonb_agg(jsonb_build_object('kind', 'charge', 'accrualId', p.id, 'serviceOrderId', p.service_order_id,
        'orderReference', coalesce(nullif(btrim(so.external_order_id::text), ''), ''), 'workType', p.work_type,
        'executionDate', p.execution_date, 'quantity', p.quantity, 'basis', p.basis, 'unitAmount', public.inst_money(p.unit_amount),
        'netAmount', public.inst_money(p.amount), 'vatAmount', public.inst_money(public.inst_claim_vat(p.amount, rate)),
        'grossAmount', public.inst_money(p.amount + public.inst_claim_vat(p.amount, rate))) order by p.id), '[]'::jsonb)
      into lines
      from (select * from public.inst_pending_claim_charges(s.customer_account_id, s.period_end) x
            where x.id > coalesce(p_after_accrual_id, 0) order by x.id limit lim) p
      join public.service_orders so on so.id = p.service_order_id;
  else
    totals := jsonb_build_object('lineCount', s.line_count, 'netTotal', public.inst_money(s.net_total),
      'vatTotal', public.inst_money(s.vat_total), 'grossTotal', public.inst_money(s.gross_total), 'vatRate', s.vat_rate);
    select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'lineId', l.id, 'accrualId', l.accrual_id,
        'correctsLineId', l.corrects_line_id, 'serviceOrderId', l.service_order_id, 'orderReference', l.order_reference,
        'workType', l.work_type, 'executionDate', l.execution_date, 'quantity', l.quantity, 'basis', l.basis,
        'unitAmount', public.inst_money(l.unit_amount), 'netAmount', public.inst_money(l.net_amount),
        'vatAmount', public.inst_money(l.vat_amount), 'grossAmount', public.inst_money(l.gross_amount)) order by l.accrual_id, l.id), '[]'::jsonb)
      into lines
      from (select * from public.installation_claim_lines x where x.statement_id = s.id and x.accrual_id > coalesce(p_after_accrual_id, 0)
            order by x.accrual_id, x.id limit lim) l;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('deliveryId', d.id, 'channel', d.channel, 'recipient', d.recipient, 'outcome', d.outcome,
      'note', d.note, 'createdAt', d.created_at) order by d.id), '[]'::jsonb)
    into deliveries from public.installation_claim_deliveries d where d.statement_id = s.id;
  return jsonb_build_object('statementId', s.id, 'customerAccountId', s.customer_account_id, 'kind', s.kind,
    'correctsStatementId', s.corrects_statement_id, 'periodStart', s.period_start, 'periodEnd', s.period_end, 'status', s.status,
    'number', s.number, 'issuedAt', s.issued_at, 'contentSha256', s.content_sha256, 'invoiceNumber', s.invoice_number,
    'version', s.version, 'totals', totals, 'lines', lines, 'deliveries', deliveries,
    'pendingCorrection', case when s.status = 'issued' and s.kind = 'regular' then
      (select jsonb_build_object('lineCount', count(*), 'grossTotal', public.inst_money(coalesce(sum(r.gross_amount), 0)))
       from public.inst_pending_claim_reversals(s.id) r) end);
end;
$$;

-- Per account: cycle, the open draft, unbilled approved claims, and issued statements that need a correction.
create or replace function public.inst_read_claim_overview(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return coalesce((select jsonb_agg(x.v order by x.id) from (
    select acct.id, jsonb_build_object('customerAccountId', acct.id, 'cycle', public.inst_claim_cycle(acct.id),
      'openDraft', (select jsonb_build_object('statementId', s.id, 'periodStart', s.period_start, 'periodEnd', s.period_end, 'version', s.version)
                    from public.installation_claim_statements s where s.customer_account_id = acct.id and s.kind = 'regular' and s.status = 'draft'),
      'unbilled', (select jsonb_build_object('count', count(*), 'netTotal', public.inst_money(coalesce(sum(p.amount), 0)),
                     'oldestExecutionDate', min(p.execution_date))
                   from public.inst_pending_claim_charges(acct.id, date '9999-12-31') p),
      'corrections', (select coalesce(jsonb_agg(jsonb_build_object('statementId', s.id, 'number', s.number, 'lineCount', r.c,
                        'grossTotal', public.inst_money(r.g)) order by s.id), '[]'::jsonb)
                      from public.installation_claim_statements s
                      cross join lateral (select count(*) c, coalesce(sum(z.gross_amount), 0) g from public.inst_pending_claim_reversals(s.id) z) r
                      where s.customer_account_id = acct.id and s.kind = 'regular' and s.status = 'issued' and r.c > 0)) v
    from (select distinct a.customer_account_id id from public.installation_accruals a
          where a.side = 'claim' and a.customer_account_id is not null
          union select s.customer_account_id from public.installation_claim_statements s) acct) x), '[]'::jsonb);
end;
$$;

-- Privileges --------------------------------------------------------------------------------------------------------

alter table public.installation_claim_accounts enable row level security;
alter table public.installation_claim_counters enable row level security;
alter table public.installation_claim_statements enable row level security;
alter table public.installation_claim_lines enable row level security;
alter table public.installation_claim_deliveries enable row level security;

revoke all on public.installation_claim_accounts, public.installation_claim_counters, public.installation_claim_statements,
  public.installation_claim_lines, public.installation_claim_deliveries from public, anon, authenticated, service_role;
grant select, insert, update on public.installation_claim_accounts, public.installation_claim_counters,
  public.installation_claim_statements to service_role;
grant select, insert on public.installation_claim_lines, public.installation_claim_deliveries to service_role;
revoke all on sequence public.installation_claim_statements_id_seq, public.installation_claim_lines_id_seq,
  public.installation_claim_deliveries_id_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.installation_claim_statements_id_seq, public.installation_claim_lines_id_seq,
  public.installation_claim_deliveries_id_seq to service_role;

do $grants$
declare f text;
  internal text[] := array['public.guard_installation_claim_statement()', 'public.guard_installation_claim_line()',
    'public.check_installation_claim_line_issued()', 'public.guard_installation_claim_delivery()', 'public.guard_installation_claim_account()'];
  callable text[] := array['public.inst_current_approval_event(bigint)', 'public.inst_riyadh_today()', 'public.inst_claim_period(text, date)', 'public.inst_claim_cycle(bigint)',
    'public.inst_pending_claim_charges(bigint, date)', 'public.inst_pending_claim_reversals(bigint)', 'public.inst_claim_vat(numeric, numeric)',
    'public.inst_next_claim_number(text)', 'public.inst_claim_content_sha256(bigint, text)', 'public.inst_money(numeric)',
    'public.inst_lock_claim_account(bigint)', 'public.inst_prepare_claim_drafts()', 'public.inst_set_claim_cycle(bigint, text, bigint)',
    'public.inst_issue_claim_statement(bigint, integer, integer, text, uuid, text, bigint, text)',
    'public.inst_issue_claim_correction(bigint, integer, text, uuid, text, bigint, text)',
    'public.inst_record_claim_invoice(bigint, integer, text, bigint)',
    'public.inst_record_claim_delivery(bigint, text, text, text, text, bigint)',
    'public.inst_read_claim_statement(bigint, bigint, bigint, integer)', 'public.inst_read_claim_overview(bigint)'];
begin
  foreach f in array internal || callable loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array callable loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$grants$;
