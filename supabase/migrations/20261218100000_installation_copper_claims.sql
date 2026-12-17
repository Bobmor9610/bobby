-- supabase/migrations/20261218100000_installation_copper_claims.sql
-- Zamil copper claims (docs/superpowers/specs/2026-12-17-zamil-copper-claims-design.md).
-- Codes: INST_COPPER_NOT_ZAMIL, INST_COPPER_NOT_YOURS, INST_COPPER_NO_CONTRACTOR, INST_COPPER_NO_ACCOUNT, INST_COPPER_NOT_FOUND,
--   INST_COPPER_STATE, INST_COPPER_FINAL, INST_COPPER_BILLED, INST_COPPER_INVOICE_STATE, INST_PAYLOAD_INVALID, INST_VERSION_CONFLICT,
--   INST_COPPER_CHANGED, INST_COPPER_INVOICE_NOT_FOUND, INST_INVOICE_DUPLICATE, INST_FIELDS_IMMUTABLE, INST_TRANSITION_INVALID, INST_LINE_INVALID,
--   INST_COPPER_ORDER_CLOSED.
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

-- The actor, order and party checks of a copper record, in one place (ruling C11). inst_record_copper_claim calls it, and the Worker
-- calls it before it stores the receipt, so a refused order leaves no R2 object or finance_files row. Reads only; writes nothing.
create or replace function public.inst_copper_record_preflight(p_service_order_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare o public.service_orders%rowtype; tech_id bigint; pc bigint; pa bigint;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select * into o from public.service_orders where id = p_service_order_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  if not (o.provider_id = 'zamil' or o.order_source_code = 'zamil') then raise exception 'INST_COPPER_NOT_ZAMIL' using errcode = 'P0001'; end if;
  select id into tech_id from public.technicians where user_id = p_actor_user_id order by id limit 1;
  if tech_id is null or o.technician_id is distinct from tech_id then raise exception 'INST_COPPER_NOT_YOURS' using errcode = 'P0001'; end if;
  -- A cancelled order carries no copper claim (final review F13). 'canceled' is the order status; 'cancelled' is the legacy spelling.
  if o.status in ('canceled', 'cancelled') then raise exception 'INST_COPPER_ORDER_CLOSED' using errcode = 'PT409'; end if;
  select x.contractor_technician_id, x.customer_account_id into pc, pa from public.inst_copper_order_parties(o.id) x;
  if pc is null then raise exception 'INST_COPPER_NO_CONTRACTOR' using errcode = 'P0001'; end if;
  if pa is null then raise exception 'INST_COPPER_NO_ACCOUNT' using errcode = 'P0001'; end if;
  return jsonb_build_object('ok', true, 'serviceOrderId', o.id, 'contractorTechnicianId', pc, 'customerAccountId', pa);
end;
$$;

create or replace function public.inst_record_copper_claim(p_service_order_id bigint, p_meters text, p_receipt_amount text,
  p_receipt_file_id bigint, p_note text, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint,
  p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; pf jsonb; m numeric; amt numeric; f public.finance_files%rowtype;
  pc bigint; pa bigint; cid bigint; why text := btrim(coalesce(p_note, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_claim', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_meters !~ '^(0|[1-9]\d{0,2})\.\d{2}$' or length(why) > 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  m := p_meters::numeric;
  amt := public.aw_parse_money(p_receipt_amount, 100000);
  if m <= 0 or m > 500 or amt <= 0 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Actor, order (exists, Zamil, the actor's own) and parties: the same checks the Worker runs before storing the receipt.
  pf := public.inst_copper_record_preflight(p_service_order_id, p_actor_user_id);
  pc := (pf->>'contractorTechnicianId')::bigint; pa := (pf->>'customerAccountId')::bigint;
  select * into f from public.finance_files where id = p_receipt_file_id;
  if not found or f.purpose <> 'copper_receipt' or f.uploaded_by_user_id <> p_actor_user_id
     or exists (select 1 from public.installation_copper_claims x where x.receipt_file_id = f.id and x.status <> 'cancelled') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  insert into public.installation_copper_claims (service_order_id, contractor_technician_id, customer_account_id, recorded_by_user_id,
    meters, receipt_amount, receipt_file_id, note)
  values (p_service_order_id, pc, pa, p_actor_user_id, m, amt, f.id, why) returning id into cid;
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
  -- Backstop: a billed claim keeps the approved amount its invoice carries. Only zamil_approved and final claims are billable
  -- (ruling C13), and submit refuses both above, so this is reached only if the billable rule and the submit statuses ever overlap.
  if exists (select 1 from public.installation_copper_invoice_lines l where l.claim_id = c.id and l.active) then
    raise exception 'INST_COPPER_BILLED' using errcode = 'PT409'; end if;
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

-- Task 4: copper invoices to Zamil. A separate invoice groups billable claims: status zamil_approved, or final, with a Zamil
-- approved amount > 0 (ruling C13: a zamil_partial claim stays open for appeal and is billed only once finalized); each claim is
-- billed once (one active line). The accountant issues the invoice in Daftra and records its number here (draft -> issued); a draft may
-- be cancelled, which frees its claims. Each line's VAT is round(net x rate, 2) with installation_settings.vat_rate; the invoice
-- totals are the sums of its lines and are fixed at creation.
create table public.installation_copper_invoices (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'issued', 'cancelled')),
  line_count integer not null check (line_count between 1 and 200),
  net_total numeric(14,2) not null check (net_total > 0),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  vat_total numeric(14,2) not null check (vat_total >= 0),
  gross_total numeric(14,2) not null,
  invoice_number text unique check (invoice_number is null or (invoice_number = btrim(invoice_number) and length(invoice_number) between 1 and 60)),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  issued_at timestamptz,
  issued_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500),
  cancelled_at timestamptz,
  cancelled_by_user_id bigint references public.users(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  constraint installation_copper_invoices_gross check (gross_total = net_total + vat_total),
  constraint installation_copper_invoices_issued check (
    (status = 'issued') = (invoice_number is not null and issued_at is not null and issued_by_user_id is not null)),
  constraint installation_copper_invoices_cancelled check (
    (status = 'cancelled') = (cancelled_at is not null and cancelled_by_user_id is not null and length(btrim(cancel_reason)) >= 3)),
  -- Issue fields only on an issued invoice, cancel fields only on a cancelled one.
  constraint installation_copper_invoices_state check (
    (status = 'issued' or (invoice_number is null and issued_at is null and issued_by_user_id is null))
    and (status = 'cancelled' or (cancel_reason = '' and cancelled_at is null and cancelled_by_user_id is null)))
);
create index installation_copper_invoices_account on public.installation_copper_invoices (customer_account_id);

create table public.installation_copper_invoice_lines (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references public.installation_copper_invoices(id) on delete restrict,
  claim_id bigint not null references public.installation_copper_claims(id) on delete restrict,
  net_amount numeric(12,2) not null check (net_amount > 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  gross_amount numeric(12,2) not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint installation_copper_invoice_lines_gross check (gross_amount = net_amount + vat_amount)
);
create unique index installation_copper_invoice_lines_one_active on public.installation_copper_invoice_lines (claim_id) where active;
create index installation_copper_invoice_lines_invoice on public.installation_copper_invoice_lines (invoice_id);

alter table public.installation_copper_invoices enable row level security;
alter table public.installation_copper_invoice_lines enable row level security;
revoke all on public.installation_copper_invoices, public.installation_copper_invoice_lines from public, anon, authenticated, service_role;
grant select, insert, update on public.installation_copper_invoices, public.installation_copper_invoice_lines to service_role;

-- Totals and parties never change after creation; only draft -> issued and draft -> cancelled; rows are never deleted.
-- Issuing requires the active lines to add up to the header (as guard_installation_claim_statement does); the issue fields go
-- only with issued and the cancel fields only with cancelled.
create or replace function public.guard_installation_copper_invoice()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare c integer; n numeric; v numeric; g numeric;
begin
  if tg_op = 'DELETE' then raise exception 'installation_copper_invoices rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.customer_account_id, new.line_count, new.net_total, new.vat_rate, new.vat_total, new.gross_total, new.created_by_user_id,
      new.created_at)
     is distinct from (old.id, old.customer_account_id, old.line_count, old.net_total, old.vat_rate, old.vat_total, old.gross_total,
      old.created_by_user_id, old.created_at) then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'installation_copper_invoices version must advance by one' using errcode = 'P0001'; end if;
  if old.status <> 'draft' then
    if new.status = old.status then raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
    raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
  if new.status not in ('issued', 'cancelled')
     or (new.status = 'issued' and (new.cancel_reason <> '' or new.cancelled_at is not null or new.cancelled_by_user_id is not null))
     or (new.status = 'cancelled' and (new.invoice_number is not null or new.issued_at is not null or new.issued_by_user_id is not null)) then
    raise exception 'INST_TRANSITION_INVALID' using errcode = 'PT409'; end if;
  if new.status = 'issued' then
    select count(*), coalesce(sum(net_amount), 0), coalesce(sum(vat_amount), 0), coalesce(sum(gross_amount), 0) into c, n, v, g
      from public.installation_copper_invoice_lines where invoice_id = new.id and active;
    if (c, n, v, g) is distinct from (new.line_count, new.net_total, new.vat_total, new.gross_total) then
      raise exception 'INST_LINE_INVALID' using errcode = 'P0001', detail = 'totals do not match lines'; end if;
  end if;
  return new;
end;
$$;
create trigger installation_copper_invoices_guard before update or delete on public.installation_copper_invoices
  for each row execute function public.guard_installation_copper_invoice();
create trigger installation_copper_invoices_no_truncate before truncate on public.installation_copper_invoices
  for each statement execute function public.guard_aw_finance_append_only();

-- Lines are written only into a draft and must match a billable claim of the invoice's account; a cancel only deactivates them.
create or replace function public.guard_installation_copper_invoice_line()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare i public.installation_copper_invoices%rowtype; c public.installation_copper_claims%rowtype;
begin
  if tg_op = 'DELETE' then raise exception 'installation_copper_invoice_lines rows are never deleted' using errcode = 'P0001'; end if;
  select * into i from public.installation_copper_invoices where id = new.invoice_id;
  if tg_op = 'UPDATE' then
    if not (old.active and not new.active and i.status = 'cancelled')
       or (to_jsonb(new) - 'active') is distinct from (to_jsonb(old) - 'active') then
      raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
    return new;
  end if;
  select * into c from public.installation_copper_claims where id = new.claim_id;
  if i.status is distinct from 'draft' or not new.active or c.customer_account_id is distinct from i.customer_account_id
     or c.status not in ('zamil_approved', 'final') or c.zamil_approved_amount is distinct from new.net_amount
     or new.vat_amount is distinct from round(new.net_amount * i.vat_rate, 2) then
    raise exception 'INST_LINE_INVALID' using errcode = 'P0001'; end if;
  return new;
end;
$$;
create trigger installation_copper_invoice_lines_guard before insert or update or delete on public.installation_copper_invoice_lines
  for each row execute function public.guard_installation_copper_invoice_line();
create trigger installation_copper_invoice_lines_no_truncate before truncate on public.installation_copper_invoice_lines
  for each statement execute function public.guard_aw_finance_append_only();
revoke all on function public.guard_installation_copper_invoice(), public.guard_installation_copper_invoice_line() from public, anon, authenticated;

create or replace function public.inst_create_copper_invoice(p_claim_ids jsonb, p_expected_net text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; expected numeric; ids bigint[]; n integer; rate numeric; acct bigint; inv public.installation_copper_invoices%rowtype;
  net numeric; vat numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_create_copper_invoice', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_claim_ids is null or jsonb_typeof(p_claim_ids) <> 'array' or jsonb_array_length(p_claim_ids) not between 1 and 200
     or exists (select 1 from jsonb_array_elements(p_claim_ids) e where jsonb_typeof(e) <> 'number' or e::text !~ '^[1-9][0-9]{0,17}$') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select array_agg(distinct e::text::bigint order by e::text::bigint) into ids from jsonb_array_elements(p_claim_ids) e;
  n := cardinality(ids);
  if n <> jsonb_array_length(p_claim_ids) then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  expected := public.aw_parse_money(p_expected_net, 1000000000);
  -- Locked in id order; a concurrent create for the same claim waits here and then sees the first one's lines.
  perform 1 from public.installation_copper_claims c where c.id = any(ids) order by c.id for update;
  if (select count(*) from public.installation_copper_claims c where c.id = any(ids)
        and c.status in ('zamil_approved', 'final') and c.zamil_approved_amount > 0) <> n
     or (select count(distinct c.customer_account_id) from public.installation_copper_claims c where c.id = any(ids)) <> 1 then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.installation_copper_invoice_lines l where l.claim_id = any(ids) and l.active) then
    raise exception 'INST_COPPER_BILLED' using errcode = 'PT409'; end if;
  select x.vat_rate into rate from public.installation_settings x where x.id;
  select min(c.customer_account_id), sum(c.zamil_approved_amount), sum(round(c.zamil_approved_amount * rate, 2)) into acct, net, vat
    from public.installation_copper_claims c where c.id = any(ids);
  if net <> expected then raise exception 'INST_COPPER_CHANGED' using errcode = 'PT409'; end if;
  insert into public.installation_copper_invoices (customer_account_id, line_count, net_total, vat_rate, vat_total, gross_total, created_by_user_id)
    values (acct, n, net, rate, vat, net + vat, p_actor_user_id) returning * into inv;
  begin
    insert into public.installation_copper_invoice_lines (invoice_id, claim_id, net_amount, vat_amount, gross_amount)
    select inv.id, c.id, c.zamil_approved_amount, round(c.zamil_approved_amount * rate, 2),
      c.zamil_approved_amount + round(c.zamil_approved_amount * rate, 2)
    from public.installation_copper_claims c where c.id = any(ids) order by c.id;
  exception when unique_violation then raise exception 'INST_COPPER_BILLED' using errcode = 'PT409';
  end;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_create_copper_invoice', p_fingerprint,
    jsonb_build_object('invoiceId', inv.id, 'status', inv.status, 'customerAccountId', inv.customer_account_id, 'lineCount', inv.line_count,
      'netTotal', public.inst_money(inv.net_total), 'vatRate', inv.vat_rate::text, 'vatTotal', public.inst_money(inv.vat_total),
      'grossTotal', public.inst_money(inv.gross_total), 'version', inv.version));
end;
$$;

-- The number of the invoice the accountant issued in Daftra for this draft: draft -> issued.
create or replace function public.inst_record_copper_invoice_number(p_invoice_id bigint, p_expected_version integer, p_invoice_number text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; i public.installation_copper_invoices%rowtype; num text := btrim(coalesce(p_invoice_number, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'inst_record_copper_invoice_number', p_fingerprint);
  if replay is not null then return replay; end if;
  if length(num) not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into i from public.installation_copper_invoices where id = p_invoice_id for update;
  if not found then raise exception 'INST_COPPER_INVOICE_NOT_FOUND' using errcode = 'P0001'; end if;
  if i.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if i.status <> 'draft' then raise exception 'INST_COPPER_INVOICE_STATE' using errcode = 'PT409'; end if;
  begin
    update public.installation_copper_invoices set status = 'issued', invoice_number = num, issued_at = now(), issued_by_user_id = p_actor_user_id,
      version = version + 1 where id = i.id returning * into i;
  exception when unique_violation then raise exception 'INST_INVOICE_DUPLICATE' using errcode = 'PT409';
  end;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'inst_record_copper_invoice_number', p_fingerprint,
    jsonb_build_object('invoiceId', i.id, 'status', i.status, 'invoiceNumber', i.invoice_number, 'version', i.version));
end;
$$;

create or replace function public.inst_cancel_copper_invoice(p_invoice_id bigint, p_expected_version integer, p_reason text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare i public.installation_copper_invoices%rowtype; why text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if length(why) not between 3 and 500 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into i from public.installation_copper_invoices where id = p_invoice_id for update;
  if not found then raise exception 'INST_COPPER_INVOICE_NOT_FOUND' using errcode = 'P0001'; end if;
  if i.version is distinct from p_expected_version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if i.status <> 'draft' then raise exception 'INST_COPPER_INVOICE_STATE' using errcode = 'PT409'; end if;
  update public.installation_copper_invoices set status = 'cancelled', cancel_reason = why, cancelled_at = now(),
    cancelled_by_user_id = p_actor_user_id, version = version + 1 where id = i.id returning * into i;
  update public.installation_copper_invoice_lines set active = false where invoice_id = i.id and active;
  return jsonb_build_object('invoiceId', i.id, 'status', i.status, 'version', i.version);
end;
$$;

-- One claim as the accounting screens see it. The receipt is returned by file id only, never by storage path.
create or replace function public.inst_copper_claim_row(p_claim_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('claimId', c.id, 'version', c.version, 'serviceOrderId', c.service_order_id,
    'orderReference', coalesce(so.external_order_id::text, ''), 'contractorTechnicianId', c.contractor_technician_id,
    'contractorName', t.name, 'customerAccountId', c.customer_account_id, 'meters', c.meters::text,
    'receiptAmount', public.inst_money(c.receipt_amount), 'status', c.status, 'zamilRequestNumber', c.zamil_request_number,
    'approvedAmount', public.inst_money(c.zamil_approved_amount), 'outcome', c.final_outcome,
    'reimbursementAmount', public.inst_money(c.reimbursement_amount), 'bearer', c.bearer,
    'invoiceId', (select l.invoice_id from public.installation_copper_invoice_lines l where l.claim_id = c.id and l.active),
    'createdAt', c.created_at, 'finalizedAt', c.finalized_at)
  from public.installation_copper_claims c join public.service_orders so on so.id = c.service_order_id
  join public.technicians t on t.id = c.contractor_technician_id
  where c.id = p_claim_id;
$$;

-- Filters: status (one of the seven, or 'open' = not final or cancelled), contractorTechnicianId, serviceOrderId, billable (true:
-- billable now, i.e. zamil_approved or final, approved amount > 0 and not in an active invoice line; false: the rest), billed (true: in an active invoice
-- line; false: not). Newest first; p_after_id continues below.
create or replace function public.inst_read_copper_claims(p_actor_user_id bigint, p_filter jsonb, p_after_id bigint, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 100); f jsonb := coalesce(p_filter, '{}'::jsonb);
  items jsonb; last_id bigint; more boolean; k text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if jsonb_typeof(f) <> 'object' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(f) loop
    if k not in ('status', 'contractorTechnicianId', 'serviceOrderId', 'billable', 'billed') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if jsonb_typeof(f->k) <> (case k when 'status' then 'string' when 'billable' then 'boolean' when 'billed' then 'boolean' else 'number' end) then
      raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  if f ? 'status' and f->>'status' not in ('recorded', 'submitted', 'zamil_approved', 'zamil_partial', 'zamil_rejected', 'final', 'cancelled', 'open') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if (f ? 'contractorTechnicianId' and (f->>'contractorTechnicianId') !~ '^[1-9][0-9]{0,17}$')
     or (f ? 'serviceOrderId' and (f->>'serviceOrderId') !~ '^[1-9][0-9]{0,17}$') then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  with page as (
    select c.id, row_number() over (order by c.id desc) rn
    from public.installation_copper_claims c
    where (not f ? 'status' or (case when f->>'status' = 'open' then c.status not in ('final', 'cancelled') else c.status = f->>'status' end))
      and (not f ? 'contractorTechnicianId' or c.contractor_technician_id = (f->>'contractorTechnicianId')::bigint)
      and (not f ? 'serviceOrderId' or c.service_order_id = (f->>'serviceOrderId')::bigint)
      and (not f ? 'billable' or (f->'billable')::boolean = (c.status in ('zamil_approved', 'final')
        and coalesce(c.zamil_approved_amount, 0) > 0
        and not exists (select 1 from public.installation_copper_invoice_lines l where l.claim_id = c.id and l.active)))
      and (not f ? 'billed' or (f->'billed')::boolean = exists (select 1 from public.installation_copper_invoice_lines l
        where l.claim_id = c.id and l.active))
      and (p_after_id is null or c.id < p_after_id)
    order by c.id desc limit lim + 1)
  select coalesce(jsonb_agg(public.inst_copper_claim_row(p.id) order by p.id desc) filter (where p.rn <= lim), '[]'::jsonb),
    min(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from page p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

create or replace function public.inst_read_copper_claim(p_claim_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare c public.installation_copper_claims%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select * into c from public.installation_copper_claims where id = p_claim_id;
  if not found then raise exception 'INST_COPPER_NOT_FOUND' using errcode = 'P0001'; end if;
  return public.inst_copper_claim_row(c.id) || jsonb_build_object('receiptFileId', c.receipt_file_id, 'note', c.note,
    'finalReason', c.final_reason, 'cancelReason', c.cancel_reason, 'recordedByUserId', c.recorded_by_user_id,
    'finalizedByUserId', c.finalized_by_user_id,
    'settlementId', (select a.settlement_id from public.installation_settlement_additions a where a.copper_claim_id = c.id and a.active),
    'events', coalesce((select jsonb_agg(jsonb_build_object('eventId', e.id, 'kind', e.kind, 'zamilRequestNumber', e.zamil_request_number,
        'amount', public.inst_money(e.amount), 'note', e.note, 'actorUserId', e.actor_user_id, 'createdAt', e.created_at) order by e.id)
      from public.installation_copper_claim_events e where e.claim_id = c.id), '[]'::jsonb));
end;
$$;

-- The technician's own claims (recorded by them), optionally for one order. No receipt file, contractor or Zamil amounts.
create or replace function public.inst_read_technician_copper_claims(p_actor_user_id bigint, p_service_order_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('claimId', c.id, 'version', c.version,
      'serviceOrderId', c.service_order_id, 'orderReference', coalesce(so.external_order_id::text, ''), 'meters', c.meters::text,
      'receiptAmount', public.inst_money(c.receipt_amount), 'status', c.status, 'zamilRequestNumber', c.zamil_request_number,
      'outcome', c.final_outcome, 'reimbursementAmount', public.inst_money(c.reimbursement_amount), 'createdAt', c.created_at)
      order by c.id desc)
    from public.installation_copper_claims c join public.service_orders so on so.id = c.service_order_id
    where c.recorded_by_user_id = p_actor_user_id and (p_service_order_id is null or c.service_order_id = p_service_order_id)), '[]'::jsonb));
end;
$$;

create or replace function public.inst_copper_invoice_row(p_invoice public.installation_copper_invoices)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('invoiceId', p_invoice.id, 'customerAccountId', p_invoice.customer_account_id, 'status', p_invoice.status,
    'lineCount', p_invoice.line_count, 'netTotal', public.inst_money(p_invoice.net_total), 'vatRate', p_invoice.vat_rate::text,
    'vatTotal', public.inst_money(p_invoice.vat_total), 'grossTotal', public.inst_money(p_invoice.gross_total),
    'invoiceNumber', p_invoice.invoice_number, 'createdAt', p_invoice.created_at, 'createdByUserId', p_invoice.created_by_user_id,
    'issuedAt', p_invoice.issued_at, 'issuedByUserId', p_invoice.issued_by_user_id, 'cancelReason', p_invoice.cancel_reason,
    'cancelledAt', p_invoice.cancelled_at, 'cancelledByUserId', p_invoice.cancelled_by_user_id, 'version', p_invoice.version);
$$;

create or replace function public.inst_read_copper_invoices(p_actor_user_id bigint, p_after_id bigint, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 100); items jsonb; last_id bigint; more boolean;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  with page as (
    select i, i.id, row_number() over (order by i.id desc) rn from public.installation_copper_invoices i
    where p_after_id is null or i.id < p_after_id order by i.id desc limit lim + 1)
  select coalesce(jsonb_agg(public.inst_copper_invoice_row(p.i) order by p.id desc) filter (where p.rn <= lim), '[]'::jsonb),
    min(p.id) filter (where p.rn <= lim), count(*) > lim
    into items, last_id, more
  from page p;
  return jsonb_build_object('items', items, 'nextCursor', case when more then last_id end);
end;
$$;

create or replace function public.inst_read_copper_invoice(p_invoice_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare i public.installation_copper_invoices%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select * into i from public.installation_copper_invoices where id = p_invoice_id;
  if not found then raise exception 'INST_COPPER_INVOICE_NOT_FOUND' using errcode = 'P0001'; end if;
  return public.inst_copper_invoice_row(i) || jsonb_build_object('lines', coalesce((select jsonb_agg(jsonb_build_object('lineId', l.id,
      'claimId', l.claim_id, 'serviceOrderId', c.service_order_id, 'orderReference', coalesce(so.external_order_id::text, ''),
      'zamilRequestNumber', c.zamil_request_number, 'netAmount', public.inst_money(l.net_amount), 'vatAmount', public.inst_money(l.vat_amount),
      'grossAmount', public.inst_money(l.gross_amount), 'active', l.active) order by l.id)
    from public.installation_copper_invoice_lines l join public.installation_copper_claims c on c.id = l.claim_id
    join public.service_orders so on so.id = c.service_order_id where l.invoice_id = i.id), '[]'::jsonb));
end;
$$;

-- Copper A (ruling C9): a technician attaches the copper receipt they record a claim with. Same body, parameters and settings as
-- 20261209093500_fin_party_commands.sql; only the role list changes: refund_proof and copper_receipt allow technician and accountant,
-- every other purpose stays accountant-only.
create or replace function public.fin_attach_file(
  p_purpose text, p_object_key text, p_file_name text, p_content_type text, p_size_bytes integer, p_sha256 text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_name text; f public.finance_files%rowtype;
begin
  role_name := public.aw_require_actor(p_actor_user_id,
    case when p_purpose in ('refund_proof', 'copper_receipt') then array['technician', 'accountant'] else array['accountant'] end);
  if p_object_key is null or p_sha256 is null or p_content_type is null or p_file_name is null or btrim(p_file_name) = ''
     or split_part(p_object_key, '/', 2) is distinct from p_purpose
     or substring(p_object_key from '/([0-9a-f]{64})\.[a-z]+$') is distinct from p_sha256
     or (case substring(p_object_key from '\.([a-z]+)$')
           when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
           when 'png' then 'image/png' when 'webp' then 'image/webp' end) is distinct from p_content_type then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fin_attach_file:' || p_object_key, 0));
  select * into f from public.finance_files where object_key = p_object_key;
  if found then
    if f.purpose <> p_purpose or f.sha256 is distinct from p_sha256 or f.uploaded_by_user_id <> p_actor_user_id then
      raise exception 'FIN_FILE_EXISTS' using errcode = 'PT409'; end if;
    return jsonb_build_object('id', f.id, 'replayed', true);
  end if;
  begin
    insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
      values (p_purpose, p_object_key, left(p_file_name, 200), p_content_type, p_size_bytes, p_sha256, p_actor_user_id) returning * into f;
  exception when check_violation or not_null_violation then raise exception 'FIN_FILE_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('file', f.id, null, 'file_attached', p_actor_user_id, role_name,
    jsonb_build_object('purpose', f.purpose, 'sha256', f.sha256, 'sizeBytes', f.size_bytes), p_worker_request_id);
  return jsonb_build_object('id', f.id, 'replayed', false);
end;
$$;

-- Final review F9: the contractor reads show copper money. Both are copied from their current definitions (20261216140000 with
-- the actor check widened to accountant and admin by 20261216160000); only the copper parts are added. Grants survive CREATE OR
-- REPLACE and are repeated in the block below.
-- A copper reimbursement is open while it is final with an amount > 0 and not yet paid: in no active addition (ready for the next
-- settlement) or in a reserved settlement (awaiting the transfer).
create or replace function public.inst_read_contractor_pay(p_contractor_technician_id bigint, p_actor_user_id bigint,
  p_after_id bigint default 0, p_limit integer default 100)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 100), 1), 500);
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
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
        and public.fin_receivable_remaining(v.id) > 0), '[]'::jsonb),
    'copper', coalesce((select jsonb_agg(jsonb_build_object('claimId', c.id, 'serviceOrderId', c.service_order_id,
        'orderReference', coalesce(so.external_order_id::text, ''), 'zamilRequestNumber', c.zamil_request_number,
        'amount', public.inst_money(c.reimbursement_amount), 'finalizedAt', c.finalized_at, 'settlementId', ad.settlement_id,
        'status', case when ad.settlement_id is null then 'ready' else 'reserved' end) order by c.finalized_at, c.id)
      from public.installation_copper_claims c join public.service_orders so on so.id = c.service_order_id
      left join public.installation_settlement_additions ad on ad.copper_claim_id = c.id and ad.active
      left join public.installation_settlements st on st.id = ad.settlement_id
      where c.contractor_technician_id = p_contractor_technician_id and c.status = 'final' and c.reimbursement_amount > 0
        and (ad.id is null or st.status = 'reserved')), '[]'::jsonb));
end;
$$;

-- The contractors list also holds contractors whose only money is a ready copper reimbursement.
create or replace function public.inst_read_settlement_overview(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return jsonb_build_object(
    'settlements', coalesce((select jsonb_agg(jsonb_build_object('settlementId', s.id, 'contractorTechnicianId', s.contractor_technician_id,
        'status', s.status, 'number', s.number, 'periodStart', s.period_start, 'periodEnd', s.period_end,
        'netTotal', public.inst_money(s.net_total), 'version', s.version) order by s.id desc)
      from public.installation_settlements s where s.status in ('draft', 'reserved')), '[]'::jsonb),
    'suggestedDeductions', (select count(*) from public.installation_contractor_deductions d where d.status = 'suggested'),
    'contractors', coalesce((select jsonb_agg(jsonb_build_object('contractorTechnicianId', c.c, 'cycle', public.inst_settlement_cycle(c.c),
        'awaitingCount', c.awaiting, 'readyCount', c.ready, 'copperReadyCount', c.copper_count,
        'copperReadyTotal', public.inst_money(c.copper_total)) order by c.c) from (
        select k.c, coalesce(p.awaiting, 0) awaiting, coalesce(p.ready, 0) ready, coalesce(q.n, 0) copper_count, coalesce(q.t, 0) copper_total
        from (select a.contractor_technician_id c from public.installation_accruals a
                where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id is not null
              union
              select x.contractor_technician_id from public.installation_copper_claims x
                where x.status = 'final' and x.reimbursement_amount > 0
                  and not exists (select 1 from public.installation_settlement_additions ad where ad.copper_claim_id = x.id and ad.active)) k
        left join (select a.contractor_technician_id c,
            count(*) filter (where public.inst_pay_status(a.id) = 'awaiting_collection') awaiting,
            count(*) filter (where public.inst_pay_status(a.id) = 'ready') ready
          from public.installation_accruals a where a.side = 'pay' and a.status = 'approved' and a.contractor_technician_id is not null
          group by 1) p on p.c = k.c
        left join (select x.contractor_technician_id c, count(*) n, sum(x.reimbursement_amount) t
          from public.installation_copper_claims x
          where x.status = 'final' and x.reimbursement_amount > 0
            and not exists (select 1 from public.installation_settlement_additions ad where ad.copper_claim_id = x.id and ad.active)
          group by 1) q on q.c = k.c) c), '[]'::jsonb));
end;
$$;

-- Keep this block last: later copper tasks append their function signatures to the array.
do $$
declare fn text;
begin
  foreach fn in array array['inst_copper_order_parties(bigint)',
    'inst_copper_record_preflight(bigint, bigint)',
    'inst_record_copper_claim(bigint, text, text, bigint, text, uuid, text, bigint, text)',
    'inst_cancel_copper_claim(bigint, integer, text, bigint)',
    'inst_submit_copper_claim(bigint, integer, text, uuid, text, bigint, text)',
    'inst_record_copper_decision(bigint, integer, text, text, text, uuid, text, bigint, text)',
    'inst_finalize_copper_claim(bigint, integer, text, text, uuid, text, bigint, text)',
    'inst_copper_additions_ready(bigint, date)',
    'inst_create_copper_invoice(jsonb, text, uuid, text, bigint, text)',
    'inst_record_copper_invoice_number(bigint, integer, text, uuid, text, bigint, text)',
    'inst_cancel_copper_invoice(bigint, integer, text, bigint)',
    'inst_copper_claim_row(bigint)',
    'inst_read_copper_claims(bigint, jsonb, bigint, integer)',
    'inst_read_copper_claim(bigint, bigint)',
    'inst_read_technician_copper_claims(bigint, bigint)',
    'inst_copper_invoice_row(public.installation_copper_invoices)',
    'inst_read_copper_invoices(bigint, bigint, integer)',
    'inst_read_copper_invoice(bigint, bigint)',
    'fin_attach_file(text, text, text, text, integer, text, bigint, text)',
    'inst_read_contractor_pay(bigint, bigint, bigint, integer)',
    'inst_read_settlement_overview(bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
