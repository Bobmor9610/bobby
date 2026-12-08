-- supabase/migrations/20261209101500_aw_finance_reads.sql
-- Read side of additional works accounting phase 1: queues, request detail, statements, reconciliation and
-- invariants. Every function is stable, security invoker, search_path-pinned, writes nothing and is executable by
-- service_role only. Money is returned as text with exactly two decimals. Lists return at most 100 rows with
-- keyset cursors on id desc. Receipt and remittance history comes from aw_request_events; allocation events are
-- finance_events rows with request_id null and are reached through finance_allocations.

set lock_timeout = '5s';


create or replace function public.aw_money(p numeric)
returns text language sql immutable security invoker set search_path = '' as $$
  select case when p is null then null else to_char(p, 'FM9999999990.00') end;
$$;

-- True when the external references of a request satisfy the financial close rule (same rule as aw_close_request,
-- without the payment-state conditions): invoice minus credit notes equals the final gross; a zero-supply request
-- closes with no references at all.
create or replace function public.aw_references_reconcile(p_request_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case
    when r.final_gross_total is null then false
    when r.final_gross_total = 0 then x.refs = 0 or x.net = 0
    else x.invs > 0 and x.net = r.final_gross_total end
  from public.aw_requests r
  cross join lateral (select count(*) as refs, count(*) filter (where i.kind = 'invoice') as invs,
      coalesce(sum(case i.kind when 'invoice' then i.gross_amount else -i.gross_amount end), 0) as net
    from public.aw_external_invoices i where i.request_id = r.id) x
  where r.id = p_request_id;
$$;

create or replace function public.aw_queue_predicate(p_queue text, r public.aw_requests)
returns boolean language sql stable security invoker set search_path = '' as $$
  select case p_queue
    when 'all' then true
    when 'pricing' then r.status = 'pricing_pending'
    when 'buyer' then r.buyer_kind = 'company' and r.customer_account_id is null
      and r.status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval')
    when 'company_approval' then r.status = 'awaiting_company_approval' and r.customer_account_id is not null
    when 'execution_review' then r.status = 'execution_reported'
    when 'cancellations' then r.status = 'ready_to_execute' and r.cancellation_requested_at is not null
    when 'refunds' then exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.status <> 'executed')
    when 'awaiting_external_invoice' then
      -- An invoice is still to be recorded, or a refund / quantity correction still lacks its external credit note.
      (not exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice')
        and ((r.buyer_kind = 'individual' and r.status in ('ready_to_execute', 'execution_reported', 'execution_approved')
              and exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.status in ('recorded', 'verified')))
          or (r.buyer_kind = 'company' and r.status = 'execution_approved' and r.final_gross_total > 0)))
      or (r.status <> 'closed' and exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice')
        and (exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.scope in ('full', 'partial')
                and not exists (select 1 from public.aw_external_invoices n where n.refund_id = f.id))
          or exists (select 1 from public.aw_quantity_corrections q where q.request_id = r.id
                and not exists (select 1 from public.aw_external_invoices n where n.correction_id = q.id))))
    when 'ready_to_close' then r.status = 'execution_approved' and coalesce(public.aw_references_reconcile(r.id), false)
      and (case when r.buyer_kind = 'individual' then
            (r.final_gross_total = 0 or exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.status = 'verified'))
            and not exists (select 1 from public.finance_refunds f where f.request_id = r.id and f.status <> 'executed')
          when r.final_gross_total = 0 then not exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id)
          else not exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice' and public.aw_invoice_due(i.id) <> 0)
          end)
    when 'late_collections' then exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.late_recording)
    else false end;
$$;

create or replace function public.aw_request_list_item(r public.aw_requests)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status, 'version', r.version, 'buyerKind', r.buyer_kind,
    'grossTotal', public.aw_money(r.gross_total), 'finalGrossTotal', public.aw_money(r.final_gross_total), 'serviceOrderId', r.service_order_id,
    'customerName', r.execution_site->>'customerName', 'city', r.execution_site->>'city',
    'technicianName', (select t.name from public.technicians t where t.id = r.technician_id),
    'contractorName', (select t.name from public.technicians t where t.id = r.contractor_technician_id),
    'createdAt', r.created_at, 'nextAction', public.aw_next_action(r.id),
    'lateRecording', exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.late_recording),
    'cancellationRequested', r.cancellation_requested_at is not null);
$$;

create or replace function public.aw_read_requests(p_actor_user_id bigint, p_actor_role text, p_queue text, p_cursor_id bigint, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := least(greatest(coalesce(p_limit, 50), 1), 100); items jsonb;
begin
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    if coalesce(p_queue, 'mine') <> 'mine' then raise exception 'AW_QUERY_INVALID' using errcode = 'P0001'; end if;
    select coalesce(jsonb_agg(public.aw_request_list_item(r) order by r.id desc), '[]'::jsonb) into items from (
      select * from public.aw_requests r where r.technician_id in (select public.additional_work_actor_technician_ids(p_actor_user_id))
        and (p_cursor_id is null or r.id < p_cursor_id) order by r.id desc limit lim) r;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
    if coalesce(p_queue, '') not in ('pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds', 'awaiting_external_invoice',
      'ready_to_close', 'late_collections', 'all') then raise exception 'AW_QUERY_INVALID' using errcode = 'P0001'; end if;
    select coalesce(jsonb_agg(public.aw_request_list_item(r) order by r.id desc), '[]'::jsonb) into items from (
      select * from public.aw_requests r where public.aw_queue_predicate(p_queue, r) and (p_cursor_id is null or r.id < p_cursor_id)
        order by r.id desc limit lim) r;
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('items', items,
    'nextCursor', case when jsonb_array_length(items) = lim then (items->(lim - 1)->>'id')::bigint end);
end;
$$;

create or replace function public.aw_read_queue_counts()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_object_agg(q, (select count(*) from public.aw_requests r where public.aw_queue_predicate(q, r)))
  from unnest(array['pricing', 'buyer', 'company_approval', 'execution_review', 'cancellations', 'refunds', 'awaiting_external_invoice',
    'ready_to_close', 'late_collections']) q;
$$;

create or replace function public.aw_read_request(p_request_id bigint, p_actor_user_id bigint, p_actor_role text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype; result jsonb;
begin
  select * into r from public.aw_requests where id = p_request_id;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    if r.technician_id is null or r.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
      raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  result := public.aw_request_result(r.id) || jsonb_build_object(
    'serviceOrderId', r.service_order_id, 'parentRequestId', r.parent_request_id, 'executionSite', r.execution_site,
    'contractorTechnicianId', r.contractor_technician_id,
    'vatRate', r.vat_rate::text, 'supplyDate', r.supply_date, 'invoiceDueDate', r.invoice_due_date, 'closedAt', r.closed_at,
    'cancellationRequestedAt', r.cancellation_requested_at, 'cancellationRequestReason', r.cancellation_request_reason, 'cancelReason', r.cancel_reason,
    'customerAccount', case when r.customer_account_id is null then null else
      (select jsonb_build_object('id', a.id, 'legalName', a.legal_name, 'branchName', (select b.name from public.customer_account_branches b where b.id = r.branch_id))
       from public.customer_accounts a where a.id = r.customer_account_id) end,
    'pricingDecisions', coalesce((select jsonb_agg(jsonb_build_object('lineId', d.line_id, 'decision', d.decision, 'amount', public.aw_money(d.amount),
      'note', d.note, 'createdAt', d.created_at) order by d.id) from public.aw_pricing_decisions d where d.request_id = r.id), '[]'::jsonb),
    'companyApproval', (select jsonb_build_object('representativeName', c.representative_name, 'approvedGross', public.aw_money(c.approved_gross),
      'reference', c.reference, 'evidenceFileId', c.evidence_file_id, 'confirmedAt', c.confirmed_at) from public.aw_company_approvals c where c.request_id = r.id),
    'executionReports', coalesce((select jsonb_agg(jsonb_build_object('reportNo', e.report_no, 'lines', e.lines, 'createdAt', e.created_at) order by e.report_no)
      from public.aw_execution_reports e where e.request_id = r.id), '[]'::jsonb),
    'receipt', (select jsonb_build_object('id', c.id, 'method', c.method, 'amount', public.aw_money(c.amount), 'receivedAt', c.received_at,
      'recordedAt', c.recorded_at, 'lateRecording', c.late_recording, 'status', c.status, 'verifiedAt', c.verified_at)
      from public.finance_customer_receipts c where c.request_id = r.id and c.status in ('recorded', 'verified')),
    'refunds', coalesce((select jsonb_agg(public.fin_refund_json(f.id) order by f.id) from public.finance_refunds f where f.request_id = r.id), '[]'::jsonb),
    'externalInvoices', coalesce((select jsonb_agg(public.aw_external_invoice_json(i.id) order by i.id) from public.aw_external_invoices i where i.request_id = r.id), '[]'::jsonb),
    'corrections', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'grossAmount', public.aw_money(q.gross_amount), 'reason', q.reason,
      'lines', q.lines, 'createdAt', q.created_at) order by q.id) from public.aw_quantity_corrections q where q.request_id = r.id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'fromStatus', e.from_status, 'toStatus', e.to_status,
      'actorRole', e.actor_role, 'note', e.note, 'createdAt', e.created_at) order by e.id)
      from (select * from public.aw_request_events x where x.request_id = r.id order by x.id desc limit 100) e), '[]'::jsonb));
  if p_actor_role in ('accountant', 'admin') then
    result := result || jsonb_build_object('payable', (select jsonb_build_object('id', p.id, 'rule', p.rule, 'basisGross', public.aw_money(p.basis_gross),
      'basisVat', public.aw_money(p.basis_vat), 'originalAmount', public.aw_money(p.original_amount), 'amount', public.aw_money(p.amount),
      'status', p.status, 'version', p.version) from public.contractor_payables p where p.request_id = r.id),
      'custodyBalance', public.aw_money(public.aw_custody_balance(r.id)),
      'remittance', (select jsonb_build_object('id', m.id, 'amount', public.aw_money(m.amount), 'bankTransactionId', m.bank_transaction_id,
        'bankReference', t.bank_reference, 'matchedAt', m.matched_at)
        from public.contractor_remittances m join public.finance_bank_transactions t on t.id = m.bank_transaction_id where m.request_id = r.id),
      -- Accountant timeline: request events keep their metadata (receipt, remittance and bank ids, without the snapshots)
      -- and allocation events (finance_events, request_id null) are reached through the allocations on this request's invoices.
      'timeline', coalesce((select jsonb_agg(x.item order by x.at, x.ord) from (
          select e.created_at as at, 1 as ord, jsonb_build_object('source', 'request', 'action', e.action, 'actorRole', e.actor_role,
            'metadata', e.metadata - 'afterSnapshot', 'createdAt', e.created_at) as item
            from (select * from public.aw_request_events q where q.request_id = r.id order by q.id desc limit 100) e
          union all
          select fe.created_at, 2, jsonb_build_object('source', 'allocation', 'action', fe.action, 'actorRole', fe.actor_role,
            'metadata', fe.metadata, 'createdAt', fe.created_at)
            from public.finance_events fe where fe.entity_type = 'allocation_group' and fe.request_id is null and fe.metadata->>'group' in (
              select a.allocation_group::text from public.finance_allocations a join public.aw_external_invoices i on i.id = a.external_invoice_id where i.request_id = r.id)
          ) x), '[]'::jsonb));
  end if;
  return result;
end;
$$;

create or replace function public.aw_read_quote_context(p_service_order_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare o record; state public.additional_work_catalog_state%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  select id, technician_id into o from public.service_orders where id = p_service_order_id;
  if not found or o.technician_id is null or o.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id)) then
    raise exception 'AW_ORDER_NOT_FOUND' using errcode = 'P0001'; end if;
  select * into state from public.additional_work_catalog_state where id;
  return jsonb_build_object('serviceOrderId', o.id, 'catalogVersion', state.catalog_version, 'vatRate', state.vat_rate::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'labelAr', i.label_ar, 'labelEn', i.label_en, 'unitAr', i.unit_ar,
      'unitEn', i.unit_en, 'unitPrice', public.aw_money(i.reference_unit_price), 'quantityKind', i.quantity_kind, 'maxQuantity', i.max_quantity::text)
      order by i.sort_order, i.id) from public.additional_work_catalog_items i where i.status = 'active'), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'requestNumber', r.request_number, 'status', r.status,
      'grossTotal', public.aw_money(r.gross_total), 'parentRequestId', r.parent_request_id, 'paid', r.price_locked_at is not null) order by r.id)
      from public.aw_requests r where r.service_order_id = o.id), '[]'::jsonb),
    'openRootRequestId', (select r.id from public.aw_requests r where r.service_order_id = o.id and r.parent_request_id is null
      and r.status not in ('closed', 'canceled_before_payment', 'canceled_refunded')));
end;
$$;

create or replace function public.aw_read_order_summary(p_service_order_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('requestNumber', r.request_number, 'status', r.status,
    'buyerKind', r.buyer_kind, 'grossTotal', public.aw_money(coalesce(r.final_gross_total, r.gross_total)),
    'paymentState', case
      when r.status = 'closed' then 'closed'
      when r.status = 'canceled_before_payment' then 'canceled'
      when r.status = 'canceled_refunded' then 'refunded'
      when r.status = 'cancellation_pending_refund' then 'refund_pending'
      when r.price_locked_at is not null then 'paid'
      else 'awaiting' end) order by r.id), '[]'::jsonb))
  from public.aw_requests r where r.service_order_id = p_service_order_id;
$$;

create or replace function public.fin_read_customer_accounts(p_query text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select a.id from public.customer_accounts a
     where (coalesce(btrim(p_query), '') = '' or a.legal_name ilike '%' || btrim(p_query) || '%' or a.vat_number = btrim(p_query) or a.cr_number = btrim(p_query))
       and (p_cursor_id is null or a.id < p_cursor_id)
     order by a.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_customer_account_json(id) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_customer_statement(p_account_id bigint, p_branch_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  -- A statement is a report (exported later), so it is never silently truncated: too large is an error.
  if (select count(*) from public.aw_external_invoices i join public.aw_requests r on r.id = i.request_id
       where i.customer_account_id = p_account_id and (p_branch_id is null or r.branch_id = p_branch_id)) > 5000 then
    raise exception 'AW_QUERY_TOO_LARGE' using errcode = 'P0001'; end if;
  return (
  with inv as (
    select i.*, r.branch_id, r.request_number, public.aw_invoice_due(i.id) as due
      from public.aw_external_invoices i join public.aw_requests r on r.id = i.request_id
     where i.customer_account_id = p_account_id and (p_branch_id is null or r.branch_id = p_branch_id)),
  -- With a branch filter, credits are the sources that settled that branch's invoices (bank transfers carry no branch of their own)
  -- plus the branch's own credit notes.
  credits as (
    select 'bank_transaction' as kind, t.id, t.bank_reference as reference, t.value_date as date, t.amount,
           public.fin_source_available('bank_transaction', t.id) as available
      from public.finance_bank_transactions t where t.customer_account_id = p_account_id and t.direction = 'in'
       and (p_branch_id is null or exists (select 1 from public.finance_allocations a join inv on inv.id = a.external_invoice_id
             where a.source_kind = 'bank_transaction' and a.source_id = t.id))
    union all
    select 'credit_note', i.id, i.number, i.issue_date, i.gross_amount, public.fin_source_available('credit_note', i.id)
      from public.aw_external_invoices i join public.aw_requests r on r.id = i.request_id
     where i.customer_account_id = p_account_id and i.kind = 'credit_note' and i.correction_id is not null
       and (p_branch_id is null or r.branch_id = p_branch_id))
  select jsonb_build_object(
    'account', public.fin_customer_account_json(p_account_id), 'branchId', p_branch_id,
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'number', number, 'issueDate', issue_date, 'requestNumber', request_number,
      'branchId', branch_id, 'grossAmount', public.aw_money(gross_amount), 'due', public.aw_money(due)) order by issue_date, id) from inv), '[]'::jsonb),
    'credits', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'reference', reference, 'date', date,
      'amount', public.aw_money(amount), 'available', public.aw_money(available)) order by date, id) from credits), '[]'::jsonb),
    'totals', jsonb_build_object(
      'invoiced', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'invoice'), 0)),
      'credited', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'credit_note'), 0)),
      'outstanding', public.aw_money(coalesce((select sum(due) from inv where kind = 'invoice'), 0)),
      'unallocated', public.aw_money(coalesce((select sum(available) from credits), 0)))));
end;
$$;

create or replace function public.fin_read_bank_transactions(p_purpose text, p_open_only boolean, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select t.*, case when t.direction = 'in' then public.fin_source_available('bank_transaction', t.id) end as available
      from public.finance_bank_transactions t
     where (p_purpose is null or t.purpose = p_purpose) and (p_cursor_id is null or t.id < p_cursor_id)
       and (not coalesce(p_open_only, false) or (t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) > 0)
            or (t.direction = 'out' and not exists (select 1 from public.contractor_payout_batches b where b.bank_transaction_id = t.id)
                and not exists (select 1 from public.finance_refunds f where f.bank_transaction_id = t.id)))
     order by t.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'direction', direction, 'valueDate', value_date,
      'amount', public.aw_money(amount), 'bankReference', bank_reference, 'counterparty', counterparty, 'purpose', purpose,
      'customerAccountId', customer_account_id, 'contractorTechnicianId', contractor_technician_id, 'available', public.aw_money(available),
      'recordedAt', recorded_at) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_remittance_candidates(p_bank_transaction_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.finance_bank_transactions where id = p_bank_transaction_id and purpose = 'contractor_remittance') then
    raise exception 'FIN_BANK_TRANSACTION_NOT_FOUND' using errcode = 'P0001'; end if;
  return (
  with t as (select * from public.finance_bank_transactions where id = p_bank_transaction_id and purpose = 'contractor_remittance'),
  open_custody as (
    select r.id, r.request_number, public.aw_custody_balance(r.id) as balance
      from public.aw_requests r, t where r.contractor_technician_id = t.contractor_technician_id
       and exists (select 1 from public.finance_customer_receipts c where c.request_id = r.id and c.status = 'recorded')
       and public.aw_custody_balance(r.id) > 0)
  select jsonb_build_object('bankTransactionId', p_bank_transaction_id,
    'candidates', coalesce((select jsonb_agg(jsonb_build_object('requestId', id, 'requestNumber', request_number, 'custodyBalance', public.aw_money(balance))
      order by id) from open_custody where balance = (select amount from t)), '[]'::jsonb),
    'ambiguous', (select count(*) from open_custody where balance = (select amount from t)) > 1,
    'noSingleMatch', (select count(*) from open_custody where balance = (select amount from t)) = 0,
    'openCustodyTotal', public.aw_money(coalesce((select sum(balance) from open_custody), 0))));
end;
$$;

create or replace function public.fin_read_open_invoices(p_account_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(public.aw_external_invoice_json(i.id) order by i.issue_date, i.id), '[]'::jsonb))
    from public.aw_external_invoices i where i.customer_account_id = p_account_id and i.kind = 'invoice' and public.aw_invoice_due(i.id) > 0;
$$;

create or replace function public.fin_read_refunds(p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select f.id, f.request_id from public.finance_refunds f where (p_status is null or f.status = p_status) and (p_cursor_id is null or f.id < p_cursor_id)
    order by f.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_refund_json(page.id) || jsonb_build_object('requestNumber',
      (select r.request_number from public.aw_requests r where r.id = page.request_id)) order by page.id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_payables(p_contractor_technician_id bigint, p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select p.* from public.contractor_payables p
     where (p_contractor_technician_id is null or p.contractor_technician_id = p_contractor_technician_id)
       and (p_status is null or p.status = p_status) and (p_cursor_id is null or p.id < p_cursor_id)
     order by p.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'requestId', p.request_id,
      'requestNumber', (select r.request_number from public.aw_requests r where r.id = p.request_id),
      'contractorTechnicianId', p.contractor_technician_id, 'contractorName', (select t.name from public.technicians t where t.id = p.contractor_technician_id),
      'rule', p.rule, 'basisGross', public.aw_money(p.basis_gross), 'basisVat', public.aw_money(p.basis_vat), 'amount', public.aw_money(p.amount),
      'status', p.status, 'version', p.version, 'readyAt', p.ready_at) order by p.id desc) from page p), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_payout_batches(p_status text, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (select b.id from public.contractor_payout_batches b where (p_status is null or b.status = p_status) and (p_cursor_id is null or b.id < p_cursor_id)
    order by b.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(public.fin_batch_json(id) order by id desc) from page), '[]'::jsonb),
    'nextCursor', case when (select count(*) from page) = least(greatest(coalesce(p_limit, 50), 1), 100) then (select min(id) from page) end);
$$;

create or replace function public.fin_read_receivables(p_contractor_technician_id bigint, p_open_only boolean)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'requestId', v.request_id,
      'requestNumber', (select r.request_number from public.aw_requests r where r.id = v.request_id), 'amount', public.aw_money(v.amount),
      'remaining', public.aw_money(public.fin_receivable_remaining(v.id)), 'reasonKind', v.reason_kind, 'status', v.status, 'createdAt', v.created_at)
      order by v.id), '[]'::jsonb))
  from public.contractor_receivables v
  where (p_contractor_technician_id is null or v.contractor_technician_id = p_contractor_technician_id)
    and (not coalesce(p_open_only, false) or v.status <> 'settled');
$$;

create or replace function public.fin_read_contractor_statement(p_contractor_technician_id bigint, p_actor_user_id bigint, p_actor_role text)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare contractor bigint := p_contractor_technician_id;
begin
  if p_actor_role = 'technician' then
    perform public.aw_require_actor(p_actor_user_id, array['technician']);
    -- A technician reads only their own contractor statement: the top-level manager record they hold.
    select t.id into contractor from public.technicians t
     where t.user_id = p_actor_user_id and t.manager_technician_id is null and t.team_role = 'manager' order by t.id limit 1;
    if contractor is null or (p_contractor_technician_id is not null and p_contractor_technician_id <> contractor) then
      raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
  elsif p_actor_role in ('accountant', 'admin') then
    perform public.aw_require_actor(p_actor_user_id, array[p_actor_role]);
  else
    raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
  end if;
  if (select count(*) from public.contractor_payables where contractor_technician_id = contractor) > 5000
     or (select count(*) from public.contractor_payout_batches where contractor_technician_id = contractor) > 5000
     or (select count(*) from public.contractor_receivables where contractor_technician_id = contractor) > 5000
     or (select count(*) from public.aw_requests where contractor_technician_id = contractor) > 5000 then
    raise exception 'AW_QUERY_TOO_LARGE' using errcode = 'P0001'; end if;
  return jsonb_build_object('contractorTechnicianId', contractor,
    'custody', coalesce((select jsonb_agg(jsonb_build_object('requestId', r.id, 'requestNumber', r.request_number,
        'balance', public.aw_money(public.aw_custody_balance(r.id))) order by r.id)
      from public.aw_requests r where r.contractor_technician_id = contractor and public.aw_custody_balance(r.id) <> 0), '[]'::jsonb),
    'custodyTotal', public.aw_money(coalesce((select sum(case kind when 'collected' then amount else -amount end) from public.contractor_custody_entries
      where contractor_technician_id = contractor), 0)),
    'payables', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'requestId', p.request_id,
        'requestNumber', (select r.request_number from public.aw_requests r where r.id = p.request_id),
        'contractorTechnicianId', p.contractor_technician_id, 'contractorName', (select tt.name from public.technicians tt where tt.id = p.contractor_technician_id),
        'rule', p.rule, 'basisGross', public.aw_money(p.basis_gross), 'basisVat', public.aw_money(p.basis_vat), 'amount', public.aw_money(p.amount),
        'status', p.status, 'version', p.version, 'readyAt', p.ready_at) order by p.id desc)
      from public.contractor_payables p where p.contractor_technician_id = contractor), '[]'::jsonb),
    'receivables', public.fin_read_receivables(contractor, false)->'items',
    'batches', coalesce((select jsonb_agg(public.fin_batch_json(b.id) order by b.id desc) from public.contractor_payout_batches b
      where b.contractor_technician_id = contractor), '[]'::jsonb));
end;
$$;

create or replace function public.fin_read_reconciliation()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'unverifiedReceipts', (select jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('receiptId', x.id, 'requestId', x.request_id,
        'requestNumber', x.request_number, 'amount', public.aw_money(x.amount), 'receivedAt', x.received_at) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select c.*, q.request_number, row_number() over (order by c.id) rn from public.finance_customer_receipts c
        join public.aw_requests q on q.id = c.request_id where c.status = 'recorded') x),
    'lateRecordings', (select jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('receiptId', x.id, 'requestId', x.request_id,
        'requestNumber', x.request_number, 'amount', public.aw_money(x.amount), 'receivedAt', x.received_at, 'recordedAt', x.recorded_at)
        order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select c.*, q.request_number, row_number() over (order by c.id) rn from public.finance_customer_receipts c
        join public.aw_requests q on q.id = c.request_id where c.late_recording) x),
    'pendingRemittances', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(x.balance), 0)),
        'items', coalesce(jsonb_agg(jsonb_build_object('requestId', x.id, 'requestNumber', x.request_number, 'contractorTechnicianId', x.contractor_technician_id,
          'custodyBalance', public.aw_money(x.balance)) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select y.*, row_number() over (order by y.id) rn from (select r.id, r.request_number, r.contractor_technician_id, public.aw_custody_balance(r.id) as balance
        from public.aw_requests r) y where y.balance > 0) x),
    'unallocatedBankIn', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(x.available), 0)),
        'items', coalesce(jsonb_agg(jsonb_build_object('bankTransactionId', x.id, 'bankReference', x.bank_reference, 'purpose', x.purpose,
          'available', public.aw_money(x.available)) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select y.*, row_number() over (order by y.id) rn from (select t.id, t.bank_reference, t.purpose, public.fin_source_available('bank_transaction', t.id) as available
        from public.finance_bank_transactions t where t.direction = 'in') y where y.available > 0) x),
    'approvedRefundsNotExecuted', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(x.amount), 0)),
        'items', coalesce(jsonb_agg(jsonb_build_object('refundId', x.id, 'requestId', x.request_id, 'amount', public.aw_money(x.amount), 'status', x.status,
          'payer', x.payer) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select f.*, row_number() over (order by f.id) rn from public.finance_refunds f where f.status <> 'executed') x),
    'awaitingExternalInvoice', (select jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('requestId', x.id,
        'requestNumber', x.request_number, 'status', x.status) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select r.*, row_number() over (order by r.id) rn from public.aw_requests r where public.aw_queue_predicate('awaiting_external_invoice', r)) x),
    'readyToClose', (select jsonb_build_object('count', count(*), 'items', coalesce(jsonb_agg(jsonb_build_object('requestId', x.id,
        'requestNumber', x.request_number, 'status', x.status) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select r.*, row_number() over (order by r.id) rn from public.aw_requests r where public.aw_queue_predicate('ready_to_close', r)) x),
    'payablesReady', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(x.amount), 0)),
        'items', coalesce(jsonb_agg(jsonb_build_object('payableId', x.id, 'requestId', x.request_id, 'contractorTechnicianId', x.contractor_technician_id,
          'amount', public.aw_money(x.amount)) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select p.*, row_number() over (order by p.id) rn from public.contractor_payables p where p.status = 'ready') x),
    'openReceivables', (select jsonb_build_object('count', count(*), 'total', public.aw_money(coalesce(sum(x.remaining), 0)),
        'items', coalesce(jsonb_agg(jsonb_build_object('receivableId', x.id, 'requestId', x.request_id, 'contractorTechnicianId', x.contractor_technician_id,
          'amount', public.aw_money(x.amount), 'remaining', public.aw_money(x.remaining)) order by x.id) filter (where x.rn <= 100), '[]'::jsonb))
      from (select v.*, public.fin_receivable_remaining(v.id) as remaining, row_number() over (order by v.id) rn
        from public.contractor_receivables v where v.status <> 'settled') x));
$$;

-- Nightly and test invariants (technical plan 9.5 without the tax-document rows; plan ruling 11). Each list holds at most
-- 100 ids. final_vat is deliberately not compared with the sum of per-line VAT: after a post-invoice quantity correction
-- it follows the external credit note, not the per-line rounding.
create or replace function public.fin_read_invariants()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with checks as (select
    coalesce((select jsonb_agg(x.request_id order by x.request_id) from (select request_id from public.contractor_custody_entries
      group by contractor_technician_id, request_id
      having sum(case kind when 'collected' then amount else -amount end) < 0 order by request_id limit 100) x), '[]'::jsonb) as custody_negative,
    coalesce((select jsonb_agg(jsonb_build_object('kind', x.kind, 'id', x.id) order by x.kind, x.id) from (
        select 'bank_transaction' as kind, t.id from public.finance_bank_transactions t
          where t.direction = 'in' and public.fin_source_available('bank_transaction', t.id) < 0
        union all
        select 'credit_note', i.id from public.aw_external_invoices i
          where i.kind = 'credit_note' and i.correction_id is not null and public.fin_source_available('credit_note', i.id) < 0
        order by 1, 2 limit 100) x), '[]'::jsonb) as alloc_source,
    coalesce((select jsonb_agg(x.id order by x.id) from (select i.id from public.aw_external_invoices i
      where i.kind = 'invoice' and public.aw_invoice_due(i.id) < 0 order by i.id limit 100) x), '[]'::jsonb) as alloc_invoice,
    coalesce((select jsonb_agg(x.id order by x.id) from (select c.id from public.finance_customer_receipts c
      where (select coalesce(sum(f.amount), 0) from public.finance_refunds f where f.receipt_id = c.id) > c.amount order by c.id limit 100) x), '[]'::jsonb) as refunds_paid,
    -- A missing payable row is zero supply and is never a violation.
    coalesce((select jsonb_agg(x.id order by x.id) from (select p.id from public.contractor_payables p join public.aw_requests q on q.id = p.request_id
      where p.amount > p.original_amount or p.original_amount <> p.basis_gross - p.basis_vat or p.basis_gross > q.gross_total
      order by p.id limit 100) x), '[]'::jsonb) as payable_basis,
    coalesce((select jsonb_agg(x.id order by x.id) from (select r.id from public.aw_requests r
      where r.status = 'closed' and not coalesce(public.aw_references_reconcile(r.id), false) order by r.id limit 100) x), '[]'::jsonb) as closed_refs)
  select jsonb_build_object('ok', custody_negative = '[]' and alloc_source = '[]' and alloc_invoice = '[]' and refunds_paid = '[]' and payable_basis = '[]' and closed_refs = '[]',
    'custodyNegative', custody_negative, 'allocationsExceedSource', alloc_source, 'allocationsExceedInvoice', alloc_invoice,
    'refundsExceedPaid', refunds_paid, 'payableAboveBasis', payable_basis, 'closedWithoutReferences', closed_refs) from checks;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_money', 'aw_references_reconcile', 'aw_queue_predicate', 'aw_request_list_item', 'aw_read_requests', 'aw_read_queue_counts',
      'aw_read_request', 'aw_read_quote_context', 'aw_read_order_summary', 'fin_read_customer_accounts', 'fin_read_customer_statement',
      'fin_read_bank_transactions', 'fin_read_remittance_candidates', 'fin_read_open_invoices', 'fin_read_refunds', 'fin_read_payables',
      'fin_read_payout_batches', 'fin_read_receivables', 'fin_read_contractor_statement', 'fin_read_reconciliation', 'fin_read_invariants')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;