-- supabase/migrations/20261209111000_fin_phase1_followup_reads.sql
-- Accounting phase 1 follow-up reads (Task 39a; rulings PR6-6, PR6-7, PR6-8, PR6-9, PR6-11). Read side only: every
-- function is stable, security invoker, search_path-pinned, writes nothing and is executable by service_role only.
-- The redefinitions keep their exact parameter lists (CREATE OR REPLACE keeps owner, ACL and the callers' binding).
--
--   fin_read_receivables_page   new keyset-paged receivables list (id desc, limit 1..100, nextCursor). The unpaged
--                               2-arg fin_read_receivables stays unchanged: fin_read_contractor_statement embeds it.
--   fin_read_customer_statement credits gain 'purpose' (bank purpose, or 'credit_note'). totals.unallocated sums only
--                               the usable sources (credit notes and customer_receipt lines); totals.unclassified sums
--                               the available balance of every other listed line.
--   aw_read_order_summary       paymentState 'company_approved' for a company request with a locked price; 'paid' now
--                               means an individual request that was collected.
--   fin_batch_json              offsets gain requestId/requestNumber; a canceled batch keeps every item and offset with
--                               its stored totals, flagged removedByCancel (items) and releasedByCancel (offsets).
--   fin_read_known_file_keys    which of the given finance object keys have a finance_files row (R2 orphan cleanup).

set lock_timeout = '5s';

create or replace function public.fin_read_receivables_page(p_contractor_technician_id bigint, p_open_only boolean, p_cursor_id bigint, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with page as (
    select v.* from public.contractor_receivables v
     where (p_contractor_technician_id is null or v.contractor_technician_id = p_contractor_technician_id)
       and (not coalesce(p_open_only, false) or v.status <> 'settled') and (p_cursor_id is null or v.id < p_cursor_id)
     order by v.id desc limit least(greatest(coalesce(p_limit, 50), 1), 100))
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'requestId', v.request_id,
      'requestNumber', (select r.request_number from public.aw_requests r where r.id = v.request_id), 'amount', public.aw_money(v.amount),
      'remaining', public.aw_money(public.fin_receivable_remaining(v.id)), 'reasonKind', v.reason_kind, 'status', v.status, 'createdAt', v.created_at)
      order by v.id desc) from page v), '[]'::jsonb),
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
  -- plus the branch's own credit notes. Allocation and credit refunds accept a bank line only with purpose customer_receipt,
  -- so only those lines and credit notes are usable; any other purpose is listed but unclassified.
  credits as (
    select 'bank_transaction' as kind, t.id, t.bank_reference as reference, t.value_date as date, t.amount, t.purpose,
           public.fin_source_available('bank_transaction', t.id) as available
      from public.finance_bank_transactions t where t.customer_account_id = p_account_id and t.direction = 'in'
       and (p_branch_id is null or exists (select 1 from public.finance_allocations a join inv on inv.id = a.external_invoice_id
             where a.source_kind = 'bank_transaction' and a.source_id = t.id))
    union all
    select 'credit_note', i.id, i.number, i.issue_date, i.gross_amount, 'credit_note', public.fin_source_available('credit_note', i.id)
      from public.aw_external_invoices i join public.aw_requests r on r.id = i.request_id
     where i.customer_account_id = p_account_id and i.kind = 'credit_note' and i.correction_id is not null
       and (p_branch_id is null or r.branch_id = p_branch_id))
  select jsonb_build_object(
    'account', public.fin_customer_account_json(p_account_id), 'branchId', p_branch_id,
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'number', number, 'issueDate', issue_date, 'requestNumber', request_number,
      'branchId', branch_id, 'grossAmount', public.aw_money(gross_amount), 'due', public.aw_money(due)) order by issue_date, id) from inv), '[]'::jsonb),
    'credits', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'reference', reference, 'date', date, 'purpose', purpose,
      'amount', public.aw_money(amount), 'available', public.aw_money(available)) order by date, id) from credits), '[]'::jsonb),
    'totals', jsonb_build_object(
      'invoiced', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'invoice'), 0)),
      'credited', public.aw_money(coalesce((select sum(gross_amount) from inv where kind = 'credit_note'), 0)),
      'outstanding', public.aw_money(coalesce((select sum(due) from inv where kind = 'invoice'), 0)),
      'unallocated', public.aw_money(coalesce((select sum(available) from credits where purpose in ('credit_note', 'customer_receipt')), 0)),
      'unclassified', public.aw_money(coalesce((select sum(available) from credits where purpose not in ('credit_note', 'customer_receipt')), 0)))));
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
      -- A company request locks its price at the company approval (aw_record_company_approval): no money moved yet.
      when r.price_locked_at is not null and r.buyer_kind = 'company' then 'company_approved'
      when r.price_locked_at is not null then 'paid'
      else 'awaiting' end) order by r.id), '[]'::jsonb))
  from public.aw_requests r where r.service_order_id = p_service_order_id;
$$;

-- Canceled batches: items stay listed (active false) and offsets stay listed (no longer reserved, see
-- fin_receivable_remaining); the stored totals are returned as they are, never recomputed.
create or replace function public.fin_batch_json(p_batch_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', b.id, 'contractorTechnicianId', b.contractor_technician_id, 'kind', b.kind, 'status', b.status, 'version', b.version,
    'itemsTotal', to_char(b.items_total, 'FM9999999990.00'), 'offsetsTotal', to_char(b.offsets_total, 'FM9999999990.00'),
    'transferAmount', to_char(b.transfer_amount, 'FM9999999990.00'), 'bankTransactionId', b.bank_transaction_id,
    'createdByUserId', b.created_by_user_id, 'confirmedByUserId', b.confirmed_by_user_id, 'cancelReason', b.cancel_reason,
    'createdAt', b.created_at, 'transferredAt', b.transferred_at,
    'items', coalesce((select jsonb_agg(jsonb_build_object('payableId', i.payable_id, 'requestId', p.request_id,
        'requestNumber', q.request_number, 'amount', to_char(i.amount, 'FM9999999990.00'), 'active', i.active,
        'removedByCancel', b.status = 'canceled' and not i.active) order by i.id)
      from public.contractor_payout_batch_items i join public.contractor_payables p on p.id = i.payable_id
      join public.aw_requests q on q.id = p.request_id where i.batch_id = b.id), '[]'::jsonb),
    'offsets', coalesce((select jsonb_agg(jsonb_build_object('receivableId', o.receivable_id, 'requestId', v.request_id,
        'requestNumber', q.request_number, 'amount', to_char(o.amount, 'FM9999999990.00'), 'releasedByCancel', b.status = 'canceled') order by o.id)
      from public.contractor_receivable_offsets o join public.contractor_receivables v on v.id = o.receivable_id
      join public.aw_requests q on q.id = v.request_id where o.batch_id = b.id), '[]'::jsonb))
  from public.contractor_payout_batches b where b.id = p_batch_id;
$$;

-- The R2 orphan cleanup asks which listed finance/ keys are recorded. At most 1000 keys per call (one R2 list page);
-- null elements and keys without a finance_files row simply do not match. Uses the unique index on object_key.
create or replace function public.fin_read_known_file_keys(p_keys text[])
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  if p_keys is null or array_ndims(p_keys) > 1 or cardinality(p_keys) > 1000 then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  return jsonb_build_object('keys', coalesce((select jsonb_agg(f.object_key order by f.object_key)
    from public.finance_files f where f.object_key = any(p_keys)), '[]'::jsonb));
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_read_receivables_page', 'fin_read_customer_statement', 'aw_read_order_summary',
      'fin_batch_json', 'fin_read_known_file_keys')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
