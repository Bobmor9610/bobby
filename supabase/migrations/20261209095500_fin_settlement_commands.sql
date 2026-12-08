-- supabase/migrations/20261209095500_fin_settlement_commands.sql
-- Spec «إلغاء العمل بعد الدفع وقبل التنفيذ» and «تحصيل المقاول وتسويته»: refund the actual payment,
-- linked to the original receipt and never twice; reduce an unpaid payable or open a receivable on the
-- contractor for the net share already paid out (only that request's share of a combined payout).
-- Lock order: source (bank transaction) first, then the request, then the refund/receipt/payable.
-- Each command writes one event row and one audit_logs row: request-linked refunds write their single
-- event to aw_request_events (refund id in metadata); refunds without a request write to finance_events.

set lock_timeout = '5s';

create or replace function public.fin_refund_json(p_refund_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'requestId', f.request_id, 'receiptId', f.receipt_id, 'scope', f.scope, 'scopeDetail', f.scope_detail,
    'amount', to_char(f.amount, 'FM9999999990.00'), 'netAmount', to_char(f.net_amount, 'FM9999999990.00'),
    'vatAmount', to_char(f.vat_amount, 'FM9999999990.00'), 'payer', f.payer, 'status', f.status, 'version', f.version,
    'reason', f.reason, 'approvedAt', f.approved_at, 'proofFileId', f.proof_file_id, 'bankTransactionId', f.bank_transaction_id,
    'executedAt', f.executed_at)
  from public.finance_refunds f where f.id = p_refund_id;
$$;

-- Caller holds the request lock. Refund (customer paid) and payable reduction are both derived from the
-- same net/gross pair; the contractor payable follows net_of_vat_v1 (it shrinks by the net share only).
create or replace function public.fin_apply_reduction(
  p_request_id bigint, p_gross numeric, p_net numeric, p_reason_kind text, p_scope text, p_scope_detail jsonb,
  p_reason text, p_actor_user_id bigint)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype; receipt public.finance_customer_receipts%rowtype; p public.contractor_payables%rowtype;
  refund_id bigint; refunded numeric; item_id bigint; receivable_sum numeric; reason text := btrim(coalesce(p_reason, ''));
begin
  select * into r from public.aw_requests where id = p_request_id;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_gross is null or p_net is null or p_gross < 0 or p_net < 0 or p_net > p_gross
     or p_reason_kind is null or p_reason_kind not in ('line_cancel', 'full_cancel', 'quantity_correction')
     or p_scope is null or p_scope not in ('full', 'partial')
     or length(reason) not between 3 and 1000 then
    raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001';
  end if;
  select * into receipt from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified') for update;
  select * into p from public.contractor_payables where request_id = r.id for update;
  if p_net > 0 and p.id is not null then
    if p.status = 'in_batch' then
      raise exception 'FIN_PAYABLE_IN_DRAFT_BATCH' using errcode = 'PT409';
    elsif p.status in ('awaiting_funds', 'ready') and p_net > p.amount then
      raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001';
    elsif p.status = 'paid' then
      select i.id into item_id from public.contractor_payout_batch_items i
        join public.contractor_payout_batches b on b.id = i.batch_id
       where i.payable_id = p.id and i.active and b.status = 'transferred';
      select coalesce(sum(amount), 0) into receivable_sum from public.contractor_receivables where request_id = r.id;
      if item_id is null then raise exception 'FIN_PAYOUT_ITEM_MISSING' using errcode = 'PT409'; end if;
      if receivable_sum + p_net > p.amount then raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001'; end if;
    end if;
  end if;
  if receipt.id is not null and p_gross > 0 then
    select coalesce(sum(amount), 0) into refunded from public.finance_refunds where receipt_id = receipt.id;
    if refunded + p_gross > receipt.amount then raise exception 'FIN_REFUND_EXCEEDS_PAID' using errcode = 'PT409'; end if;
    insert into public.finance_refunds (request_id, receipt_id, scope, scope_detail, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
      values (r.id, receipt.id, p_scope, coalesce(p_scope_detail, '{}'::jsonb), p_gross, p_net, p_gross - p_net,
        case when receipt.status = 'recorded' then 'contractor' else 'company' end, 'approved', reason, p_actor_user_id)
      returning id into refund_id;
  end if;
  if p_net > 0 and p.id is not null then
    if p.status in ('awaiting_funds', 'ready') then
      insert into public.contractor_payable_adjustments (payable_id, amount, reason_kind, source_id) values (p.id, p_net, p_reason_kind, refund_id);
      update public.contractor_payables set amount = amount - p_net,
        status = case when amount - p_net = 0 then 'canceled' else status end, version = version + 1, updated_at = now()
       where id = p.id;
    elsif p.status = 'paid' then
      insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind)
        values (p.contractor_technician_id, r.id, item_id, p_net, p_reason_kind);
    end if;
  end if;
  return refund_id;
end;
$$;

-- Caller holds the request lock and has already marked the refund executed. Writes the command's single
-- event: the request timeline when the refund belongs to a request, finance_events otherwise.
create or replace function public.fin_after_refund_executed(p_refund_id bigint, p_actor_user_id bigint, p_actor_role text, p_worker_request_id text)
returns void language plpgsql security invoker set search_path = '' as $$
declare f public.finance_refunds%rowtype; r public.aw_requests%rowtype; closes boolean;
begin
  select * into f from public.finance_refunds where id = p_refund_id;
  if f.request_id is null then
    perform public.fin_append_event('refund', f.id, null, 'executed', p_actor_user_id, p_actor_role,
      jsonb_build_object('amount', to_char(f.amount, 'FM9999999990.00'), 'payer', f.payer), p_worker_request_id);
    return;
  end if;
  select * into r from public.aw_requests where id = f.request_id;
  closes := r.status = 'cancellation_pending_refund'
    and not exists (select 1 from public.finance_refunds x where x.request_id = r.id and x.status <> 'executed');
  if closes then
    update public.aw_requests set status = 'canceled_refunded', version = version + 1 where id = r.id;
  end if;
  perform public.aw_append_event(r.id, case when closes then 'canceled_refunded' else 'refund_executed' end, r.status,
    case when closes then 'canceled_refunded' else r.status end, p_actor_user_id, p_actor_role, '', p_worker_request_id,
    jsonb_build_object('refundId', f.id, 'amount', to_char(f.amount, 'FM9999999990.00'), 'payer', f.payer));
end;
$$;

create or replace function public.aw_cancel_request(
  p_request_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; role_name text; r public.aw_requests%rowtype; reason text := btrim(coalesce(p_reason, ''));
  receipt public.finance_customer_receipts%rowtype; has_receipt boolean; refund_id bigint; next_status text;
  refunded_gross numeric; refunded_net numeric; gross numeric; net numeric;
begin
  role_name := public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_cancel_request', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.parent_request_id is null and exists (select 1 from public.aw_requests c where c.parent_request_id = r.id
      and c.status not in ('closed', 'canceled_before_payment', 'canceled_refunded')) then
    raise exception 'AW_OPEN_INCREASE_EXISTS' using errcode = 'PT409'; end if;
  if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  if length(reason) > 1000 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into receipt from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified') for update;
  has_receipt := found;
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval') then
    -- Recorded money must go through the refund path, never a silent cancel.
    if has_receipt then raise exception 'AW_RECEIPT_EXISTS' using errcode = 'PT409'; end if;
    next_status := 'canceled_before_payment';
    update public.aw_requests set status = next_status, cancel_reason = reason, version = version + 1 where id = r.id;
  elsif r.status = 'ready_to_execute' and not has_receipt then
    next_status := 'canceled_before_payment';
    update public.aw_requests set status = next_status, cancel_reason = reason, version = version + 1 where id = r.id;
  elsif r.status = 'ready_to_execute' then
    next_status := 'cancellation_pending_refund';
    select coalesce(sum(amount), 0), coalesce(sum(net_amount), 0) into refunded_gross, refunded_net
      from public.finance_refunds where receipt_id = receipt.id;
    gross := receipt.amount - refunded_gross;
    net := greatest(least(r.net_total - refunded_net, gross), 0);
    refund_id := public.fin_apply_reduction(r.id, gross, net, 'full_cancel', 'full',
      jsonb_build_object('requestNumber', r.request_number), reason, p_actor_user_id);
    if refund_id is null then raise exception 'AW_NOTHING_TO_REFUND' using errcode = 'PT409'; end if;
    update public.aw_requests set status = next_status, cancel_reason = reason, final_net_total = 0, final_vat_total = 0,
      final_gross_total = 0, version = version + 1 where id = r.id;
  elsif r.status in ('execution_reported', 'execution_approved', 'closed') then
    raise exception 'AW_EXECUTED_CANNOT_CANCEL' using errcode = 'PT409';
  else
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  perform public.aw_append_event(r.id, 'canceled', r.status, next_status, p_actor_user_id, role_name, reason, p_worker_request_id,
    jsonb_build_object('refundId', refund_id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_cancel_request', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('refund', case when refund_id is null then null else public.fin_refund_json(refund_id) end));
end;
$$;

create or replace function public.fin_record_refund_proof(
  p_refund_id bigint, p_expected_version integer, p_proof_file_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype; r public.aw_requests%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_refund_proof', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found or f.request_id is null then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  r := public.aw_lock_request_for_technician(f.request_id, p_actor_user_id);
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if p_expected_version is null or f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'contractor' or f.status <> 'approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if p_proof_file_id is null or not exists (select 1 from public.finance_files
      where id = p_proof_file_id and purpose = 'refund_proof' and uploaded_by_user_id = p_actor_user_id) then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.finance_refunds where proof_file_id = p_proof_file_id) then
    raise exception 'FIN_FILE_ALREADY_USED' using errcode = 'PT409'; end if;
  update public.finance_refunds set status = 'executed_pending_verification', proof_file_id = p_proof_file_id,
    proof_recorded_by_user_id = p_actor_user_id, proof_recorded_at = now(), version = version + 1 where id = f.id;
  perform public.aw_append_event(r.id, 'refund_proof_recorded', r.status, r.status, p_actor_user_id, 'technician', '', p_worker_request_id,
    jsonb_build_object('refundId', f.id, 'proofFileId', p_proof_file_id, 'amount', to_char(f.amount, 'FM9999999990.00')));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_refund_proof', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

create or replace function public.fin_verify_contractor_refund(
  p_refund_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype; r public.aw_requests%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_verify_contractor_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found or f.request_id is null then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into r from public.aw_requests where id = f.request_id for update;
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if p_expected_version is null or f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'contractor' or f.status <> 'executed_pending_verification' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.contractor_technician_id is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
  if public.aw_custody_balance(r.id) < f.amount then raise exception 'FIN_CUSTODY_NEGATIVE' using errcode = 'PT409'; end if;
  update public.finance_refunds set status = 'executed', executed_by_user_id = p_actor_user_id, executed_at = now(), version = version + 1 where id = f.id;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'refunded_to_customer', f.amount, 'refund', f.id);
  perform public.fin_after_refund_executed(f.id, p_actor_user_id, 'accountant', p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_verify_contractor_refund', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

create or replace function public.fin_execute_company_refund(
  p_refund_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; f public.finance_refunds%rowtype; t public.finance_bank_transactions%rowtype; used numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_execute_company_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into f from public.finance_refunds where id = p_refund_id;
  if not found then raise exception 'FIN_REFUND_NOT_FOUND' using errcode = 'P0001'; end if;
  -- Source first (bank transaction), then the request, then the refund.
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'out' or t.purpose <> 'customer_refund' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if f.request_id is not null then perform 1 from public.aw_requests where id = f.request_id for update; end if;
  select * into f from public.finance_refunds where id = p_refund_id for update;
  if p_expected_version is null or f.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if f.payer <> 'company' or f.status <> 'approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  -- fin_source_available covers incoming transfers only; an outgoing refund transfer is available while no refund is bound to it.
  select t.amount - coalesce(sum(x.amount), 0) into used from public.finance_refunds x where x.bank_transaction_id = t.id;
  if used is distinct from t.amount then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> f.amount then raise exception 'FIN_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if t.value_date < (f.approved_at at time zone 'Asia/Riyadh')::date then raise exception 'FIN_REFUND_DATE_MISMATCH' using errcode = 'PT409'; end if;
  begin
    update public.finance_refunds set status = 'executed', bank_transaction_id = t.id, executed_by_user_id = p_actor_user_id, executed_at = now(),
      version = version + 1 where id = f.id;
  exception when unique_violation then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409';
  end;
  perform public.fin_after_refund_executed(f.id, p_actor_user_id, 'accountant', p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_execute_company_refund', p_fingerprint, public.fin_refund_json(f.id));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_refund_json', 'fin_apply_reduction', 'fin_after_refund_executed', 'aw_cancel_request',
      'fin_record_refund_proof', 'fin_verify_contractor_refund', 'fin_execute_company_refund')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
