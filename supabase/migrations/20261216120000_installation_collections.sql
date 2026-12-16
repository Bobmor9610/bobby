-- 20261216120000_installation_collections.sql
-- Installation accounting, phase 4: proof of collection (owner approval 2026-12-16).
-- Incoming bank transfers are imported from bank statement files (the Worker parses the CSV; this migration stores and
-- checks), attached to an entity, and allocated to the claim lines (orders) of issued claim statements.
--
-- Owner decisions applied here:
--   * CSV import with saved column profiles per bank (the company banks with Al Rajhi); Excel later.
--   * Allocation per order (claim charge line); a statement-level payment pays the oldest executed orders first, or
--     the lines the accountant names.
--   * Automatic matching is off by default (installation_settings.auto_match_enabled); suggestions are always shown.
--   * An entity's short payment is recorded as a dispute with a reason (the line stays due); a write-off is a separate
--     accountant act with a reason, never automatic.
--   * When a correction statement credits a charge that was already paid, the money on it is released to the entity's
--     credit (an insert-only release row) in the same transaction.
--
-- Model:
--   * Imported lines become finance_bank_transactions rows (purpose 'unknown': that table is insert-only and its purpose
--     cannot be set later). The same transfer is one row: the duplicate key and advisory lock are those of
--     fin_record_bank_transaction, so a re-imported file or an overlapping statement adds nothing. A line without a
--     bank reference gets a stable synthetic one (AUTO + hash of date, direction, amount, description and balance).
--   * An 'unknown' incoming transfer is attached to a company account by an insert-only assignment; a 'customer_receipt'
--     transfer already carries its account.
--   * fin_source_available (shared with additional works) also subtracts live installation allocations, so one
--     transfer is never used twice across both domains. Every command that allocates locks the transfer row first.
--   * A line's due = gross - live allocations - write-offs; a reversed charge is due 0.
--
-- Errors (P0001 invalid input, PT409 state/concurrency): INST_PAYLOAD_INVALID, INST_ACCOUNT_INVALID,
--   INST_IMPORT_INVALID, INST_SOURCE_NOT_FOUND, INST_SOURCE_ACCOUNT_REQUIRED, INST_ACCOUNT_MISMATCH,
--   INST_SOURCE_IN_USE, INST_STATEMENT_NOT_FOUND, INST_STATEMENT_NOT_ISSUED, INST_LINE_NOT_FOUND,
--   INST_ALLOCATION_EXCEEDS_SOURCE, INST_ALLOCATION_EXCEEDS_DUE, INST_NOTHING_DUE, INST_REASON_REQUIRED,
--   INST_FIELDS_IMMUTABLE.

set lock_timeout = '5s';

alter table public.installation_settings add column auto_match_enabled boolean not null default false;

create table public.finance_bank_import_profiles (
  id bigint generated always as identity primary key,
  name text not null unique check (length(btrim(name)) between 2 and 80),
  bank text not null check (bank in ('alrajhi', 'other')),
  mapping jsonb not null check (jsonb_typeof(mapping) = 'object'),
  version integer not null default 1 check (version >= 1),
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);

create table public.finance_bank_imports (
  id bigint generated always as identity primary key,
  file_sha256 text not null unique check (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null check (length(btrim(file_name)) between 1 and 200),
  profile_id bigint references public.finance_bank_import_profiles(id) on delete restrict,
  period_from date not null,
  period_to date not null check (period_to >= period_from),
  opening_balance numeric(14,2),
  closing_balance numeric(14,2),
  line_count integer not null check (line_count between 1 and 5000),
  new_count integer not null check (new_count >= 0),
  existing_count integer not null check (existing_count >= 0),
  balance_check text not null check (balance_check in ('ok', 'mismatch', 'unavailable')),
  balance_difference numeric(14,2),
  imported_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint finance_bank_imports_counts check (new_count + existing_count = line_count),
  constraint finance_bank_imports_balance check (
    (balance_check = 'unavailable') = (opening_balance is null or closing_balance is null)
    and (balance_check = 'unavailable' or balance_difference is not null))
);
create index finance_bank_imports_period_idx on public.finance_bank_imports (period_to desc, id desc);

create table public.finance_bank_import_lines (
  id bigint generated always as identity primary key,
  import_id bigint not null references public.finance_bank_imports(id) on delete restrict,
  line_no integer not null check (line_no >= 1),
  bank_transaction_id bigint not null references public.finance_bank_transactions(id) on delete restrict,
  outcome text not null check (outcome in ('new', 'existing')),
  description text not null default '' check (length(description) <= 500),
  balance numeric(14,2),
  unique (import_id, line_no)
);
create index finance_bank_import_lines_txn_idx on public.finance_bank_import_lines (bank_transaction_id);

create table public.installation_bank_assignments (
  id bigint generated always as identity primary key,
  bank_transaction_id bigint not null references public.finance_bank_transactions(id) on delete restrict,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  assigned_by_user_id bigint references public.users(id) on delete restrict,
  automatic boolean not null default false,
  created_at timestamptz not null default now(),
  constraint installation_bank_assignments_actor check (automatic or assigned_by_user_id is not null)
);
create index installation_bank_assignments_txn_idx on public.installation_bank_assignments (bank_transaction_id, id desc);

create table public.installation_collection_allocations (
  id bigint generated always as identity primary key,
  group_id uuid not null,
  kind text not null check (kind in ('allocate', 'release')),
  bank_transaction_id bigint not null references public.finance_bank_transactions(id) on delete restrict,
  claim_line_id bigint not null references public.installation_claim_lines(id) on delete restrict,
  releases_allocation_id bigint unique references public.installation_collection_allocations(id) on delete restrict,
  amount numeric(12,2) not null,
  reason text not null default '' check (length(reason) <= 200),
  allocated_by_user_id bigint references public.users(id) on delete restrict,
  automatic boolean not null default false,
  created_at timestamptz not null default now(),
  constraint installation_collection_allocations_kind check (
    (kind = 'allocate' and amount > 0 and releases_allocation_id is null)
    or (kind = 'release' and amount < 0 and releases_allocation_id is not null)),
  constraint installation_collection_allocations_actor check (automatic or allocated_by_user_id is not null)
);
create index installation_collection_allocations_line_idx on public.installation_collection_allocations (claim_line_id);
create index installation_collection_allocations_txn_idx on public.installation_collection_allocations (bank_transaction_id);

create table public.installation_claim_line_adjustments (
  id bigint generated always as identity primary key,
  claim_line_id bigint not null references public.installation_claim_lines(id) on delete restrict,
  kind text not null check (kind in ('dispute', 'dispute_cleared', 'write_off')),
  amount numeric(12,2) not null check (amount >= 0),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint installation_claim_line_adjustments_amount check ((kind = 'dispute_cleared') = (amount = 0))
);
create index installation_claim_line_adjustments_line_idx on public.installation_claim_line_adjustments (claim_line_id, id);

-- Guards --------------------------------------------------------------------------------------------------------

-- An allocation targets a live charge of an issued regular statement of the transfer's account; a release cancels
-- exactly one allocation, whole.
create or replace function public.guard_installation_collection_allocation()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare l public.installation_claim_lines%rowtype; o public.installation_collection_allocations%rowtype;
begin
  select * into l from public.installation_claim_lines where id = new.claim_line_id;
  if l.kind is distinct from 'charge' then raise exception 'INST_LINE_NOT_FOUND' using errcode = 'P0001'; end if;
  if new.kind = 'allocate' then
    if exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id) then
      raise exception 'INST_NOTHING_DUE' using errcode = 'PT409'; end if;
    if public.inst_bank_account_of(new.bank_transaction_id) is distinct from l.customer_account_id then
      raise exception 'INST_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
  else
    select * into o from public.installation_collection_allocations where id = new.releases_allocation_id;
    if o.kind is distinct from 'allocate' or o.claim_line_id <> new.claim_line_id or o.bank_transaction_id <> new.bank_transaction_id
       or o.amount <> -new.amount then
      raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end if;
  return new;
end;
$$;

create or replace function public.guard_finance_bank_import_profile()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'finance_bank_import_profiles rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.name) is distinct from (old.id, old.name) then raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'finance_bank_import_profiles version must advance by one' using errcode = 'P0001'; end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger installation_collection_allocations_guard before insert on public.installation_collection_allocations
  for each row execute function public.guard_installation_collection_allocation();
create trigger finance_bank_import_profiles_guard before update or delete on public.finance_bank_import_profiles
  for each row execute function public.guard_finance_bank_import_profile();
create trigger finance_bank_imports_append_only before update or delete on public.finance_bank_imports
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_bank_import_lines_append_only before update or delete on public.finance_bank_import_lines
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_bank_assignments_append_only before update or delete on public.installation_bank_assignments
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_collection_allocations_append_only before update or delete on public.installation_collection_allocations
  for each row execute function public.guard_aw_finance_append_only();
create trigger installation_claim_line_adjustments_append_only before update or delete on public.installation_claim_line_adjustments
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_bank_imports_no_truncate before truncate on public.finance_bank_imports
  for each statement execute function public.guard_aw_finance_append_only();
create trigger finance_bank_import_lines_no_truncate before truncate on public.finance_bank_import_lines
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_bank_assignments_no_truncate before truncate on public.installation_bank_assignments
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_collection_allocations_no_truncate before truncate on public.installation_collection_allocations
  for each statement execute function public.guard_aw_finance_append_only();
create trigger installation_claim_line_adjustments_no_truncate before truncate on public.installation_claim_line_adjustments
  for each statement execute function public.guard_aw_finance_append_only();

-- Helpers -------------------------------------------------------------------------------------------------------

-- The company account an incoming transfer belongs to, for installation use: its own account (customer_receipt) or
-- the latest assignment ('unknown'). Null for anything else.
create or replace function public.inst_bank_account_of(p_bank_transaction_id bigint)
returns bigint language sql stable security invoker set search_path = '' as $$
  select coalesce(t.customer_account_id,
    (select a.customer_account_id from public.installation_bank_assignments a where a.bank_transaction_id = t.id order by a.id desc limit 1))
  from public.finance_bank_transactions t
  where t.id = p_bank_transaction_id and t.direction = 'in' and t.purpose in ('customer_receipt', 'unknown');
$$;

create or replace function public.inst_live_allocated(p_claim_line_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(a.amount), 0) from public.installation_collection_allocations a where a.claim_line_id = p_claim_line_id;
$$;

-- Collection state of one charge line.
create or replace function public.inst_line_collection(p_claim_line_id bigint)
returns table (gross numeric, allocated numeric, written_off numeric, due numeric, disputed numeric, status text)
language sql stable security invoker set search_path = '' as $$
  select l.gross_amount, al.v, wo.v,
    case when rv then 0 else greatest(l.gross_amount - al.v - wo.v, 0) end,
    coalesce(dp.amount, 0),
    case when rv then 'reversed'
         when al.v >= l.gross_amount then 'collected'
         when al.v + wo.v >= l.gross_amount and wo.v > 0 then 'written_off'
         when al.v > 0 then 'partial'
         else 'unpaid' end
  from public.installation_claim_lines l
  cross join lateral (select public.inst_live_allocated(l.id) v) al
  cross join lateral (select coalesce(sum(x.amount), 0) v from public.installation_claim_line_adjustments x
                      where x.claim_line_id = l.id and x.kind = 'write_off') wo
  cross join lateral (select exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id) rv) r
  left join lateral (select case when x.kind = 'dispute' then x.amount end amount from public.installation_claim_line_adjustments x
                     where x.claim_line_id = l.id and x.kind in ('dispute', 'dispute_cleared') order by x.id desc limit 1) dp on true
  where l.id = p_claim_line_id and l.kind = 'charge';
$$;

-- For phase 5 (contractor payout): the collection state of an order's live claim charge, or 'not_billed'.
create or replace function public.inst_order_collection_status(p_service_order_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce((select c.status from public.installation_claim_lines l
                   cross join lateral public.inst_line_collection(l.id) c
                   where l.service_order_id = p_service_order_id and l.kind = 'charge'
                     and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id)
                   order by l.id desc limit 1), 'not_billed');
$$;

-- Shared with additional works (20261209093000): same signature and results, plus live installation allocations.
create or replace function public.fin_source_available(p_kind text, p_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select case p_kind
    when 'bank_transaction' then (
      select t.amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'bank_transaction' and a.source_id = t.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'bank_transaction' and f.source_id = t.id), 0)
        - coalesce((select sum(c.amount) from public.finance_customer_receipts c where c.bank_transaction_id = t.id), 0)
        - coalesce((select sum(m.amount) from public.contractor_remittances m where m.bank_transaction_id = t.id), 0)
        - coalesce((select sum(i.amount) from public.installation_collection_allocations i where i.bank_transaction_id = t.id), 0)
      from public.finance_bank_transactions t where t.id = p_id and t.direction = 'in')
    when 'credit_note' then (
      select i.gross_amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'credit_note' and a.source_id = i.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'credit_note' and f.source_id = i.id), 0)
      from public.aw_external_invoices i where i.id = p_id and i.kind = 'credit_note' and i.correction_id is not null)
  end;
$$;

-- Normalised bank reference, as fin_record_bank_transaction stores it.
create or replace function public.inst_bank_reference(p_reference text)
returns text language sql immutable security invoker set search_path = '' as $$
  select upper(regexp_replace(coalesce(p_reference, ''), '[^[:alnum:]]', '', 'g'));
$$;

-- Allocate up to p_amount of a transfer over the given lines in order (each up to its due). Caller holds the transfer
-- row lock and has checked p_amount against the transfer's available amount. Returns the per-line allocations.
create or replace function public.inst_allocate_lines(p_bank_transaction_id bigint, p_line_ids bigint[], p_amount numeric,
  p_actor_user_id bigint, p_automatic boolean)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare lid bigint; due numeric; take numeric; remaining numeric := p_amount; grp uuid := gen_random_uuid(); out jsonb := '[]'::jsonb;
begin
  foreach lid in array p_line_ids loop
    exit when remaining <= 0;
    select c.due into due from public.inst_line_collection(lid) c;
    if coalesce(due, 0) <= 0 then continue; end if;
    take := least(due, remaining);
    insert into public.installation_collection_allocations (group_id, kind, bank_transaction_id, claim_line_id, amount, allocated_by_user_id, automatic)
      values (grp, 'allocate', p_bank_transaction_id, lid, take, p_actor_user_id, p_automatic);
    out := out || jsonb_build_object('claimLineId', lid, 'amount', public.inst_money(take));
    remaining := remaining - take;
  end loop;
  if remaining > 0 then raise exception 'INST_ALLOCATION_EXCEEDS_DUE' using errcode = 'PT409'; end if;
  return out;
end;
$$;

-- Live charge lines of a statement in payment order: oldest execution first.
create or replace function public.inst_statement_lines_in_order(p_statement_id bigint)
returns bigint[] language sql stable security invoker set search_path = '' as $$
  select coalesce(array_agg(l.id order by l.execution_date, l.service_order_id, l.id), '{}')
  from public.installation_claim_lines l
  where l.statement_id = p_statement_id and l.kind = 'charge'
    and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id);
$$;

create or replace function public.inst_statement_due(p_statement_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(c.due), 0) from unnest(public.inst_statement_lines_in_order(p_statement_id)) lid
  cross join lateral public.inst_line_collection(lid) c;
$$;

-- Accountant commands --------------------------------------------------------------------------------------------

create or replace function public.inst_save_bank_profile(p_name text, p_bank text, p_mapping jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare p public.finance_bank_import_profiles%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if length(btrim(coalesce(p_name, ''))) not between 2 and 80 or p_bank is null or p_bank not in ('alrajhi', 'other')
     or p_mapping is null or jsonb_typeof(p_mapping) <> 'object' or length(p_mapping::text) > 8000 then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  insert into public.finance_bank_import_profiles as x (name, bank, mapping, updated_by_user_id)
    values (btrim(p_name), p_bank, p_mapping, p_actor_user_id)
    on conflict (name) do update set bank = excluded.bank, mapping = excluded.mapping, updated_by_user_id = excluded.updated_by_user_id,
      version = x.version + 1
    where (x.bank, x.mapping) is distinct from (excluded.bank, excluded.mapping)
    returning * into p;
  if not found then select * into p from public.finance_bank_import_profiles where name = btrim(p_name); end if;
  return jsonb_build_object('profileId', p.id, 'name', p.name, 'version', p.version);
end;
$$;

-- p_import: {fileSha256, fileName, profileId?, openingBalance?, closingBalance?, lines: [{lineNo, direction in|out,
-- valueDate YYYY-MM-DD, amount "0.00", reference, counterparty, description, balance?}]} (1-5000 lines, parsed by the
-- Worker). Each line is one bank transaction: new, or already recorded (by any import, by hand, or earlier in the same
-- file). The same file again replays the first import. Opening + in - out = closing is checked when both are given.
-- Two passes: validate and resolve every line under its duplicate lock, then write the header and the lines.
create or replace function public.inst_import_bank_statement(p_import jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; imp public.finance_bank_imports%rowtype; ln jsonb; amt numeric; vd date; dir text; ref text; descr text; bal numeric;
  txn bigint; new_n integer := 0; old_n integer := 0; total_in numeric := 0; total_out numeric := 0; key_ text;
  opening numeric; closing numeric; pfrom date; pto date; today date := public.inst_riyadh_today(); n integer; seen integer[] := '{}';
  keys text[] := '{}'; resolved jsonb := '[]'::jsonb; r jsonb; check_ text := 'unavailable'; diff numeric; profile bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_import_bank_statement', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_import is null or jsonb_typeof(p_import) <> 'object' or coalesce(p_import->>'fileSha256', '') !~ '^[0-9a-f]{64}$'
     or length(btrim(coalesce(p_import->>'fileName', ''))) not between 1 and 200
     or jsonb_typeof(p_import->'lines') is distinct from 'array' then
    raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001'; end if;
  n := jsonb_array_length(p_import->'lines');
  if n not between 1 and 5000 then raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fin_bank_import:' || (p_import->>'fileSha256'), 0));
  select * into imp from public.finance_bank_imports where file_sha256 = p_import->>'fileSha256';
  if found then
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_import_bank_statement', p_fingerprint,
      jsonb_build_object('importId', imp.id, 'lineCount', imp.line_count, 'newCount', imp.new_count, 'existingCount', imp.existing_count,
        'balanceCheck', imp.balance_check, 'alreadyImported', true));
  end if;
  begin
    opening := (p_import->>'openingBalance')::numeric(14,2);
    closing := (p_import->>'closingBalance')::numeric(14,2);
    profile := (p_import->>'profileId')::bigint;
  exception when others then raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001';
  end;
  if profile is not null and not exists (select 1 from public.finance_bank_import_profiles p where p.id = profile) then
    raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001'; end if;

  -- Pass 1: validate, normalise, lock each duplicate key and resolve it.
  for ln in select value from jsonb_array_elements(p_import->'lines') loop
    begin
      dir := ln->>'direction';
      vd := (ln->>'valueDate')::date;
      amt := public.aw_parse_money(ln->>'amount', 1000000000);
      bal := (ln->>'balance')::numeric(14,2);
    exception when others then raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001', detail = 'line ' || coalesce(ln->>'lineNo', '?');
    end;
    if dir is null or dir not in ('in', 'out') or vd is null or vd > today or amt <= 0 or coalesce(ln->>'lineNo', '') !~ '^[0-9]{1,5}$'
       or (ln->>'lineNo')::integer = any(seen) or (ln->>'lineNo')::integer < 1 then
      raise exception 'INST_IMPORT_INVALID' using errcode = 'P0001', detail = 'line ' || coalesce(ln->>'lineNo', '?'); end if;
    seen := seen || (ln->>'lineNo')::integer;
    descr := left(btrim(coalesce(ln->>'description', '')), 500);
    ref := public.inst_bank_reference(ln->>'reference');
    if length(ref) < 2 then
      ref := 'AUTO' || upper(left(encode(sha256(convert_to(concat_ws('|', vd, dir, amt, descr, bal), 'UTF8')), 'hex'), 24));
    end if;
    ref := left(ref, 120);
    key_ := dir || ':' || vd::text || ':' || amt::text || ':' || ref;
    perform pg_advisory_xact_lock(hashtextextended('fin_bank_txn:' || key_, 0));
    select t.id into txn from public.finance_bank_transactions t
      where t.direction = dir and t.value_date = vd and t.amount = amt and t.bank_reference = ref;
    resolved := resolved || jsonb_build_object('lineNo', (ln->>'lineNo')::integer, 'direction', dir, 'valueDate', vd, 'amount', amt,
      'reference', ref, 'counterparty', left(btrim(coalesce(ln->>'counterparty', '')), 300), 'description', descr, 'balance', bal,
      'txn', txn, 'new', txn is null and not (key_ = any(keys)), 'key', key_);
    if txn is null and not (key_ = any(keys)) then new_n := new_n + 1; else old_n := old_n + 1; end if;
    keys := keys || key_;
    if dir = 'in' then total_in := total_in + amt; else total_out := total_out + amt; end if;
    pfrom := least(coalesce(pfrom, vd), vd); pto := greatest(coalesce(pto, vd), vd);
  end loop;
  if opening is not null and closing is not null then
    diff := opening + total_in - total_out - closing;
    check_ := case when diff = 0 then 'ok' else 'mismatch' end;
  end if;

  -- Pass 2: header, then one transaction per new key and one import line per file line.
  insert into public.finance_bank_imports (file_sha256, file_name, profile_id, period_from, period_to, opening_balance, closing_balance,
    line_count, new_count, existing_count, balance_check, balance_difference, imported_by_user_id)
  values (p_import->>'fileSha256', btrim(p_import->>'fileName'), profile, pfrom, pto, opening, closing, n, new_n, old_n, check_, diff,
    p_actor_user_id)
  returning * into imp;
  for r in select value from jsonb_array_elements(resolved) loop
    if (r->>'new')::boolean then
      insert into public.finance_bank_transactions (direction, value_date, amount, bank_reference, counterparty, purpose, recorded_by_user_id)
        values (r->>'direction', (r->>'valueDate')::date, (r->>'amount')::numeric, r->>'reference', r->>'counterparty', 'unknown', p_actor_user_id)
        returning id into txn;
      perform public.fin_append_event('bank_transaction', txn, null, 'imported', p_actor_user_id, 'accountant',
        jsonb_build_object('direction', r->>'direction', 'amount', public.inst_money((r->>'amount')::numeric), 'valueDate', r->>'valueDate',
          'importId', imp.id), p_worker_request_id);
    else
      txn := coalesce((r->>'txn')::bigint, (select t.id from public.finance_bank_transactions t
        where t.direction = r->>'direction' and t.value_date = (r->>'valueDate')::date and t.amount = (r->>'amount')::numeric
          and t.bank_reference = r->>'reference'));
    end if;
    insert into public.finance_bank_import_lines (import_id, line_no, bank_transaction_id, outcome, description, balance)
      values (imp.id, (r->>'lineNo')::integer, txn, case when (r->>'new')::boolean then 'new' else 'existing' end, r->>'description',
        (r->>'balance')::numeric);
  end loop;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_import_bank_statement', p_fingerprint,
    jsonb_build_object('importId', imp.id, 'lineCount', imp.line_count, 'newCount', imp.new_count, 'existingCount', imp.existing_count,
      'periodFrom', imp.period_from, 'periodTo', imp.period_to, 'balanceCheck', imp.balance_check,
      'balanceDifference', case when imp.balance_difference is null then null else public.inst_money(imp.balance_difference) end,
      'alreadyImported', false));
end;
$$;

-- Attach an incoming transfer to a company account (installation use). It can move to another account only while none
-- of it is allocated.
create or replace function public.inst_assign_bank_transaction(p_bank_transaction_id bigint, p_customer_account_id bigint,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare t public.finance_bank_transactions%rowtype; cur bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose <> 'unknown' then raise exception 'INST_SOURCE_NOT_FOUND' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.customer_accounts a where a.id = p_customer_account_id and a.kind = 'company' and a.status = 'active') then
    raise exception 'INST_ACCOUNT_INVALID' using errcode = 'P0001'; end if;
  cur := public.inst_bank_account_of(t.id);
  if cur is distinct from p_customer_account_id then
    if exists (select 1 from public.installation_collection_allocations a where a.bank_transaction_id = t.id
               group by a.bank_transaction_id having sum(a.amount) <> 0) then
      raise exception 'INST_SOURCE_IN_USE' using errcode = 'PT409'; end if;
    insert into public.installation_bank_assignments (bank_transaction_id, customer_account_id, assigned_by_user_id)
      values (t.id, p_customer_account_id, p_actor_user_id);
  end if;
  return jsonb_build_object('bankTransactionId', t.id, 'customerAccountId', p_customer_account_id,
    'available', public.inst_money(public.fin_source_available('bank_transaction', t.id)));
end;
$$;

-- Allocate a transfer to an issued statement: to the named lines in the given order, or to all its open lines oldest
-- execution first. An unassigned 'unknown' transfer is attached to the statement's account in the same act.
create or replace function public.inst_allocate_collection(p_bank_transaction_id bigint, p_statement_id bigint, p_line_ids jsonb,
  p_amount text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; t public.finance_bank_transactions%rowtype; s public.installation_claim_statements%rowtype; amt numeric;
  acct bigint; ids bigint[]; result jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_allocate_collection', p_fingerprint);
  if replay is not null then return replay; end if;
  amt := public.aw_parse_money(p_amount, 1000000000);
  if amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Lock order: transfer, then statement.
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose not in ('customer_receipt', 'unknown') then
    raise exception 'INST_SOURCE_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into s from public.installation_claim_statements where id = p_statement_id for update;
  if not found or s.kind <> 'regular' then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status <> 'issued' then raise exception 'INST_STATEMENT_NOT_ISSUED' using errcode = 'PT409'; end if;
  acct := public.inst_bank_account_of(t.id);
  if acct is null and t.purpose = 'unknown' then
    insert into public.installation_bank_assignments (bank_transaction_id, customer_account_id, assigned_by_user_id)
      values (t.id, s.customer_account_id, p_actor_user_id);
    acct := s.customer_account_id;
  end if;
  if acct is null then raise exception 'INST_SOURCE_ACCOUNT_REQUIRED' using errcode = 'PT409'; end if;
  if acct <> s.customer_account_id then raise exception 'INST_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
  if amt > coalesce(public.fin_source_available('bank_transaction', t.id), 0) then
    raise exception 'INST_ALLOCATION_EXCEEDS_SOURCE' using errcode = 'PT409'; end if;
  if p_line_ids is null or jsonb_typeof(p_line_ids) = 'null' then
    ids := public.inst_statement_lines_in_order(s.id);
  else
    if jsonb_typeof(p_line_ids) <> 'array' or jsonb_array_length(p_line_ids) not between 1 and 500 then
      raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    begin
      ids := array(select (x.value #>> '{}')::bigint from jsonb_array_elements(p_line_ids) with ordinality x order by x.ordinality);
    exception when others then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001';
    end;
    if (select count(distinct v) from unnest(ids) v) <> cardinality(ids)
       or exists (select 1 from unnest(ids) v where not (v = any(public.inst_statement_lines_in_order(s.id)))) then
      raise exception 'INST_LINE_NOT_FOUND' using errcode = 'P0001'; end if;
  end if;
  if (select coalesce(sum(c.due), 0) from unnest(ids) v cross join lateral public.inst_line_collection(v) c) = 0 then
    raise exception 'INST_NOTHING_DUE' using errcode = 'PT409'; end if;
  result := public.inst_allocate_lines(t.id, ids, amt, p_actor_user_id, false);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_allocate_collection', p_fingerprint,
    jsonb_build_object('bankTransactionId', t.id, 'statementId', s.id, 'allocations', result,
      'available', public.inst_money(public.fin_source_available('bank_transaction', t.id)),
      'statementDue', public.inst_money(public.inst_statement_due(s.id))));
end;
$$;

-- Dispute (the entity paid less and gave a reason: the line stays due), clear a dispute, or write off (reduces due).
create or replace function public.inst_record_line_adjustment(p_claim_line_id bigint, p_kind text, p_amount text, p_reason text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare l public.installation_claim_lines%rowtype; c record; amt numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_kind is null or p_kind not in ('dispute', 'dispute_cleared', 'write_off') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INST_REASON_REQUIRED' using errcode = 'P0001'; end if;
  select * into l from public.installation_claim_lines where id = p_claim_line_id and kind = 'charge';
  if not found then raise exception 'INST_LINE_NOT_FOUND' using errcode = 'P0001'; end if;
  -- Serialise with allocations on the same statement.
  perform 1 from public.installation_claim_statements where id = l.statement_id for update;
  select * into c from public.inst_line_collection(l.id);
  if p_kind = 'dispute_cleared' then
    if c.disputed = 0 then raise exception 'INST_NOTHING_DUE' using errcode = 'PT409'; end if;
    amt := 0;
  else
    amt := public.aw_parse_money(p_amount, 1000000000);
    if amt <= 0 or c.due = 0 then raise exception 'INST_NOTHING_DUE' using errcode = 'PT409'; end if;
    if amt > c.due then raise exception 'INST_ALLOCATION_EXCEEDS_DUE' using errcode = 'PT409'; end if;
  end if;
  insert into public.installation_claim_line_adjustments (claim_line_id, kind, amount, reason, recorded_by_user_id)
    values (l.id, p_kind, amt, btrim(p_reason), p_actor_user_id);
  select * into c from public.inst_line_collection(l.id);
  return jsonb_build_object('claimLineId', l.id, 'status', c.status, 'due', public.inst_money(c.due), 'disputed', public.inst_money(c.disputed));
end;
$$;

-- Suggestions for one incoming transfer: issued statements with something due, scored by a statement or invoice number
-- found in the transfer's text and by an exact match of the amount. Several exact-amount candidates without a number
-- are reported as ambiguous instead of picking one.
create or replace function public.inst_collection_candidates(p_bank_transaction_id bigint)
returns table (statement_id bigint, customer_account_id bigint, number text, due numeric, number_hit boolean, amount_hit boolean)
language sql stable security invoker set search_path = '' as $$
  with t as (
    select x.id, x.amount, public.fin_source_available('bank_transaction', x.id) avail, public.inst_bank_account_of(x.id) acct,
      upper(regexp_replace(concat_ws(' ', x.bank_reference, x.counterparty,
        (select string_agg(l.description, ' ') from public.finance_bank_import_lines l where l.bank_transaction_id = x.id)),
        '[^[:alnum:]]', '', 'g')) txt
    from public.finance_bank_transactions x
    where x.id = p_bank_transaction_id and x.direction = 'in' and x.purpose in ('customer_receipt', 'unknown')
  )
  select s.id, s.customer_account_id, s.number, d.due,
    position(upper(regexp_replace(s.number, '[^[:alnum:]]', '', 'g')) in t.txt) > 0
      or (s.invoice_number is not null and length(public.inst_bank_reference(s.invoice_number)) >= 4
          and position(public.inst_bank_reference(s.invoice_number) in t.txt) > 0),
    d.due = t.avail
  from t join public.installation_claim_statements s
    on s.kind = 'regular' and s.status = 'issued' and (t.acct is null or s.customer_account_id = t.acct)
  cross join lateral (select public.inst_statement_due(s.id) due) d
  where d.due > 0 and t.avail > 0;
$$;

create or replace function public.inst_suggest_collection_matches(p_bank_transaction_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare cands jsonb; exact_no_number integer;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select coalesce(jsonb_agg(jsonb_build_object('statementId', c.statement_id, 'customerAccountId', c.customer_account_id, 'number', c.number,
      'due', public.inst_money(c.due), 'numberHit', c.number_hit, 'amountHit', c.amount_hit)
      order by c.number_hit desc, c.amount_hit desc, c.statement_id), '[]'::jsonb)
    into cands from public.inst_collection_candidates(p_bank_transaction_id) c where c.number_hit or c.amount_hit;
  select count(*) into exact_no_number from public.inst_collection_candidates(p_bank_transaction_id) c where c.amount_hit and not c.number_hit;
  return jsonb_build_object('bankTransactionId', p_bank_transaction_id,
    'available', public.inst_money(coalesce(public.fin_source_available('bank_transaction', p_bank_transaction_id), 0)),
    'customerAccountId', public.inst_bank_account_of(p_bank_transaction_id),
    'ambiguous', exact_no_number > 1 and not exists (select 1 from public.inst_collection_candidates(p_bank_transaction_id) c where c.number_hit),
    'candidates', cands);
end;
$$;

-- System (every sweep, only when installation_settings.auto_match_enabled): allocate a transfer in full when exactly one
-- issued statement has its number in the transfer's text and is due exactly the transfer's available amount.
create or replace function public.inst_auto_match_collections(p_limit integer default 200)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare enabled boolean; tid bigint; sid bigint; matched integer := 0; lim integer := least(greatest(coalesce(p_limit, 200), 1), 1000);
  acct bigint; avail numeric;
begin
  select x.auto_match_enabled into enabled from public.installation_settings x where x.id;
  if not enabled then return jsonb_build_object('matched', 0, 'enabled', false); end if;
  for tid in
    select t.id from public.finance_bank_transactions t
    where t.direction = 'in' and t.purpose in ('customer_receipt', 'unknown')
      and exists (select 1 from public.finance_bank_import_lines l where l.bank_transaction_id = t.id)
      and public.fin_source_available('bank_transaction', t.id) > 0
    order by t.id limit lim
  loop
    if (select count(*) from public.inst_collection_candidates(tid) c where c.number_hit and c.amount_hit) <> 1
       or (select count(*) from public.inst_collection_candidates(tid) c where c.number_hit) <> 1 then continue; end if;
    select c.statement_id, c.customer_account_id into sid, acct from public.inst_collection_candidates(tid) c where c.number_hit and c.amount_hit;
    perform 1 from public.finance_bank_transactions where id = tid for update skip locked;
    if not found then continue; end if;
    perform 1 from public.installation_claim_statements where id = sid for update skip locked;
    if not found then continue; end if;
    avail := public.fin_source_available('bank_transaction', tid);
    if avail <> public.inst_statement_due(sid) then continue; end if;
    if public.inst_bank_account_of(tid) is null then
      insert into public.installation_bank_assignments (bank_transaction_id, customer_account_id, automatic) values (tid, acct, true);
    elsif public.inst_bank_account_of(tid) <> acct then continue;
    end if;
    perform public.inst_allocate_lines(tid, public.inst_statement_lines_in_order(sid), avail, null, true);
    matched := matched + 1;
  end loop;
  return jsonb_build_object('matched', matched, 'enabled', true);
end;
$$;

-- Reads ----------------------------------------------------------------------------------------------------------

create or replace function public.inst_read_statement_collection(p_statement_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare s public.installation_claim_statements%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into s from public.installation_claim_statements where id = p_statement_id and kind = 'regular';
  if not found then raise exception 'INST_STATEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  return jsonb_build_object('statementId', s.id, 'number', s.number, 'status', s.status, 'customerAccountId', s.customer_account_id,
    'due', public.inst_money(public.inst_statement_due(s.id)),
    'lines', (select coalesce(jsonb_agg(jsonb_build_object('claimLineId', l.id, 'serviceOrderId', l.service_order_id,
        'orderReference', l.order_reference, 'executionDate', l.execution_date, 'gross', public.inst_money(c.gross),
        'allocated', public.inst_money(c.allocated), 'writtenOff', public.inst_money(c.written_off), 'due', public.inst_money(c.due),
        'disputed', public.inst_money(c.disputed), 'status', c.status) order by l.execution_date, l.service_order_id, l.id), '[]'::jsonb)
      from public.installation_claim_lines l cross join lateral public.inst_line_collection(l.id) c
      where l.statement_id = s.id and l.kind = 'charge'));
end;
$$;

-- Incoming transfers with money left (page by id), with their account and best suggestion flags.
create or replace function public.inst_read_open_receipts(p_actor_user_id bigint, p_after_id bigint default 0, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return coalesce((select jsonb_agg(jsonb_build_object('bankTransactionId', t.id, 'valueDate', t.value_date, 'amount', public.inst_money(t.amount),
      'available', public.inst_money(t.avail), 'reference', t.bank_reference, 'counterparty', t.counterparty, 'purpose', t.purpose,
      'customerAccountId', public.inst_bank_account_of(t.id)) order by t.id)
    from (select x.*, public.fin_source_available('bank_transaction', x.id) avail from public.finance_bank_transactions x
          where x.direction = 'in' and x.purpose in ('customer_receipt', 'unknown') and x.id > coalesce(p_after_id, 0)
            and public.fin_source_available('bank_transaction', x.id) > 0
          order by x.id limit lim) t), '[]'::jsonb);
end;
$$;

create or replace function public.inst_read_bank_imports(p_actor_user_id bigint, p_limit integer default 50)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  return coalesce((select jsonb_agg(jsonb_build_object('importId', i.id, 'fileName', i.file_name, 'periodFrom', i.period_from,
      'periodTo', i.period_to, 'lineCount', i.line_count, 'newCount', i.new_count, 'existingCount', i.existing_count,
      'balanceCheck', i.balance_check,
      'balanceDifference', case when i.balance_difference is null then null else public.inst_money(i.balance_difference) end,
      'createdAt', i.created_at) order by i.period_to desc, i.id desc)
    from (select * from public.finance_bank_imports order by period_to desc, id desc
          limit least(greatest(coalesce(p_limit, 50), 1), 200)) i), '[]'::jsonb);
end;
$$;

-- Redefinition of inst_issue_claim_correction (20261216100000), same signature: it now also releases what was
-- allocated to the credited charges.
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
  -- Phase 4: money already allocated to a credited charge goes back to the transfer (the entity's credit), whole and
  -- insert-only, in the same transaction.
  insert into public.installation_collection_allocations (group_id, kind, bank_transaction_id, claim_line_id, releases_allocation_id, amount,
    reason, allocated_by_user_id)
  select gen_random_uuid(), 'release', a.bank_transaction_id, a.claim_line_id, a.id, -a.amount, 'credited by ' || o.number, p_actor_user_id
  from public.installation_collection_allocations a
  join public.installation_claim_lines rv on rv.corrects_line_id = a.claim_line_id and rv.statement_id = s.id
  where a.kind = 'allocate' and not exists (select 1 from public.installation_collection_allocations x where x.releases_allocation_id = a.id)
  order by a.id;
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


-- Privileges --------------------------------------------------------------------------------------------------------

alter table public.finance_bank_import_profiles enable row level security;
alter table public.finance_bank_imports enable row level security;
alter table public.finance_bank_import_lines enable row level security;
alter table public.installation_bank_assignments enable row level security;
alter table public.installation_collection_allocations enable row level security;
alter table public.installation_claim_line_adjustments enable row level security;

revoke all on public.finance_bank_import_profiles, public.finance_bank_imports, public.finance_bank_import_lines,
  public.installation_bank_assignments, public.installation_collection_allocations, public.installation_claim_line_adjustments
  from public, anon, authenticated, service_role;
grant select, insert, update on public.finance_bank_import_profiles to service_role;
grant select, insert on public.finance_bank_imports, public.finance_bank_import_lines, public.installation_bank_assignments,
  public.installation_collection_allocations, public.installation_claim_line_adjustments to service_role;
revoke all on sequence public.finance_bank_import_profiles_id_seq, public.finance_bank_imports_id_seq, public.finance_bank_import_lines_id_seq,
  public.installation_bank_assignments_id_seq, public.installation_collection_allocations_id_seq,
  public.installation_claim_line_adjustments_id_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.finance_bank_import_profiles_id_seq, public.finance_bank_imports_id_seq,
  public.finance_bank_import_lines_id_seq, public.installation_bank_assignments_id_seq, public.installation_collection_allocations_id_seq,
  public.installation_claim_line_adjustments_id_seq to service_role;

do $grants$
declare f text;
  internal text[] := array['public.guard_installation_collection_allocation()', 'public.guard_finance_bank_import_profile()'];
  callable text[] := array['public.inst_bank_account_of(bigint)', 'public.inst_live_allocated(bigint)', 'public.inst_line_collection(bigint)',
    'public.inst_order_collection_status(bigint)', 'public.inst_bank_reference(text)',
    'public.inst_allocate_lines(bigint, bigint[], numeric, bigint, boolean)', 'public.inst_statement_lines_in_order(bigint)',
    'public.inst_statement_due(bigint)', 'public.inst_save_bank_profile(text, text, jsonb, bigint)',
    'public.inst_import_bank_statement(jsonb, uuid, text, bigint, text)', 'public.inst_assign_bank_transaction(bigint, bigint, bigint)',
    'public.inst_allocate_collection(bigint, bigint, jsonb, text, uuid, text, bigint, text)',
    'public.inst_record_line_adjustment(bigint, text, text, text, bigint)', 'public.inst_collection_candidates(bigint)',
    'public.inst_suggest_collection_matches(bigint, bigint)', 'public.inst_auto_match_collections(integer)',
    'public.inst_read_statement_collection(bigint, bigint)', 'public.inst_read_open_receipts(bigint, bigint, integer)',
    'public.inst_read_bank_imports(bigint, integer)'];
begin
  foreach f in array internal || callable loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array callable loop
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$grants$;
