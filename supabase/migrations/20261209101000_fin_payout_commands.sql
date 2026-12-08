-- supabase/migrations/20261209101000_fin_payout_commands.sql
-- Spec: AW payouts are a transfer separate from installation payouts; several ready payables of one
-- contractor go in one transfer equal to their sum minus offsets; a paid payable never enters a later batch.
-- Receivables from canceled paid work are offset from later AW batches or recorded as a manual
-- installation offset with an external reference (installation payables are outside RentIT).
-- Ledger edges used: payable ready>in_batch, in_batch>paid, in_batch>ready; batch draft>transferred|canceled;
-- receivable open>partially_offset|settled, partially_offset>settled. A draft batch only RESERVES receivable
-- balance (fin_receivable_remaining); the receivable status moves only on a transferred batch or a manual
-- offset, so no backwards edge is ever needed when a draft batch is canceled.
-- Lock order: bank transaction, batch, payables (by id), receivables (by id).

set lock_timeout = '5s';

create or replace function public.fin_receivable_remaining(p_receivable_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select r.amount - coalesce((select sum(o.amount) from public.contractor_receivable_offsets o
      left join public.contractor_payout_batches b on b.id = o.batch_id
     where o.receivable_id = r.id and (o.kind = 'installation_manual' or b.status <> 'canceled')), 0)
  from public.contractor_receivables r where r.id = p_receivable_id;
$$;

-- Caller holds no lock requirement; this locks the receivable. Status follows APPLIED offsets only
-- (transferred batches and manual installation offsets); draft batches merely reserve balance.
create or replace function public.fin_refresh_receivable(p_receivable_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.contractor_receivables%rowtype; applied numeric; new_status text;
begin
  select * into r from public.contractor_receivables where id = p_receivable_id for update;
  if not found then return; end if;
  select coalesce(sum(o.amount), 0) into applied from public.contractor_receivable_offsets o
    left join public.contractor_payout_batches b on b.id = o.batch_id
   where o.receivable_id = r.id and (o.kind = 'installation_manual' or b.status = 'transferred');
  new_status := case when applied >= r.amount then 'settled' when applied = 0 then 'open' else 'partially_offset' end;
  if new_status <> r.status then
    update public.contractor_receivables set status = new_status, version = version + 1 where id = r.id;
  end if;
end;
$$;

create or replace function public.fin_batch_json(p_batch_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'contractorTechnicianId', b.contractor_technician_id, 'kind', b.kind, 'status', b.status, 'version', b.version,
    'itemsTotal', to_char(b.items_total, 'FM9999999990.00'), 'offsetsTotal', to_char(b.offsets_total, 'FM9999999990.00'),
    'transferAmount', to_char(b.transfer_amount, 'FM9999999990.00'), 'bankTransactionId', b.bank_transaction_id,
    'createdByUserId', b.created_by_user_id, 'confirmedByUserId', b.confirmed_by_user_id, 'cancelReason', b.cancel_reason,
    'createdAt', b.created_at, 'transferredAt', b.transferred_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('payableId', i.payable_id, 'requestId', p.request_id,
        'requestNumber', q.request_number, 'amount', to_char(i.amount, 'FM9999999990.00'), 'active', i.active) order by i.id)
      from public.contractor_payout_batch_items i join public.contractor_payables p on p.id = i.payable_id
      join public.aw_requests q on q.id = p.request_id where i.batch_id = b.id), '[]'::jsonb),
    'offsets', coalesce((select jsonb_agg(jsonb_build_object('receivableId', o.receivable_id, 'amount', to_char(o.amount, 'FM9999999990.00')) order by o.id)
      from public.contractor_receivable_offsets o where o.batch_id = b.id), '[]'::jsonb))
  from public.contractor_payout_batches b where b.id = p_batch_id;
$$;

create or replace function public.fin_create_payout_batch(
  p_contractor_technician_id bigint, p_payable_ids bigint[], p_offsets jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; p public.contractor_payables%rowtype; items numeric := 0; offs numeric := 0; e jsonb; agg record;
  rv public.contractor_receivables%rowtype; batch public.contractor_payout_batches%rowtype; offs_in jsonb := coalesce(p_offsets, '[]'::jsonb);
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_create_payout_batch', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_contractor_technician_id is null or p_payable_ids is null or cardinality(p_payable_ids) not between 1 and 100
     or array_position(p_payable_ids, null) is not null
     or cardinality(p_payable_ids) <> (select count(distinct x) from unnest(p_payable_ids) x)
     or jsonb_typeof(offs_in) <> 'array' or jsonb_array_length(offs_in) > 100 then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for e in select value from jsonb_array_elements(offs_in) loop
    if jsonb_typeof(e) <> 'object' or coalesce(e->>'receivableId', '') !~ '^[0-9]{1,18}$' or jsonb_typeof(e->'amount') <> 'string' then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    perform public.aw_parse_money(e->>'amount');
  end loop;
  for p in select * from public.contractor_payables where id = any(p_payable_ids) order by id for update loop
    if p.contractor_technician_id is distinct from p_contractor_technician_id then raise exception 'FIN_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
    if p.status <> 'ready' or p.amount <= 0 then raise exception 'FIN_PAYABLE_NOT_READY' using errcode = 'PT409'; end if;
    items := items + p.amount;
  end loop;
  if (select count(*) from public.contractor_payables where id = any(p_payable_ids)) <> cardinality(p_payable_ids) then
    raise exception 'FIN_PAYABLE_NOT_READY' using errcode = 'PT409'; end if;
  for agg in select (x->>'receivableId')::bigint as receivable_id, sum(public.aw_parse_money(x->>'amount')) as amount
      from jsonb_array_elements(offs_in) x group by 1 order by 1 loop
    select * into rv from public.contractor_receivables where id = agg.receivable_id for update;
    if not found then raise exception 'FIN_RECEIVABLE_NOT_FOUND' using errcode = 'P0001'; end if;
    if rv.contractor_technician_id is distinct from p_contractor_technician_id then
      raise exception 'FIN_CONTRACTOR_MISMATCH' using errcode = 'PT409'; end if;
    if agg.amount <= 0 or agg.amount > public.fin_receivable_remaining(rv.id) then
      raise exception 'FIN_OFFSET_EXCEEDS_RECEIVABLE' using errcode = 'PT409'; end if;
    offs := offs + agg.amount;
  end loop;
  if items - offs <= 0 then raise exception 'FIN_BATCH_TOTAL_INVALID' using errcode = 'P0001'; end if;
  insert into public.contractor_payout_batches (contractor_technician_id, items_total, offsets_total, transfer_amount, status, created_by_user_id)
    values (p_contractor_technician_id, items, offs, items - offs, 'draft', p_actor_user_id) returning * into batch;
  insert into public.contractor_payout_batch_items (batch_id, payable_id, amount)
    select batch.id, cp.id, cp.amount from public.contractor_payables cp where cp.id = any(p_payable_ids) order by cp.id;
  update public.contractor_payables set status = 'in_batch', version = version + 1, updated_at = now() where id = any(p_payable_ids);
  insert into public.contractor_receivable_offsets (receivable_id, kind, batch_id, amount, created_by_user_id)
    select (x->>'receivableId')::bigint, 'payout_batch', batch.id, sum(public.aw_parse_money(x->>'amount')), p_actor_user_id
      from jsonb_array_elements(offs_in) x group by 1 order by 1;
  perform public.fin_append_event('payout_batch', batch.id, null, 'created', p_actor_user_id, 'accountant',
    jsonb_build_object('itemsTotal', to_char(items, 'FM9999999990.00'), 'offsetsTotal', to_char(offs, 'FM9999999990.00'), 'payables', to_jsonb(p_payable_ids)), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_create_payout_batch', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_confirm_payout_transfer(
  p_batch_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; role_name text; is_owner boolean; paid_rows integer; item_rows integer; batch public.contractor_payout_batches%rowtype; t public.finance_bank_transactions%rowtype;
  accountants integer; threshold numeric; o record;
begin
  is_owner := public.aw_actor_is_system_owner(p_actor_user_id);
  role_name := case when is_owner then 'system_owner' else public.aw_require_actor(p_actor_user_id, array['accountant']) end;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_confirm_payout_transfer', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_batch_id is null or p_expected_version is null or p_bank_transaction_id is null then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  -- Lock order: bank transaction, batch, payables, receivables.
  select * into t from public.finance_bank_transactions where id = p_bank_transaction_id for update;
  if not found then raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  select * into batch from public.contractor_payout_batches where id = p_batch_id for update;
  if not found then raise exception 'FIN_BATCH_NOT_FOUND' using errcode = 'P0001'; end if;
  if batch.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if batch.status <> 'draft' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if t.direction <> 'out' or t.purpose <> 'contractor_payout' or t.contractor_technician_id is distinct from batch.contractor_technician_id then
    raise exception 'FIN_BANK_TRANSACTION_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from public.contractor_payout_batches where bank_transaction_id = t.id) then
    raise exception 'FIN_SOURCE_ALREADY_USED' using errcode = 'PT409'; end if;
  if t.amount <> batch.transfer_amount then raise exception 'FIN_BATCH_TOTAL_MISMATCH' using errcode = 'P0001'; end if;
  select count(*) into accountants from public.users u where u.status = 'active'
    and (u.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'accountant'));
  select payout_owner_threshold into threshold from public.finance_settings where id;
  if threshold is null then raise exception 'FIN_SETTINGS_MISSING' using errcode = 'P0001'; end if;
  -- Rule 7: (a) two or more active accountants: the confirmer differs from the creator (an owner who created
  -- the batch counts as the creator); (b) one accountant and the transfer above the threshold: only the system
  -- owner confirms, and not as the creator; (c) one accountant at or below the threshold: that accountant may confirm alone.
  if accountants >= 2 then
    if batch.created_by_user_id = p_actor_user_id then
      raise exception 'FIN_SECOND_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
  elsif batch.transfer_amount > threshold then
    if not is_owner then raise exception 'FIN_OWNER_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
    if batch.created_by_user_id = p_actor_user_id then
      raise exception 'FIN_SECOND_CONFIRMATION_REQUIRED' using errcode = 'PT409'; end if;
  end if;
  perform 1 from public.contractor_payables where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active)
    order by id for update;
  update public.contractor_payout_batches set status = 'transferred', bank_transaction_id = t.id, confirmed_by_user_id = p_actor_user_id,
    transferred_at = now(), version = version + 1 where id = batch.id;
  update public.contractor_payables set status = 'paid', version = version + 1, updated_at = now()
    where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active) and status = 'in_batch';
  get diagnostics paid_rows = row_count;
  select count(*) into item_rows from public.contractor_payout_batch_items where batch_id = batch.id and active;
  if paid_rows <> item_rows then raise exception 'FIN_PAYABLE_NOT_READY' using errcode = 'PT409'; end if;
  for o in select receivable_id from public.contractor_receivable_offsets where batch_id = batch.id order by receivable_id loop
    perform public.fin_refresh_receivable(o.receivable_id);
  end loop;
  perform public.fin_append_event('payout_batch', batch.id, null, 'transferred', p_actor_user_id, role_name,
    jsonb_build_object('bankTransactionId', t.id, 'amount', to_char(t.amount, 'FM9999999990.00')), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_confirm_payout_transfer', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_cancel_payout_batch(
  p_batch_id bigint, p_expected_version integer, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; batch public.contractor_payout_batches%rowtype; reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_cancel_payout_batch', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_batch_id is null or p_expected_version is null then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into batch from public.contractor_payout_batches where id = p_batch_id for update;
  if not found then raise exception 'FIN_BATCH_NOT_FOUND' using errcode = 'P0001'; end if;
  if batch.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if batch.status <> 'draft' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
  if length(reason) not between 3 and 1000 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  perform 1 from public.contractor_payables where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active)
    order by id for update;
  update public.contractor_payout_batches set status = 'canceled', cancel_reason = reason, version = version + 1 where id = batch.id;
  update public.contractor_payables set status = 'ready', version = version + 1, updated_at = now()
    where id in (select payable_id from public.contractor_payout_batch_items where batch_id = batch.id and active) and status = 'in_batch';
  update public.contractor_payout_batch_items set active = false where batch_id = batch.id and active;
  perform public.fin_append_event('payout_batch', batch.id, null, 'canceled', p_actor_user_id, 'accountant', jsonb_build_object('reason', reason), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_cancel_payout_batch', p_fingerprint, public.fin_batch_json(batch.id));
end;
$$;

create or replace function public.fin_record_installation_offset(
  p_receivable_id bigint, p_amount text, p_external_reference text, p_evidence_file_id bigint, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; rv public.contractor_receivables%rowtype; amt numeric; oid_ bigint; ref text := btrim(coalesce(p_external_reference, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_record_installation_offset', p_fingerprint);
  if replay is not null then return replay; end if;
  if p_receivable_id is null then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  select * into rv from public.contractor_receivables where id = p_receivable_id for update;
  if not found then raise exception 'FIN_RECEIVABLE_NOT_FOUND' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_amount);
  if length(ref) not between 2 and 200 then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_evidence_file_id is not null and not exists (select 1 from public.finance_files where id = p_evidence_file_id and purpose = 'offset_proof') then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001'; end if;
  if amt <= 0 or amt > public.fin_receivable_remaining(rv.id) then raise exception 'FIN_OFFSET_EXCEEDS_RECEIVABLE' using errcode = 'PT409'; end if;
  insert into public.contractor_receivable_offsets (receivable_id, kind, external_reference, evidence_file_id, amount, created_by_user_id)
    values (rv.id, 'installation_manual', ref, p_evidence_file_id, amt, p_actor_user_id) returning id into oid_;
  perform public.fin_refresh_receivable(rv.id);
  perform public.fin_append_event('receivable', rv.id, rv.request_id, 'installation_offset', p_actor_user_id, 'accountant',
    jsonb_build_object('offsetId', oid_, 'amount', to_char(amt, 'FM9999999990.00'), 'externalReference', ref), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_installation_offset', p_fingerprint,
    jsonb_build_object('receivableId', rv.id, 'offsetId', oid_, 'remaining', to_char(public.fin_receivable_remaining(rv.id), 'FM9999999990.00'),
      'status', (select status from public.contractor_receivables where id = rv.id)));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_receivable_remaining', 'fin_refresh_receivable', 'fin_batch_json', 'fin_create_payout_batch',
      'fin_confirm_payout_transfer', 'fin_cancel_payout_batch', 'fin_record_installation_offset')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
