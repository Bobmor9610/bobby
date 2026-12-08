-- supabase/migrations/20261209100500_aw_billing_commands.sql
-- Owner decision 15: invoices are issued by the external billing system. RentIT records their references
-- (number, issue date, gross including VAT, kind, who recorded it), reconciles bank money against them, and
-- refuses financial close until the references reconcile with the request's final gross, to the halala.
-- Allocations, credit balances and "paid" target aw_external_invoices rows of kind invoice; external credit
-- notes raised for a quantity correction act as allocation sources.
-- Lock order for every command that spends a source: bank transactions by id, then credit-note invoices by id,
-- then target invoices by id; commands that start from a request lock the request first. The allocation command
-- never locks a request row, so it cannot close a cycle with the request-first commands.
-- Each command writes one event row (aw_request_events or finance_events) and one audit_logs row.

set lock_timeout = '5s';

create or replace function public.fin_refresh_company_payable(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare inv bigint;
begin
  select id into inv from public.aw_external_invoices where request_id = p_request_id and kind = 'invoice';
  if inv is not null and public.aw_invoice_due(inv) = 0 then perform public.fin_mark_payable_ready(p_request_id); end if;
end;
$$;

create or replace function public.aw_external_invoice_json(p_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', i.id, 'requestId', i.request_id, 'kind', i.kind, 'number', i.number, 'issueDate', i.issue_date,
    'grossAmount', to_char(i.gross_amount, 'FM9999999990.00'), 'originalInvoiceId', i.original_invoice_id, 'refundId', i.refund_id,
    'correctionId', i.correction_id, 'deliveredTo', i.delivered_to, 'recordedAt', i.recorded_at,
    'due', case when i.kind = 'invoice' then to_char(public.aw_invoice_due(i.id), 'FM9999999990.00') end)
  from public.aw_external_invoices i where i.id = p_id;
$$;

create or replace function public.aw_record_external_invoice(
  p_request_id bigint, p_kind text, p_number text, p_issue_date date, p_gross_amount text, p_original_invoice_id bigint,
  p_refund_id bigint, p_correction_id bigint, p_delivered_to text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; gross numeric; expected numeric; receipt public.finance_customer_receipts%rowtype;
  orig public.aw_external_invoices%rowtype; created public.aw_external_invoices%rowtype; due numeric; auto numeric := 0;
  number_text text := btrim(coalesce(p_number, '')); cn text; noted numeric; grp uuid := gen_random_uuid();
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_external_invoice', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    select * into r from public.aw_requests where id = p_request_id for update;
    if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
    if p_kind is null or p_kind not in ('invoice', 'credit_note') or length(number_text) not between 1 and 60
       or length(coalesce(p_delivered_to, '')) > 300 then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    gross := public.aw_parse_money(p_gross_amount);
    if p_issue_date is null or p_issue_date > (now() at time zone 'Asia/Riyadh')::date then raise exception 'AW_ISSUE_DATE_INVALID' using errcode = 'P0001'; end if;
    if p_kind = 'invoice' then
      if p_original_invoice_id is not null or p_refund_id is not null or p_correction_id is not null then
        raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if exists (select 1 from public.aw_external_invoices where request_id = r.id and kind = 'invoice') then
        raise exception 'AW_EXTERNAL_INVOICE_EXISTS' using errcode = 'PT409'; end if;
      if r.buyer_kind = 'individual' then
        if r.status not in ('ready_to_execute', 'execution_reported', 'execution_approved') then
          raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
        select * into receipt from public.finance_customer_receipts where request_id = r.id and status in ('recorded', 'verified');
        if not found then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
        expected := receipt.amount;
      else
        if r.status <> 'execution_approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
        expected := r.final_gross_total + coalesce((select sum(c.gross_amount) from public.aw_quantity_corrections c where c.request_id = r.id), 0);
      end if;
      if gross <= 0 or gross <> expected then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
    else
      if r.status not in ('execution_approved', 'cancellation_pending_refund', 'canceled_refunded') then
        raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
      if p_original_invoice_id is null then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if (p_refund_id is null) = (p_correction_id is null) then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if gross <= 0 then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
      -- The original invoice is locked before its open balance is read or any allocation is written.
      select * into orig from public.aw_external_invoices where id = p_original_invoice_id and request_id = r.id and kind = 'invoice' for update;
      if not found then raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
      if p_refund_id is not null then
        select f.amount into expected from public.finance_refunds f where f.id = p_refund_id and f.request_id = r.id and f.scope in ('full', 'partial');
      else
        if r.buyer_kind <> 'company' then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
        select c.gross_amount into expected from public.aw_quantity_corrections c where c.id = p_correction_id and c.request_id = r.id;
      end if;
      if expected is null then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if gross <> expected then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
      select coalesce(sum(n.gross_amount), 0) into noted from public.aw_external_invoices n where n.original_invoice_id = orig.id;
      if noted + gross > orig.gross_amount then raise exception 'AW_EXTERNAL_INVOICE_AMOUNT_MISMATCH' using errcode = 'P0001'; end if;
    end if;
    begin
      insert into public.aw_external_invoices (request_id, kind, number, issue_date, gross_amount, customer_account_id, receipt_id, refund_id,
        correction_id, original_invoice_id, delivered_to, recorded_by_user_id)
      values (r.id, p_kind, number_text, p_issue_date, gross, r.customer_account_id, receipt.id, p_refund_id, p_correction_id,
        p_original_invoice_id, btrim(coalesce(p_delivered_to, '')), p_actor_user_id)
      returning * into created;
    exception when unique_violation then
      get stacked diagnostics cn = constraint_name;
      if cn = 'aw_external_invoices_one_invoice_per_request' then raise exception 'AW_EXTERNAL_INVOICE_EXISTS' using errcode = 'PT409';
      elsif cn = 'aw_external_invoices_kind_number_key' then raise exception 'AW_EXTERNAL_NUMBER_EXISTS' using errcode = 'PT409';
      else raise exception 'AW_EXTERNAL_CREDIT_NOTE_EXISTS' using errcode = 'PT409'; end if;
    end;
    if p_kind = 'credit_note' and p_correction_id is not null then
      -- A company credit note settles the open balance of its original invoice first; the remainder is a credit balance.
      due := public.aw_invoice_due(orig.id);
      auto := least(due, gross);
      if auto > 0 then
        insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
          values (grp, 'credit_note', created.id, orig.id, auto, p_actor_user_id);
      end if;
      perform public.fin_refresh_company_payable(r.id);
    end if;
    perform public.aw_append_event(r.id, 'external_' || p_kind || '_recorded', r.status, r.status, p_actor_user_id, 'accountant', '', p_worker_request_id,
      jsonb_build_object('externalInvoiceId', created.id, 'number', created.number, 'grossAmount', to_char(created.gross_amount, 'FM9999999990.00'),
        'autoAllocated', to_char(auto, 'FM9999999990.00'), 'refundId', p_refund_id, 'correctionId', p_correction_id));
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_external_invoice', p_fingerprint,
      public.aw_external_invoice_json(created.id));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

create or replace function public.fin_allocate(
  p_sources jsonb, p_invoices jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s jsonb; inv jsonb; account bigint; acct bigint; src_total numeric := 0; inv_total numeric := 0; amt numeric;
  srcs jsonb := '[]'::jsonb; invs jsonb := '[]'::jsonb; remaining numeric; take numeric; idx integer; src jsonb; left_in_src numeric[]; n integer;
  req bigint; touched bigint[] := '{}'; sid bigint; first_id bigint; due numeric; inv_id bigint; grp uuid := gen_random_uuid();
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_allocate', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    if jsonb_typeof(p_sources) is distinct from 'array' or jsonb_array_length(p_sources) not between 1 and 10
       or jsonb_typeof(p_invoices) is distinct from 'array' or jsonb_array_length(p_invoices) not between 1 and 20 then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    -- Normalize and validate the payload shape before any lock is taken.
    for s in select value from jsonb_array_elements(p_sources) loop
      if jsonb_typeof(s) is distinct from 'object' or s->>'kind' is null or s->>'kind' not in ('bank_transaction', 'credit_note')
         or coalesce(s->>'id', '') !~ '^[0-9]{1,18}$'
         or exists (select 1 from jsonb_object_keys(s) k where k not in ('kind', 'id', 'amount')) then
        raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      amt := public.aw_parse_money(s->>'amount');
      if amt <= 0 or exists (select 1 from jsonb_array_elements(srcs) x where x->>'kind' = s->>'kind' and (x->>'id')::bigint = (s->>'id')::bigint) then
        raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      srcs := srcs || jsonb_build_array(jsonb_build_object('kind', s->>'kind', 'id', (s->>'id')::bigint, 'amount', amt));
      src_total := src_total + amt;
    end loop;
    for inv in select value from jsonb_array_elements(p_invoices) loop
      if jsonb_typeof(inv) is distinct from 'object' or coalesce(inv->>'externalInvoiceId', '') !~ '^[0-9]{1,18}$'
         or exists (select 1 from jsonb_object_keys(inv) k where k not in ('externalInvoiceId', 'amount')) then
        raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      amt := public.aw_parse_money(inv->>'amount');
      if amt <= 0 or exists (select 1 from jsonb_array_elements(invs) x where (x->>'id')::bigint = (inv->>'externalInvoiceId')::bigint) then
        raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      invs := invs || jsonb_build_array(jsonb_build_object('id', (inv->>'externalInvoiceId')::bigint, 'amount', amt));
      inv_total := inv_total + amt;
    end loop;
    if src_total <> inv_total then raise exception 'FIN_ALLOCATION_UNBALANCED' using errcode = 'P0001'; end if;
    -- Consistent lock order: bank transactions by id, credit-note invoices by id, target invoices by id.
    perform 1 from public.finance_bank_transactions
      where id in (select (x->>'id')::bigint from jsonb_array_elements(srcs) x where x->>'kind' = 'bank_transaction') order by id for update;
    perform 1 from public.aw_external_invoices
      where id in (select (x->>'id')::bigint from jsonb_array_elements(srcs) x where x->>'kind' = 'credit_note') order by id for update;
    perform 1 from public.aw_external_invoices
      where id in (select (x->>'id')::bigint from jsonb_array_elements(invs) x) order by id for update;
    for s in select value from jsonb_array_elements(srcs) loop
      acct := null; sid := null;
      if s->>'kind' = 'bank_transaction' then
        select id, customer_account_id into sid, acct from public.finance_bank_transactions
          where id = (s->>'id')::bigint and direction = 'in' and purpose = 'customer_receipt';
      else
        select id, customer_account_id into sid, acct from public.aw_external_invoices
          where id = (s->>'id')::bigint and kind = 'credit_note' and correction_id is not null;
      end if;
      if sid is null then raise exception 'FIN_SOURCE_NOT_FOUND' using errcode = 'P0001'; end if;
      if acct is null then raise exception 'FIN_SOURCE_ACCOUNT_REQUIRED' using errcode = 'PT409'; end if;
      if account is null then account := acct; elsif account <> acct then raise exception 'FIN_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
      if (s->>'amount')::numeric > coalesce(public.fin_source_available(s->>'kind', (s->>'id')::bigint), 0) then
        raise exception 'FIN_ALLOCATION_EXCEEDS_SOURCE' using errcode = 'PT409'; end if;
    end loop;
    for inv in select value from jsonb_array_elements(invs) loop
      inv_id := (inv->>'id')::bigint; amt := (inv->>'amount')::numeric;
      select i.customer_account_id, i.request_id into acct, req from public.aw_external_invoices i
        join public.aw_requests q on q.id = i.request_id where i.id = inv_id and i.kind = 'invoice' and q.buyer_kind = 'company';
      if not found then raise exception 'FIN_INVOICE_NOT_FOUND' using errcode = 'P0001'; end if;
      if acct is distinct from account then raise exception 'FIN_ACCOUNT_MISMATCH' using errcode = 'PT409'; end if;
      due := public.aw_invoice_due(inv_id);
      if amt > due then raise exception 'FIN_ALLOCATION_EXCEEDS_DUE' using errcode = 'PT409'; end if;
      if amt <> due then raise exception 'FIN_ALLOCATION_PARTIAL_INVOICE' using errcode = 'P0001'; end if;
      touched := touched || req;
    end loop;
    -- Greedy pairing: invoices in the given order consume sources in the given order.
    n := jsonb_array_length(srcs);
    left_in_src := array(select (x->>'amount')::numeric from jsonb_array_elements(srcs) x);
    idx := 1;
    for inv in select value from jsonb_array_elements(invs) loop
      remaining := (inv->>'amount')::numeric;
      while remaining > 0 loop
        take := least(remaining, left_in_src[idx]);
        if take > 0 then
          src := srcs->(idx - 1);
          insert into public.finance_allocations (allocation_group, source_kind, source_id, external_invoice_id, amount, allocated_by_user_id)
            values (grp, src->>'kind', (src->>'id')::bigint, (inv->>'id')::bigint, take, p_actor_user_id);
          left_in_src[idx] := left_in_src[idx] - take; remaining := remaining - take;
        end if;
        if left_in_src[idx] = 0 and idx < n then idx := idx + 1; end if;
      end loop;
    end loop;
    foreach req in array touched loop perform public.fin_refresh_company_payable(req); end loop;
    select min(id) into first_id from public.finance_allocations where allocation_group = grp;
    perform public.fin_append_event('allocation_group', first_id, null, 'allocated', p_actor_user_id, 'accountant',
      jsonb_build_object('group', grp, 'sources', srcs, 'invoices', invs), p_worker_request_id);
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_allocate', p_fingerprint,
      jsonb_build_object('allocationGroup', grp,
        'count', (select count(*) from public.finance_allocations where allocation_group = grp),
        'invoices', (select jsonb_agg(public.aw_external_invoice_json((x->>'id')::bigint)) from jsonb_array_elements(invs) x)));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

create or replace function public.fin_approve_credit_refund(
  p_source_kind text, p_source_id bigint, p_amount text, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; amt numeric; acct bigint; sid bigint; f public.finance_refunds%rowtype; reason text := btrim(coalesce(p_reason, ''));
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_approve_credit_refund', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    if p_source_kind is null or p_source_kind not in ('bank_transaction', 'credit_note') or p_source_id is null then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    amt := public.aw_parse_money(p_amount);
    if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
    if length(reason) > 1000 then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    -- The source row is locked before its available balance is read.
    if p_source_kind = 'bank_transaction' then
      select id, customer_account_id into sid, acct from public.finance_bank_transactions
        where id = p_source_id and direction = 'in' and purpose = 'customer_receipt' for update;
    else
      select id, customer_account_id into sid, acct from public.aw_external_invoices
        where id = p_source_id and kind = 'credit_note' and correction_id is not null for update;
    end if;
    if sid is null then raise exception 'FIN_SOURCE_NOT_FOUND' using errcode = 'P0001'; end if;
    if acct is null then raise exception 'FIN_SOURCE_ACCOUNT_REQUIRED' using errcode = 'PT409'; end if;
    if amt <= 0 or amt > coalesce(public.fin_source_available(p_source_kind, p_source_id), 0) then
      raise exception 'FIN_REFUND_EXCEEDS_AVAILABLE' using errcode = 'PT409'; end if;
    insert into public.finance_refunds (source_kind, source_id, customer_account_id, scope, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
      values (p_source_kind, p_source_id, acct, 'credit_balance', amt, amt, 0, 'company', 'approved', reason, p_actor_user_id)
      returning * into f;
    perform public.fin_append_event('refund', f.id, null, 'credit_refund_approved', p_actor_user_id, 'accountant',
      jsonb_build_object('sourceKind', p_source_kind, 'sourceId', p_source_id, 'amount', to_char(amt, 'FM9999999990.00')), p_worker_request_id);
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_approve_credit_refund', p_fingerprint, public.fin_refund_json(f.id));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

create or replace function public.aw_record_quantity_correction(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_reason text, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; d jsonb; l public.aw_request_lines%rowtype; q numeric; g numeric; n numeric;
  gross_cut numeric := 0; net_cut numeric := 0; detail jsonb := '[]'::jsonb; c public.aw_quantity_corrections%rowtype;
  reason text := btrim(coalesce(p_reason, '')); seen bigint[] := '{}';
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_record_quantity_correction', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    -- M5: the parent row is locked FOR UPDATE before any line is read or written.
    r := public.aw_lock_request(p_request_id, p_expected_version);
    if r.buyer_kind <> 'company' or r.status <> 'execution_approved' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
    if not exists (select 1 from public.aw_external_invoices where request_id = r.id and kind = 'invoice') then
      raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
    if length(reason) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
    if length(reason) > 1000 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 20 then
      raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;
    for d in select value from jsonb_array_elements(p_lines) loop
      if jsonb_typeof(d) is distinct from 'object' or coalesce(d->>'lineId', '') !~ '^[0-9]{1,18}$'
         or exists (select 1 from jsonb_object_keys(d) k where k not in ('lineId', 'quantity')) then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
      if not found or l.id = any(seen) then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      seen := seen || l.id;
      q := public.aw_parse_quantity(d->>'quantity');
      if q <= 0 then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      if q > coalesce(l.executed_quantity, 0) - l.corrected_quantity then raise exception 'AW_QUANTITY_ALREADY_CORRECTED' using errcode = 'PT409'; end if;
      -- The external billing system is authoritative: net from cumulative shares (no drift across repeated corrections),
      -- then VAT on the credited quantity, exactly as the credit note it issues.
      n := public.aw_share(l.line_net, l.canceled_quantity + l.corrected_quantity + q, l.ordered_quantity)
         - public.aw_share(l.line_net, l.canceled_quantity + l.corrected_quantity, l.ordered_quantity);
      g := n + round(n * l.vat_rate, 2);
      update public.aw_request_lines set corrected_quantity = corrected_quantity + q where id = l.id;
      gross_cut := gross_cut + g; net_cut := net_cut + n;
      detail := detail || jsonb_build_array(jsonb_build_object('lineId', l.id, 'quantity', q::text, 'gross', to_char(g, 'FM9999999990.00'),
        'net', to_char(n, 'FM9999999990.00')));
    end loop;
    if gross_cut <= 0 then raise exception 'AW_CORRECTION_ZERO' using errcode = 'P0001'; end if;
    if net_cut > gross_cut or gross_cut > r.final_gross_total or net_cut > r.final_net_total then
      raise exception 'AW_QUANTITY_ALREADY_CORRECTED' using errcode = 'PT409'; end if;
    insert into public.aw_quantity_corrections (request_id, lines, net_amount, vat_amount, gross_amount, reason, created_by_user_id)
      values (r.id, detail, net_cut, gross_cut - net_cut, gross_cut, reason, p_actor_user_id) returning * into c;
    update public.aw_requests set final_net_total = final_net_total - net_cut,
      final_vat_total = final_vat_total - (gross_cut - net_cut),
      final_gross_total = final_gross_total - gross_cut, version = version + 1 where id = r.id;
    perform public.fin_apply_reduction(r.id, gross_cut, net_cut, 'quantity_correction', 'partial', jsonb_build_object('correctionId', c.id), reason, p_actor_user_id);
    perform public.aw_append_event(r.id, 'quantity_corrected', r.status, r.status, p_actor_user_id, 'accountant', reason, p_worker_request_id,
      jsonb_build_object('correctionId', c.id, 'grossAmount', to_char(c.gross_amount, 'FM9999999990.00'), 'lines', detail));
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_record_quantity_correction', p_fingerprint,
      public.aw_request_result(r.id) || jsonb_build_object('correctionId', c.id, 'grossAmount', to_char(c.gross_amount, 'FM9999999990.00'),
        'netAmount', to_char(c.net_amount, 'FM9999999990.00'), 'vatAmount', to_char(c.vat_amount, 'FM9999999990.00')));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

-- Financial close. Contractor payout is NOT a condition. A request approved with final gross 0.00 (every line
-- canceled) closes without an external invoice: all its refunds executed (individual) or no receipt (company).
create or replace function public.aw_close_request(
  p_request_id bigint, p_expected_version integer, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; inv bigint; net_refs numeric; refs integer; zero_supply boolean;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_close_request', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    r := public.aw_lock_request(p_request_id, p_expected_version);
    if r.status <> 'execution_approved' or r.final_gross_total is null then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
    zero_supply := r.final_gross_total = 0;
    select id into inv from public.aw_external_invoices where request_id = r.id and kind = 'invoice' for update;
    select count(*), coalesce(sum(case kind when 'invoice' then gross_amount else -gross_amount end), 0) into refs, net_refs
      from public.aw_external_invoices where request_id = r.id;
    if not zero_supply and inv is null then raise exception 'AW_EXTERNAL_INVOICE_REQUIRED' using errcode = 'PT409'; end if;
    if (not zero_supply or refs > 0) and net_refs <> r.final_gross_total then
      raise exception 'AW_EXTERNAL_INVOICE_TOTAL_MISMATCH' using errcode = 'PT409'; end if;
    if r.buyer_kind = 'individual' then
      if not zero_supply and not exists (select 1 from public.finance_customer_receipts where request_id = r.id and status = 'verified') then
        raise exception 'AW_RECEIPT_NOT_VERIFIED' using errcode = 'PT409'; end if;
      if exists (select 1 from public.finance_refunds where request_id = r.id and status <> 'executed') then
        raise exception 'AW_REFUND_PENDING' using errcode = 'PT409'; end if;
    elsif zero_supply then
      if exists (select 1 from public.finance_customer_receipts where request_id = r.id) then
        raise exception 'AW_RECEIPT_EXISTS' using errcode = 'PT409'; end if;
    elsif public.aw_invoice_due(inv) <> 0 then
      raise exception 'AW_INVOICE_UNPAID' using errcode = 'PT409';
    end if;
    update public.aw_requests set status = 'closed', closed_at = now(), closed_by_user_id = p_actor_user_id, version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'closed', r.status, 'closed', p_actor_user_id, 'accountant', '', p_worker_request_id,
      jsonb_build_object('zeroSupply', zero_supply, 'externalReferenceCount', refs));
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_close_request', p_fingerprint, public.aw_request_result(r.id));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_refresh_company_payable', 'aw_external_invoice_json', 'aw_record_external_invoice',
      'fin_allocate', 'fin_approve_credit_refund', 'aw_record_quantity_correction', 'aw_close_request')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
