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

-- Guard behaviour of the parties, request and ledger schemas (exact error codes / messages).
do $$
declare
  u bigint; t bigint; so1 bigint; so2 bigint; a1 bigint; a2 bigint; b1 bigint; r1 bigint; r2 bigint;
  l1 bigint; l2 bigint; p1 bigint; p2 bigint; bt1 bigint; bt2 bigint; bk1 bigint; bk2 bigint; caught text;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc2', 'check.acc2@local.test', 'x', 'accountant', 'active') returning id into u;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm2', u, 'manager', '0500000001', 'E2E') returning id into t;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer 2', '0500000001', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so1;
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] customer 3', '0500000002', 'addr', 'Riyadh', 'scheduled', t, 'split') returning id into so2;

  -- (a) customer_accounts: same VAT number with NULL cr_number twice is refused (nulls not distinct).
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Co One', 'registered', '300000000000003', '{"city":"x"}'::jsonb, u, u) returning id into a1;
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Co Two', 'registered', '300000000000013', '{"city":"x"}'::jsonb, u, u) returning id into a2;
  begin
    insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
      values ('company', '[CHECK] Co One duplicate', 'registered', '300000000000003', '{"city":"x"}'::jsonb, u, u);
    raise exception 'expected customer_accounts_entity_once';
  exception when others then caught := sqlerrm; end;
  if caught not like '%customer_accounts_entity_once%' then raise exception 'entity once: %', caught; end if;

  -- (b) customer_account_branches: version, owning account, delete.
  insert into public.customer_account_branches (customer_account_id, name, created_by_user_id) values (a1, 'HQ', u) returning id into b1;
  begin
    update public.customer_account_branches set name = 'HQ renamed' where id = b1;
    raise exception 'expected version guard';
  exception when others then caught := sqlerrm; end;
  if caught not like '%version must advance by exactly one%' then raise exception 'branch version: %', caught; end if;
  begin
    update public.customer_account_branches set customer_account_id = a2, version = version + 1 where id = b1;
    raise exception 'expected owning account guard';
  exception when others then caught := sqlerrm; end;
  if caught not like '%creator, creation time and owning account are immutable%' then raise exception 'branch account: %', caught; end if;
  begin
    delete from public.customer_account_branches where id = b1;
    raise exception 'expected delete guard';
  exception when others then caught := sqlerrm; end;
  if caught not like '%rows are never deleted%' then raise exception 'branch delete: %', caught; end if;

  -- Requests R1 (company, account a1, branch b1) and R2 (individual) with one line each.
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, customer_account_id, branch_id, execution_site, status, catalog_version, vat_rate,
    net_total, vat_total, gross_total)
    values ('AWR-2026-000101', so1, t, t, u, 'company', a1, b1, '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r1;
  insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id,
    submitted_by_user_id, buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
    values ('AWR-2026-000102', so2, t, t, u, 'individual', '{}'::jsonb, 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00)
    returning id into r2;
  insert into public.aw_request_lines (request_id, line_no, label_ar, unit_ar, pricing_kind, custom_unit_price,
    ordered_quantity, vat_rate, line_net, line_vat, line_gross)
    values (r1, 1, 'بند', 'عدد', 'custom', 100.00, 1, 0.15, 100.00, 15.00, 115.00) returning id into l1;
  insert into public.aw_request_lines (request_id, line_no, label_ar, unit_ar, pricing_kind, custom_unit_price,
    ordered_quantity, vat_rate, line_net, line_vat, line_gross)
    values (r2, 1, 'بند', 'عدد', 'custom', 100.00, 1, 0.15, 100.00, 15.00, 115.00) returning id into l2;

  -- Lock both prices.
  update public.aw_requests set status = 'ready_to_execute', price_locked_at = now(), version = version + 1 where id in (r1, r2);

  -- (c) account and branch freeze after the price lock.
  begin
    update public.aw_requests set customer_account_id = a2, branch_id = null, version = version + 1 where id = r1;
    raise exception 'expected AW_PRICE_LOCKED';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_PRICE_LOCKED%' then raise exception 'account freeze: %', caught; end if;
  begin
    update public.aw_requests set branch_id = null, version = version + 1 where id = r1;
    raise exception 'expected AW_PRICE_LOCKED';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_PRICE_LOCKED%' then raise exception 'branch freeze: %', caught; end if;

  -- (d) line insert on a locked request; execution quantity stays writable on a locked open request.
  begin
    insert into public.aw_request_lines (request_id, line_no, label_ar, unit_ar, pricing_kind, custom_unit_price,
      ordered_quantity, vat_rate, line_net, line_vat, line_gross)
      values (r1, 2, 'بند', 'عدد', 'custom', 10.00, 1, 0.15, 10.00, 1.50, 11.50);
    raise exception 'expected AW_PRICE_LOCKED';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_PRICE_LOCKED%' then raise exception 'line insert lock: %', caught; end if;
  update public.aw_request_lines set executed_quantity = 1 where id = l1;
  if (select executed_quantity from public.aw_request_lines where id = l1) <> 1 then raise exception 'executed_quantity not written'; end if;

  -- Close R2, then its line cannot change.
  update public.aw_requests set status = 'execution_reported', version = version + 1 where id = r2;
  update public.aw_requests set status = 'execution_approved', version = version + 1 where id = r2;
  update public.aw_requests set status = 'closed', closed_at = now(), closed_by_user_id = u, version = version + 1 where id = r2;
  begin
    update public.aw_request_lines set executed_quantity = 1 where id = l2;
    raise exception 'expected AW_INVALID_STATE';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVALID_STATE%' then raise exception 'closed line: %', caught; end if;

  -- (e) external invoice must carry the request's customer account.
  begin
    insert into public.aw_external_invoices (request_id, kind, number, issue_date, gross_amount, customer_account_id, recorded_by_user_id)
      values (r1, 'invoice', 'INV-CHECK-1', current_date, 115.00, a2, u);
    raise exception 'expected AW_INVOICE_ACCOUNT_MISMATCH';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVOICE_ACCOUNT_MISMATCH%' then raise exception 'invoice account: %', caught; end if;
  insert into public.aw_external_invoices (request_id, kind, number, issue_date, gross_amount, customer_account_id, recorded_by_user_id)
    values (r1, 'invoice', 'INV-CHECK-1', current_date, 115.00, a1, u);

  -- (f) ledger edges: payables.
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r1, t, 115.00, 15.00, 100.00, 100.00, 'awaiting_funds') returning id into p1;
  update public.contractor_payables set status = 'ready', version = version + 1 where id = p1;
  insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
    values (r2, t, 115.00, 15.00, 100.00, 100.00, 'paid') returning id into p2;
  begin
    update public.contractor_payables set status = 'ready', version = version + 1 where id = p2;
    raise exception 'expected AW_INVALID_STATE';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVALID_STATE%' then raise exception 'payable edge: %', caught; end if;

  -- (f) ledger edges: payout batches.
  insert into public.finance_bank_transactions (direction, value_date, amount, bank_reference, purpose, contractor_technician_id, recorded_by_user_id)
    values ('out', current_date, 100.00, 'CHECK-PAYOUT-1', 'contractor_payout', t, u) returning id into bt1;
  insert into public.contractor_payout_batches (contractor_technician_id, items_total, transfer_amount, status, created_by_user_id)
    values (t, 100.00, 100.00, 'draft', u) returning id into bk1;
  update public.contractor_payout_batches set status = 'transferred', version = version + 1, bank_transaction_id = bt1, confirmed_by_user_id = u, transferred_at = now()
    where id = bk1;
  insert into public.contractor_payout_batches (contractor_technician_id, items_total, transfer_amount, status, created_by_user_id, cancel_reason)
    values (t, 100.00, 100.00, 'canceled', u, 'check') returning id into bk2;
  begin
    update public.contractor_payout_batches set status = 'transferred', version = version + 1 where id = bk2;
    raise exception 'expected AW_INVALID_STATE';
  exception when others then caught := sqlerrm; end;
  if caught not like '%AW_INVALID_STATE%' then raise exception 'batch edge: %', caught; end if;

  -- Identity sequences are not reachable by browser roles; service_role keeps usage (inserts above worked).
  if has_sequence_privilege('anon', 'public.customer_accounts_id_seq', 'USAGE')
     or has_sequence_privilege('authenticated', 'public.customer_accounts_id_seq', 'USAGE')
     or has_sequence_privilege('anon', 'public.aw_request_number_seq', 'USAGE')
     or has_sequence_privilege('authenticated', 'public.aw_requests_id_seq', 'USAGE')
     or has_sequence_privilege('anon', 'public.contractor_payables_id_seq', 'USAGE')
     or has_sequence_privilege('authenticated', 'public.finance_bank_transactions_id_seq', 'USAGE') then
    raise exception 'browser roles may use accounting sequences';
  end if;
  if not has_sequence_privilege('service_role', 'public.aw_requests_id_seq', 'USAGE') then raise exception 'service_role lost sequence usage'; end if;

  raise notice 'aw_finance_guards: ok';
end;
$$;
rollback;
