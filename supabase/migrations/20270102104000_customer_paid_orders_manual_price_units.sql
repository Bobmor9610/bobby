-- Customer-paid orders: the accountant cannot price by hand a pay accrual that has no installation units left.
-- A customer-paid pay accrual with quantity null or below 1 means every unit was cut at the review or the
-- customer was refused/refunded, so there is no installation work to pay. inst_set_manual_price refuses it with
-- INST_ACCRUAL_NOT_PRICEABLE. Ordinary orders are unchanged.
-- Faithful copy of inst_set_manual_price from 20270102102000_customer_paid_orders_money.sql plus the marked check.
set lock_timeout = '5s';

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
  -- Changed: no installation units left on a customer-paid order, nothing to pay.
  if a.side = 'pay' and (a.quantity is null or a.quantity < 1) and exists (select 1 from public.service_orders o
       where o.id = a.service_order_id and o.order_source_code = 'customer_paid') then
    raise exception 'INST_ACCRUAL_NOT_PRICEABLE' using errcode = 'PT409'; end if;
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


revoke all on function public.inst_set_manual_price(bigint, integer, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.inst_set_manual_price(bigint, integer, text, text, text, bigint) to service_role;
