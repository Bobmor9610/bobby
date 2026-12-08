-- supabase/migrations/20261209095000_fin_collection_commands.sql
-- One full payment per request, equal to the final due to the halala (spec line 97). A mismatch raises
-- before any row is written. Collection from an individual locks the price (spec line 11) in the same
-- UPDATE that moves the request to ready_to_execute (one version bump). Lock order: bank transaction
-- (source) first, then the request. Each command writes one event row and one audit_logs row.

set lock_timeout = '5s';

create or replace function public.fin_mark_payable_ready(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.contractor_payables set status = 'ready', ready_at = now(), version = version + 1, updated_at = now()
   where request_id = p_request_id and status = 'awaiting_funds' and amount > 0;
end;
$$;

create or replace function public.fin_record_contractor_collection(
  p_request_id bigint, p_expected_version integer, p_amount text, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; amount numeric; tech_id bigint; receipt public.finance_customer_receipts%rowtype;
  late_minutes integer; is_late boolean;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_contractor_collection', p_fingerprint);
  if replay is not null then return replay; end if;
  r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation') then
    raise exception 'AW_COLLECTION_BLOCKED_PENDING_DECISION' using errcode = 'PT409'; end if;
  if exists (select 1 from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified')) then
    raise exception 'AW_ALREADY_PAID' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_payment' or r.buyer_kind <> 'individual' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if r.contractor_technician_id is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
  amount := public.aw_parse_money(p_amount);
  if amount <> r.gross_total then raise exception 'AW_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if p_received_at is null or p_received_at > now() + interval '5 minutes' or p_received_at < now() - interval '30 days' then
    raise exception 'AW_RECEIVED_AT_INVALID' using errcode = 'P0001'; end if;
  select id into tech_id from public.technicians where user_id = p_actor_user_id order by id limit 1;
  select s.late_collection_minutes into late_minutes from public.finance_settings s where s.id;
  is_late := now() - p_received_at > make_interval(mins => coalesce(late_minutes, 30));
  begin
    insert into public.finance_customer_receipts (request_id, method, amount, received_at, recorded_at, late_recording,
      received_by_technician_id, recorded_by_user_id, status)
    values (r.id, 'contractor_collected', amount, p_received_at, now(), is_late,
      coalesce(tech_id, r.technician_id), p_actor_user_id, 'recorded')
    returning * into receipt;
  exception when unique_violation then raise exception 'AW_ALREADY_PAID' using errcode = 'PT409';
  end;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'collected', amount, 'receipt', receipt.id);
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r.id, r.contractor_technician_id, r.gross_total, r.vat_total, r.gross_total - r.vat_total, r.gross_total - r.vat_total,
      case when r.gross_total - r.vat_total > 0 then 'awaiting_funds' else 'canceled' end);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'collected_by_contractor', r.status, 'ready_to_execute', p_actor_user_id, 'technician', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'amount', to_char(amount, 'FM9999999990.00'), 'receivedAt', p_received_at, 'lateRecording', is_late));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_contractor_collection', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id, 'lateRecording', is_late));
end;
$$;

create or replace function public.fin_record_bank_transaction(
  p_direction text, p_value_date date, p_amount text, p_bank_reference text, p_counterparty text, p_purpose text,
  p_customer_account_id bigint, p_contractor_technician_id bigint, p_evidence_file_id bigint,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; t public.finance_bank_transactions%rowtype; resolved bigint; ref text; amt numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_bank_transaction', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_value_date is null or p_value_date > (now() at time zone 'Asia/Riyadh')::date then
    raise exception 'FIN_VALUE_DATE_INVALID' using errcode = 'P0001'; end if;
  if p_contractor_technician_id is not null then
    resolved := public.aw_contractor_for_technician(p_contractor_technician_id);
    if resolved is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
    if resolved <> p_contractor_technician_id then raise exception 'FIN_CONTRACTOR_INVALID' using errcode = 'P0001'; end if;
  end if;
  -- One real transfer is one row: the reference is normalized (alphanumerics only, upper case) and the duplicate check ignores purpose
  -- (direction stays in it, an incoming and an outgoing transfer may share a reference).
  ref := upper(regexp_replace(coalesce(p_bank_reference, ''), '[^[:alnum:]]', '', 'g'));
  if ref = '' then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_amount);
  if p_direction is not null then
    perform pg_advisory_xact_lock(hashtextextended('fin_bank_txn:' || p_direction || ':' || p_value_date::text || ':' || amt::text || ':' || ref, 0));
    if exists (select 1 from public.finance_bank_transactions
                where direction = p_direction and value_date = p_value_date and amount = amt and bank_reference = ref) then
      raise exception 'FIN_BANK_TRANSACTION_EXISTS' using errcode = 'PT409'; end if;
  end if;
  begin
    insert into public.finance_bank_transactions (direction, value_date, amount, bank_reference, counterparty, purpose,
      customer_account_id, contractor_technician_id, evidence_file_id, recorded_by_user_id)
    values (p_direction, p_value_date, amt, ref, left(btrim(coalesce(p_counterparty, '')), 300),
      p_purpose, p_customer_account_id, p_contractor_technician_id, p_evidence_file_id, p_actor_user_id)
    returning * into t;
  exception
    when unique_violation then raise exception 'FIN_BANK_TRANSACTION_EXISTS' using errcode = 'PT409';
    when check_violation or foreign_key_violation or not_null_violation or string_data_right_truncation or numeric_value_out_of_range then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('bank_transaction', t.id, null, 'recorded', p_actor_user_id, 'accountant',
    jsonb_build_object('direction', t.direction, 'amount', to_char(t.amount, 'FM9999999990.00'), 'purpose', t.purpose, 'valueDate', t.value_date), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_bank_transaction', p_fingerprint,
    jsonb_build_object('id', t.id, 'available', to_char(coalesce(public.fin_source_available('bank_transaction', t.id), 0), 'FM9999999990.00')));
end;
$$;

create or replace function public.fin_verify_direct_transfer(
  p_request_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; t public.finance_bank_transactions%rowtype; receipt public.finance_customer_receipts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_verify_direct_transfer', p_fingerprint);
  if replay is not null then return replay; end if;
  -- Source first (bank transaction), then the request.
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose <> 'customer_receipt' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  r := public.aw_lock_request(p_request_id, p_expected_version);
  if r.status in ('pricing_pending', 'awaiting_customer_confirmation') then
    raise exception 'AW_COLLECTION_BLOCKED_PENDING_DECISION' using errcode = 'PT409'; end if;
  if exists (select 1 from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified')) then
    raise exception 'AW_ALREADY_PAID' using errcode = 'PT409'; end if;
  if r.status <> 'awaiting_payment' or r.buyer_kind <> 'individual' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if r.contractor_technician_id is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
  if public.fin_source_available('bank_transaction', t.id) is distinct from t.amount then
    raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> r.gross_total then raise exception 'FIN_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
  if p_received_at is null or p_received_at > now() + interval '5 minutes'
     or (p_received_at at time zone 'Asia/Riyadh')::date <> t.value_date then
    raise exception 'AW_RECEIVED_AT_INVALID' using errcode = 'P0001'; end if;
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, late_recording, recorded_by_user_id, status,
    verified_at, verified_by_user_id, bank_transaction_id)
  values (r.id, 'direct_transfer', t.amount, p_received_at, false, p_actor_user_id, 'verified', now(), p_actor_user_id, t.id)
  returning * into receipt;
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status, ready_at)
    values (r.id, r.contractor_technician_id, r.gross_total, r.vat_total, r.gross_total - r.vat_total, r.gross_total - r.vat_total,
      case when r.gross_total - r.vat_total > 0 then 'ready' else 'canceled' end,
      case when r.gross_total - r.vat_total > 0 then now() end);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'direct_transfer_verified', r.status, 'ready_to_execute', p_actor_user_id, 'accountant', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'bankTransactionId', t.id, 'amount', to_char(t.amount, 'FM9999999990.00')));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_verify_direct_transfer', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id));
end;
$$;

create or replace function public.fin_match_contractor_remittance(
  p_bank_transaction_id bigint, p_request_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; t public.finance_bank_transactions%rowtype;
  receipt public.finance_customer_receipts%rowtype; m public.contractor_remittances%rowtype; balance numeric;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_match_contractor_remittance', p_fingerprint);
  if replay is not null then return replay; end if;
  -- Source first (bank transaction), then the request.
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found or t.direction <> 'in' or t.purpose <> 'contractor_remittance' then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  select * into r from public.aw_requests where id = p_request_id for update;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if t.contractor_technician_id is distinct from r.contractor_technician_id then
    raise exception 'FIN_REMITTANCE_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
  if public.fin_source_available('bank_transaction', t.id) is distinct from t.amount then
    raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  select * into receipt from public.finance_customer_receipts
   where request_id = r.id and status = 'recorded' and method = 'contractor_collected' for update;
  if not found then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if exists (select 1 from public.finance_refunds where request_id = r.id and payer = 'contractor' and status <> 'executed') then
    raise exception 'FIN_REFUND_PENDING' using errcode = 'PT409'; end if;
  balance := public.aw_custody_balance(r.id);
  if balance <= 0 or t.amount <> balance then raise exception 'FIN_REMITTANCE_AMOUNT_MISMATCH' using errcode = 'PT409'; end if;
  if t.value_date < (receipt.received_at at time zone 'Asia/Riyadh')::date then
    raise exception 'FIN_REMITTANCE_DATE_MISMATCH' using errcode = 'PT409'; end if;
  begin
    insert into public.contractor_remittances (request_id, receipt_id, bank_transaction_id, amount, matched_by_user_id)
      values (r.id, receipt.id, t.id, t.amount, p_actor_user_id) returning * into m;
  exception when unique_violation then raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409';
  end;
  insert into public.contractor_custody_entries (contractor_technician_id, request_id, kind, amount, source_kind, source_id)
    values (r.contractor_technician_id, r.id, 'remitted', t.amount, 'remittance', m.id);
  update public.finance_customer_receipts set status = 'verified', verified_at = now(), verified_by_user_id = p_actor_user_id, version = version + 1
    where id = receipt.id;
  perform public.fin_mark_payable_ready(r.id);
  perform public.aw_append_event(r.id, 'remittance_matched', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
    jsonb_build_object('remittanceId', m.id, 'bankTransactionId', t.id, 'receiptId', receipt.id, 'amount', to_char(t.amount, 'FM9999999990.00')));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_match_contractor_remittance', p_fingerprint,
    jsonb_build_object('remittanceId', m.id, 'requestId', r.id, 'receiptStatus', 'verified'));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_mark_payable_ready', 'fin_record_contractor_collection', 'fin_record_bank_transaction',
      'fin_verify_direct_transfer', 'fin_match_contractor_remittance')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
