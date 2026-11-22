-- Behavioural checks for 20261111140000_additional_works_commands.sql.
--
-- Run against a disposable/local database that already has both additional
-- works migrations:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/additional_works_commands.sql
-- Everything runs in one transaction that is rolled back; nothing persists.

begin;

-- Helpers ---------------------------------------------------------------------
create function pg_temp.expect_error(p_sql text, p_code text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
    set constraints all immediate;
    set constraints all deferred;
  exception when others then
    if sqlerrm <> p_code then
      raise exception 'expected % but got "%" for: %', p_code, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected % but statement succeeded: %', p_code, p_sql;
end;
$$;

create function pg_temp.run(p_sql text)
returns jsonb language plpgsql as $$
declare result jsonb;
begin
  execute p_sql into result;
  set constraints all immediate;
  set constraints all deferred;
  return result;
end;
$$;

create function pg_temp.eq(p_actual anyelement, p_expected anyelement, p_label text)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception '%: expected %, got %', p_label, p_expected, p_actual;
  end if;
end;
$$;

create table pg_temp.ctx (name text primary key, id bigint not null);
create function pg_temp.id(p_name text) returns bigint language sql as $$
  select id from pg_temp.ctx where name = p_name
$$;
create function pg_temp.item(p_code text) returns bigint language sql as $$
  select id from public.additional_work_catalog_items where code = p_code
$$;
create function pg_temp.version(p_request bigint) returns integer language sql as $$
  select version from public.additional_work_requests where id = p_request
$$;

-- Fixtures --------------------------------------------------------------------
-- 910001 manager tech (team lead of 910002), 910002 member tech, 910003 other
-- manager, 910004 accountant, 910005 admin, 910006 operations manager,
-- 910007 inactive accountant, 910008 admin who is also a technician manager,
-- 910009 customer.
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (910001, 'Manager Tech', 'aw1@example.test', 'x', 'technician', 'active'),
  (910002, 'Member Tech', 'aw2@example.test', 'x', 'technician', 'active'),
  (910003, 'Other Manager', 'aw3@example.test', 'x', 'technician', 'active'),
  (910004, 'Accountant', 'aw4@example.test', 'x', 'accountant', 'active'),
  (910005, 'Admin', 'aw5@example.test', 'x', 'admin', 'active'),
  (910006, 'Ops', 'aw6@example.test', 'x', 'operations_manager', 'active'),
  (910007, 'Old Accountant', 'aw7@example.test', 'x', 'accountant', 'inactive'),
  (910008, 'Admin Tech', 'aw8@example.test', 'x', 'admin', 'active'),
  (910009, 'Customer', 'aw9@example.test', 'x', 'customer', 'active');
insert into public.user_workspace_roles (user_id, role) values (910008, 'admin'), (910008, 'technician');
insert into public.technicians (id, user_id, name, phone, zone, team_role, manager_technician_id) overriding system value values
  (920001, 910001, 'Manager Tech', '0500000001', 'dammam', 'manager', null),
  (920002, 910002, 'Member Tech', '0500000002', 'dammam', 'member', 920001),
  (920003, 910003, 'Other Manager', '0500000003', 'riyadh', 'manager', null),
  (920008, 910008, 'Admin Tech', '0500000008', 'ahsa', 'manager', null);
insert into public.service_orders (id, customer_name, phone, address, ac_type, status, technician_id, request_number, city) overriding system value values
  (930001, 'Customer A', '0511111111', 'addr', 'split', 'in_transit', 920002, 'SO-1', 'Dammam'),
  (930002, 'Customer B', '0522222222', 'addr', 'split', 'completed', 920003, 'SO-2', 'Riyadh'),
  (930003, 'Customer C', '0533333333', 'addr', 'split', 'pending', 920002, 'SO-3', 'Dammam'),
  (930004, 'Customer D', '0544444444', 'addr', 'split', 'completed', null, 'SO-4', 'Dammam'),
  (930005, 'Customer E', '0555555555', 'addr', 'split', 'completed', 920008, 'SO-5', 'Ahsa');

-- 1. Catalog ------------------------------------------------------------------
select pg_temp.expect_error($$select public.save_additional_work_catalog(1, '[]', 910001, 'technician')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.save_additional_work_catalog(1, '[]', 910007, 'accountant')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.save_additional_work_catalog(2, '[]', 910004, 'accountant')$$, 'ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT');
select pg_temp.expect_error($$select public.save_additional_work_catalog(1, '[]', 910004, 'accountant')$$, 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID');
select pg_temp.expect_error($$select public.save_additional_work_catalog(1, '[{"code":"Bad","labelAr":"a","labelEn":"a","unitAr":"u","unitEn":"u","referenceUnitPrice":1,"quantityKind":"integer","maxQuantity":1,"requiresPhoto":false,"status":"active","sortOrder":1}]', 910004, 'accountant')$$,
  'ADDITIONAL_WORK_CATALOG_ITEM_INVALID');
select pg_temp.expect_error($$select public.save_additional_work_catalog(1, '[{"code":"x_item","labelAr":"a","labelEn":"a","unitAr":"u","unitEn":"u","referenceUnitPrice":1.005,"quantityKind":"integer","maxQuantity":1,"requiresPhoto":false,"status":"active","sortOrder":1}]', 910004, 'accountant')$$,
  'ADDITIONAL_WORK_CATALOG_ITEM_INVALID');

do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.save_additional_work_catalog(1, '[
    {"code":"drain_pipes","labelAr":"أنابيب تصريف","labelEn":"Drain pipes","unitAr":"متر","unitEn":"meter","referenceUnitPrice":30,"quantityKind":"decimal","maxQuantity":50,"requiresPhoto":false,"status":"active","sortOrder":1},
    {"code":"rubber_bases","labelAr":"قواعد مطاطية","labelEn":"Rubber bases","unitAr":"مجموعة","unitEn":"set","referenceUnitPrice":45,"quantityKind":"integer","maxQuantity":10,"requiresPhoto":false,"status":"active","sortOrder":2},
    {"code":"scaffolding","labelAr":"سقالة","labelEn":"Scaffolding","unitAr":"مرة","unitEn":"time","referenceUnitPrice":100,"quantityKind":"integer","maxQuantity":2,"requiresPhoto":true,"status":"active","sortOrder":3},
    {"code":"old_item","labelAr":"بند قديم","labelEn":"Old item","unitAr":"قطعة","unitEn":"piece","referenceUnitPrice":10,"quantityKind":"integer","maxQuantity":5,"requiresPhoto":false,"status":"inactive","sortOrder":9}
  ]', 910004, 'accountant')$q$);
  perform pg_temp.eq((result->>'catalogVersion')::int, 2, 'catalog version after create');
  perform pg_temp.eq((result->>'changedItems')::int, 4, 'created items');
  perform pg_temp.eq((result->>'vatRate')::numeric, 0.15, 'vat rate');
  perform pg_temp.eq((select count(*)::int from public.additional_work_catalog_events where action = 'created'), 4, 'created events');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_catalog(false)->'items'), 3, 'active catalog items');
end $$;

select pg_temp.expect_error($$select public.save_additional_work_catalog(2, '[{"code":"drain_pipes","labelAr":"a","labelEn":"a","unitAr":"u","unitEn":"u","referenceUnitPrice":1,"quantityKind":"decimal","maxQuantity":1,"requiresPhoto":false,"status":"active","sortOrder":1}]', 910004, 'accountant')$$,
  'ADDITIONAL_WORK_CATALOG_CODE_EXISTS');

-- Saving an unchanged item does not bump the version.
do $$
declare result jsonb;
begin
  result := pg_temp.run(format($q$select public.save_additional_work_catalog(2, '[{"id":%s,"code":"rubber_bases","labelAr":"قواعد مطاطية","labelEn":"Rubber bases","unitAr":"مجموعة","unitEn":"set","referenceUnitPrice":45,"quantityKind":"integer","maxQuantity":10,"requiresPhoto":false,"status":"active","sortOrder":2}]', 910005, 'admin')$q$, pg_temp.item('rubber_bases')));
  perform pg_temp.eq((result->>'catalogVersion')::int, 2, 'unchanged save keeps version');
  perform pg_temp.eq((result->>'changedItems')::int, 0, 'unchanged save changes nothing');
end $$;

-- 2. Submit -------------------------------------------------------------------
-- Manager 910001 submits for member 920002's order:
--   drain 2.5 m at catalog 30 = 75.00; rubber bases 2 x 50 (override) = 100.00;
--   custom curtain 1 x 20 = 20.00 => 195.00 + VAT 29.25 = 224.25.
create function pg_temp.lines_one() returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 2.5),
    jsonb_build_object('catalogItemId', pg_temp.item('rubber_bases'), 'quantity', 2, 'proposedUnitPrice', 50, 'overrideReason', 'اتفاق مع العميل'),
    jsonb_build_object('labelAr', 'فك وتركيب ستارة', 'unitAr', 'مرة', 'quantity', 1, 'proposedUnitPrice', 20)
  )
$$;

select pg_temp.expect_error($$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, '', '00000000-0000-0000-0000-000000000001', 'not-hex', 910001)$$,
  'ADDITIONAL_WORK_IDEMPOTENCY_INVALID');
select pg_temp.expect_error($$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, '', gen_random_uuid(), repeat('a', 64), 910004)$$,
  'ADDITIONAL_WORK_ACTOR_INVALID');

do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, 'عمل إضافي', '00000000-0000-0000-0000-000000000001', repeat('a', 64), 910001, 'req-1')$q$);
  insert into pg_temp.ctx values ('r1', (result->>'id')::bigint);
  perform pg_temp.eq(result->>'status', 'submitted', 'r1 status');
  perform pg_temp.eq((result->>'proposedSubtotal')::numeric, 195.00, 'r1 subtotal');
  perform pg_temp.eq((result->>'proposedVatAmount')::numeric, 29.25, 'r1 vat');
  perform pg_temp.eq((result->>'proposedTotal')::numeric, 224.25, 'r1 total');
  perform pg_temp.eq((result->>'technicianId')::bigint, 920002::bigint, 'r1 technician is the order assignee');
  perform pg_temp.eq((result->>'replayed')::boolean, false, 'r1 not replayed');
  perform pg_temp.eq(result->>'requestNumber' ~ '^AW-[0-9]{4}-000001$', true, 'r1 request number');
  perform pg_temp.eq(
    (select string_agg(price_source, ',' order by line_no) from public.additional_work_request_lines where request_id = pg_temp.id('r1')),
    'catalog,override,custom', 'r1 price sources');

  -- Exact retry replays the same request.
  result := pg_temp.run($q$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, 'عمل إضافي', '00000000-0000-0000-0000-000000000001', repeat('a', 64), 910001)$q$);
  perform pg_temp.eq((result->>'id')::bigint, pg_temp.id('r1'), 'replay id');
  perform pg_temp.eq((result->>'replayed')::boolean, true, 'replay flag');
  perform pg_temp.eq((select count(*)::int from public.additional_work_requests), 1, 'replay creates nothing');
end $$;

select pg_temp.expect_error($$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, '', '00000000-0000-0000-0000-000000000001', repeat('b', 64), 910001)$$,
  'ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED');
select pg_temp.expect_error($$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, '', gen_random_uuid(), repeat('a', 64), 910003)$$,
  'ADDITIONAL_WORK_ORDER_NOT_FOUND');
select pg_temp.expect_error($$select public.submit_additional_work_request(930001, pg_temp.lines_one(), 224.25, '', gen_random_uuid(), repeat('a', 64), 910002)$$,
  'ADDITIONAL_WORK_OPEN_REQUEST_EXISTS');
select pg_temp.expect_error($$select public.submit_additional_work_request(930003, pg_temp.lines_one(), 0, '', gen_random_uuid(), repeat('a', 64), 910002)$$,
  'ADDITIONAL_WORK_ORDER_NOT_ELIGIBLE');
select pg_temp.expect_error($$select public.submit_additional_work_request(930004, pg_temp.lines_one(), 0, '', gen_random_uuid(), repeat('a', 64), 910001)$$,
  'ADDITIONAL_WORK_ORDER_NOT_FOUND');
select pg_temp.expect_error($$select public.submit_additional_work_request(939999, pg_temp.lines_one(), 0, '', gen_random_uuid(), repeat('a', 64), 910001)$$,
  'ADDITIONAL_WORK_ORDER_NOT_FOUND');

-- Line validation (order 930002 belongs to manager 910003).
create function pg_temp.try_lines(p_lines jsonb, p_collected numeric default 0) returns jsonb language sql as $$
  select public.submit_additional_work_request(930002, p_lines, p_collected, '', gen_random_uuid(), repeat('c', 64), 910003)
$$;
select pg_temp.expect_error($$select pg_temp.try_lines('[]')$$, 'ADDITIONAL_WORK_LINES_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines('{"a":1}')$$, 'ADDITIONAL_WORK_LINES_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'price', 5)))$$, 'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('rubber_bases'), 'quantity', 1.5)))$$, 'ADDITIONAL_WORK_QUANTITY_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('rubber_bases'), 'quantity', 0)))$$, 'ADDITIONAL_WORK_QUANTITY_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('rubber_bases'), 'quantity', 11)))$$, 'ADDITIONAL_WORK_QUANTITY_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', '2')))$$, 'ADDITIONAL_WORK_QUANTITY_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1.234)))$$, 'ADDITIONAL_WORK_QUANTITY_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'proposedUnitPrice', 12.345, 'overrideReason', 'x')))$$, 'ADDITIONAL_WORK_PRICE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'proposedUnitPrice', -1, 'overrideReason', 'x')))$$, 'ADDITIONAL_WORK_PRICE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'proposedUnitPrice', 25)))$$, 'ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1), jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 2)))$$, 'ADDITIONAL_WORK_CATALOG_ITEM_DUPLICATE');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('old_item'), 'quantity', 1)))$$, 'ADDITIONAL_WORK_CATALOG_ITEM_UNAVAILABLE');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', 999999999, 'quantity', 1)))$$, 'ADDITIONAL_WORK_CATALOG_ITEM_UNAVAILABLE');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'labelAr', 'x')))$$, 'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', 1.5, 'quantity', 1)))$$, 'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('unitAr', 'مرة', 'quantity', 1, 'proposedUnitPrice', 5)))$$, 'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('labelAr', '  ', 'unitAr', 'مرة', 'quantity', 1, 'proposedUnitPrice', 5)))$$, 'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('labelAr', 'x', 'unitAr', 'مرة', 'quantity', 1)))$$, 'ADDITIONAL_WORK_PRICE_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('labelAr', 'x', 'unitAr', 'مرة', 'quantity', 10000, 'proposedUnitPrice', 1000)))$$, 'ADDITIONAL_WORK_AMOUNT_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1)), -1)$$, 'ADDITIONAL_WORK_AMOUNT_INVALID');
select pg_temp.expect_error($$select pg_temp.try_lines(jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1)), 1.005)$$, 'ADDITIONAL_WORK_AMOUNT_INVALID');
select pg_temp.expect_error($$select public.submit_additional_work_request(930002, jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1)), 0, repeat('n', 1001), gen_random_uuid(), repeat('c', 64), 910003)$$,
  'ADDITIONAL_WORK_NOTE_TOO_LONG');

-- 3. Decision guards ------------------------------------------------------------
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'approve', '', null, 910006, 'operations_manager')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'approve', '', null, 910007, 'accountant')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'approve', '', null, 910004, 'admin')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'delete', '', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_ACTION_INVALID');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 7, 'approve', '', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_VERSION_CONFLICT');
select pg_temp.expect_error($$select public.decide_additional_work_request(999999, 1, 'approve', '', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_REQUEST_NOT_FOUND');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'return', '   ', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_REASON_REQUIRED');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'reject', 'x', '[{"lineId":1,"approvedUnitPrice":1}]', 910004, 'accountant')$$, 'ADDITIONAL_WORK_LINE_PRICES_NOT_ALLOWED');

-- Separation of duties: admin 910008 is also a technician manager.
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.submit_additional_work_request(930005,
    jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1)), 34.50, '', gen_random_uuid(), repeat('d', 64), 910008)$q$);
  insert into pg_temp.ctx values ('r_self', (result->>'id')::bigint);
end $$;
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r_self'), 1, 'approve', '', null, 910008, 'admin')$$, 'ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN');

-- 4. Return -> catalog reprice -> resubmit ---------------------------------------
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.decide_additional_work_request(pg_temp.id('r1'), 1, 'return', 'الكمية غير واضحة', null, 910004, 'accountant', 'req-2')$q$);
  perform pg_temp.eq(result->>'status', 'returned_for_correction', 'r1 returned');
  perform pg_temp.eq((result->>'version')::int, 2, 'r1 version after return');

  -- Accountant reprices drain pipes 30 -> 35.
  result := pg_temp.run(format($q$select public.save_additional_work_catalog(2, '[{"id":%s,"code":"drain_pipes","labelAr":"أنابيب تصريف","labelEn":"Drain pipes","unitAr":"متر","unitEn":"meter","referenceUnitPrice":35,"quantityKind":"decimal","maxQuantity":50,"requiresPhoto":false,"status":"active","sortOrder":1,"reason":"ارتفاع سعر المواد"}]', 910004, 'accountant')$q$, pg_temp.item('drain_pipes')));
  perform pg_temp.eq((result->>'catalogVersion')::int, 3, 'catalog version after reprice');
  perform pg_temp.eq((select (after_state->>'reference_unit_price')::numeric from public.additional_work_catalog_events where action = 'updated'), 35.00, 'reprice event');
  perform pg_temp.eq((select reference_unit_price from public.additional_work_request_lines where request_id = pg_temp.id('r1') and line_no = 1), 30.00, 'historical line keeps old reference price');
end $$;

select pg_temp.expect_error($$select public.resubmit_additional_work_request(pg_temp.id('r1'), 2, '[]', 0, '', 910003)$$, 'ADDITIONAL_WORK_REQUEST_NOT_FOUND');
select pg_temp.expect_error($$select public.resubmit_additional_work_request(pg_temp.id('r1'), 1, '[]', 0, '', 910002)$$, 'ADDITIONAL_WORK_VERSION_CONFLICT');
select pg_temp.expect_error($$select public.resubmit_additional_work_request(pg_temp.id('r1'), 2, jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1, 'proposedUnitPrice', 1, 'overrideReason', '')), 0, '', 910002)$$,
  'ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED');

-- Member 910002 corrects: drain 2 m at the new reference 35 = 70.00 + custom
-- 1 x 20 = 20.00 => 90.00 + VAT 13.50 = 103.50.
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.resubmit_additional_work_request(pg_temp.id('r1'), 2, jsonb_build_array(
    jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 2),
    jsonb_build_object('labelAr', 'فك وتركيب ستارة', 'unitAr', 'مرة', 'quantity', 1, 'proposedUnitPrice', 20)
  ), 103.50, 'تم التصحيح', 910002)$q$);
  perform pg_temp.eq(result->>'status', 'submitted', 'r1 resubmitted');
  perform pg_temp.eq((result->>'version')::int, 3, 'r1 version after resubmit');
  perform pg_temp.eq((result->>'proposedTotal')::numeric, 103.50, 'r1 resubmitted total');
  perform pg_temp.eq(result->>'decidedAt', null, 'r1 decision cleared');
  perform pg_temp.eq((select count(*)::int from public.additional_work_request_lines where request_id = pg_temp.id('r1')), 2, 'r1 line count after resubmit');
end $$;

select pg_temp.expect_error($$select public.resubmit_additional_work_request(pg_temp.id('r1'), 3, '[]', 0, '', 910002)$$, 'ADDITIONAL_WORK_INVALID_STATE');

-- 5. Approve with an accountant price change -------------------------------------
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 3, 'approve', '',
  jsonb_build_array(jsonb_build_object('lineId', (select id from public.additional_work_request_lines where request_id = pg_temp.id('r1') and line_no = 2), 'approvedUnitPrice', 15)), 910004, 'accountant')$$,
  'ADDITIONAL_WORK_ADJUSTMENT_REASON_REQUIRED');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 3, 'approve', '',
  jsonb_build_array(jsonb_build_object('lineId', (select id from public.additional_work_request_lines where request_id = pg_temp.id('r_self')), 'approvedUnitPrice', 15, 'reason', 'x')), 910004, 'accountant')$$,
  'ADDITIONAL_WORK_LINE_INVALID');
select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 3, 'approve', '',
  jsonb_build_array(jsonb_build_object('lineId', (select id from public.additional_work_request_lines where request_id = pg_temp.id('r1') and line_no = 2), 'approvedUnitPrice', 15.555, 'reason', 'x')), 910004, 'accountant')$$,
  'ADDITIONAL_WORK_PRICE_INVALID');

-- Custom line 20 -> 15: 70.00 + 15.00 = 85.00 + VAT 12.75 = 97.75.
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.decide_additional_work_request(pg_temp.id('r1'), 3, 'approve', 'معتمد',
    jsonb_build_array(jsonb_build_object('lineId', (select id from public.additional_work_request_lines where request_id = pg_temp.id('r1') and line_no = 2), 'approvedUnitPrice', 15, 'reason', 'السعر المعتاد 15')),
    910004, 'accountant', 'req-3')$q$);
  perform pg_temp.eq(result->>'status', 'approved', 'r1 approved');
  perform pg_temp.eq((result->>'approvedSubtotal')::numeric, 85.00, 'r1 approved subtotal');
  perform pg_temp.eq((result->>'approvedVatAmount')::numeric, 12.75, 'r1 approved vat');
  perform pg_temp.eq((result->>'approvedTotal')::numeric, 97.75, 'r1 approved total');
  perform pg_temp.eq(
    (select jsonb_array_length(metadata->'adjustedLines') from public.additional_work_request_events where request_id = pg_temp.id('r1') and action = 'approved'),
    1, 'one adjusted line recorded');
  perform pg_temp.eq(
    (select (metadata->>'collectedDifference')::numeric from public.additional_work_request_events where request_id = pg_temp.id('r1') and action = 'approved'),
    5.75, 'collected minus approved');
end $$;

select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r1'), 4, 'reject', 'x', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_INVALID_STATE');
select pg_temp.expect_error($$select public.attach_additional_work_request_file(pg_temp.id('r1'), 'aw/r1/a.jpg', 'a.jpg', 'image/jpeg', 100, repeat('e', 64), 'after', 910002)$$, 'ADDITIONAL_WORK_INVALID_STATE');

-- 6. Void ------------------------------------------------------------------------
select pg_temp.expect_error($$select public.void_additional_work_request(pg_temp.id('r1'), 4, 'x', 910004)$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.void_additional_work_request(pg_temp.id('r1'), 4, '  ', 910005)$$, 'ADDITIONAL_WORK_REASON_REQUIRED');
select pg_temp.expect_error($$select public.void_additional_work_request(pg_temp.id('r1'), 3, 'x', 910005)$$, 'ADDITIONAL_WORK_VERSION_CONFLICT');
select pg_temp.expect_error($$select public.void_additional_work_request(pg_temp.id('r_self'), 1, 'x', 910005)$$, 'ADDITIONAL_WORK_INVALID_STATE');
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.void_additional_work_request(pg_temp.id('r1'), 4, 'طلب مكرر', 910005)$q$);
  perform pg_temp.eq(result->>'status', 'voided', 'r1 voided');
  perform pg_temp.eq(
    (select string_agg(action, ',' order by created_at, id) from public.additional_work_request_events where request_id = pg_temp.id('r1')),
    'submitted,returned,resubmitted,approved,voided', 'r1 event history');
end $$;

-- 7. Photo-required item and file attach ------------------------------------------
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.submit_additional_work_request(930002,
    jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('scaffolding'), 'quantity', 1)), 115, '', gen_random_uuid(), repeat('f', 64), 910003)$q$);
  insert into pg_temp.ctx values ('r2', (result->>'id')::bigint);
end $$;

select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r2'), 1, 'approve', '', null, 910004, 'accountant')$$, 'ADDITIONAL_WORK_PHOTO_REQUIRED');
select pg_temp.expect_error($$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.jpg', 'a.jpg', 'image/jpeg', 100, repeat('e', 64), 'after', 910001)$$, 'ADDITIONAL_WORK_REQUEST_NOT_FOUND');
select pg_temp.expect_error($$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.gif', 'a.gif', 'image/gif', 100, repeat('e', 64), 'after', 910003)$$, 'ADDITIONAL_WORK_FILE_INVALID');
select pg_temp.expect_error($$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.jpg', 'a.jpg', 'image/jpeg', 6000000, repeat('e', 64), 'after', 910003)$$, 'ADDITIONAL_WORK_FILE_INVALID');

do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.jpg', 'a.jpg', 'image/jpeg', 100, repeat('e', 64), 'after', 910003)$q$);
  perform pg_temp.eq((result->>'replayed')::boolean, false, 'file attached');
  result := pg_temp.run($q$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.jpg', 'a.jpg', 'image/jpeg', 100, repeat('e', 64), 'after', 910003)$q$);
  perform pg_temp.eq((result->>'replayed')::boolean, true, 'file attach replay');
  perform pg_temp.eq(pg_temp.version(pg_temp.id('r2')), 2, 'new file bumps version once; replay does not');
end $$;
select pg_temp.expect_error($$select public.attach_additional_work_request_file(pg_temp.id('r2'), 'aw/r2/a.jpg', 'a.jpg', 'image/jpeg', 100, repeat('9', 64), 'after', 910003)$$, 'ADDITIONAL_WORK_FILE_EXISTS');

do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.decide_additional_work_request(pg_temp.id('r2'), 2, 'approve', '', null, 910005, 'admin')$q$);
  perform pg_temp.eq((result->>'approvedTotal')::numeric, 115.00, 'r2 approved at proposed price');
end $$;

select pg_temp.expect_error($$select public.decide_additional_work_request(pg_temp.id('r2'), 1, 'approve', '', null, 910005, 'admin')$$, 'ADDITIONAL_WORK_VERSION_CONFLICT');

-- 8. Reject is final; a new request can follow on the same order -------------------
do $$
declare result jsonb;
begin
  result := pg_temp.run($q$select public.decide_additional_work_request(pg_temp.id('r_self'), 1, 'reject', 'غير مثبت', null, 910004, 'accountant')$q$);
  perform pg_temp.eq(result->>'status', 'rejected', 'r_self rejected');
  result := pg_temp.run($q$select public.submit_additional_work_request(930005,
    jsonb_build_array(jsonb_build_object('catalogItemId', pg_temp.item('drain_pipes'), 'quantity', 1)), 40.25, '', gen_random_uuid(), repeat('0', 64), 910008)$q$);
  insert into pg_temp.ctx values ('r3', (result->>'id')::bigint);
  perform pg_temp.eq((result->>'proposedTotal')::numeric, 40.25, 'r3 uses current reference price 35 + VAT');
end $$;

-- 9. Scoped reads -------------------------------------------------------------------
select pg_temp.expect_error($$select public.read_additional_work_requests(910009, 'customer')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.read_additional_work_requests(910001, 'accountant')$$, 'ADDITIONAL_WORK_ACTOR_INVALID');
select pg_temp.expect_error($$select public.read_additional_work_requests(910004, 'accountant', null, null, null, null, null, null, 0)$$, 'ADDITIONAL_WORK_QUERY_INVALID');
select pg_temp.expect_error($$select public.read_additional_work_requests(910004, 'accountant', 'draft')$$, 'ADDITIONAL_WORK_QUERY_INVALID');
select pg_temp.expect_error($$select public.read_additional_work_requests(910004, 'accountant', null, null, null, null, now(), null)$$, 'ADDITIONAL_WORK_QUERY_INVALID');
select pg_temp.expect_error($$select public.read_additional_work_request(pg_temp.id('r1'), 910003, 'technician')$$, 'ADDITIONAL_WORK_REQUEST_NOT_FOUND');

do $$
declare
  page jsonb;
  second_page jsonb;
  detail jsonb;
begin
  -- Manager 910001 sees the team request only; member 910002 sees it too; 910003 sees r2.
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910001, 'technician')->'items'), 1, 'manager scope');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910002, 'technician')->'items'), 1, 'member scope');
  perform pg_temp.eq((public.read_additional_work_requests(910003, 'technician')->'items'->0->>'id')::bigint, pg_temp.id('r2'), 'other manager scope');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910006, 'operations_manager')->'items'), 4, 'operations reads all');

  -- Accountant pagination over all 4 requests, 3 then 1.
  page := public.read_additional_work_requests(910004, 'accountant', null, null, null, null, null, null, 3);
  perform pg_temp.eq(jsonb_array_length(page->'items'), 3, 'first page size');
  perform pg_temp.eq(page->'nextCursor' is not null and page->'nextCursor' <> 'null'::jsonb, true, 'first page has cursor');
  second_page := public.read_additional_work_requests(910004, 'accountant', null, null, null, null,
    (page->'nextCursor'->>'submittedAt')::timestamptz, (page->'nextCursor'->>'id')::bigint, 3);
  perform pg_temp.eq(jsonb_array_length(second_page->'items'), 1, 'second page size');
  perform pg_temp.eq(second_page->'nextCursor', 'null'::jsonb, 'last page has no cursor');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004, 'accountant', 'submitted')->'items'), 1, 'status filter');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004, 'accountant', null, 920003)->'items'), 1, 'technician filter');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004, 'accountant', null, null,
    (now() at time zone 'Asia/Riyadh')::date, (now() at time zone 'Asia/Riyadh')::date)->'items'), 4, 'today filter');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004, 'accountant', null, null,
    (now() at time zone 'Asia/Riyadh')::date + 1, null)->'items'), 0, 'future filter');

  detail := public.read_additional_work_request(pg_temp.id('r1'), 910004, 'accountant');
  perform pg_temp.eq(detail->>'status', 'voided', 'detail status');
  perform pg_temp.eq((detail->>'canDecide')::boolean, false, 'voided cannot be decided');
  perform pg_temp.eq(jsonb_array_length(detail->'lines'), 2, 'detail lines');
  perform pg_temp.eq(detail->'lines'->1->>'priceSource', 'custom', 'detail custom line');
  perform pg_temp.eq((detail->'lines'->1->>'approvedUnitPrice')::numeric, 15.00, 'detail approved price');
  perform pg_temp.eq(jsonb_array_length(detail->'events'), 5, 'detail events');
  perform pg_temp.eq(detail->'order'->>'reference', 'SO-1', 'detail order reference');

  detail := public.read_additional_work_request(pg_temp.id('r3'), 910004, 'accountant');
  perform pg_temp.eq((detail->>'canDecide')::boolean, true, 'accountant can decide r3');
  detail := public.read_additional_work_request(pg_temp.id('r3'), 910008, 'admin');
  perform pg_temp.eq((detail->>'canDecide')::boolean, false, 'submitter cannot decide r3');
end $$;

-- 10. Privileges ----------------------------------------------------------------------
do $$
declare fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like '%additional_work%')
      and p.prorettype <> 'trigger'::regtype
  loop
    if has_function_privilege('anon', fn.sig, 'execute') or has_function_privilege('authenticated', fn.sig, 'execute') then
      raise exception 'browser role can execute %', fn.sig;
    end if;
    if not has_function_privilege('service_role', fn.sig, 'execute') then
      raise exception 'service_role cannot execute %', fn.sig;
    end if;
    if (select prosecdef from pg_proc where oid = fn.sig::oid) then
      raise exception '% is security definer', fn.sig;
    end if;
  end loop;
end $$;

-- Every command must also work as service_role (the Worker's role).
grant select on pg_temp.ctx to service_role;
-- Hosted Supabase gives service_role SELECT on the identity tables (existing
-- service-role RPCs already read them). Some local stacks lack that default,
-- so mirror it here inside the rolled-back transaction.
grant select on public.users, public.user_workspace_roles, public.technicians to service_role;
set local role service_role;
do $$
declare result jsonb;
begin
  result := public.decide_additional_work_request(pg_temp.id('r3'), 1, 'approve', '', null, 910004, 'accountant');
  perform pg_temp.eq(result->>'status', 'approved', 'approve as service_role');
end $$;
reset role;

-- 11. Independent regressions from the critical review ---------------------------
do $$
declare result jsonb; rid bigint; before_version integer; cv integer; item_json jsonb; snapshot jsonb;
begin
  insert into public.service_orders(id,customer_name,phone,address,ac_type,status,technician_id,request_number,city) overriding system value values
    (930006,'Review fixture','0500000999','addr','split','in_transit',920002,'REVIEW-6','Dammam'),
    (930007,'Audit failure fixture','0500000998','addr','split','in_transit',920002,'REVIEW-7','Dammam');

  result := public.submit_additional_work_request(930006,
    '[{"labelAr":"عمل أصلي","unitAr":"مرة","quantity":1,"proposedUnitPrice":0}]',0,'',gen_random_uuid(),repeat('e',64),910002);
  rid := (result->>'id')::bigint;
  -- A second helper invocation in the same transaction is not creation authority.
  perform pg_temp.expect_error(format($q$insert into public.additional_work_request_lines
    (request_id,line_no,price_source,label_ar,unit_ar,quantity,proposed_unit_price)
    values(%s,2,'custom','حقن غير مسموح','مرة',1,0)$q$,rid),
    'lines can only be added while creating or correcting a request');
  perform pg_temp.eq((select count(*)::integer from public.additional_work_request_lines where request_id=rid),1,'unmarked line insert rejected');
  perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,1,null,'',null,910004,'accountant')$q$,rid),'ADDITIONAL_WORK_ACTION_INVALID');
  perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,1,'approve','',
    jsonb_build_array(jsonb_build_object('lineId',(select id+0.1 from public.additional_work_request_lines where request_id=%s),'approvedUnitPrice',0)),910004,'accountant')$q$,rid,rid),'ADDITIONAL_WORK_LINE_INVALID');
  perform public.decide_additional_work_request(rid,1,'reject','new fixture',null,910004,'accountant');

  result := public.submit_additional_work_request(930006,
    jsonb_build_array(jsonb_build_object('catalogItemId',pg_temp.item('scaffolding'),'quantity',1)),0,'',gen_random_uuid(),repeat('d',64),910002);
  rid := (result->>'id')::bigint;
  result := public.attach_additional_work_request_file(rid,'review/1.jpg','1.jpg','image/jpeg',100,repeat('e',64),'after',910002);
  perform pg_temp.eq((result->>'version')::integer,2,'new photo returns advanced version');
  perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,1,'approve','',null,910004,'accountant')$q$,rid), 'ADDITIONAL_WORK_VERSION_CONFLICT');
  perform public.decide_additional_work_request(rid,2,'approve','',null,910004,'accountant');
  result := public.attach_additional_work_request_file(rid,'review/1.jpg','1.jpg','image/jpeg',100,repeat('e',64),'after',910002);
  perform pg_temp.eq((result->>'replayed')::boolean,true,'final request permits exact file replay');
  perform pg_temp.eq((result->>'version')::integer,3,'file replay reports current version');
  perform pg_temp.eq((select count(*)::integer from public.additional_work_request_events where request_id=rid and action='file_added'),1,'replay duplicates no event');

  result := public.submit_additional_work_request(930006,
    jsonb_build_array(jsonb_build_object('catalogItemId',pg_temp.item('scaffolding'),'quantity',1)),0,'',gen_random_uuid(),repeat('c',64),910002);
  rid := (result->>'id')::bigint;
  select catalog_version into cv from public.additional_work_catalog_state where id;
  select jsonb_build_object('id',id,'code',code,'labelAr',label_ar,'labelEn',label_en,'unitAr',unit_ar,'unitEn',unit_en,
    'referenceUnitPrice',reference_unit_price,'quantityKind',quantity_kind,'maxQuantity',max_quantity,'requiresPhoto',false,'status',status,'sortOrder',sort_order)
    into item_json from public.additional_work_catalog_items where code='scaffolding';
  perform pg_temp.expect_error(format($q$select public.save_additional_work_catalog(%s, jsonb_build_array(%L::jsonb || jsonb_build_object('id',(%L::jsonb->>'id')::numeric+0.1)),910004,'accountant')$q$,cv,item_json::text,item_json::text),'ADDITIONAL_WORK_CATALOG_ITEM_INVALID');
  perform public.save_additional_work_catalog(cv,jsonb_build_array(item_json),910004,'accountant');
  perform pg_temp.eq((public.read_additional_work_request(rid,910004,'accountant')->'lines'->0->>'requiresPhoto')::boolean,true,'submitted photo policy immutable');
  perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,1,'approve','',null,910004,'accountant')$q$,rid),'ADDITIONAL_WORK_PHOTO_REQUIRED');
  perform public.attach_additional_work_request_file(rid,'review/2.jpg','2.jpg','image/jpeg',100,repeat('f',64),'after',910002);
  perform public.decide_additional_work_request(rid,2,'approve','',null,910004,'accountant');

  insert into public.user_workspace_roles(user_id,role) values(910001,'admin') on conflict do nothing;
  result := public.submit_additional_work_request(930006,
    '[{"labelAr":"محتوى أصلي","unitAr":"مرة","quantity":1,"proposedUnitPrice":10}]',0,'',gen_random_uuid(),repeat('b',64),910002);
  rid := (result->>'id')::bigint;
  perform public.decide_additional_work_request(rid,1,'return','correct',null,910001,'admin');
  perform public.resubmit_additional_work_request(rid,2,
    '[{"labelAr":"محتوى يكتبه المدير","unitAr":"مرة","quantity":1,"proposedUnitPrice":1000}]',0,'',910001);
  perform pg_temp.eq((public.read_additional_work_request(rid,910001,'admin')->>'canDecide')::boolean,false,'revision author cannot decide');
  perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,3,'approve','',null,910001,'admin')$q$,rid),'ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN');
  select metadata into snapshot from public.additional_work_request_events where request_id=rid and action='resubmitted';
  perform pg_temp.eq(snapshot->'beforeSnapshot'->'lines'->0->>'label_ar','محتوى أصلي','original work kept in immutable history');
  perform pg_temp.eq(snapshot->'afterSnapshot'->'lines'->0->>'label_ar','محتوى يكتبه المدير','corrected work kept in immutable history');
  perform pg_temp.eq((snapshot->'beforeSnapshot'->'lines'->0->>'proposed_unit_price')::numeric,10::numeric,'old proposal amount preserved');
  perform public.decide_additional_work_request(rid,3,'approve','',null,910004,'accountant');

  perform pg_temp.eq(public.format_additional_work_request_number(999999),'999999','sequence width six');
  perform pg_temp.eq(public.format_additional_work_request_number(1000000),'1000000','sequence is not truncated');
  perform pg_temp.eq(public.format_additional_work_request_number(1000001),'1000001','sequence remains unique');

  insert into public.user_workspace_roles(user_id,role) values(910002,'technician');
  perform pg_temp.expect_error($q$select public.update_managed_user_profile(910002,'Member Tech',null,'accountant','active',null)$q$,
    'accountant and technician roles are mutually exclusive');
  perform pg_temp.expect_error($q$select public.update_managed_user_profile(910002,'Member Tech',null,'accountant','active','["accountant"," technician "]')$q$,
    'accountant and technician roles are mutually exclusive');
  perform public.update_managed_user_profile(910002,'Member Tech',null,'technician','active',null);
  perform pg_temp.eq((select role from public.users where id=910002),'technician','failed role change rolls back');

  perform pg_temp.eq((select count(*)::integer from public.audit_logs where event_type='additional_work' and target_type='additional_work_request'),
    (select count(*)::integer from public.additional_work_request_events),'every request event has central audit');
  perform pg_temp.eq((select count(*)::integer from public.audit_logs where event_type='additional_work' and target_type='additional_work_catalog_item'),
    (select count(*)::integer from public.additional_work_catalog_events),'every catalog event has central audit');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004,'accountant',null,null,null,null,null,null,50,' rIyaDh ')->'items'),1,'city filter trims and folds case');
  perform pg_temp.eq(jsonb_array_length(public.read_additional_work_requests(910004,'accountant',null,null,null,null,null,null,50,'missing city')->'items'),0,'unknown city returns no rows');
end $$;

-- Valid per-unit inputs whose generated approved total cannot fit numeric(12,2)
-- fail as a stable amount error, never a backend 500 or partial line update.
do $$
declare result jsonb; rid bigint;
begin
 insert into public.service_orders(id,customer_name,phone,address,ac_type,status,technician_id,request_number,city) overriding system value values
 (930008,'Overflow fixture','0500000997','addr','split','in_transit',920002,'REVIEW-8','Dammam');
 result := public.submit_additional_work_request(930008,'[{"labelAr":"عمل","unitAr":"مرة","quantity":10000,"proposedUnitPrice":0}]',0,'',gen_random_uuid(),repeat('9',64),910002);
 rid := (result->>'id')::bigint;
 perform pg_temp.expect_error(format($q$select public.decide_additional_work_request(%s,1,'approve','',jsonb_build_array(
 jsonb_build_object('lineId',(select id from public.additional_work_request_lines where request_id=%s),'approvedUnitPrice',1000000,'reason','review')),
 910004,'accountant')$q$,rid,rid),'ADDITIONAL_WORK_AMOUNT_INVALID');
 perform pg_temp.eq((select version from public.additional_work_requests where id=rid),1,'overflow rolls request version back');
 perform pg_temp.eq((select approved_unit_price from public.additional_work_request_lines where request_id=rid),null::numeric,'overflow rolls approved price back');
end $$;

-- A failed central audit must roll back the request, lines and domain event.
create function pg_temp.fail_aw_audit() returns trigger language plpgsql as $$
begin if new.event_type='additional_work' then raise exception 'review audit failed'; end if; return new; end $$;
create trigger aw_review_audit_failure before insert on public.audit_logs for each row execute function pg_temp.fail_aw_audit();
select pg_temp.expect_error($$select public.submit_additional_work_request(930007,
  '[{"labelAr":"عمل","unitAr":"مرة","quantity":1,"proposedUnitPrice":10}]',0,'',gen_random_uuid(),repeat('a',64),910002)$$,'review audit failed');
drop trigger aw_review_audit_failure on public.audit_logs;
select pg_temp.eq((select count(*)::integer from public.additional_work_requests where service_order_id=930007),0,'audit failure leaves no request');

-- Scope matches closure authorization: a top-level manager reaches only direct
-- members with team_role 'member', never a sub-manager pointing at them.
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (910010, 'Sub Manager', 'aw10@example.test', 'x', 'technician', 'active');
insert into public.technicians (id, user_id, name, phone, zone, team_role, manager_technician_id) overriding system value values
  (920010, 910010, 'Sub Manager', '0500000010', 'dammam', 'manager', 920001);
select pg_temp.eq((select array_agg(id order by id) from public.additional_work_actor_technician_ids(910001) as scope(id)),
  array[920001, 920002]::bigint[], 'top-level manager scope excludes sub-managers');
select pg_temp.eq((select array_agg(id order by id) from public.additional_work_actor_technician_ids(910010) as scope(id)),
  array[920010]::bigint[], 'sub-manager scope is only their own record');

select 'additional works command checks passed' as result;

rollback;
