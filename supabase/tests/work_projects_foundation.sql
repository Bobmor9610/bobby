-- Behavioural checks for 20261231120000_work_projects_foundation.sql. Run only through
-- run_work_projects_checks.sh, which wraps everything in one rolled-back transaction.
-- Synthetic accounts only; nothing persists. Silent on success.
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (990101,'Synthetic Admin','wp-admin@example.test','x','admin','active'),
  (990102,'Synthetic Ops','wp-ops@example.test','x','operations_manager','active'),
  (990103,'Synthetic Tech','wp-tech@example.test','x','technician','active'),
  (990104,'Disabled Ops','wp-ops2@example.test','x','operations_manager','disabled'),
  (990105,'Extra Role Ops','wp-ops3@example.test','x','member','active');
insert into public.user_workspace_roles (user_id, role) values (990105,'operations_manager');

set local role service_role;
do $$
declare p bigint; p2 bigint; a bigint; a2 bigint; split bigint; win bigint; s bigint; line bigint; rec bigint;
begin
  assert public.work_actor_is_manager(990101), 'admin is manager';
  assert public.work_actor_is_manager(990102), 'ops is manager';
  assert public.work_actor_is_manager(990105), 'workspace role is manager';
  assert not public.work_actor_is_manager(990103), 'technician is not manager';
  assert not public.work_actor_is_manager(990104), 'disabled user is not manager';

  insert into public.work_projects (name, created_by) values ('Synthetic Project', 990102) returning id into p;
  insert into public.work_projects (name, created_by) values ('Other Project', 990102) returning id into p2;
  insert into public.work_areas (project_id, name) values (p, 'Area 1') returning id into a;
  insert into public.work_areas (project_id, name) values (p2, 'Area 2') returning id into a2;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p, 'split', 'سبليت', 4) returning id into split;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p, 'window', 'شباك', 7) returning id into win;
  insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
  values (p, a, 'school', '90001', 'Synthetic School', 'synthetic school', 'manual', 990102) returning id into s;
  insert into public.work_site_lines (site_id, equipment_type_id, planned_qty) values (s, split, 10) returning id into line;

  begin
    insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
    values (p, a2, 'school', '90002', 'x', 'x', 'manual', 990102); assert false, 'area of another project accepted';
  exception when foreign_key_violation then null; end;
  begin
    insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, latitude, source, created_by)
    values (p, a, 'school', '90002', 'x', 'x', 24.7, 'manual', 990102); assert false, 'latitude without longitude accepted';
  exception when check_violation then null; end;
  begin
    insert into public.work_site_contacts (site_id, role_label, phone_e164) values (s, 'guard', '0501234567');
    assert false, 'local phone format accepted';
  exception when check_violation then null; end;
  insert into public.work_site_contacts (site_id, role_label, phone_e164)
  select s, 'guard', phone from unnest(array['+966501234567', '+966138490836', '+4915112345678']) phone;
  declare bad text;
  begin
    foreach bad in array array['+96651234', '+966512345678901', '+9661234567', '+96613849083', '+9661384908361', '+0123456789', '+01234567890'] loop
      begin
        insert into public.work_site_contacts (site_id, role_label, phone_e164) values (s, 'guard', bad);
        assert false, 'malformed number accepted: ' || bad;
      exception when check_violation then null; end;
    end loop;
  end;

  -- installed 6 of 10
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s, split, current_date, 6, 990103, 'wp-check-1') returning id into rec;
  assert public.work_line_installed_qty(s, split) = 6, 'installed 6';

  update public.work_site_lines set planned_qty = 6 where id = line;
  begin update public.work_site_lines set planned_qty = 5 where id = line; assert false, 'planned below installed';
  exception when raise_exception then assert sqlerrm = 'WORK_QTY_BELOW_INSTALLED', sqlerrm; end;
  update public.work_site_lines set planned_qty = 10 where id = line;
  begin update public.work_site_lines set cancelled_qty = 5 where id = line; assert false, 'cancelled below installed';
  exception when raise_exception then assert sqlerrm = 'WORK_QTY_BELOW_INSTALLED', sqlerrm; end;

  begin
    insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
    values (p, s, split, current_date, 5, 990103, 'wp-check-2'); assert false, 'install beyond remaining';
  exception when raise_exception then assert sqlerrm = 'WORK_QTY_BELOW_INSTALLED', sqlerrm; end;
  begin
    insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
    values (p, s, win, current_date, 1, 990103, 'wp-check-3'); assert false, 'install without a line';
  exception when raise_exception then assert sqlerrm = 'WORK_QTY_BELOW_INSTALLED', sqlerrm; end;
  begin
    insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
    values (p2, s, split, current_date, 1, 990103, 'wp-check-4'); assert false, 'record under another project';
  exception when foreign_key_violation then null; end;

  -- a voided record no longer counts
  update public.work_install_records set voided_at = now(), voided_by = 990102, void_reason = 'wrong' where id = rec;
  assert public.work_line_installed_qty(s, split) = 0, 'void excluded';
  begin update public.work_install_records set qty = 1 where id = rec; assert false, 'record quantity editable';
  exception when insufficient_privilege then null; end;
  begin update public.work_site_lines set equipment_type_id = win where id = line; assert false, 'line movable';
  exception when insufficient_privilege then null; end;

  -- stays unvoided, for the owner-level guard checks below
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s, split, current_date, 1, 990103, 'wp-check-live');

  update public.work_sites set lifecycle = 'cancelled' where id = s;
  begin
    insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
    values (p, s, split, current_date, 1, 990103, 'wp-check-5'); assert false, 'install on cancelled site';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;

  insert into public.work_site_events (project_id, site_id, actor_user_id, action) values (p, s, 990102, 'site_cancelled');
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values ('wp-check-receipt', 990102, 'add_sites', 'hash', '{}'::jsonb);
  begin update public.work_site_events set reason = 'x'; assert false, 'events updatable';
  exception when insufficient_privilege then null; end;
  begin delete from public.work_sites where id = s; assert false, 'sites deletable';
  exception when insufficient_privilege then assert sqlerrm like '%permission denied%', sqlerrm; end;
end $$;
reset role;
-- As the owner, the trigger still refuses edits and deletes.
do $$
declare q text;
begin
  foreach q in array array[
    'update public.work_site_events set reason = ''x''', 'delete from public.work_site_events',
    'update public.work_command_receipts set command = ''x''', 'delete from public.work_command_receipts'
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm like '%immutable%', sqlerrm; end;
  end loop;
end $$;
-- As the owner (past the column grants): a record only ever changes by being voided, once.
do $$
declare q text; live bigint; voided bigint;
begin
  select id into live from public.work_install_records where client_request_id = 'wp-check-live';
  select id into voided from public.work_install_records where client_request_id = 'wp-check-1';
  foreach q in array array[
    format('update public.work_install_records set voided_at = null, voided_by = null, void_reason = null where id = %s', voided),
    format('update public.work_install_records set voided_at = now() + interval ''1 day'' where id = %s', voided),
    format('update public.work_install_records set void_reason = ''other'' where id = %s', voided),
    format('update public.work_install_records set qty = 2 where id = %s', live),
    format('update public.work_install_records set site_id = site_id + 1 where id = %s', live),
    format('update public.work_install_records set equipment_type_id = equipment_type_id + 1 where id = %s', live),
    format('update public.work_install_records set project_id = project_id + 1 where id = %s', live),
    format('update public.work_install_records set work_date = work_date - 1 where id = %s', live),
    format('update public.work_install_records set recorded_by_user_id = 990101 where id = %s', live),
    format('update public.work_install_records set client_request_id = ''wp-check-other'' where id = %s', live),
    format('update public.work_install_records set voided_at = now(), voided_by = 990102, void_reason = ''x'', qty = 2 where id = %s', live),
    format('update public.work_install_records set voided_at = now() where id = %s', live),
    format('update public.work_install_records set voided_at = now(), voided_by = 990102, void_reason = ''  '' where id = %s', live),
    format('update public.work_install_records set voided_at = now(), voided_by = 990102, void_reason = repeat(''x'', 501) where id = %s', live)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  update public.work_install_records set voided_at = now(), voided_by = 990102, void_reason = repeat('x', 500) where id = live;
end $$;
-- A line or record cannot mix projects, neither when written nor by moving its parent.
do $$
declare q text; s bigint; p2 bigint; foreign_type bigint;
begin
  select id into s from public.work_sites where site_code = '90001';
  select id into p2 from public.work_projects where name = 'Other Project';
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p2, 'split', 'سبليت', 4) returning id into foreign_type;
  foreach q in array array[
    format('insert into public.work_site_lines (site_id, equipment_type_id, planned_qty) values (%s, %s, 1)', s, foreign_type),
    format('update public.work_site_lines set equipment_type_id = %s where site_id = %s', foreign_type, s),
    format('update public.work_sites set project_id = %s where id = %s', p2, s),
    format('update public.work_equipment_types set project_id = project_id + 1 where id = %s', foreign_type)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
end $$;
-- The record's same-project rule is a composite foreign key; show it holds without the insert guard.
update public.work_sites set lifecycle = 'open' where site_code = '90001';
alter table public.work_install_records disable trigger work_install_records_guard;
do $$
begin
  begin
    insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
    select s.project_id, s.id, e.id, current_date, 1, 990103, 'wp-check-foreign'
    from public.work_sites s, public.work_equipment_types e
    where s.site_code = '90001' and e.project_id <> s.project_id;
    assert false, 'record with another project''s equipment type accepted';
  exception when foreign_key_violation then null; end;
end $$;
alter table public.work_install_records enable trigger work_install_records_guard;
-- RLS everywhere; no client access; no delete or truncate for any application role.
do $$
declare t regclass; f regprocedure; r text; n int := 0;
begin
  for t in
    select c.oid::regclass from pg_class c join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r' and c.relname like 'work\_%'
  loop
    n := n + 1;
    assert (select relrowsecurity from pg_class where oid = t), format('rls off: %s', t);
    foreach r in array array['anon', 'authenticated'] loop
      assert not has_table_privilege(r, t, 'select, insert, update, delete, truncate, references, trigger'),
        format('%s reaches %s', r, t);
    end loop;
    assert not has_table_privilege('service_role', t, 'delete, truncate'), format('service_role can delete %s', t);
  end loop;
  assert n = 14, format('expected 14 work tables, found %s', n);
  n := 0;
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname like 'work\_%'
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('authenticated runs %s', f);
  end loop;
  assert n >= 5, format('expected work functions, found %s', n);
end $$;

-- Write RPCs (20261231121000_work_projects_site_commands.sql).
set local role service_role;
do $$
declare
  res jsonb; again jsonb; sites jsonb; one jsonb; bad jsonb; p bigint; a bigint; other_area bigint; n int; q text;
begin
  res := public.create_work_project(990102, ' RPC Project ', null, date '2026-12-01', date '2026-12-31',
    array['North', 'South'], 'wp-create-0001');
  p := (res->'project'->>'id')::bigint;
  assert res->'project'->>'name' = 'RPC Project' and res->'project'->>'status' = 'active', res::text;
  assert jsonb_array_length(res->'project'->'equipmentTypes') = 2, res::text;
  assert (select jsonb_object_agg(e->>'code', e->'defaultDailyCapacity') from jsonb_array_elements(res->'project'->'equipmentTypes') e)
    = '{"split": 4, "window": 7}'::jsonb, res::text;
  assert (select array_agg(e->>'labelAr' order by e->>'code') from jsonb_array_elements(res->'project'->'equipmentTypes') e)
    = array['سبليت', 'شباك'], res::text;
  assert jsonb_array_length(res->'project'->'areas') = 2, res::text;
  a := (res->'project'->'areas'->0->>'id')::bigint;
  again := public.create_work_project(990102, ' RPC Project ', null, date '2026-12-01', date '2026-12-31',
    array['North', 'South'], 'wp-create-0001');
  assert again = res, 'create replay returns the stored result';
  assert (select count(*) from public.work_projects where name = 'RPC Project') = 1, 'create replay created again';

  foreach q in array array[
    $q$select public.create_work_project(990102, 'RPC Project', null, null, null, array['North'], 'wp-create-0001')$q$,
    -- same id and body by another manager
    $q$select public.create_work_project(990101, ' RPC Project ', null, date '2026-12-01', date '2026-12-31', array['North', 'South'], 'wp-create-0001')$q$
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', q || ': ' || sqlerrm; end;
  end loop;
  foreach q in array array[
    $q$select public.create_work_project(990103, 'x', null, null, null, array['North'], 'wp-create-0002')$q$,
    $q$select public.create_work_project(990104, 'x', null, null, null, array['North'], 'wp-create-0002')$q$,
    $q$select public.create_work_project(null, 'x', null, null, null, array['North'], 'wp-create-0002')$q$,
    format($q$select public.add_work_areas(990103, %s, array['East'], 'wp-areas-0000')$q$, p),
    format($q$select public.add_work_sites(990103, %s, '[]', 'manual', 'wp-sites-0000')$q$, p)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  foreach q in array array[
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North'], null)$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North'], 'short')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North'], 'has space 1')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North'], repeat('a', 101))$q$,
    $q$select public.create_work_project(990102, '  ', null, null, null, array['North'], 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, null, null, null, null, array['North'], 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, '{}', 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, null, 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North', ' North '], 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', null, null, null, array['North', null], 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', 999999999, null, null, array['North'], 'wp-create-0003')$q$,
    $q$select public.create_work_project(990102, 'x', null, date '2026-12-02', date '2026-12-01', array['North'], 'wp-create-0003')$q$,
    format($q$select public.add_work_areas(990102, %s, array['North'], 'wp-areas-0000')$q$, p),
    format($q$select public.add_work_areas(990102, %s, '{}', 'wp-areas-0000')$q$, p)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;

  res := public.add_work_areas(990102, p, array[' East '], 'wp-areas-0001');
  assert jsonb_array_length(res->'areas') = 3 and res->'areas'->2->>'name' = 'East', res::text;
  assert public.add_work_areas(990102, p, array[' East '], 'wp-areas-0001') = res, 'areas replay';
  begin perform public.add_work_areas(990102, 999999999, array['East'], 'wp-areas-0002'); assert false, 'areas on no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  one := jsonb_build_object('areaId', a, 'siteType', 'school', 'siteCode', null, 'name', ' مدرسة  الأمَل ١٢ ',
    'address', '', 'latitude', 26.55, 'longitude', 49.99, 'locationPrecision', 'exact', 'workWindow', '14:00–20:00',
    'notes', null,
    'contacts', jsonb_build_array(jsonb_build_object('roleLabel', 'حارس', 'name', 'x', 'phoneE164', '+966501234567', 'phoneDisplay', '0501234567')),
    'lines', jsonb_build_array(jsonb_build_object('equipmentTypeCode', 'split', 'plannedQty', 5),
                               jsonb_build_object('equipmentTypeCode', 'window', 'plannedQty', 0)));
  res := public.create_work_project(990102, 'Codes Project', null, null, null, array['North'], 'wp-create-0010');
  res := public.add_work_sites(990102, (res->'project'->>'id')::bigint, jsonb_build_array(
    one || jsonb_build_object('areaId', res->'project'->'areas'->0->'id'),
    one || jsonb_build_object('areaId', res->'project'->'areas'->0->'id', 'siteCode', '12345')), 'manual', 'wp-sites-0010');
  assert res->'created'->0->>'siteCode' = '90001' and res->'created'->1->>'siteCode' = '12345', res::text;
  -- the codeless site comes first: it must not take a code given later in the same call
  sites := jsonb_build_array(one, one || '{"siteCode": " 90001 ", "name": "Given"}');
  res := public.add_work_sites(990102, p, sites, 'manual', 'wp-sites-0001');
  assert (res->>'count')::int = 2, res::text;
  assert res->'created'->0->>'siteCode' = '90002' and res->'created'->1->>'siteCode' = '90001', res::text;
  again := public.add_work_sites(990102, p, sites, 'manual', 'wp-sites-0001');
  assert again = res, 'sites replay returns the stored result';
  assert (select count(*) from public.work_sites where project_id = p) = 2, 'sites replay created again';
  assert (select count(*) from public.work_site_events where project_id = p and action = 'site_added') = 2, 'one event per site';
  assert (select normalized_name from public.work_sites where project_id = p and site_code = '90002') = 'مدرسه الامل 12',
    (select normalized_name from public.work_sites where project_id = p and site_code = '90002');
  assert (select name = 'مدرسة  الأمَل ١٢' and address is null and source = 'manual' and created_by = 990102
    from public.work_sites where project_id = p and site_code = '90002'), 'stored site';
  assert (select count(*) from public.work_site_contacts c join public.work_sites s on s.id = c.site_id where s.project_id = p) = 2, 'contacts';
  assert (select count(*) from public.work_site_lines l join public.work_sites s on s.id = l.site_id where s.project_id = p) = 4, 'lines';
  assert (select after->>'siteCode' = '90002' and (after->>'contactCount')::int = 1 and before is null and actor_user_id = 990102
    from public.work_site_events e where e.site_id = (res->'created'->0->>'id')::bigint), 'event after';

  -- the next system code continues after the last one
  res := public.add_work_sites(990102, p, jsonb_build_array(one), 'excel', 'wp-sites-0002');
  assert res->'created'->0->>'siteCode' = '90003', res::text;
  -- and skips a code already given by hand
  perform public.add_work_sites(990102, p, jsonb_build_array(one || '{"siteCode": "90004"}'), 'manual', 'wp-sites-0003');
  res := public.add_work_sites(990102, p, jsonb_build_array(one), 'local_export', 'wp-sites-0004');
  assert res->'created'->0->>'siteCode' = '90005', res::text;
  assert (select next_site_code from public.work_projects where id = p) = 90006, 'next_site_code';
  select count(*) into n from public.work_sites where project_id = p;

  begin perform public.add_work_sites(990102, p, sites || jsonb_build_array(one), 'manual', 'wp-sites-0001'); assert false, 'changed body';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.add_work_sites(990101, p, sites, 'manual', 'wp-sites-0001'); assert false, 'other actor';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.add_work_areas(990102, p, array['West'], 'wp-sites-0001'); assert false, 'other command';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;

  -- duplicate given code: against the project, and twice in one call (all-or-nothing)
  foreach bad in array array[
    jsonb_build_array(one, one || '{"siteCode": "90001"}'),
    jsonb_build_array(one || '{"siteCode": "A-1"}', one || '{"siteCode": " A-1"}')
  ] loop
    begin perform public.add_work_sites(990102, p, bad, 'manual', 'wp-sites-0005'); assert false, 'duplicate code';
    exception when raise_exception then assert sqlerrm = 'WORK_SITE_CODE_TAKEN', sqlerrm; end;
  end loop;

  insert into public.work_projects (name, created_by) values ('Area donor', 990102) returning id into other_area;
  insert into public.work_areas (project_id, name) values (other_area, 'Foreign') returning id into other_area;
  foreach bad in array array[
    one || '{"lines": [{"equipmentTypeCode": "split", "plannedQty": 0}]}',
    one || '{"lines": []}', one - 'lines', one || '{"lines": {}}',
    one || '{"lines": [{"equipmentTypeCode": "duct", "plannedQty": 1}]}',
    one || '{"lines": [{"equipmentTypeCode": "split", "plannedQty": -1}, {"equipmentTypeCode": "window", "plannedQty": 1}]}',
    one || '{"lines": [{"equipmentTypeCode": "split", "plannedQty": 1.5}]}',
    one || '{"lines": [{"equipmentTypeCode": "split"}]}',
    one || '{"lines": [{"equipmentTypeCode": "split", "plannedQty": 1}, {"equipmentTypeCode": "split", "plannedQty": 1}]}',
    one || jsonb_build_object('areaId', other_area), one - 'areaId', one || '{"areaId": "x"}',
    one || '{"siteType": "villa"}', one || '{"name": "  "}', one - 'name',
    one - 'latitude', one || '{"latitude": 5000}', one || '{"locationPrecision": "close"}',
    one || '{"contacts": {}}', one || '{"contacts": [{"roleLabel": "g", "phoneE164": "0501234567"}]}',
    one || jsonb_build_object('siteCode', repeat('9', 41))
  ] loop
    -- a good site first: nothing of it may survive the bad one
    begin perform public.add_work_sites(990102, p, jsonb_build_array(one, bad), 'manual', 'wp-sites-0006'); assert false, bad::text;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', bad::text || ': ' || sqlerrm; end;
  end loop;
  foreach bad in array array['[]'::jsonb, '{}'::jsonb, '[1]'::jsonb, null,
    (select jsonb_agg(one) from generate_series(1, 501))
  ] loop
    begin perform public.add_work_sites(990102, p, bad, 'manual', 'wp-sites-0007'); assert false, 'bad array';
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  end loop;
  begin perform public.add_work_sites(990102, p, jsonb_build_array(one), 'migrated', 'wp-sites-0007'); assert false, 'bad source';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  assert (select count(*) from public.work_sites where project_id = p) = n, 'a failed call left sites';
  assert (select next_site_code from public.work_projects where id = p) = 90006, 'a failed call consumed codes';
  assert not exists (select 1 from public.work_command_receipts where request_id in ('wp-sites-0005', 'wp-sites-0006', 'wp-sites-0007')),
    'a failed call left a receipt';

  res := public.add_work_sites(990102, p, (select jsonb_agg(one) from generate_series(1, 500)), 'excel', 'wp-sites-0500');
  assert (res->>'count')::int = 500, res->>'count';

  begin perform public.add_work_sites(990102, 999999999, jsonb_build_array(one), 'manual', 'wp-sites-0008'); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  update public.work_projects set status = 'cancelled' where id = p;
  begin perform public.add_work_sites(990102, p, jsonb_build_array(one), 'manual', 'wp-sites-0009'); assert false, 'cancelled project';
  exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', sqlerrm; end;
  begin perform public.add_work_areas(990102, p, array['West'], 'wp-areas-0003'); assert false, 'areas on cancelled project';
  exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', sqlerrm; end;
  -- a retry of an earlier success still answers after the project is cancelled
  assert (public.add_work_sites(990102, p, sites, 'manual', 'wp-sites-0001')->>'count')::int = 2, 'replay after cancel';
end $$;
reset role;
-- The RPCs run for service_role only.
do $$
declare f regprocedure; n int := 0;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('create_work_project', 'add_work_areas', 'add_work_sites')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert has_function_privilege('service_role', f, 'execute'), format('service_role cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('authenticated runs %s', f);
  end loop;
  assert n = 3, format('expected 3 write functions, found %s', n);
end $$;

-- Edit, quantity, cancel/close/restore, project cancel/complete and reads.
set local role service_role;
do $$
declare
  res jsonb; again jsonb; one jsonb; ev jsonb; bad jsonb; q text;
  p bigint; a bigint; foreign_area bigint; split bigint; win bigint;
  s1 bigint; s2 bigint; s3 bigint; s4 bigint; n int;
begin
  res := public.create_work_project(990102, 'Edit Project', null, date '2026-12-01', date '2026-12-31', array['North'], 'wp-edit-create');
  p := (res->'project'->>'id')::bigint;
  a := (res->'project'->'areas'->0->>'id')::bigint;
  select id into split from public.work_equipment_types where project_id = p and code = 'split';
  select id into win from public.work_equipment_types where project_id = p and code = 'window';
  select id into foreign_area from public.work_areas where name = 'Foreign';

  one := jsonb_build_object('areaId', a, 'siteType', 'school', 'name', 'Site', 'latitude', 26.5, 'longitude', 49.9,
    'locationPrecision', 'exact', 'contacts', jsonb_build_array(jsonb_build_object('roleLabel', 'guard', 'phoneE164', '+966501234567')),
    'lines', jsonb_build_array(jsonb_build_object('equipmentTypeCode', 'split', 'plannedQty', 10)));
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one, one, one), 'manual', 'wp-edit-sites');
  s1 := (res->'created'->0->>'id')::bigint; s2 := (res->'created'->1->>'id')::bigint;
  s3 := (res->'created'->2->>'id')::bigint; s4 := (res->'created'->3->>'id')::bigint;

  -- edit: only changed keys are recorded
  res := public.update_work_site(990102, s1, 1, '{"name": " مدرسة الأمَل ", "latitude": 26.50}', 'wp-upd-0001');
  assert res->'site'->>'name' = 'مدرسة الأمَل' and (res->'site'->>'version')::int = 2, res::text;
  assert (select normalized_name from public.work_sites where id = s1) = 'مدرسه الامل', 'normalized on rename';
  select to_jsonb(e) into ev from public.work_site_events e where e.site_id = s1 and e.action = 'site_edited';
  assert ev->'before' = '{"name": "Site"}' and ev->'after' = '{"name": "مدرسة الأمَل"}', ev::text;
  assert public.update_work_site(990102, s1, 1, '{"name": " مدرسة الأمَل ", "latitude": 26.50}', 'wp-upd-0001') = res, 'edit replay';
  begin perform public.update_work_site(990102, s1, 1, '{"name": "Stale"}', 'wp-upd-0002'); assert false, 'stale version';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.update_work_site(990102, s1, 2, '{"name": "Other"}', 'wp-upd-0001'); assert false, 'changed body';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.update_work_site(990102, s1, 2, '{"siteCode": "90002"}', 'wp-upd-0003'); assert false, 'code taken';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_CODE_TAKEN', sqlerrm; end;
  foreach bad in array array[
    '{}'::jsonb, '[]'::jsonb, null, '{"lifecycle": "closed"}', '{"name": "  "}', '{"name": null}', '{"siteCode": " "}',
    '{"siteType": "villa"}', '{"locationPrecision": null}', '{"latitude": null}', '{"latitude": 5000}', '{"areaId": "x"}',
    jsonb_build_object('areaId', foreign_area), '{"contacts": null}', '{"contacts": [1]}',
    '{"contacts": [{"roleLabel": "g", "phoneE164": "0501234567"}]}'
  ] loop
    begin perform public.update_work_site(990102, s1, 2, bad, 'wp-upd-0004'); assert false, coalesce(bad::text, 'null');
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', coalesce(bad::text, 'null') || ': ' || sqlerrm; end;
  end loop;
  begin perform public.update_work_site(990102, 999999999, 1, '{"notes": "x"}', 'wp-upd-0005'); assert false, 'no site';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  res := public.update_work_site(990102, s1, 2,
    '{"siteCode": " A-1 ", "latitude": null, "longitude": null, "contacts": [{"roleLabel": "مدير", "name": "n"}, {"roleLabel": "guard"}]}',
    'wp-upd-0006');
  assert res->'site'->>'siteCode' = 'A-1' and res->'site'->'latitude' = 'null'::jsonb, res::text;
  assert (select count(*) from public.work_site_contacts where site_id = s1) = 2, 'contacts replaced';
  select to_jsonb(e) into ev from public.work_site_events e where e.site_id = s1 and e.action = 'site_edited' order by e.id desc limit 1;
  assert (select array_agg(k order by k) from jsonb_object_keys(ev->'after') k) = array['contacts', 'latitude', 'longitude', 'siteCode'], ev::text;
  assert ev->'before'->'contacts'->0->>'phoneE164' = '+966501234567', ev::text;

  -- quantity
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s2, split, current_date, 6, 990103, 'wp-edit-inst-2');
  assert (select e->>'status' from jsonb_array_elements(public.read_work_sites(990102, p)->'sites') e
    where (e->>'id')::bigint = s2) = 'in_progress', 'in progress';
  res := public.set_work_site_line(990102, s2, 1, 'split', 6, 'reduce', 'wp-line-0001');
  assert res->'line' = '{"code": "split", "plannedQty": 6, "cancelledQty": 0, "installedQty": 6, "deliveredQty": 0}', res::text;
  assert public.set_work_site_line(990102, s2, 1, 'split', 6, 'reduce', 'wp-line-0001') = res, 'line replay';
  assert (res->>'siteVersion')::int = 2, res::text;
  assert (select version from public.work_sites where id = s2) = 2, 'line bumps version';
  begin perform public.set_work_site_line(990102, s2, 2, 'split', 5, 'reduce', 'wp-line-0002'); assert false, 'below installed';
  exception when raise_exception then assert sqlerrm = 'WORK_QTY_BELOW_INSTALLED', sqlerrm; end;
  -- a stale version is refused, so a quantity save cannot overwrite an edit it has not seen
  begin perform public.set_work_site_line(990102, s2, 1, 'split', 8, 'stale', 'wp-line-0009'); assert false, 'stale line version';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.set_work_site_line(990102, s2, 2, 'split', 7, 'reduce', 'wp-line-0001'); assert false, 'line id reused';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  assert (select planned_qty from public.work_site_lines where site_id = s2 and equipment_type_id = split) = 6, 'stale line kept nothing';
  foreach q in array array[
    format($q$select public.set_work_site_line(990102, %s, 2, 'split', 8, '   ', 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, 2, 'split', 8, null, 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, 2, 'split', 8, repeat('x', 501), 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, 2, 'split', -1, 'r', 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, 2, 'split', null, 'r', 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, 2, 'duct', 1, 'r', 'wp-line-0003')$q$, s2),
    format($q$select public.set_work_site_line(990102, %s, null, 'split', 8, 'r', 'wp-line-0003')$q$, s2)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  res := public.set_work_site_line(990102, s2, 2, 'window', 3, ' added ', 'wp-line-0004');
  assert res->'line' = '{"code": "window", "plannedQty": 3, "cancelledQty": 0, "installedQty": 0, "deliveredQty": 0}', res::text;
  select to_jsonb(e) into ev from public.work_site_events e where e.site_id = s2 and e.action = 'qty_changed' order by e.id desc limit 1;
  assert ev->>'reason' = 'added' and ev->'before' = 'null'::jsonb and (ev->'after'->>'plannedQty')::int = 3, ev::text;
  res := public.set_work_site_line(990102, s2, (res->>'siteVersion')::int, 'window', 0, 'removed', 'wp-line-0005');
  res := public.set_work_site_line(990102, s2, (res->>'siteVersion')::int, 'split', 10, 'back', 'wp-line-0006');
  assert (res->>'siteVersion')::int = 5, res::text;
  res := public.update_work_site(990102, s2, (res->>'siteVersion')::int, '{"notes": "after quantity"}', 'wp-line-0008');
  assert res->'site'->>'notes' = 'after quantity', res::text;

  -- cancel without installs, then restore
  begin perform public.cancel_work_site(990102, s3, ' ', 'wp-cancel-0000'); assert false, 'empty reason';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  res := public.cancel_work_site(990102, s3, 'no school', 'wp-cancel-0001');
  assert res->>'outcome' = 'cancelled' and res->'site'->>'lifecycle' = 'cancelled' and (res->'site'->>'version')::int = 2, res::text;
  assert (select lifecycle_by = 990102 and lifecycle_reason = 'no school' and lifecycle_at is not null
    from public.work_sites where id = s3), 'lifecycle columns';
  assert public.cancel_work_site(990102, s3, 'no school', 'wp-cancel-0001') = res, 'cancel replay';
  begin perform public.cancel_work_site(990102, s3, 'again', 'wp-cancel-0002'); assert false, 'cancel twice';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  begin perform public.set_work_site_line(990102, s3, 2, 'split', 1, 'r', 'wp-line-0007'); assert false, 'qty on cancelled';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  begin perform public.update_work_site(990102, s3, 2, '{"name": "x", "notes": "y"}', 'wp-upd-0007'); assert false, 'rename cancelled';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  res := public.update_work_site(990102, s3, 2,
    '{"notes": "n", "address": "a", "workWindow": "w", "latitude": 26, "longitude": 50, "locationPrecision": "approximate", "contacts": []}',
    'wp-upd-0008');
  assert (res->'site'->>'version')::int = 3, res::text;
  res := public.restore_work_site(990102, s3, 'back on', 'wp-restore-0001');
  assert res->'site'->>'lifecycle' = 'open' and (res->'site'->>'version')::int = 4, res::text;
  assert public.restore_work_site(990102, s3, 'back on', 'wp-restore-0001') = res, 'restore replay';
  begin perform public.restore_work_site(990102, s3, 'r', 'wp-restore-0002'); assert false, 'restore open';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  -- cancelling a site with 6 of 10 installed closes it
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s4, split, current_date, 6, 990103, 'wp-edit-inst-4');
  res := public.cancel_work_site(990102, s4, 'stop', 'wp-cancel-0003');
  assert res->>'outcome' = 'closed' and res->'site'->>'lifecycle' = 'closed', res::text;
  assert (select cancelled_qty from public.work_site_lines where site_id = s4) = 4, 'cancelled_qty';
  assert (select count(*) from public.work_install_records where site_id = s4 and voided_at is null) = 1, 'installs kept';
  begin perform public.restore_work_site(990102, s4, 'r', 'wp-restore-0003'); assert false, 'restore closed';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  begin perform public.set_work_site_line(990102, s4, 2, 'split', 10, 'r', 'wp-line-0010'); assert false, 'qty on closed';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;

  -- reads
  res := public.read_work_sites(990102, p);
  assert jsonb_array_length(res->'sites') = 4, res::text;
  assert (select jsonb_object_agg(e->>'id', e->>'status') from jsonb_array_elements(res->'sites') e)
    = jsonb_build_object(s1::text, 'new', s2::text, 'in_progress', s3::text, 'new', s4::text, 'closed'), res::text;
  assert res->'sites'->3->'lines' = '[{"code": "split", "plannedQty": 10, "cancelledQty": 4, "installedQty": 6, "deliveredQty": 0}]', res::text;
  res := public.read_work_project(990101, p);
  assert res->'totals' = '{"sites": 4, "openSites": 3, "plannedUnits": 36, "installedUnits": 12}', (res->'totals')::text;
  assert res->'project'->>'name' = 'Edit Project' and jsonb_array_length(res->'areas') = 1
    and jsonb_array_length(res->'equipmentTypes') = 2, res::text;
  res := public.read_work_projects(990102);
  assert (select e - 'id' from jsonb_array_elements(res->'projects') e where (e->>'id')::bigint = p)
    = '{"name": "Edit Project", "status": "active", "startDate": "2026-12-01", "targetDate": "2026-12-31", "siteCount": 4, "plannedUnits": 36, "installedUnits": 12}',
    res::text;
  res := public.read_work_site(990102, s4);
  assert res->'site'->>'status' = 'closed' and jsonb_array_length(res->'contacts') = 1 and jsonb_array_length(res->'lines') = 1, res::text;
  assert res->'events'->0->>'action' = 'site_closed' and res->'events'->0->>'reason' = 'stop'
    and res->'events'->1->>'action' = 'site_added' and res->'events'->0->>'actorName' = 'Synthetic Ops', (res->'events')::text;
  insert into public.work_site_events (project_id, site_id, actor_user_id, action)
  select p, s1, 990102, 'filler' from generate_series(1, 205);
  res := public.read_work_site(990102, s1);
  assert jsonb_array_length(res->'events') = 200 and res->'events'->0->>'action' = 'filler', 'event limit';

  foreach q in array array[
    'select public.read_work_projects(990103)', format('select public.read_work_project(990103, %s)', p),
    format('select public.read_work_sites(990103, %s)', p), format('select public.read_work_site(990103, %s)', s1),
    format($q$select public.update_work_site(990103, %s, 3, '{"notes": "x"}', 'wp-tech-0001')$q$, s1),
    format($q$select public.set_work_site_line(990103, %s, 3, 'split', 1, 'r', 'wp-tech-0002')$q$, s1),
    format($q$select public.cancel_work_site(990103, %s, 'r', 'wp-tech-0003')$q$, s1),
    format($q$select public.restore_work_site(990103, %s, 'r', 'wp-tech-0004')$q$, s1),
    format($q$select public.cancel_work_project(990103, %s, 'r', 'wp-tech-0005')$q$, p),
    format($q$select public.complete_work_project(990103, %s, 'wp-tech-0006')$q$, p)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  foreach q in array array[
    'select public.read_work_project(990102, 999999999)', 'select public.read_work_sites(990102, 999999999)',
    'select public.read_work_site(990102, 999999999)',
    $q$select public.cancel_work_project(990102, 999999999, 'r', 'wp-none-0001')$q$,
    $q$select public.complete_work_project(990102, 999999999, 'wp-none-0002')$q$
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', q || ': ' || sqlerrm; end;
  end loop;

  -- complete: refused while open sites are not installed
  begin perform public.complete_work_project(990102, p, 'wp-done-0001'); assert false, 'complete too early';
  exception when raise_exception then
    declare d text;
    begin
      get stacked diagnostics d = pg_exception_detail;
      assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE' and d = 'مواقع غير مكتملة: 3', sqlerrm || ' / ' || coalesce(d, '');
    end;
  end;
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s1, split, current_date, 10, 990103, 'wp-edit-inst-1'),
    (p, s2, split, current_date, 4, 990103, 'wp-edit-inst-2b'),
    (p, s3, split, current_date, 10, 990103, 'wp-edit-inst-3');
  assert (select count(*) from jsonb_array_elements(public.read_work_sites(990102, p)->'sites') e where e->>'status' = 'installed') = 3,
    'installed status';
  res := public.complete_work_project(990102, p, 'wp-done-0001');
  assert res->'project'->>'status' = 'completed' and (res->'project'->>'version')::int = 2, res::text;
  assert public.complete_work_project(990102, p, 'wp-done-0001') = res, 'complete replay';
  assert (select count(*) from public.work_site_events where project_id = p and action = 'project_completed' and site_id is null) = 1, 'completed event';
  foreach q in array array[
    format($q$select public.complete_work_project(990102, %s, 'wp-done-0002')$q$, p),
    format($q$select public.cancel_work_project(990102, %s, 'r', 'wp-done-0003')$q$, p),
    format($q$select public.set_work_site_line(990102, %s, 3, 'split', 20, 'r', 'wp-done-0004')$q$, s1),
    format($q$select public.cancel_work_site(990102, %s, 'r', 'wp-done-0005')$q$, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', q || ': ' || sqlerrm; end;
  end loop;
  -- a project that is not active: area, type, code and name are frozen, the rest stays editable (spec §7.3)
  foreach bad in array array[jsonb_build_object('areaId', a), '{"siteType": "building"}', '{"siteCode": "Z-9"}',
    '{"name": "renamed", "notes": "n"}'] loop
    begin perform public.update_work_site(990102, s1, 3, bad, 'wp-done-0006'); assert false, bad::text;
    exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', bad::text || ': ' || sqlerrm; end;
  end loop;
  res := public.update_work_site(990102, s1, 3,
    '{"notes": "after completion", "workWindow": "w", "address": "a", "latitude": 26.6, "longitude": 50.1, "contacts": []}',
    'wp-done-0007');
  assert (res->'site'->>'version')::int = 4 and res->'site'->>'notes' = 'after completion', res::text;

  -- cancel a project: untouched, partly installed, finished and already cancelled sites
  res := public.create_work_project(990102, 'Cancel Project', null, null, null, array['North'], 'wp-cxl-create');
  p := (res->'project'->>'id')::bigint;
  one := one || jsonb_build_object('areaId', res->'project'->'areas'->0->'id');
  select id into split from public.work_equipment_types where project_id = p and code = 'split';
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one, one), 'manual', 'wp-cxl-sites');
  s1 := (res->'created'->0->>'id')::bigint; s2 := (res->'created'->1->>'id')::bigint; s3 := (res->'created'->2->>'id')::bigint;
  insert into public.work_install_records (project_id, site_id, equipment_type_id, work_date, qty, recorded_by_user_id, client_request_id)
  values (p, s2, split, current_date, 6, 990103, 'wp-cxl-inst-2');
  perform public.cancel_work_site(990102, s3, 'early', 'wp-cxl-site-3');
  begin perform public.cancel_work_project(990102, p, '', 'wp-cxl-0000'); assert false, 'empty reason';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  res := public.cancel_work_project(990102, p, 'contract ended', 'wp-cxl-0001');
  assert (res->>'cancelledSites')::int = 1 and (res->>'closedSites')::int = 1 and res->'project'->>'status' = 'cancelled', res::text;
  assert public.cancel_work_project(990102, p, 'contract ended', 'wp-cxl-0001') = res, 'project cancel replay';
  assert (select cancelled_by = 990102 and cancel_reason = 'contract ended' and cancelled_at is not null
    from public.work_projects where id = p), 'project cancel columns';
  assert (select array_agg(lifecycle order by id) from public.work_sites where project_id = p) = array['cancelled', 'closed', 'cancelled'], 'site lifecycles';
  assert (select lifecycle_reason from public.work_sites where id = s3) = 'early', 'earlier cancel kept';
  assert (select count(*) from public.work_site_events where project_id = p and action = 'project_cancelled'
    and site_id is null and reason = 'contract ended') = 1, 'project event';
  foreach q in array array[
    format($q$select public.cancel_work_project(990102, %s, 'r', 'wp-cxl-0002')$q$, p),
    format($q$select public.complete_work_project(990102, %s, 'wp-cxl-0003')$q$, p),
    format($q$select public.restore_work_site(990102, %s, 'r', 'wp-cxl-0004')$q$, s1),
    format($q$select public.update_work_site(990102, %s, 2, '{"name": "x"}', 'wp-cxl-0005')$q$, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', q || ': ' || sqlerrm; end;
  end loop;
  res := public.update_work_site(990102, s1, 2, '{"notes": "after cancel"}', 'wp-cxl-0006');
  assert res->'site'->>'notes' = 'after cancel', res::text;
end $$;
reset role;
-- These RPCs run for service_role only; the helpers for nobody.
do $$
declare f regprocedure; n int := 0;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('update_work_site', 'set_work_site_line', 'cancel_work_site',
      'restore_work_site', 'cancel_work_project', 'complete_work_project', 'read_work_projects', 'read_work_project',
      'read_work_sites', 'read_work_site')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert has_function_privilege('service_role', f, 'execute'), format('service_role cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('authenticated runs %s', f);
  end loop;
  assert n = 10, format('expected 10 functions, found %s', n);
  n := 0;
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('work_site_status', 'work_site_lines_json', 'work_site_contacts_json', 'work_cancel_site')
  loop
    n := n + 1;
    assert not has_function_privilege('service_role', f, 'execute'), format('service_role runs helper %s', f);
  end loop;
  assert n = 4, format('expected 4 helpers, found %s', n);
end $$;
