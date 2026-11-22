-- Behavioural checks for 20261111130000_additional_works_foundation.sql.
--
-- Run against a disposable/local database that already has the migration:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/additional_works_foundation.sql
-- Everything runs in one transaction that is rolled back; nothing persists.
-- Not covered here (needs two transactions): adding lines to a submitted
-- request after the creating transaction committed.

begin;

-- Helpers ---------------------------------------------------------------------
create function pg_temp.expect_error(p_sql text, p_pattern text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    set constraints all immediate; -- run deferred total checks now
    set constraints all deferred;
  exception when others then
    if sqlerrm !~* p_pattern then
      raise exception 'expected error matching "%" but got "%" for: %', p_pattern, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected error matching "%" but statement succeeded: %', p_pattern, p_sql;
end;
$$;

create function pg_temp.expect_ok(p_sql text)
returns void language plpgsql as $$
begin
  execute p_sql;
  set constraints all immediate;
  set constraints all deferred;
end;
$$;

create function pg_temp.req(p_number text, p_order bigint, p_subtotal numeric, p_vat numeric, p_total numeric,
                            p_key uuid default gen_random_uuid())
returns bigint language plpgsql as $$
declare rid bigint;
begin
  insert into public.additional_work_requests
    (request_number, service_order_id, technician_id, submitted_by_user_id, last_submitted_by_user_id, catalog_version, vat_rate,
     proposed_subtotal, proposed_vat_amount, proposed_total, collected_amount, idempotency_key, command_fingerprint)
  values (p_number, p_order, 920001, 910001, 910001, 1, 0.15, p_subtotal, p_vat, p_total, p_total, p_key, repeat('a', 64))
  returning id into rid;
  perform set_config('rentit.additional_work_line_request', rid::text, true);
  return rid;
end;
$$;

create function pg_temp.line(p_req bigint, p_no int, p_item bigint, p_source text, p_qty numeric,
                             p_ref numeric, p_prop numeric, p_reason text default '')
returns bigint language plpgsql as $$
begin
  insert into public.additional_work_request_lines
    (request_id, line_no, catalog_item_id, price_source, label_ar, unit_ar, quantity,
     reference_unit_price, proposed_unit_price, override_reason)
  values (p_req, p_no, p_item, p_source, 'بند', 'وحدة', p_qty, p_ref, p_prop, p_reason);
  return p_req;
end;
$$;

-- Valid request: 2.5 m drain pipes at catalog 30.00 (75.00) + rubber bases
-- override 50.00 + custom 20.00 = 145.00 excl. VAT; VAT 15% = 21.75.
create function pg_temp.valid_request(p_number text, p_order bigint, p_key uuid default gen_random_uuid())
returns bigint language plpgsql as $$
declare rid bigint;
begin
  rid := pg_temp.req(p_number, p_order, 145.00, 21.75, 166.75, p_key);
  perform pg_temp.line(rid, 1, 940001, 'catalog', 2.5, 30.00, 30.00);
  perform pg_temp.line(rid, 2, 940002, 'override', 1, 45.00, 50.00, 'اتفاق مع العميل');
  perform pg_temp.line(rid, 3, null, 'custom', 1, null, 20.00);
  return rid;
end;
$$;

create function pg_temp.rid(p_number text) returns bigint language sql as $$
  select id from public.additional_work_requests where request_number = p_number
$$;

-- Fixtures --------------------------------------------------------------------
insert into public.users (id, name, email, password_hash, role) overriding system value values
  (910001, 'Tech', 'aw-tech@example.test', 'x', 'technician'),
  (910002, 'Accountant', 'aw-acc@example.test', 'x', 'accountant'),
  (910003, 'Admin', 'aw-admin@example.test', 'x', 'admin');
insert into public.technicians (id, user_id, name, phone, zone) overriding system value values
  (920001, 910001, 'Tech', '0500000000', 'dammam');
insert into public.service_orders (id, customer_name, phone, address, ac_type) overriding system value values
  (930001, 'Customer A', '0511111111', 'addr', 'split'),
  (930002, 'Customer B', '0522222222', 'addr', 'split'),
  (930003, 'Customer C', '0533333333', 'addr', 'split');
insert into public.additional_work_catalog_items
  (id, code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
   created_by_user_id, updated_by_user_id) overriding system value values
  (940001, 'drain_pipes', 'أنابيب تصريف', 'Drain pipes', 'متر', 'meter', 30.00, 'decimal', 50, 910002, 910002),
  (940002, 'rubber_bases', 'قواعد مطاطية', 'Rubber bases', 'مجموعة', 'set', 45.00, 'integer', 10, 910002, 910002);

-- 1. Creation, totals, VAT ------------------------------------------------------
select pg_temp.expect_ok($$select pg_temp.valid_request('AW-2026-000001', 930001, '00000000-0000-0000-0000-000000000001')$$);

do $$
begin
  if (select sum(proposed_line_total) from public.additional_work_request_lines
      where request_id = pg_temp.rid('AW-2026-000001')) <> 145.00 then
    raise exception 'generated line totals do not sum to 145.00';
  end if;
end $$;

select pg_temp.expect_error($$select pg_temp.req('AW-2026-000090', 930002, 100.00, 10.00, 110.00)$$, 'proposed_totals');
select pg_temp.expect_error($$select pg_temp.req('AW-2026-000091', 930002, 100.00, 15.00, 115.00)$$, 'between 1 and 20 lines');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000092', 930002, 100.00, 15.00, 115.00), 1, null, 'custom', 1, null, 99.00)$$,
  'proposed subtotal does not match');
select pg_temp.expect_error($$select pg_temp.req('AW-2026-1', 930002, 0, 0, 0)$$, 'request_number');

-- 2. Price-source rules ---------------------------------------------------------
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000093', 930002, 50.00, 7.50, 57.50), 1, 940002, 'override', 1, 45.00, 50.00, '  ')$$,
  'price_source');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000094', 930002, 50.00, 7.50, 57.50), 1, 940002, 'catalog', 1, 45.00, 50.00)$$,
  'price_source');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000095', 930002, 45.00, 6.75, 51.75), 1, 940002, 'override', 1, 45.00, 45.00, 'same price')$$,
  'price_source');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000096', 930002, 20.00, 3.00, 23.00), 1, 940002, 'custom', 1, null, 20.00)$$,
  'price_source');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.req('AW-2026-000097', 930002, 0, 0, 0), 1, null, 'custom', 0, null, 10.00)$$,
  'quantity');
select pg_temp.expect_error($$select pg_temp.line(pg_temp.line(pg_temp.req('AW-2026-000098', 930002, 60.00, 9.00, 69.00), 1, 940001, 'catalog', 1, 30.00, 30.00), 2, 940001, 'catalog', 1, 30.00, 30.00)$$,
  'catalog_item_once');

-- 3. One open request per order; idempotency -----------------------------------
select pg_temp.expect_error($$select pg_temp.valid_request('AW-2026-000099', 930001)$$, 'one_open_per_order');
select pg_temp.expect_error($$select pg_temp.valid_request('AW-2026-000100', 930002, '00000000-0000-0000-0000-000000000001')$$, 'idempotency_key');

-- 4. Review guards on a submitted request --------------------------------------
select pg_temp.expect_error($$update public.additional_work_request_lines set quantity = 3 where request_id = pg_temp.rid('AW-2026-000001') and line_no = 1$$,
  'only the approved price may change');
select pg_temp.expect_error($$delete from public.additional_work_request_lines where request_id = pg_temp.rid('AW-2026-000001') and line_no = 3$$,
  'only be removed while correcting');
select pg_temp.expect_error($$update public.additional_work_request_lines set approved_unit_price = 25.00 where request_id = pg_temp.rid('AW-2026-000001') and line_no = 3$$,
  'adjustment_reason');
select pg_temp.expect_error($$update public.additional_work_request_lines set approved_unit_price = proposed_unit_price where request_id = pg_temp.rid('AW-2026-000001')$$,
  'approved line prices before approval');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'voided', version = 2, voided_at = now(), voided_by_user_id = 910003, void_reason = 'x' where id = pg_temp.rid('AW-2026-000001')$$,
  'invalid additional work request transition');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'rejected', version = 3, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant', decision_note = 'x' where id = pg_temp.rid('AW-2026-000001')$$,
  'advance by exactly one');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'rejected', version = 2, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant', decision_note = '' where id = pg_temp.rid('AW-2026-000001')$$,
  'decision_reason');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'rejected', version = 2, decided_at = now(), decided_by_user_id = 910001, decided_by_role = 'admin', decision_note = 'x' where id = pg_temp.rid('AW-2026-000001')$$,
  'decider_not_submitter');
select pg_temp.expect_error($$update public.additional_work_requests set service_order_id = 930003, version = 2 where id = pg_temp.rid('AW-2026-000001')$$,
  'identity is immutable');
select pg_temp.expect_error($$delete from public.additional_work_requests where id = pg_temp.rid('AW-2026-000001')$$, 'never deleted');

-- 5. Approval: accountant lowers the custom line from 20.00 to 15.00 ------------
--    approved subtotal 140.00, VAT 21.00, total 161.00.
select pg_temp.expect_error($$update public.additional_work_requests set status = 'approved', version = 2, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant', approved_subtotal = 140.00, approved_vat_amount = 21.00, approved_total = 161.00 where id = pg_temp.rid('AW-2026-000001')$$,
  'approved subtotal does not match|only the approved price|immutable');

create function pg_temp.approve_first() returns void language plpgsql as $$
begin
  -- Command order: line prices while submitted, then the request transition.
  update public.additional_work_request_lines
  set approved_unit_price = case when line_no = 3 then 15.00 else proposed_unit_price end,
      price_adjustment_reason = case when line_no = 3 then 'سعر البند المخصص أعلى من المعتاد' else '' end
  where request_id = pg_temp.rid('AW-2026-000001');
  update public.additional_work_requests
  set status = 'approved', version = 2, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant',
      approved_subtotal = 140.00, approved_vat_amount = 21.00, approved_total = 161.00
  where id = pg_temp.rid('AW-2026-000001');
end $$;
select pg_temp.expect_ok($$select pg_temp.approve_first()$$);

do $$
begin
  if (select sum(approved_line_total) from public.additional_work_request_lines
      where request_id = pg_temp.rid('AW-2026-000001')) <> 140.00 then
    raise exception 'approved line totals do not sum to 140.00';
  end if;
end $$;

-- 6. Approved is immutable except void -------------------------------------------
select pg_temp.expect_error($$update public.additional_work_requests set technician_note = 'edit', version = 3 where id = pg_temp.rid('AW-2026-000001')$$,
  'invalid additional work request transition');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'voided', version = 3, voided_at = now(), voided_by_user_id = 910003, void_reason = 'x', decision_note = 'changed' where id = pg_temp.rid('AW-2026-000001')$$,
  'may only be voided');
select pg_temp.expect_error($$update public.additional_work_request_lines set approved_unit_price = 1, price_adjustment_reason = 'x' where request_id = pg_temp.rid('AW-2026-000001') and line_no = 1$$,
  'immutable');
select pg_temp.expect_error($$insert into public.additional_work_request_files (request_id, object_key, file_name, content_type, size_bytes, sha256, kind, uploaded_by_user_id) values (pg_temp.rid('AW-2026-000001'), 'k1', 'a.jpg', 'image/jpeg', 10, repeat('c', 64), 'after', 910001)$$,
  'open additional work request');
select pg_temp.expect_error($$update public.additional_work_requests set status = 'voided', version = 3, voided_at = now(), voided_by_user_id = 910003, void_reason = '' where id = pg_temp.rid('AW-2026-000001')$$,
  'void_presence');

select pg_temp.expect_ok($$update public.additional_work_requests set status = 'voided', version = 3, voided_at = now(), voided_by_user_id = 910003, void_reason = 'طلب مكرر' where id = pg_temp.rid('AW-2026-000001')$$);
select pg_temp.expect_error($$update public.additional_work_requests set status = 'approved', version = 4 where id = pg_temp.rid('AW-2026-000001')$$,
  'invalid additional work request transition');

-- 7. Return for correction and resubmit ------------------------------------------
select pg_temp.expect_ok($$select pg_temp.valid_request('AW-2026-000002', 930002)$$);
select pg_temp.expect_ok($$insert into public.additional_work_request_files (request_id, object_key, file_name, content_type, size_bytes, sha256, kind, uploaded_by_user_id) values (pg_temp.rid('AW-2026-000002'), 'k2', 'b.jpg', 'image/jpeg', 10, repeat('c', 64), 'before', 910001)$$);
select pg_temp.expect_error($$delete from public.additional_work_request_files where object_key = 'k2'$$, 'append-only');

select pg_temp.expect_ok($$update public.additional_work_requests set status = 'returned_for_correction', version = 2, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant', decision_note = 'الكمية غير واضحة' where id = pg_temp.rid('AW-2026-000002')$$);
-- Technician removes the custom line and changes the drain-pipe quantity: 3 m x 30 + 50 = 140.00.
create function pg_temp.correct_second(p_fix_totals boolean, p_clear_decision boolean) returns void language plpgsql as $$
begin
  delete from public.additional_work_request_lines where request_id = pg_temp.rid('AW-2026-000002') and line_no = 3;
  update public.additional_work_request_lines set quantity = 3 where request_id = pg_temp.rid('AW-2026-000002') and line_no = 1;
  update public.additional_work_requests
  set status = 'submitted', version = 3,
      decided_at = case when p_clear_decision then null else decided_at end,
      decided_by_user_id = case when p_clear_decision then null else decided_by_user_id end,
      decided_by_role = case when p_clear_decision then null else decided_by_role end,
      decision_note = case when p_clear_decision then '' else decision_note end,
      proposed_subtotal = case when p_fix_totals then 140.00 else proposed_subtotal end,
      proposed_vat_amount = case when p_fix_totals then 21.00 else proposed_vat_amount end,
      proposed_total = case when p_fix_totals then 161.00 else proposed_total end
  where id = pg_temp.rid('AW-2026-000002');
end $$;
select pg_temp.expect_error($$select pg_temp.correct_second(false, true)$$, 'proposed subtotal does not match');
select pg_temp.expect_error($$select pg_temp.correct_second(true, false)$$, 'decision_presence');
select pg_temp.expect_ok($$select pg_temp.correct_second(true, true)$$);

-- Rejection is final.
select pg_temp.expect_ok($$update public.additional_work_requests set status = 'rejected', version = 4, decided_at = now(), decided_by_user_id = 910002, decided_by_role = 'accountant', decision_note = 'عمل غير مثبت' where id = pg_temp.rid('AW-2026-000002')$$);
select pg_temp.expect_error($$update public.additional_work_requests set status = 'submitted', version = 5, decided_at = null, decided_by_user_id = null, decided_by_role = null where id = pg_temp.rid('AW-2026-000002')$$,
  'invalid additional work request transition');
-- A rejected request no longer blocks a new request on the same order.
select pg_temp.expect_ok($$select pg_temp.valid_request('AW-2026-000003', 930002)$$);

-- 8. Append-only events and catalog guards ---------------------------------------
select pg_temp.expect_ok($$insert into public.additional_work_request_events (request_id, action, from_status, to_status, actor_user_id, actor_role) values (pg_temp.rid('AW-2026-000003'), 'submitted', null, 'submitted', 910001, 'technician')$$);
select pg_temp.expect_error($$update public.additional_work_request_events set note = 'x'$$, 'append-only');
select pg_temp.expect_error($$delete from public.additional_work_request_events$$, 'append-only');
select pg_temp.expect_error($$delete from public.additional_work_catalog_items where id = 940001$$, 'never deleted');
select pg_temp.expect_error($$update public.additional_work_catalog_items set code = 'drain_pipes_v2' where id = 940001$$, 'identity is immutable');
select pg_temp.expect_ok($$update public.additional_work_catalog_items set reference_unit_price = 35.00 where id = 940001$$);
-- Repricing the catalog leaves historical request lines untouched.
do $$
begin
  if exists (select 1 from public.additional_work_request_lines where catalog_item_id = 940001 and reference_unit_price <> 30.00) then
    raise exception 'catalog repricing changed a historical line';
  end if;
end $$;
select pg_temp.expect_error($$update public.additional_work_catalog_items set code = 'Bad Code' where id = 940002$$, 'immutable|code');

-- 9. Privileges ------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'additional_work_catalog_state', 'additional_work_catalog_items', 'additional_work_catalog_events',
    'additional_work_requests', 'additional_work_request_lines', 'additional_work_request_files',
    'additional_work_request_events'
  ] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then
      raise exception 'RLS disabled on %', t;
    end if;
    if has_table_privilege('anon', 'public.' || t, 'select')
      or has_table_privilege('authenticated', 'public.' || t, 'select') then
      raise exception 'browser role can read %', t;
    end if;
  end loop;
  if has_table_privilege('service_role', 'public.additional_work_requests', 'delete')
    or has_table_privilege('service_role', 'public.additional_work_request_events', 'update')
    or has_table_privilege('service_role', 'public.additional_work_catalog_items', 'delete') then
    raise exception 'service_role has a destructive privilege it should not have';
  end if;
end $$;

select 'additional works foundation checks passed' as result;

rollback;
