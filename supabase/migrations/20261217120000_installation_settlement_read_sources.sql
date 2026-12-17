-- supabase/migrations/20261217120000_installation_settlement_read_sources.sql
-- Installation accounting phase 6b: the settlement file also returns each line's price source (rule or manual, with the manual reason)
-- and each deduction share's reason (the deduction's reason, or the AW receivable's reason kind). Read-only; same signature, same
-- actor roles (accountant, admin), and the grants survive CREATE OR REPLACE.

create or replace function public.inst_read_settlement(p_settlement_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare s public.installation_settlements%rowtype; lines jsonb; shares jsonb; candidates jsonb := '[]'::jsonb; plan jsonb;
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
    'netTotal', public.inst_money(coalesce(s.net_total, (select coalesce(sum((e->>'netAmount')::numeric), 0) from jsonb_array_elements(lines) e))),
    'byWorkType', (select coalesce(jsonb_object_agg(w, public.inst_money(v)), '{}'::jsonb) from (
        select e->>'workType' w, sum((e->>'netAmount')::numeric) v from jsonb_array_elements(lines) e
        where coalesce((e->>'active')::boolean, true) group by 1) z),
    'bankTransactionId', s.bank_transaction_id, 'reservedByUserId', s.reserved_by_user_id, 'closedByUserId', s.closed_by_user_id,
    'cancelReason', s.cancel_reason, 'version', s.version, 'lines', lines, 'deductions', shares, 'transferCandidates', candidates);
end;
$$;
