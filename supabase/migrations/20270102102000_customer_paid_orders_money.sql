-- Customer-paid installation orders, money (design 2027-01-01 §10 answer 1, plan task 3):
--   * contractor pay for a paid order's quote request: installation lines through the installation pay rule
--     (installation_price_rules side 'pay'), extra lines through contractor_payables at net of VAT; never both;
--   * aw_contractor_payable_basis: the payable basis of one request;
--   * fin_record_contractor_collection, fin_verify_direct_transfer: the payable insert uses the basis;
--   * fin_apply_reduction: the payable shrinks by the extras share of a cut only;
--   * inst_capture_accruals: a paid order accrues side 'pay' only (never 'claim'), quantity = the installation units
--     still on its quote request;
--   * a paid order's pay accrual stays blocked AWAITING_EXECUTION_REVIEW until its quote request is execution_approved
--     or closed, so it is priced and approved (by hand or by the rule) only with the final installation quantity;
--     inst_set_manual_price refuses it while it waits;
--   * inst_order_collection_status: a paid order is 'collected' once its quote request has a verified receipt, so its
--     approved pay accrual becomes ready for the contractor settlement.
-- Each redefinition is a full copy of the live body (latest migration defining it) with only the marked change;
-- signatures and grants are unchanged. inst_order_qualification and inst_evaluate are not redefined: a paid order
-- qualifies through the non-Zamil branch (its own completed_at), and the pay side is never blocked by entity mapping.

set lock_timeout = '5s';

-- A line of a customer-paid order's quote request is an installation line when its quote line snapshot
-- (customer_paid_order_lines.kind) is 'installation'. Request line_no = position of the quote line by id, as
-- cpo_submit_for_payment writes them and cpo_custom_line_proposals reads them; a later catalog kind change does not
-- move it. Custom lines, extra items and every line of a child request (an increase) are extras.
-- Returns the snapshot kind of a quote request line, null for any other request.
create or replace function public.cpo_request_line_kind(p_request_id bigint, p_line_no integer)
returns text language sql stable security invoker set search_path = '' as $$
  select q.kind
    from public.customer_paid_order_requests c
    cross join lateral (select x.kind, row_number() over (order by x.id) as line_no
                          from public.customer_paid_order_lines x where x.service_order_id = c.service_order_id) q
   where c.request_id = p_request_id and q.line_no = p_line_no;
$$;

-- Payable basis: for a quote request (customer_paid_order_requests), the extra lines only; for every other
-- request, the request totals (the behaviour before this migration).
create or replace function public.aw_contractor_payable_basis(p_request_id bigint)
returns table (net numeric, vat numeric, gross numeric) language sql stable security invoker set search_path = '' as $$
  select coalesce(e.net, r.net_total), coalesce(e.vat, r.vat_total), coalesce(e.gross, r.gross_total)
    from public.aw_requests r
    left join lateral (
      select coalesce(sum(l.line_net), 0) as net, coalesce(sum(l.line_vat), 0) as vat, coalesce(sum(l.line_gross), 0) as gross
        from public.aw_request_lines l
       where l.request_id = r.id and public.cpo_request_line_kind(r.id, l.line_no) is distinct from 'installation'
    ) e on exists (select 1 from public.customer_paid_order_requests q where q.request_id = r.id)
   where r.id = p_request_id;
$$;

-- Installation units still on a paid order's quote request (ordered minus canceled at execution minus corrected).
-- Null without a current quote request (cpo_quote_request_id), without installation lines, or for a fraction.
create or replace function public.cpo_installation_quantity(p_order_id bigint)
returns integer language sql stable security invoker set search_path = '' as $$
  select case when s.q = trunc(s.q) then s.q::integer end
    from (select sum(l.ordered_quantity - l.canceled_quantity - l.corrected_quantity) as q
            from (select public.cpo_quote_request_id(p_order_id) as id) r
            join public.aw_request_lines l on l.request_id = r.id
           where public.cpo_request_line_kind(r.id, l.line_no) = 'installation') s;
$$;

-- From 20261209095000_fin_collection_commands.sql. Change: the payable row uses aw_contractor_payable_basis.
create or replace function public.fin_record_contractor_collection(
  p_request_id bigint, p_expected_version integer, p_amount text, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; amount numeric; tech_id bigint; receipt public.finance_customer_receipts%rowtype;
  late_minutes integer; is_late boolean; b record;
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
  -- Changed: basis from aw_contractor_payable_basis (the request totals except on a customer-paid quote request).
  select * into b from public.aw_contractor_payable_basis(r.id);
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r.id, r.contractor_technician_id, b.gross, b.vat, b.gross - b.vat, b.gross - b.vat,
      case when b.gross - b.vat > 0 then 'awaiting_funds' else 'canceled' end);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'collected_by_contractor', r.status, 'ready_to_execute', p_actor_user_id, 'technician', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'amount', to_char(amount, 'FM9999999990.00'), 'receivedAt', p_received_at, 'lateRecording', is_late));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_record_contractor_collection', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id, 'lateRecording', is_late));
end;
$$;

-- From 20261209095000_fin_collection_commands.sql. Change: the payable row uses aw_contractor_payable_basis.
create or replace function public.fin_verify_direct_transfer(
  p_request_id bigint, p_expected_version integer, p_bank_transaction_id bigint, p_received_at timestamptz,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; t public.finance_bank_transactions%rowtype; receipt public.finance_customer_receipts%rowtype;
  b record;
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
  -- Changed: basis from aw_contractor_payable_basis (the request totals except on a customer-paid quote request).
  select * into b from public.aw_contractor_payable_basis(r.id);
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status, ready_at)
    values (r.id, r.contractor_technician_id, b.gross, b.vat, b.gross - b.vat, b.gross - b.vat,
      case when b.gross - b.vat > 0 then 'ready' else 'canceled' end,
      case when b.gross - b.vat > 0 then now() end);
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r.id;
  perform public.aw_append_event(r.id, 'direct_transfer_verified', r.status, 'ready_to_execute', p_actor_user_id, 'accountant', '',
    p_worker_request_id, jsonb_build_object('receiptId', receipt.id, 'bankTransactionId', t.id, 'amount', to_char(t.amount, 'FM9999999990.00')));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_verify_direct_transfer', p_fingerprint,
    public.aw_request_result(r.id) || jsonb_build_object('receiptId', receipt.id));
end;
$$;

-- From 20261209095500_fin_settlement_commands.sql. Change: on a customer-paid quote request the payable checks and
-- the payable reduction use pay_net, the extras share of the cut: the net of the cut lines that are not installation
-- lines (p_scope_detail.lines, as aw_review_execution writes them), or for a full cancel what is left of the payable.
-- The refund to the customer still uses the whole p_gross / p_net. Every other request: pay_net = p_net.
create or replace function public.fin_apply_reduction(
  p_request_id bigint, p_gross numeric, p_net numeric, p_reason_kind text, p_scope text, p_scope_detail jsonb,
  p_reason text, p_actor_user_id bigint)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare r public.aw_requests%rowtype; receipt public.finance_customer_receipts%rowtype; p public.contractor_payables%rowtype;
  refund_id bigint; refunded numeric; item_id bigint; receivable_sum numeric; reason text := btrim(coalesce(p_reason, ''));
  pay_net numeric;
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
  -- Changed: the payable share of the cut.
  pay_net := p_net;
  if exists (select 1 from public.customer_paid_order_requests q where q.request_id = r.id) then
    if jsonb_typeof(p_scope_detail->'lines') = 'array' then
      select coalesce(sum((d.value->>'net')::numeric), 0) into pay_net
        from jsonb_array_elements(p_scope_detail->'lines') d
        join public.aw_request_lines l on l.id = (d.value->>'lineId')::bigint and l.request_id = r.id
       where public.cpo_request_line_kind(r.id, l.line_no) is distinct from 'installation';
    elsif p_reason_kind = 'full_cancel' then
      pay_net := case when p.id is null or p.status = 'canceled' then 0
        when p.status = 'paid' then greatest(p.amount - coalesce((select sum(x.amount) from public.contractor_receivables x
          where x.request_id = r.id), 0), 0)
        else p.amount end;
      pay_net := least(pay_net, p_net);
    else
      raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001';
    end if;
    if pay_net > p_net then raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001'; end if;
  end if;
  if pay_net > 0 and p.id is not null then
    if p.status = 'in_batch' then
      raise exception 'FIN_PAYABLE_IN_DRAFT_BATCH' using errcode = 'PT409';
    elsif p.status in ('awaiting_funds', 'ready') and pay_net > p.amount then
      raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001';
    elsif p.status = 'paid' then
      select i.id into item_id from public.contractor_payout_batch_items i
        join public.contractor_payout_batches b on b.id = i.batch_id
       where i.payable_id = p.id and i.active and b.status = 'transferred';
      select coalesce(sum(amount), 0) into receivable_sum from public.contractor_receivables where request_id = r.id;
      if item_id is null then raise exception 'FIN_PAYOUT_ITEM_MISSING' using errcode = 'PT409'; end if;
      if receivable_sum + pay_net > p.amount then raise exception 'FIN_REDUCTION_INVALID' using errcode = 'P0001'; end if;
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
  if pay_net > 0 and p.id is not null then
    if p.status in ('awaiting_funds', 'ready') then
      insert into public.contractor_payable_adjustments (payable_id, amount, reason_kind, source_id) values (p.id, pay_net, p_reason_kind, refund_id);
      update public.contractor_payables set amount = amount - pay_net,
        status = case when amount - pay_net = 0 then 'canceled' else status end, version = version + 1, updated_at = now()
       where id = p.id;
    elsif p.status = 'paid' then
      insert into public.contractor_receivables (contractor_technician_id, request_id, payout_batch_item_id, amount, reason_kind)
        values (p.contractor_technician_id, r.id, item_id, pay_net, p_reason_kind);
    end if;
  end if;
  return refund_id;
end;
$$;

-- A paid order's pay accrual is priced only after the accountant reviewed the execution of its quote request: before,
-- an installation shortfall could still refund units the accrual would pay. No current quote request (canceled): false;
-- the quantity is then null and inst_capture_accruals blocks the accrual QUANTITY_INVALID whatever the rule basis.
alter table public.installation_accruals drop constraint installation_accruals_block_reason_check,
  add constraint installation_accruals_block_reason_check check (block_reason is null or block_reason in (
    'ENTITY_UNMAPPED', 'CONTRACTOR_UNKNOWN', 'QUANTITY_INVALID', 'PRICE_MISSING', 'PRICE_CONFLICT', 'AWAITING_EXECUTION_REVIEW'));

create or replace function public.cpo_pay_awaiting_review(p_order_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce((select r.status not in ('execution_approved', 'closed') from public.aw_requests r
    where r.id = public.cpo_quote_request_id(p_order_id)), false);
$$;

-- From 20261216100000_installation_claim_statements.sql. Changes, for order_source_code 'customer_paid' only:
-- step 1 inserts side 'pay' only and does not select such an order for a missing claim; steps 1 and 3 take the
-- quantity from cpo_installation_quantity instead of ac_count, keep the accrual blocked QUANTITY_INVALID while that
-- quantity is null or below 1 whatever the rule basis (inst_evaluate checks it for per_unit only, so a per_order rule
-- would price an order whose units were all cut or whose quote request was canceled and refunded), and keep it blocked
-- AWAITING_EXECUTION_REVIEW while cpo_pay_awaiting_review.
create or replace function public.inst_capture_accruals(p_limit integer default 500)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare start_on date; lim integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  o public.service_orders%rowtype; q record; a public.installation_accruals%rowtype; e public.installation_accruals;
  side_ text; acct bigint; contractor bigint; created integer := 0; repriced integer := 0; reversed integer := 0;
  requalified integer := 0; auto_approved integer := 0; prev text; rule_auto boolean;
begin
  select s.start_date into start_on from public.installation_settings s where s.id;

  -- 1. New accruals. Each side is inserted with on conflict do nothing, so a parallel run adds nothing twice.
  for o in
    select so.* from public.service_orders so
    cross join lateral public.inst_order_qualification(so) qq
    where so.status = 'completed' and so.work_type in ('Installation', 'Delivery')
      and (qq.closed_at at time zone 'Asia/Riyadh')::date >= start_on
      -- Changed: a customer-paid order never has a claim side, so a missing claim does not select it.
      and ((so.order_source_code is distinct from 'customer_paid'
            and not exists (select 1 from public.installation_accruals x where x.service_order_id = so.id and x.side = 'claim'))
        or not exists (select 1 from public.installation_accruals x where x.service_order_id = so.id and x.side = 'pay'))
    order by so.id limit lim
  loop
    select * into q from public.inst_order_qualification(o);
    if not found then continue; end if;
    select es.customer_account_id into acct from public.installation_entity_sources es where es.source_key = q.source_key;
    contractor := case when o.technician_id is null then null else public.aw_contractor_for_technician(o.technician_id) end;
    -- Changed: side 'pay' only for a customer-paid order.
    foreach side_ in array case when o.order_source_code = 'customer_paid' then array['pay'] else array['claim', 'pay'] end loop
      e := null;
      e.service_order_id := o.id; e.side := side_; e.work_type := o.work_type; e.source_key := q.source_key;
      e.customer_account_id := acct; e.technician_id := o.technician_id; e.contractor_technician_id := contractor;
      -- Changed: quantity of a customer-paid order.
      e.city_code := nullif(btrim(o.city_code), '');
      e.quantity := case when o.order_source_code = 'customer_paid' then public.cpo_installation_quantity(o.id) else o.ac_count end;
      e.closed_at := q.closed_at;
      e.execution_date := (q.closed_at at time zone 'Asia/Riyadh')::date;
      e := public.inst_evaluate(e);
      -- Changed: a customer-paid pay accrual needs at least one installation unit, whatever the rule basis.
      if o.order_source_code = 'customer_paid' and (e.quantity is null or e.quantity < 1) then
        e.status := 'blocked'; e.block_reason := 'QUANTITY_INVALID'; e.price_rule_id := null; e.basis := null;
        e.unit_amount := null; e.amount := null; e.pricing_source := null;
      end if;
      -- Changed: a customer-paid pay accrual waits for the execution review of its quote request.
      if o.order_source_code = 'customer_paid' and public.cpo_pay_awaiting_review(o.id) then
        e.status := 'blocked'; e.block_reason := 'AWAITING_EXECUTION_REVIEW'; e.price_rule_id := null; e.basis := null;
        e.unit_amount := null; e.amount := null; e.pricing_source := null;
      end if;
      insert into public.installation_accruals (service_order_id, side, work_type, source_key, customer_account_id, technician_id,
        contractor_technician_id, city_code, quantity, closed_at, execution_date, status, block_reason, price_rule_id, basis,
        unit_amount, amount, pricing_source)
      values (e.service_order_id, e.side, e.work_type, e.source_key, e.customer_account_id, e.technician_id,
        e.contractor_technician_id, e.city_code, e.quantity, e.closed_at, e.execution_date, e.status, e.block_reason,
        e.price_rule_id, e.basis, e.unit_amount, e.amount, e.pricing_source)
      on conflict (service_order_id, side) do nothing
      returning * into a;
      if found then
        created := created + 1;
        insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
          values (a.id, 'captured', null, a.status, jsonb_build_object('blockReason', a.block_reason, 'ruleId', a.price_rule_id));
      end if;
    end loop;
  end loop;

  -- 2. Reverse accruals whose order no longer qualifies (reopened, canceled, moved out of Zamil closure).
  for a in
    select x.* from public.installation_accruals x join public.service_orders so on so.id = x.service_order_id
    where x.status <> 'reversed' and not exists (select 1 from public.inst_order_qualification(so))
    order by x.id limit lim for update of x skip locked
  loop
    update public.installation_accruals set status = 'reversed', block_reason = null, reversal_reason = 'order_no_longer_qualifies',
      version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, 'reversed', a.status, 'reversed', jsonb_build_object('reason', 'order_no_longer_qualifies'));
    reversed := reversed + 1;
  end loop;

  -- 3. Re-price open accruals and requalify reversed ones whose order qualifies again. Inputs are refreshed from the
  --    order, except the contractor once captured (owner decision: later team changes do not move pay).
  for a in
    select x.* from public.installation_accruals x join public.service_orders so on so.id = x.service_order_id
    where x.status in ('blocked', 'suggested')
       or (x.status = 'reversed' and exists (select 1 from public.inst_order_qualification(so)))
    order by x.id for update of x skip locked
  loop
    select * into o from public.service_orders where id = a.service_order_id;
    select * into q from public.inst_order_qualification(o);
    if not found then continue; end if;
    prev := a.status;
    e := a;
    e.work_type := o.work_type; e.technician_id := coalesce(a.technician_id, o.technician_id);
    e.contractor_technician_id := coalesce(a.contractor_technician_id,
      case when o.technician_id is null then null else public.aw_contractor_for_technician(o.technician_id) end);
    select es.customer_account_id into e.customer_account_id from public.installation_entity_sources es where es.source_key = a.source_key;
    -- Changed: quantity of a customer-paid order.
    e.city_code := nullif(btrim(o.city_code), '');
    e.quantity := case when o.order_source_code = 'customer_paid' then public.cpo_installation_quantity(o.id) else o.ac_count end;
    e.closed_at := q.closed_at;
    e.execution_date := (q.closed_at at time zone 'Asia/Riyadh')::date; e.reversal_reason := '';
    if e.manual_reason <> '' then e.manual_reason := ''; end if;
    e := public.inst_evaluate(e);
    -- Changed: a customer-paid pay accrual needs at least one installation unit, whatever the rule basis.
    if o.order_source_code = 'customer_paid' and (e.quantity is null or e.quantity < 1) then
      e.status := 'blocked'; e.block_reason := 'QUANTITY_INVALID'; e.price_rule_id := null; e.basis := null;
      e.unit_amount := null; e.amount := null; e.pricing_source := null;
    end if;
    -- Changed: a customer-paid pay accrual waits for the execution review of its quote request.
    if o.order_source_code = 'customer_paid' and public.cpo_pay_awaiting_review(o.id) then
      e.status := 'blocked'; e.block_reason := 'AWAITING_EXECUTION_REVIEW'; e.price_rule_id := null; e.basis := null;
      e.unit_amount := null; e.amount := null; e.pricing_source := null;
    end if;
    if (e.status, e.block_reason, e.price_rule_id, e.amount, e.customer_account_id, e.contractor_technician_id, e.technician_id,
        e.city_code, e.quantity, e.closed_at, e.work_type)
       is not distinct from
       (a.status, a.block_reason, a.price_rule_id, a.amount, a.customer_account_id, a.contractor_technician_id, a.technician_id,
        a.city_code, a.quantity, a.closed_at, a.work_type) then continue; end if;
    update public.installation_accruals set work_type = e.work_type, customer_account_id = e.customer_account_id,
      technician_id = e.technician_id, contractor_technician_id = e.contractor_technician_id, city_code = e.city_code,
      quantity = e.quantity, closed_at = e.closed_at, execution_date = e.execution_date, status = e.status,
      block_reason = e.block_reason, price_rule_id = e.price_rule_id, basis = e.basis, unit_amount = e.unit_amount,
      amount = e.amount, pricing_source = e.pricing_source, manual_reason = e.manual_reason, reversal_reason = '',
      approved_at = null, approved_by_user_id = null, version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, case when prev = 'reversed' then 'requalified' else 'repriced' end, prev, e.status,
        jsonb_build_object('blockReason', e.block_reason, 'ruleId', e.price_rule_id, 'amount', to_char(e.amount, 'FM9999999990.00')));
    if prev = 'reversed' then requalified := requalified + 1; else repriced := repriced + 1; end if;
  end loop;

  -- 4. Automatic approval, only for suggested accruals whose rule has it switched on.
  for a in
    select x.* from public.installation_accruals x join public.installation_price_rules r on r.id = x.price_rule_id
    where x.status = 'suggested' and x.pricing_source = 'rule' and r.auto_approve and r.status = 'active'
    order by x.id limit lim for update of x skip locked
  loop
    update public.installation_accruals set status = 'approved', approved_at = now(), approved_by_user_id = null, version = version + 1
      where id = a.id;
    insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, detail)
      values (a.id, 'auto_approved', 'suggested', 'approved', jsonb_build_object('ruleId', a.price_rule_id));
    auto_approved := auto_approved + 1;
  end loop;

  return jsonb_build_object('created', created, 'repriced', repriced, 'reversed', reversed, 'requalified', requalified,
    'autoApproved', auto_approved);
end;
$$;

-- From 20261212160000_installation_pricing_accruals.sql. Change: an accrual blocked AWAITING_EXECUTION_REVIEW cannot be
-- priced by hand (that would approve the quantity before the review).
create or replace function public.inst_set_manual_price(p_accrual_id bigint, p_expected_version integer, p_basis text,
  p_amount text, p_reason text, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare a public.installation_accruals%rowtype; amt numeric; total numeric; prev text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  select * into a from public.installation_accruals where id = p_accrual_id for update;
  if not found then raise exception 'INST_ACCRUAL_NOT_FOUND' using errcode = 'P0001'; end if;
  if p_expected_version is distinct from a.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if a.status not in ('blocked', 'suggested') then raise exception 'INST_ACCRUAL_NOT_PRICEABLE' using errcode = 'PT409'; end if;
  -- Changed: not before the execution review of a customer-paid order.
  if a.block_reason = 'AWAITING_EXECUTION_REVIEW' then raise exception 'INST_ACCRUAL_NOT_PRICEABLE' using errcode = 'PT409'; end if;
  if a.side = 'pay' and a.contractor_technician_id is null then raise exception 'INST_CONTRACTOR_UNKNOWN' using errcode = 'PT409'; end if;
  if a.side = 'claim' and a.customer_account_id is null then raise exception 'INST_ACCOUNT_INVALID' using errcode = 'PT409'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'INST_REASON_REQUIRED' using errcode = 'P0001'; end if;
  amt := public.aw_parse_money(p_amount);
  if amt is null or amt <= 0 or p_basis not in ('per_unit', 'per_order') then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_basis = 'per_unit' and (a.quantity is null or a.quantity < 1) then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  total := case when p_basis = 'per_unit' then amt * a.quantity else amt end;
  prev := a.status;
  update public.installation_accruals set status = 'approved', block_reason = null, price_rule_id = null, basis = p_basis,
    unit_amount = amt, amount = total, pricing_source = 'manual', manual_reason = btrim(p_reason),
    approved_at = now(), approved_by_user_id = p_actor_user_id, version = version + 1
    where id = a.id returning * into a;
  insert into public.installation_accrual_events (accrual_id, kind, from_status, to_status, actor_user_id, detail)
    values (a.id, 'manual_priced', prev, 'approved', p_actor_user_id,
      jsonb_build_object('amount', to_char(a.amount, 'FM9999999990.00'), 'reason', a.manual_reason));
  return jsonb_build_object('accrualId', a.id, 'status', a.status, 'amount', to_char(a.amount, 'FM9999999990.00'), 'version', a.version);
end;
$$;

-- From 20261216120000_installation_collections.sql. Change: a customer-paid order has no claim; it is 'collected' once
-- its current quote request has a verified receipt (a verified direct transfer, or contractor cash whose remittance was
-- matched), else 'not_billed'. Every other order: unchanged.
create or replace function public.inst_order_collection_status(p_service_order_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.service_orders o where o.id = p_service_order_id and o.order_source_code = 'customer_paid') then
      case when exists (select 1 from public.finance_customer_receipts f
                         where f.request_id = public.cpo_quote_request_id(p_service_order_id) and f.status = 'verified')
           then 'collected' else 'not_billed' end
    else coalesce((select c.status from public.installation_claim_lines l
                   cross join lateral public.inst_line_collection(l.id) c
                   where l.service_order_id = p_service_order_id and l.kind = 'charge'
                     and not exists (select 1 from public.installation_claim_lines r where r.corrects_line_id = l.id)
                   order by l.id desc limit 1), 'not_billed') end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_contractor_payable_basis', 'cpo_installation_quantity', 'cpo_request_line_kind',
      'inst_order_collection_status', 'cpo_pay_awaiting_review', 'inst_set_manual_price',
      'fin_record_contractor_collection', 'fin_verify_direct_transfer', 'fin_apply_reduction', 'inst_capture_accruals')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
