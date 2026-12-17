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
revoke all on public.installation_copper_claims, public.installation_copper_claim_events from public, anon, authenticated;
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

-- Keep this block last: later copper tasks append their function signatures to the array.
do $$
declare fn text;
begin
  foreach fn in array array['inst_copper_order_parties(bigint)',
    'inst_record_copper_claim(bigint, text, text, bigint, text, uuid, text, bigint, text)',
    'inst_cancel_copper_claim(bigint, integer, text, bigint)',
    'inst_submit_copper_claim(bigint, integer, text, uuid, text, bigint, text)',
    'inst_record_copper_decision(bigint, integer, text, text, text, uuid, text, bigint, text)',
    'inst_finalize_copper_claim(bigint, integer, text, text, uuid, text, bigint, text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
