-- supabase/migrations/20261209094500_aw_buyer_commands.sql
-- Company buyer assignment, company approval (where a company request's price locks) and the technician's
-- cancellation request and its decline by the accountant. The buyer (customer_account_id, branch_id) is frozen once price_locked_at is set, so
-- the buyer is assigned only while the request is unlocked. Each command bumps aw_requests.version once.

set lock_timeout = '5s';

create or replace function public.aw_assign_buyer(
  p_request_id bigint, p_expected_version integer, p_customer_account_id bigint, p_branch_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; acct public.customer_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_assign_buyer', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.buyer_kind <> 'company' or r.price_locked_at is not null
     or r.status not in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval') then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if p_customer_account_id is null then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into acct from public.customer_accounts where id = p_customer_account_id for share;
  if not found or acct.kind <> 'company' then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if acct.status <> 'active' then raise exception 'FIN_ACCOUNT_NEEDS_REVIEW' using errcode = 'PT409'; end if;
  -- An increase keeps the buyer of its root request (the submit copied it); the account cannot be moved away from the root.
  if r.parent_request_id is not null and acct.id is distinct from
     (select q.customer_account_id from public.aw_requests q where q.id = r.parent_request_id) then
    raise exception 'AW_BUYER_ROOT_MISMATCH' using errcode = 'PT409'; end if;
  if p_branch_id is not null and not exists (select 1 from public.customer_account_branches
      where id = p_branch_id and customer_account_id = acct.id and status = 'active' for share) then
    raise exception 'FIN_BRANCH_NOT_FOUND' using errcode = 'P0001'; end if;
  update public.aw_requests set customer_account_id = acct.id, branch_id = p_branch_id, version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'buyer_assigned', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('customerAccountId', acct.id, 'branchId', p_branch_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_assign_buyer', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_record_company_approval(
  p_request_id bigint, p_expected_version integer, p_representative_name text, p_approved_gross text, p_reference text,
  p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; approved numeric; rep text := btrim(coalesce(p_representative_name, ''));
  ref text := btrim(coalesce(p_reference, '')); acct public.customer_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_company_approval', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.buyer_kind <> 'company' or r.price_locked_at is not null or r.status <> 'awaiting_company_approval' then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.customer_account_id is null then raise exception 'AW_BUYER_REQUIRED' using errcode = 'PT409'; end if;
  select * into acct from public.customer_accounts where id = r.customer_account_id for share;
  if not found or acct.status <> 'active' then raise exception 'FIN_ACCOUNT_NEEDS_REVIEW' using errcode = 'PT409'; end if;
  if length(rep) not between 2 and 200 or length(ref) not between 2 and 200 then
    raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  approved := public.aw_parse_money(p_approved_gross);
  if approved < r.gross_total then raise exception 'AW_APPROVAL_BELOW_DUE' using errcode = 'P0001'; end if;
  if p_evidence_file_id is not null and not exists (
      select 1 from public.finance_files where id = p_evidence_file_id and purpose = 'company_approval') then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001'; end if;
  begin
    insert into public.aw_company_approvals (request_id, representative_name, approved_gross, reference, evidence_file_id, recorded_by_user_id)
      values (r.id, rep, approved, ref, p_evidence_file_id, p_actor_user_id);
  exception
    when unique_violation then raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
    when check_violation then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'company_approved', r.status, 'ready_to_execute', p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('approvedGross', to_char(approved, 'FM9999999990.00'), 'reference', ref, 'evidenceFileId', p_evidence_file_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_company_approval', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_request_cancellation(
  p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_request_cancellation', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if length(reason) > 1000 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval') then
    -- Money already recorded against the request must go through the refund path, never a silent cancel.
    if exists (select 1 from public.finance_customer_receipts where request_id = r.id) then
      raise exception 'AW_RECEIPT_EXISTS' using errcode = 'PT409'; end if;
    update public.aw_requests set status = 'canceled_before_payment', cancel_reason = reason, version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'canceled_before_payment', r.status, 'canceled_before_payment', p_actor_user_id, 'technician',
      reason, p_worker_request_id, '{}'::jsonb);
  elsif r.status = 'ready_to_execute' and r.cancellation_requested_at is null then
    update public.aw_requests set cancellation_requested_at = now(), cancellation_request_reason = reason, version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'cancellation_requested', r.status, r.status, p_actor_user_id, 'technician',
      reason, p_worker_request_id, '{}'::jsonb);
  else
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_request_cancellation', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

create or replace function public.aw_decline_cancellation(
  p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_decline_cancellation', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  -- A cancellation request is a flag on a ready_to_execute request, not a status: declining clears the flag and the
  -- request keeps the status it had (no transition), so execution reporting and increases are possible again.
  if r.status <> 'ready_to_execute' or r.cancellation_requested_at is null then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if length(reason) > 1000 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  update public.aw_requests set cancellation_requested_at = null, cancellation_request_reason = '', version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'cancellation_declined', r.status, r.status, p_actor_user_id, 'accountant',
    reason, p_worker_request_id, jsonb_build_object('requestedAt', r.cancellation_requested_at, 'requestReason', r.cancellation_request_reason));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_decline_cancellation', p_fingerprint, public.aw_request_result(r.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_assign_buyer', 'aw_record_company_approval', 'aw_request_cancellation', 'aw_decline_cancellation')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
