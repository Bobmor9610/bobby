-- supabase/migrations/20261218100000_installation_copper_claims.sql
-- Zamil copper claims (docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md).
-- Codes: INST_COPPER_NOT_ZAMIL, INST_COPPER_NOT_YOURS, INST_COPPER_NO_CONTRACTOR, INST_COPPER_NO_ACCOUNT, INST_COPPER_NOT_FOUND,
--   INST_COPPER_STATE, INST_COPPER_FINAL, INST_COPPER_BILLED, INST_COPPER_INVOICE_STATE, INST_PAYLOAD_INVALID, INST_VERSION_CONFLICT.
set lock_timeout = '5s';

alter table public.finance_files drop constraint finance_files_purpose_check;
alter table public.finance_files add constraint finance_files_purpose_check
  check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof', 'copper_receipt'));

create table public.installation_copper_claims (
  id bigint generated always as identity primary key,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  meters numeric(8,2) not null check (meters > 0 and meters <= 500),
  receipt_amount numeric(12,2) not null check (receipt_amount > 0 and receipt_amount <= 100000),
  receipt_file_id bigint not null references public.finance_files(id) on delete restrict,
  note text not null default '' check (length(note) <= 500),
  status text not null default 'recorded'
    check (status in ('recorded', 'submitted', 'zamil_approved', 'zamil_partial', 'zamil_rejected', 'final', 'cancelled')),
  zamil_request_number text check (zamil_request_number is null or length(btrim(zamil_request_number)) between 1 and 60),
  zamil_approved_amount numeric(12,2) check (zamil_approved_amount is null or zamil_approved_amount >= 0),
  final_outcome text check (final_outcome in ('approved', 'partial', 'rejected')),
  reimbursement_amount numeric(12,2),
  bearer text check (bearer in ('none', 'company', 'technician')),
  final_reason text not null default '' check (length(final_reason) <= 500),
  finalized_at timestamptz,
  finalized_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint installation_copper_claims_final check (
    (status = 'final') = (final_outcome is not null and reimbursement_amount is not null and bearer is not null
      and finalized_at is not null and finalized_by_user_id is not null)),
  constraint installation_copper_claims_reimbursement check (
    reimbursement_amount is null or (reimbursement_amount >= 0 and reimbursement_amount <= receipt_amount)),
  constraint installation_copper_claims_approved check (final_outcome is distinct from 'approved' or reimbursement_amount = receipt_amount),
  constraint installation_copper_claims_reason check (final_outcome is null or final_outcome = 'approved' or length(btrim(final_reason)) >= 3),
  constraint installation_copper_claims_submitted check (status in ('recorded', 'cancelled') or zamil_request_number is not null)
);
create unique index installation_copper_claims_one_receipt on public.installation_copper_claims (receipt_file_id) where status <> 'cancelled';
create index installation_copper_claims_order on public.installation_copper_claims (service_order_id);
create index installation_copper_claims_open on public.installation_copper_claims (status) where status not in ('final', 'cancelled');
create index installation_copper_claims_contractor_final on public.installation_copper_claims (contractor_technician_id)
  where status = 'final' and reimbursement_amount > 0;

create table public.installation_copper_claim_events (
  id bigint generated always as identity primary key,
  claim_id bigint not null references public.installation_copper_claims(id) on delete restrict,
  kind text not null check (kind in ('recorded', 'submitted', 'resubmitted', 'decision', 'final', 'cancelled')),
  zamil_request_number text,
  amount numeric(12,2),
  note text not null default '' check (length(note) <= 500),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index installation_copper_claim_events_claim on public.installation_copper_claim_events (claim_id, id);

alter table public.installation_copper_claims enable row level security;
alter table public.installation_copper_claim_events enable row level security;
revoke all on public.installation_copper_claims, public.installation_copper_claim_events from public, anon, authenticated, service_role;
grant select, insert, update on public.installation_copper_claims to service_role;
grant select, insert on public.installation_copper_claim_events to service_role;

-- The contractor reimbursed and the Zamil account billed, for one order.
create or replace function public.inst_copper_order_parties(p_order_id bigint)
returns table (contractor_technician_id bigint, customer_account_id bigint)
language plpgsql stable security invoker set search_path = '' as $$
declare o public.service_orders%rowtype;
begin
  select * into o from public.service_orders where id = p_order_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  contractor_technician_id := (select a.contractor_technician_id from public.installation_accruals a
    where a.service_order_id = o.id and a.side = 'pay');
  if contractor_technician_id is null and o.technician_id is not null then
    contractor_technician_id := public.aw_contractor_for_technician(o.technician_id); end if;
  customer_account_id := (select a.customer_account_id from public.installation_accruals a
    where a.service_order_id = o.id and a.side = 'claim');
  if customer_account_id is null then
    -- Recorded at installation, before Zamil closes the order, so the order does not qualify yet; its source key is always 'zamil'.
    select es.customer_account_id into customer_account_id from public.installation_entity_sources es where es.source_key = 'zamil';
  end if;
  return next;
end;
$$;

create or replace function public.inst_record_copper_claim(p_service_order_id bigint, p_meters text, p_receipt_amount text,
  p_receipt_file_id bigint, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; o public.service_orders%rowtype; m numeric; amt numeric; tech_id bigint; f public.finance_files%rowtype;
  pc bigint; pa bigint; cid bigint; why text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_meters !~ '^(0|[1-9]\d{0,2})\.\d{2}$' or length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  m := p_meters::numeric;
  amt := public.aw_parse_money(p_receipt_amount, 100000);
  if m <= 0 or m > 500 or amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into o from public.service_orders where id = p_service_order_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if not (o.provider_id = 'zamil' or o.order_source_code = 'zamil') then raise exception 'INST_COPPER_NOT_ZAMIL' using errcode = 'P0001'; end if;
  select id into tech_id from public.technicians where user_id = p_actor_user_id order by id limit 1;
  if tech_id is null or o.technician_id is distinct from tech_id then raise exception 'INST_COPPER_NOT_YOURS' using errcode = 'P0001'; end if;
  select * into f from public.finance_files where id = p_receipt_file_id;
  if not found or f.purpose <> 'copper_receipt' or f.uploaded_by_user_id <> p_actor_user_id
     or exists (select 1 from public.installation_copper_claims x where x.receipt_file_id = f.id and x.status <> 'cancelled') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select x.contractor_technician_id, x.customer_account_id into pc, pa from public.inst_copper_order_parties(o.id) x;
  if pc is null then raise exception 'INST_COPPER_NO_CONTRACTOR' using errcode = 'P0001'; end if;
  if pa is null then raise exception 'INST_COPPER_NO_ACCOUNT' using errcode = 'P0001'; end if;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id,
    meters, receipt_amount, receipt_file_id, note)
  values (o.id, pc, pa, p_actor_user_id, m, amt, f.id, why) returning id into cid;
  insert into public.installation_copper_claim_events (claim_id, kind, amount, note, actor_user_id)
  values (cid, 'recorded', amt, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', cid, 'status', 'recorded', 'version', 1));
end;
$$;

create or replace function public.inst_cancel_copper_claim(p_claim_id bigint, p_expected_version integer, p_reason text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_ text; c public.installation_copper_claims%rowtype; why text := btrim(coalesce(p_reason, ''));
begin
  role_ := public.aw_require_actor(p_actor_user_id, array['accountant', 'technician']);
  if length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found or (role_ = 'technician' and c.recorded_by_user_id <> p_actor_user_id) then
    raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status <> 'recorded' then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  update public.installation_copper_claims set status = 'cancelled', cancel_reason = why, version = version + 1, updated_at = now()
    where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, note, actor_user_id) values (c.id, 'cancelled', why, p_actor_user_id);
  return jsonb_build_object('claimId', c.id, 'status', c.status, 'version', c.version);
end;
$$;

create or replace function public.inst_submit_copper_claim(p_claim_id bigint, p_expected_version integer, p_zamil_request_number text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; num text := btrim(coalesce(p_zamil_request_number, '')); k text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_submit_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(num) not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status not in ('recorded', 'zamil_partial', 'zamil_rejected') then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  k := case when c.status = 'recorded' then 'submitted' else 'resubmitted' end;
  update public.installation_copper_claims set status = 'submitted', zamil_request_number = num, zamil_approved_amount = null,
    version = version + 1, updated_at = now() where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, zamil_request_number, actor_user_id)
    values (c.id, k, num, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_submit_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'version', c.version));
end;
$$;

create or replace function public.inst_record_copper_decision(p_claim_id bigint, p_expected_version integer, p_decision text,
  p_approved_amount text, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; amt numeric; why text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_decision', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_decision is null or p_decision not in ('approved', 'partial', 'rejected') or length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_decision = 'rejected' then
    if p_approved_amount is not null then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    amt := 0;
  else
    amt := public.aw_parse_money(p_approved_amount, 100000);
    if amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status <> 'submitted' then raise exception 'INST_COPPER_STATE' using errcode = 'PT409'; end if;
  if (p_decision = 'approved' and amt < c.receipt_amount) or (p_decision = 'partial' and amt >= c.receipt_amount) then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  update public.installation_copper_claims set zamil_approved_amount = amt,
    status = case p_decision when 'approved' then 'zamil_approved' when 'partial' then 'zamil_partial' else 'zamil_rejected' end,
    version = version + 1, updated_at = now() where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, zamil_request_number, amount, note, actor_user_id)
    values (c.id, 'decision', c.zamil_request_number, amt, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_copper_decision', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'approvedAmount', public.inst_money(amt), 'version', c.version));
end;
$$;

create or replace function public.inst_finalize_copper_claim(p_claim_id bigint, p_expected_version integer, p_choice text, p_reason text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; c public.installation_copper_claims%rowtype; why text := btrim(coalesce(p_reason, ''));
  outcome text; reimb numeric; who text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_finalize_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(why) > 500 or p_choice is null then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into c from public.installation_copper_claims where id = p_claim_id for update;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if c.status = 'final' then raise exception 'INST_COPPER_FINAL' using errcode = 'PT409'; end if;
  if c.status = 'zamil_approved' and p_choice = 'receipt' then
    outcome := 'approved'; reimb := c.receipt_amount; who := 'none';
  elsif c.status = 'zamil_partial' and p_choice in ('receipt', 'approved') and length(why) >= 3 then
    outcome := 'partial';
    reimb := case when p_choice = 'receipt' then c.receipt_amount else least(c.zamil_approved_amount, c.receipt_amount) end;
    who := case when p_choice = 'receipt' then 'company' else 'technician' end;
  elsif c.status = 'zamil_rejected' and p_choice in ('company', 'technician') and length(why) >= 3 then
    outcome := 'rejected'; reimb := case when p_choice = 'company' then c.receipt_amount else 0 end; who := p_choice;
  elsif c.status in ('zamil_approved', 'zamil_partial', 'zamil_rejected') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001';
  else
    raise exception 'INST_COPPER_STATE' using errcode = 'PT409';
  end if;
  update public.installation_copper_claims set status = 'final', final_outcome = outcome, reimbursement_amount = reimb, bearer = who,
    final_reason = why, finalized_at = now(), finalized_by_user_id = p_actor_user_id, version = version + 1, updated_at = now()
    where id = c.id returning * into c;
  insert into public.installation_copper_claim_events (claim_id, kind, amount, note, actor_user_id)
    values (c.id, 'final', reimb, why, p_actor_user_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_finalize_copper_claim', p_fingerprint,
    jsonb_build_object('claimId', c.id, 'status', c.status, 'outcome', outcome, 'reimbursementAmount', public.inst_money(reimb),
      'bearer', who, 'version', c.version));
end;
$$;

-- Task 3: settlement additions. A final claim's reimbursement (> 0) enters the contractor's settlement as an addition once
-- finalized on or before the period end (Riyadh date). Net = pay + additions - deductions. line_count still counts pay lines;
-- a settlement with additions and no pay lines may be reserved (empty only when both are zero). Cancel releases the additions.
create table public.installation_settlement_additions (
  id bigint generated always as identity primary key,
  settlement_id bigint not null references public.installation_settlements(id) on delete restrict,
  source_kind text not null default 'copper_claim' check (source_kind = 'copper_claim'),
  copper_claim_id bigint not null references public.installation_copper_claims(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index installation_settlement_additions_one_active on public.installation_settlement_additions (copper_claim_id) where active;
create index installation_settlement_additions_settlement on public.installation_settlement_additions (settlement_id);
alter table public.installation_settlement_additions enable row level security;
revoke all on public.installation_settlement_additions from public, anon, authenticated, service_role;
grant select, insert, update on public.installation_settlement_additions to service_role;

alter table public.installation_settlements add column addition_total numeric(14,2) check (addition_total is null or addition_total >= 0);
alter table public.installation_settlements drop constraint installation_settlements_reserved;
alter table public.installation_settlements add constraint installation_settlements_reserved check (
  (status = 'draft') = (number is null and reserved_at is null and reserved_by_user_id is null and line_count is null
    and pay_total is null and deduction_total is null and net_total is null and addition_total is null));
alter table public.installation_settlements drop constraint installation_settlements_totals;
alter table public.installation_settlements add constraint installation_settlements_totals
  check (net_total is null or net_total = pay_total + coalesce(addition_total, 0) - deduction_total);
-- An additions-only settlement has no pay lines: line_count 0 and pay_total 0 (was >= 1 and > 0).
alter table public.installation_settlements drop constraint installation_settlements_line_count_check;
alter table public.installation_settlements add constraint installation_settlements_line_count_check check (line_count is null or line_count >= 0);
alter table public.installation_settlements drop constraint installation_settlements_pay_total_check;
alter table public.installation_settlements add constraint installation_settlements_pay_total_check check (pay_total is null or pay_total >= 0);

-- Claims whose reimbursement belongs in this contractor's settlement up to p_until.
create or replace function public.inst_copper_additions_ready(p_contractor bigint, p_until date)
returns table (claim_id bigint, amount numeric)
language sql stable security invoker set search_path = '' as $$
  select c.id, c.reimbursement_amount from public.installation_copper_claims c
  where c.contractor_technician_id = p_contractor and c.status = 'final' and c.reimbursement_amount > 0
    and (c.finalized_at at time zone 'Asia/Riyadh')::date <= p_until
    and not exists (select 1 from public.installation_settlement_additions a where a.copper_claim_id = c.id and a.active)
  order by c.finalized_at, c.id;
$$;

-- Additions are written only into a draft being reserved and must match a final claim of the same contractor; a cancel only
-- deactivates them. Same rules as lines and deduction shares (20261216140000).
create or replace function public.guard_installation_settlement_addition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; c public.installation_copper_claims%rowtype;
begin
  if tg_op = 'DELETE' then raise exception 'installation_settlement_additions rows are never deleted' using errcode = 'P0001'; end if;
  select * into s from public.installation_settlements where id = new.settlement_id;
  if tg_op = 'UPDATE' then
    if not (old.active and not new.active and s.status = 'canceled')
       or (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
      raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
    return new;
  end if;
  select * into c from public.installation_copper_claims where id = new.copper_claim_id;
  if s.status is distinct from 'draft' or not new.active or c.status is distinct from 'final'
     or c.contractor_technician_id is distinct from s.contractor_technician_id or c.reimbursement_amount is distinct from new.amount
     or (c.finalized_at at time zone 'Asia/Riyadh')::date > s.period_end then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  return new;
end;
$$;
create trigger installation_settlement_additions_guard before insert or update or delete on public.installation_settlement_additions
  for each row execute function public.guard_installation_settlement_addition();
create constraint trigger installation_settlement_additions_reserved after insert on public.installation_settlement_additions
  deferrable initially deferred for each row execute function public.check_installation_settlement_reserved();
create trigger installation_settlement_additions_no_truncate before truncate on public.installation_settlement_additions
  for each statement execute function public.guard_aw_finance_append_only();
revoke all on function public.guard_installation_settlement_addition() from public, anon, authenticated;

-- The four settlement functions, each copied from its current definition (guard, reserve and cancel: 20261216140000; read:
-- 20261217120000) with the additions added. Grants survive CREATE OR REPLACE.

create or replace function public.guard_installation_settlement()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare c integer; p numeric; d numeric; n numeric; a numeric;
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
    if (c, p, d) is distinct from (new.line_count, new.pay_total, new.deduction_total)
       or exists (select 1 from public.installation_settlement_lines l where l.settlement_id = new.id and l.active
                  and l.deduction_amount <> coalesce((select sum(s.amount) from public.installation_settlement_deductions s
                                                      where s.line_id = l.id and s.active), 0)) then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'totals do not match lines'; end if;
    select coalesce(sum(amount), 0) into a from public.installation_settlement_additions where settlement_id = new.id and active;
    if a <> coalesce(new.addition_total, 0) or new.net_total is distinct from n + a then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'additions do not match'; end if;
    return new;
  end if;
  if (new.number, new.line_count, new.pay_total, new.deduction_total, new.addition_total, new.net_total, new.reserved_at, new.reserved_by_user_id)
     is distinct from (old.number, old.line_count, old.pay_total, old.deduction_total, old.addition_total, old.net_total, old.reserved_at,
       old.reserved_by_user_id) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.status = 'reserved' and new.status in ('paid', 'canceled') then return new; end if;
  raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409';
end;
$$;

create or replace function public.inst_reserve_settlement(p_settlement_id bigint, p_expected_version integer,
  p_expected_line_count integer, p_expected_net text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s public.installation_settlements%rowtype; expected numeric; c integer; pay numeric; ded numeric; num text;
  r record; lid bigint; ids jsonb := '{}'::jsonb; rv bigint; plan jsonb; adds jsonb; add_total numeric;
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
  perform 1 from public.installation_copper_claims c where c.contractor_technician_id = s.contractor_technician_id
    and c.status = 'final' and c.reimbursement_amount > 0
    and not exists (select 1 from public.installation_settlement_additions a where a.copper_claim_id = c.id and a.active)
    order by c.id for update;
  -- Computed once, after the locks.
  select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into plan from public.inst_settlement_plan(s.contractor_technician_id, s.period_end) p;
  select count(*) filter (where row_kind = 'line'), coalesce(sum(amount) filter (where row_kind = 'line'), 0),
         coalesce(sum(amount) filter (where row_kind = 'apply'), 0) into c, pay, ded
    from jsonb_to_recordset(plan) as q(row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric);
  -- The additions, computed once after the locks: the same set is summed here and written below.
  select coalesce(jsonb_agg(to_jsonb(x) order by x.claim_id), '[]'::jsonb) into adds
    from public.inst_copper_additions_ready(s.contractor_technician_id, s.period_end) x;
  select coalesce(sum(amount), 0) into add_total from jsonb_to_recordset(adds) as q(claim_id bigint, amount numeric);
  if c = 0 and add_total = 0 then raise exception 'INST_SETTLEMENT_EMPTY' using errcode = 'PT409'; end if;
  if (c, pay + add_total - ded) is distinct from (p_expected_line_count, expected) then raise exception 'INST_SETTLEMENT_CHANGED' using errcode = 'PT409'; end if;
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
  insert into public.installation_settlement_additions (settlement_id, copper_claim_id, amount)
  select s.id, x.claim_id, x.amount from jsonb_to_recordset(adds) as x(claim_id bigint, amount numeric) order by x.claim_id;
  num := public.inst_next_claim_number('STL');
  update public.installation_settlements x set status = case when pay + add_total - ded = 0 then 'offset_settled' else 'reserved' end,
    number = num, line_count = c, pay_total = pay, deduction_total = ded, addition_total = add_total, net_total = pay + add_total - ded,
    reserved_at = now(), reserved_by_user_id = p_actor_user_id,
    closed_at = case when pay + add_total - ded = 0 then now() end, closed_by_user_id = case when pay + add_total - ded = 0 then p_actor_user_id end,
    version = x.version + 1
  where x.id = s.id returning x.* into s;
  if s.status = 'offset_settled' then
    for rv in select distinct receivable_id from public.installation_settlement_deductions where settlement_id = s.id and receivable_id is not null
      order by 1 loop perform public.fin_refresh_receivable(rv); end loop;
  end if;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_reserve_settlement', p_fingerprint,
    jsonb_build_object('settlementId', s.id, 'number', s.number, 'status', s.status, 'lineCount', s.line_count,
      'payTotal', public.inst_money(s.pay_total), 'deductionTotal', public.inst_money(s.deduction_total),
      'additionTotal', public.inst_money(s.addition_total),
      'netTotal', public.inst_money(s.net_total), 'version', s.version));
end;
$$;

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
  update public.installation_settlement_additions set active = false where settlement_id = s.id and active;
  update public.installation_settlement_lines set active = false where settlement_id = s.id and active;
  return jsonb_build_object('settlementId', s.id, 'status', s.status, 'version', s.version);
end;
$$;

create or replace function public.inst_read_settlement(p_settlement_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; lines jsonb; shares jsonb; candidates jsonb := '[]'::jsonb; plan jsonb; adds jsonb;
  add_sum numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select * into s from public.installation_settlements where id = p_settlement_id;
  if not found then raise exception 'INST_SETTLEMENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if s.status = 'draft' then
    select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb) into plan from public.inst_settlement_plan(s.contractor_technician_id, s.period_end) p;
    select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.accrual_id, 'serviceOrderId', a.service_order_id,
        'orderReference', coalesce(so.external_order_id::text, ''), 'customerAccountId', a.customer_account_id, 'workType', a.work_type,
        'executionDate', a.execution_date, 'payAmount', public.inst_money(p.amount),
        'deductionAmount', public.inst_money(coalesce(x.d, 0)), 'netAmount', public.inst_money(p.amount - coalesce(x.d, 0)),
        'released', public.inst_order_collection_status(a.service_order_id) <> 'collected',
        'pricingSource', a.pricing_source, 'manualReason', a.manual_reason)
        order by public.inst_current_approval_event(p.accrual_id), p.accrual_id), '[]'::jsonb)
      into lines
      from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, amount numeric)
      join public.installation_accruals a on a.id = p.accrual_id join public.service_orders so on so.id = a.service_order_id
      left join lateral (select sum(q.amount) d from jsonb_to_recordset(plan) as q(row_kind text, accrual_id bigint, amount numeric)
                         where q.row_kind = 'apply' and q.accrual_id = p.accrual_id) x on true
      where p.row_kind = 'line';
    select coalesce(jsonb_agg(jsonb_build_object('accrualId', p.accrual_id, 'sourceKind', p.source_kind, 'sourceId', p.source_id,
        'amount', public.inst_money(p.amount), 'reason', coalesce(cd.reason, rc.reason_kind))), '[]'::jsonb)
      into shares from jsonb_to_recordset(plan) as p(row_kind text, accrual_id bigint, source_kind text, source_id bigint, amount numeric)
      left join public.installation_contractor_deductions cd on p.source_kind = 'deduction' and cd.id = p.source_id
      left join public.contractor_receivables rc on p.source_kind = 'aw_receivable' and rc.id = p.source_id
      where p.row_kind = 'apply';
    select coalesce(jsonb_agg(jsonb_build_object('additionId', null, 'claimId', x.claim_id, 'serviceOrderId', c.service_order_id,
        'orderReference', coalesce(so.external_order_id::text, ''), 'zamilRequestNumber', c.zamil_request_number,
        'amount', public.inst_money(x.amount), 'active', true) order by c.finalized_at, c.id), '[]'::jsonb), coalesce(sum(x.amount), 0)
      into adds, add_sum
      from public.inst_copper_additions_ready(s.contractor_technician_id, s.period_end) x
      join public.installation_copper_claims c on c.id = x.claim_id join public.service_orders so on so.id = c.service_order_id;
  else
    select coalesce(jsonb_agg(jsonb_build_object('lineId', l.id, 'accrualId', l.accrual_id, 'serviceOrderId', l.service_order_id,
        'orderReference', l.order_reference, 'customerAccountId', l.customer_account_id, 'workType', l.work_type,
        'executionDate', l.execution_date, 'payAmount', public.inst_money(l.pay_amount), 'deductionAmount', public.inst_money(l.deduction_amount),
        'netAmount', public.inst_money(l.net_amount), 'released', l.released, 'active', l.active,
        'pricingSource', a.pricing_source, 'manualReason', a.manual_reason,
        'approvalHolds', a.status = 'approved' and public.inst_current_approval_event(a.id) = l.approval_event_id) order by l.id), '[]'::jsonb)
      into lines from public.installation_settlement_lines l join public.installation_accruals a on a.id = l.accrual_id
      where l.settlement_id = s.id;
    select coalesce(jsonb_agg(jsonb_build_object('lineId', d.line_id, 'sourceKind', d.source_kind,
        'sourceId', coalesce(d.deduction_id, d.receivable_id), 'amount', public.inst_money(d.amount), 'active', d.active,
        'reason', coalesce(cd.reason, rc.reason_kind)) order by d.id), '[]'::jsonb)
      into shares from public.installation_settlement_deductions d
      left join public.installation_contractor_deductions cd on cd.id = d.deduction_id
      left join public.contractor_receivables rc on rc.id = d.receivable_id
      where d.settlement_id = s.id;
    select coalesce(jsonb_agg(jsonb_build_object('additionId', a.id, 'claimId', a.copper_claim_id, 'serviceOrderId', c.service_order_id,
        'orderReference', coalesce(so.external_order_id::text, ''), 'zamilRequestNumber', c.zamil_request_number,
        'amount', public.inst_money(a.amount), 'active', a.active) order by a.id), '[]'::jsonb)
      into adds from public.installation_settlement_additions a
      join public.installation_copper_claims c on c.id = a.copper_claim_id join public.service_orders so on so.id = c.service_order_id
      where a.settlement_id = s.id;
    add_sum := coalesce(s.addition_total, 0);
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
    'additionTotal', public.inst_money(add_sum),
    'netTotal', public.inst_money(coalesce(s.net_total, add_sum + (select coalesce(sum((e->>'netAmount')::numeric), 0) from jsonb_array_elements(lines) e))),
    'byWorkType', (select coalesce(jsonb_object_agg(w, public.inst_money(v)), '{}'::jsonb) from (
        select e->>'workType' w, sum((e->>'netAmount')::numeric) v from jsonb_array_elements(lines) e
        where coalesce((e->>'active')::boolean, true) group by 1) z),
    'bankTransactionId', s.bank_transaction_id, 'reservedByUserId', s.reserved_by_user_id, 'closedByUserId', s.closed_by_user_id,
    'cancelReason', s.cancel_reason, 'version', s.version, 'lines', lines, 'deductions', shares, 'additions', adds,
    'transferCandidates', candidates);
end;
$$;

-- Drafts at the end of a cycle, copied from 20261216140000 with copper contractors added (grants survive CREATE OR REPLACE).
-- 1. A paid (or offset-settled) line whose approval no longer holds gets a suggested deduction of exactly its pay.
-- 2. Each contractor with ready pay or ready copper additions in the last completed cycle and no draft gets one. Idempotent.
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
    select a.contractor_technician_id from public.installation_accruals a
    where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id is not null
    union
    select k.contractor_technician_id from public.installation_copper_claims k
    where k.status = 'final' and k.reimbursement_amount > 0
      and not exists (select 1 from public.installation_settlement_additions x where x.copper_claim_id = k.id and x.active)
    order by 1
  loop
    if exists (select 1 from public.installation_settlements s where s.contractor_technician_id = c and s.status = 'draft') then continue; end if;
    cyc := public.inst_settlement_cycle(c);
    select * into cur from public.inst_claim_period(cyc, today);
    select * into prev from public.inst_claim_period(cyc, cur.period_start - 1);
    if not exists (select 1 from public.inst_pay_ready(c, prev.period_end))
       and not exists (select 1 from public.inst_copper_additions_ready(c, prev.period_end)) then continue; end if;
    insert into public.installation_settlements (contractor_technician_id, period_start, period_end)
      values (c, prev.period_start, prev.period_end) on conflict do nothing;
    get diagnostics n = row_count;
    drafted := drafted + n;
  end loop;
  return jsonb_build_object('drafted', drafted, 'suggested', suggested);
end;
$$;

-- Keep this block last: later copper tasks append their function signatures to the array.
do $$
declare fn text;
begin
  foreach fn in array array['inst_copper_order_parties(bigint)',
    'inst_record_copper_claim(bigint, text, text, bigint, text, uuid, text, bigint, text)',
    'inst_cancel_copper_claim(bigint, integer, text, bigint)',
    'inst_submit_copper_claim(bigint, integer, text, uuid, text, bigint, text)',
    'inst_record_copper_decision(bigint, integer, text, text, text, uuid, text, bigint, text)',
    'inst_finalize_copper_claim(bigint, integer, text, text, uuid, text, bigint, text)',
    'inst_copper_additions_ready(bigint, date)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
