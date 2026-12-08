-- supabase/tests/aw_finance_schema.sql
-- Rolled back by run_aw_finance_checks.sh. Uses fixture rows created here.
begin;
do $$
declare
  u bigint; t bigint; so bigint; item bigint; r bigint; l bigint; caught text;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'check.acc@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', u, 'manager', '0500000000', 'E2E') returning id into t;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer', '0500000000', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price,
    quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('check_pipe', 'أنبوب', 'Pipe', 'متر', 'm', 100.00, 'decimal', 50, u, u) returning id into item;

  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-000001', so, t, t, u, 'individual', '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r;
  insert into public.aw_request_lines (request_id, line_no, catalog_item_id, label_ar, unit_ar, pricing_kind,
    list_unit_price, ordered_quantity, vat_rate, line_net, line_vat, line_gross)
    values (r, 1, item, 'أنبوب', 'متر', 'list', 100.00, 1, 0.15, 100.00, 15.00, 115.00) returning id into l;

  -- Illegal transition.
  begin
    update public.aw_requests set status = 'closed', version = version + 1 where id = r;
    raise exception 'expected AW_INVALID_STATE';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVALID_STATE%' and caught not like '%aw_requests_closed_fields%' then raise exception 'transition guard: %', caught; end if;

  -- Version must advance by one.
  begin
    update public.aw_requests set version = version + 2 where id = r;
    raise exception 'expected version guard';
  exception when others then caught := sqlerrm; end;
  if caught not like '%version must advance%' then raise exception 'version guard: %', caught; end if;

  -- Lock the price, then any price change fails.
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id = r;
  begin
    update public.aw_request_lines set discount_status = 'approved' where id = l;
    raise exception 'expected AW_PRICE_LOCKED';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_PRICE_LOCKED%' and caught not like '%aw_request_lines_discount%' then raise exception 'line lock: %', caught; end if;

  -- Append-only event table.
  insert into public.aw_request_events (request_id, action, actor_user_id, actor_role) values (r, 'check', u, 'accountant');
  begin
    delete from public.aw_request_events where request_id = r;
    raise exception 'expected append-only';
  exception when others then caught := sqlerrm; end;
  if caught not like '%append-only%' then raise exception 'append-only: %', caught; end if;

  -- service_role cannot delete requests.
  if has_table_privilege('service_role', 'public.aw_requests', 'DELETE') then raise exception 'service_role may delete aw_requests'; end if;
  if has_table_privilege('authenticated', 'public.finance_bank_transactions', 'SELECT') then raise exception 'authenticated may read bank'; end if;

  -- Payable rule fixed.
  begin
    insert into public.contractor_payables (request_id, contractor_technician_id, rule, basis_gross, basis_vat, original_amount, amount, status)
      values (r, t, 'gross_v1', 115.00, 15.00, 100.00, 100.00, 'ready');
    raise exception 'expected rule check';
  exception when others then caught := sqlerrm; end;
  if caught not like '%contractor_payables_rule_check%' then raise exception 'rule: %', caught; end if;

  raise notice 'aw_finance_schema: ok';
end;
$$;
rollback;
