-- Behavioural checks for 20270101120000_work_projects_readiness_teams_deliveries.sql. Run only
-- through run_work_projects_checks.sh, after work_projects_foundation.sql in the same rolled-back
-- transaction (it creates users 990101-990105). Synthetic accounts only; silent on success.

-- A technician manager (990106) and a member under him (990107).
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (990106,'Synthetic Team Manager','wp-manager@example.test','x','technician','active'),
  (990107,'Synthetic Team Member','wp-member@example.test','x','technician','active');
insert into public.technicians (user_id, name, phone, zone, team_role)
values (990106, 'Synthetic Team Manager', '+966500000106', 'Synthetic', 'manager');
insert into public.technicians (user_id, name, phone, zone, team_role, manager_technician_id)
select 990107, 'Synthetic Team Member', '+966500000107', 'Synthetic', 'member', id
from public.technicians where user_id = 990106;
-- service_role cannot read public.technicians on the local stack; hand the manager's id over.
do $$ begin
  perform set_config('wp.team_manager', (select id::text from public.technicians where user_id = 990106), true);
end $$;

set local role service_role;
do $$
declare
  p bigint; p2 bigint; a bigint; split bigint; other_type bigint; s bigint; s2 bigint; manager bigint; team bigint;
  d bigint; q text;
begin
  insert into public.work_projects (name, created_by) values ('Plan2 Project', 990102) returning id into p;
  insert into public.work_projects (name, created_by) values ('Plan2 Other', 990102) returning id into p2;
  assert (select readiness_mandatory from public.work_projects where id = p)
    = array['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available', 'no_blocking_issue'],
    'default mandatory set';
  foreach q in array array[
    'array[''foo'']', 'array[''access_confirmed'', ''access_confirmed'']', 'array[''no_blocking_issue'', null]'
  ] loop
    begin execute format('update public.work_projects set readiness_mandatory = %s where id = %s', q, p);
      assert false, 'mandatory accepted: ' || q;
    exception when check_violation then null; end;
  end loop;
  update public.work_projects set readiness_mandatory = '{}' where id = p2;
  update public.work_projects set readiness_mandatory = array['access_confirmed', 'install_date_agreed', 'ac_delivered',
    'qty_available', 'location_understood', 'removal_permitted', 'materials_available', 'no_blocking_issue'] where id = p2;

  insert into public.work_areas (project_id, name) values (p, 'Area') returning id into a;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p, 'split', 'سبليت', 4) returning id into split;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p2, 'split', 'سبليت', 4) returning id into other_type;
  insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
  values (p, a, 'school', '90001', 'Plan2 School', 'plan2 school', 'manual', 990102) returning id into s;
  insert into public.work_areas (project_id, name) values (p2, 'Area') returning id into a;
  insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
  values (p2, a, 'school', '90001', 'Other School', 'other school', 'manual', 990102) returning id into s2;

  -- Only the six manual conditions are stored.
  foreach q in array array['ac_delivered', 'no_blocking_issue', 'foo'] loop
    begin insert into public.work_site_readiness (site_id, condition_key) values (s, q);
      assert false, 'condition stored: ' || q;
    exception when check_violation then null; end;
  end loop;
  insert into public.work_site_readiness (site_id, condition_key, state)
  select s, k, 'ok' from unnest(array['access_confirmed', 'install_date_agreed', 'qty_available',
    'location_understood', 'removal_permitted', 'materials_available']) k;

  -- An override is all of reason, who and when, or none of them.
  foreach q in array array[
    'readiness_override_reason = ''r''', 'readiness_override_by = 990102', 'readiness_override_at = now()',
    'readiness_override_reason = ''r'', readiness_override_at = now()',
    'readiness_override_reason = ''  '', readiness_override_by = 990102, readiness_override_at = now()',
    'readiness_override_reason = repeat(''x'', 501), readiness_override_by = 990102, readiness_override_at = now()'
  ] loop
    begin execute format('update public.work_sites set %s where id = %s', q, s); assert false, 'override accepted: ' || q;
    exception when check_violation then null; end;
  end loop;
  update public.work_sites set readiness_override_reason = repeat('x', 500), readiness_override_by = 990102,
    readiness_override_at = now() where id = s;

  -- Teams: one per project and manager, fixed to its project.
  manager := current_setting('wp.team_manager')::bigint;
  insert into public.work_project_teams (project_id, manager_technician_id, created_by)
  values (p, manager, 990102) returning id into team;
  assert (select active and version = 1 from public.work_project_teams where id = team), 'team defaults';
  begin insert into public.work_project_teams (project_id, manager_technician_id, created_by) values (p, manager, 990102);
    assert false, 'duplicate team';
  exception when unique_violation then null; end;
  begin update public.work_project_teams set project_id = p2 where id = team; assert false, 'team moved';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  insert into public.work_team_capacities (team_id, equipment_type_id, daily_capacity) values (team, split, 100);
  update public.work_team_capacities set daily_capacity = 1 where team_id = team;
  foreach q in array array['0', '101'] loop
    begin execute format('update public.work_team_capacities set daily_capacity = %s where team_id = %s', q, team);
      assert false, 'capacity accepted: ' || q;
    exception when check_violation then null; end;
  end loop;
  begin insert into public.work_team_capacities (team_id, equipment_type_id, daily_capacity) values (team, other_type, 5);
    assert false, 'capacity for another project''s type';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  begin update public.work_team_capacities set equipment_type_id = other_type where team_id = team;
    assert false, 'capacity moved to another project''s type';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  -- Deliveries: the accepted shape of each status.
  insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, created_by)
  values (p, s, split, 12, 990102) returning id into d;
  assert (select status = 'scheduled' and version = 1 and received_qty is null from public.work_deliveries where id = d),
    'delivery defaults';
  foreach q in array array[
    'status = ''in_transit''', 'status = ''delivered'', received_qty = 12, delivered_at = now()',
    'status = ''partial'', received_qty = 1, delivered_at = now()',
    'status = ''partial'', received_qty = 11, delivered_at = now()',
    'status = ''problem'', received_qty = null, delivered_at = null, status_reason = ''r''',
    'status = ''cancelled'', status_reason = repeat(''x'', 500)',
    'qty = 1', 'qty = 10000',
    'vehicle = repeat(''x'', 60), driver = repeat(''x'', 120), reference_number = repeat(''x'', 60), '
      || 'receiving_person = repeat(''x'', 120), note = repeat(''x'', 1000)'
  ] loop
    execute format('update public.work_deliveries set %s where id = %s', q, d);
  end loop;
  update public.work_deliveries set status = 'scheduled', status_reason = null, qty = 12 where id = d;

  foreach q in array array[
    'status = ''foo''', 'qty = 0', 'qty = 10001',
    'status = ''delivered'', received_qty = 11, delivered_at = now()',
    'status = ''delivered'', received_qty = 13, delivered_at = now()',
    'status = ''delivered'', delivered_at = now()',
    'status = ''delivered'', received_qty = 12',
    'status = ''partial'', received_qty = 12, delivered_at = now()',
    'status = ''partial'', received_qty = 0, delivered_at = now()',
    'status = ''partial'', delivered_at = now()',
    'status = ''partial'', received_qty = 6',
    'received_qty = 1', 'delivered_at = now()',
    'status = ''in_transit'', received_qty = 1',
    'status = ''problem''', 'status = ''cancelled''',
    'status = ''problem'', status_reason = ''  ''',
    'status = ''cancelled'', status_reason = repeat(''x'', 501)',
    'status = ''cancelled'', status_reason = ''r'', received_qty = 12',
    'status = ''problem'', status_reason = ''r'', delivered_at = now()',
    'vehicle = repeat(''x'', 61)', 'driver = repeat(''x'', 121)', 'reference_number = repeat(''x'', 61)',
    'receiving_person = repeat(''x'', 121)', 'note = repeat(''x'', 1001)'
  ] loop
    begin execute format('update public.work_deliveries set %s where id = %s', q, d);
      assert false, 'delivery accepted: ' || q;
    exception when check_violation then null; end;
  end loop;

  begin insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, created_by)
    values (p, s, other_type, 1, 990102); assert false, 'delivery of another project''s type';
  exception when foreign_key_violation then null; end;
  begin insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, created_by)
    values (p, s2, split, 1, 990102); assert false, 'delivery to another project''s site';
  exception when foreign_key_violation then null; end;

  foreach q in array array['work_project_teams', 'work_team_capacities', 'work_deliveries'] loop
    begin execute format('delete from public.%I', q); assert false, 'deletable: ' || q;
    exception when insufficient_privilege then assert sqlerrm like '%permission denied%', sqlerrm; end;
    assert (select relrowsecurity from pg_class where oid = format('public.%I', q)::regclass), 'rls off: ' || q;
    assert has_table_privilege('service_role', format('public.%I', q), 'select')
      and has_table_privilege('service_role', format('public.%I', q), 'insert')
      and has_table_privilege('service_role', format('public.%I', q), 'update'), 'service_role grants: ' || q;
  end loop;
end $$;
reset role;

-- Readiness, override and project settings RPCs (20270101121000_work_projects_readiness_commands.sql).
set local role service_role;
do $$
declare
  res jsonb; again jsonb; r jsonb; c jsonb; q text; n int; v int;
  p bigint; p2 bigint; a bigint; s1 bigint; s2 bigint; s3 bigint; sx bigint; split bigint; manager bigint; team bigint;
  one jsonb;
  defaults jsonb := '["access_confirmed", "install_date_agreed", "ac_delivered", "qty_available"]';
begin
  manager := current_setting('wp.team_manager')::bigint;
  res := public.create_work_project(990102, 'Readiness Project', null, null, null, array['North'], 'wp2-rd-create');
  p := (res->'project'->>'id')::bigint;
  a := (res->'project'->'areas'->0->>'id')::bigint;
  select id into split from public.work_equipment_types where project_id = p and code = 'split';
  one := jsonb_build_object('areaId', a, 'siteType', 'school', 'name', 'Site',
    'lines', jsonb_build_array(jsonb_build_object('equipmentTypeCode', 'split', 'plannedQty', 12)));
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one, one), 'manual', 'wp2-rd-sites');
  s1 := (res->'created'->0->>'id')::bigint; s2 := (res->'created'->1->>'id')::bigint; s3 := (res->'created'->2->>'id')::bigint;
  res := public.create_work_project(990102, 'Readiness Other', null, null, null, array['South'], 'wp2-rd-create2');
  p2 := (res->'project'->>'id')::bigint;
  res := public.add_work_sites(990102, p2, jsonb_build_array(one || jsonb_build_object('areaId',
    res->'project'->'areas'->0->'id')), 'manual', 'wp2-rd-sites2');
  sx := (res->'created'->0->>'id')::bigint;

  -- A fresh site: nothing checked, nothing blocks, not ready.
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->>'ready' = 'false' and r->'readiness'->>'blocked' = 'false', r->>'readiness';
  assert r->'readiness'->'unchecked' = defaults and r->'readiness'->'missing' = '[]', r->>'readiness';
  assert r->'readiness'->'override' = 'null', r->>'readiness';
  assert r->'site'->>'status' = 'new', r->>'site';
  assert (select jsonb_agg(x->'key') from jsonb_array_elements(r->'readiness'->'conditions') x) = '["access_confirmed",
    "install_date_agreed", "ac_delivered", "qty_available", "location_understood", "removal_permitted",
    "materials_available", "no_blocking_issue"]', 'condition order';
  select x into c from jsonb_array_elements(r->'readiness'->'conditions') x where x->>'key' = 'no_blocking_issue';
  assert c->>'state' = 'ok' and c->>'source' = 'derived' and c->>'mandatory' = 'true', c::text;
  select x into c from jsonb_array_elements(r->'readiness'->'conditions') x where x->>'key' = 'ac_delivered';
  assert c->>'state' = 'not_checked' and c->>'source' = 'derived', c::text;
  select x into c from jsonb_array_elements(r->'readiness'->'conditions') x where x->>'key' = 'location_understood';
  assert c->>'state' = 'not_checked' and c->>'source' = 'manual' and c->>'mandatory' = 'false'
    and c ? 'note' and c ? 'setAt' and c ? 'setByName', c::text;
  assert r->'lines' = '[{"code": "split", "plannedQty": 12, "cancelledQty": 0, "installedQty": 0, "deliveredQty": 0}]',
    r->>'lines';
  r := public.read_work_project(990102, p);
  assert r->'project'->'readinessMandatory' = '["access_confirmed", "install_date_agreed", "ac_delivered",
    "qty_available", "no_blocking_issue"]', r->>'project';
  r := public.read_work_sites(990102, p);
  assert r->'sites'->0->'readiness' = jsonb_build_object('ready', false, 'blocked', false, 'missing', '[]'::jsonb,
    'unchecked', defaults, 'override', null), r->'sites'->0->>'readiness';
  assert r->'sites'->0->'lines'->0->'deliveredQty' = '0', r->'sites'->0->>'lines';

  -- One event per site, holding only the changed key; an unchanged value writes nothing.
  res := public.set_work_site_readiness(990102, p, array[s2, s1], '{"access_confirmed": "ok"}', ' by phone ', 'wp2-rd-0001');
  assert (select jsonb_agg((x->>'id')::bigint) from jsonb_array_elements(res->'sites') x) = jsonb_build_array(s1, s2),
    res::text;
  assert res->'sites'->0 = jsonb_build_object('id', s1, 'status', 'new', 'ready', false, 'blocked', false), res::text;
  assert public.read_work_site(990102, s1)->'readiness'->'unchecked'
    = '["install_date_agreed", "ac_delivered", "qty_available"]', 'unchecked after the first write';
  assert public.set_work_site_readiness(990102, p, array[s2, s1], '{"access_confirmed": "ok"}', ' by phone ',
    'wp2-rd-0001') = res, 'readiness replay';
  assert (select count(*) from public.work_site_events where site_id in (s1, s2) and action = 'readiness_set'
    and before = '{"access_confirmed": "not_checked"}' and after = '{"access_confirmed": "ok"}'
    and reason = 'by phone' and actor_user_id = 990102) = 2, 'two readiness events';
  perform public.set_work_site_readiness(990102, p, array[s1, s2], '{"access_confirmed": "ok"}', null, 'wp2-rd-0002');
  assert (select count(*) from public.work_site_events where site_id in (s1, s2) and action = 'readiness_set') = 2,
    'unchanged value wrote an event';
  perform public.set_work_site_readiness(990102, p, array[s1], '{"access_confirmed": "ok", "install_date_agreed": "ok"}',
    null, 'wp2-rd-0003');
  assert (select before = '{"install_date_agreed": "not_checked"}' and after = '{"install_date_agreed": "ok"}'
    from public.work_site_events where site_id = s1 and action = 'readiness_set' order by id desc limit 1), 'only changed key';
  select x into c from jsonb_array_elements(public.read_work_site(990102, s1)->'readiness'->'conditions') x
  where x->>'key' = 'access_confirmed';
  assert c->>'state' = 'ok' and c->>'note' = 'by phone' and c->>'setByName' = 'Synthetic Ops' and c->>'setAt' is not null,
    c::text;
  assert (select version from public.work_sites where id = s1) = 1, 'readiness bumped the site version';

  -- Bad input, sites of two projects, unknown sites: nothing written, no receipt.
  foreach q in array array[
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"ac_delivered": "ok"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"no_blocking_issue": "ok"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"foo": "ok"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"access_confirmed": "yes"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"access_confirmed": 1}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"access_confirmed": null}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '["access_confirmed"]', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], null, null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[]::bigint[], '{"access_confirmed": "ok"}', null, 'wp2-rd-bad1')$q$, p),
    format($q$select public.set_work_site_readiness(990102, %s, null, '{"access_confirmed": "ok"}', null, 'wp2-rd-bad1')$q$, p),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s, null], '{"access_confirmed": "ok"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s, %s], '{"access_confirmed": "ok"}', null, 'wp2-rd-bad1')$q$, p, s1, s1),
    format($q$select public.set_work_site_readiness(990102, %s, (select array_agg(g::bigint) from generate_series(1, 501) g), '{"access_confirmed": "ok"}', null, 'wp2-rd-bad1')$q$, p),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"access_confirmed": "missing"}', repeat('x', 501), 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s, %s], '{"access_confirmed": "missing"}', null, 'wp2-rd-bad1')$q$, p, s1, sx),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s, 999999999], '{"access_confirmed": "missing"}', null, 'wp2-rd-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"access_confirmed": "missing"}', null, 'bad')$q$, p, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  perform public.set_work_site_readiness(990102, p, array[s1], '{"location_understood": "n_a"}', repeat('x', 500),
    'wp2-rd-0004');

  -- One site that is not open fails the whole call.
  perform public.cancel_work_site(990102, s3, 'gone', 'wp2-rd-cxl3');
  begin perform public.set_work_site_readiness(990102, p, array[s1, s3], '{"install_date_agreed": "missing"}', null,
    'wp2-rd-bad2'); assert false, 'cancelled site in the list';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  assert (select state from public.work_site_readiness where site_id = s1 and condition_key = 'install_date_agreed') = 'ok',
    'the open site changed';
  assert not exists (select 1 from public.work_command_receipts where request_id like 'wp2-rd-bad%'), 'failed call receipt';
  begin perform public.set_work_site_readiness(990102, 999999999, array[s1], '{"qty_available": "ok"}', null, 'wp2-rd-bad3');
    assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  -- All manual mandatory ok: ready only once ac_delivered is not mandatory (or delivered).
  res := public.set_work_site_readiness(990102, p, array[s1], '{"qty_available": "ok"}', null, 'wp2-rd-0005');
  assert res->'sites'->0->>'status' = 'new' and res->'sites'->0->>'ready' = 'false'
    and public.read_work_site(990102, s1)->'readiness'->'unchecked' = '["ac_delivered"]', res::text;
  v := (public.read_work_project(990102, p)->'project'->>'version')::int;
  res := public.update_work_project_settings(990102, p, v,
    array['no_blocking_issue', 'qty_available', 'access_confirmed', 'install_date_agreed'], null, 'wp2-set-0001');
  assert res->'project'->'readinessMandatory' = '["access_confirmed", "install_date_agreed", "qty_available",
    "no_blocking_issue"]' and (res->'project'->>'version')::int = v + 1 and jsonb_array_length(res->'equipmentTypes') = 2,
    res::text;
  assert public.update_work_project_settings(990102, p, v,
    array['no_blocking_issue', 'qty_available', 'access_confirmed', 'install_date_agreed'], null, 'wp2-set-0001') = res,
    'settings replay';
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->>'ready' = 'true' and r->'readiness'->'unchecked' = '[]' and r->'site'->>'status' = 'ready',
    r::text;
  r := public.read_work_sites(990102, p);
  assert (select x->>'status' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s1) = 'ready', 'list ready';
  assert (select x->>'status' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s2) = 'new', 'list new';
  -- n_a counts as satisfied.
  res := public.set_work_site_readiness(990102, p, array[s2], '{"install_date_agreed": "ok", "qty_available": "n_a"}',
    null, 'wp2-rd-0007');
  assert res->'sites'->0 = jsonb_build_object('id', s2, 'status', 'ready', 'ready', true, 'blocked', false), res::text;
  assert (select count(*) from public.work_site_events where project_id = p and site_id is null and action = 'settings_changed'
    and before = '{"readinessMandatory": ["access_confirmed", "install_date_agreed", "ac_delivered", "qty_available",
      "no_blocking_issue"]}'
    and after = '{"readinessMandatory": ["access_confirmed", "install_date_agreed", "qty_available", "no_blocking_issue"]}') = 1,
    'settings event';
  -- Adding ac_delivered back: not ready, not blocked, the site untouched.
  res := public.update_work_project_settings(990102, p, v + 1, array['access_confirmed', 'install_date_agreed',
    'ac_delivered', 'qty_available', 'no_blocking_issue'], null, 'wp2-set-0002');
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->>'ready' = 'false' and r->'readiness'->>'blocked' = 'false'
    and r->'readiness'->'unchecked' = '["ac_delivered"]' and r->'site'->>'status' = 'new'
    and (r->'site'->>'version')::int = 1, r::text;

  -- ac_delivered follows deliveries (delivery RPCs come with Task 3).
  insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, received_qty, delivered_at, status, created_by)
  values (p, s1, split, 12, 6, now(), 'partial', 990102);
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->'missing' = '["ac_delivered"]' and r->'readiness'->>'blocked' = 'true'
    and r->'lines'->0->>'deliveredQty' = '6', r::text;
  insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, status, created_by)
  values (p, s1, split, 6, 'scheduled', 990102);
  assert public.read_work_site(990102, s1)->'lines'->0->>'deliveredQty' = '6', 'scheduled counted as delivered';
  update public.work_deliveries set status = 'delivered', received_qty = 6, delivered_at = now()
  where site_id = s1 and status = 'scheduled';
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->>'ready' = 'true' and r->'site'->>'status' = 'ready' and r->'lines'->0->>'deliveredQty' = '12',
    r::text;
  update public.work_deliveries set status = 'cancelled', status_reason = 'r', received_qty = null, delivered_at = null
  where site_id = s1;
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->'unchecked' = '["ac_delivered"]' and r->'lines'->0->>'deliveredQty' = '0', r::text;

  -- A missing mandatory condition blocks; an override makes the site ready until cleared.
  perform public.set_work_site_readiness(990102, p, array[s1], '{"qty_available": "missing"}', null, 'wp2-rd-0006');
  r := public.read_work_site(990102, s1);
  assert r->'readiness'->>'blocked' = 'true' and r->'readiness'->>'ready' = 'false'
    and r->'readiness'->'missing' = '["qty_available"]', r::text;
  res := public.set_work_site_readiness_override(990102, s1, ' urgent start ', 'wp2-ov-0001');
  assert res->'readiness'->>'ready' = 'true' and res->'readiness'->>'blocked' = 'false'
    and res->'readiness'->'override'->>'reason' = 'urgent start' and res->'readiness'->'override'->>'byName' = 'Synthetic Ops'
    and res->'readiness'->'override'->>'at' is not null and res->'site'->>'status' = 'ready'
    and (res->'site'->>'id')::bigint = s1, res::text;
  assert public.set_work_site_readiness_override(990102, s1, ' urgent start ', 'wp2-ov-0001') = res, 'override replay';
  assert (select x->'readiness'->>'override' from jsonb_array_elements(public.read_work_sites(990102, p)->'sites') x
    where (x->>'id')::bigint = s1) = 'urgent start', 'list override is the reason';
  assert (select x->>'status' from jsonb_array_elements(public.read_work_sites(990102, p)->'sites') x
    where (x->>'id')::bigint = s1) = 'ready', 'list status with override';
  assert public.read_work_site(990102, s1)->'site'->>'status' = 'ready', 'override status';
  res := public.set_work_site_readiness_override(990101, s1, null, 'wp2-ov-0002');
  assert res->'readiness'->>'blocked' = 'true' and res->'readiness'->'override' = 'null'
    and res->'site'->>'status' = 'new', res::text;
  assert (select count(*) from public.work_site_events where site_id = s1 and action = 'readiness_override_set'
    and after = '{"reason": "urgent start"}' and before is null and reason = 'urgent start') = 1, 'override set event';
  assert (select count(*) from public.work_site_events where site_id = s1 and action = 'readiness_override_cleared'
    and before = '{"reason": "urgent start"}' and actor_user_id = 990101) = 1, 'override cleared event';
  foreach q in array array[
    format($q$select public.set_work_site_readiness_override(990102, %s, null, 'wp2-ov-bad1')$q$, s1),
    format($q$select public.set_work_site_readiness_override(990102, %s, '  ', 'wp2-ov-bad1')$q$, s1),
    format($q$select public.set_work_site_readiness_override(990102, %s, repeat('x', 501), 'wp2-ov-bad1')$q$, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  begin perform public.set_work_site_readiness_override(990102, s3, 'r', 'wp2-ov-bad2'); assert false, 'override on cancelled';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  begin perform public.set_work_site_readiness_override(990102, 999999999, 'r', 'wp2-ov-bad3'); assert false, 'override no site';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  -- Settings: capacities, stale versions and bad values.
  v := (public.read_work_project(990102, p)->'project'->>'version')::int;
  res := public.update_work_project_settings(990102, p, v, null, '{"split": 5, "window": 7}', 'wp2-set-0003');
  assert (select x->>'defaultDailyCapacity' from jsonb_array_elements(res->'equipmentTypes') x where x->>'code' = 'split') = '5'
    and (res->'project'->>'version')::int = v + 1, res::text;
  assert (select before = '{"capacities": {"split": 4}}' and after = '{"capacities": {"split": 5}}'
    from public.work_site_events where project_id = p and action = 'settings_changed' order by id desc limit 1),
    'capacity event holds only the changed type';
  begin perform public.update_work_project_settings(990102, p, v, null, '{"split": 6}', 'wp2-set-bad1'); assert false, 'stale';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  foreach q in array array[
    format($q$select public.update_work_project_settings(990102, %s, %s, null, null, 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, null, null, '{"split": 6}', 'wp2-set-bad2')$q$, p),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"split": 0}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"split": 101}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"split": 1.5}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"split": "5"}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"split": null}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{"duct": 5}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '{}', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, null, '[5]', 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, array['foo'], null, 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, array['qty_available', 'qty_available'], null, 'wp2-set-bad2')$q$, p, v + 1),
    format($q$select public.update_work_project_settings(990102, %s, %s, array['qty_available', null], null, 'wp2-set-bad2')$q$, p, v + 1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  assert (select default_daily_capacity from public.work_equipment_types where id = split) = 5, 'a failed call changed capacity';
  -- An empty mandatory set makes every open site ready.
  res := public.update_work_project_settings(990102, p, v + 1, '{}', null, 'wp2-set-0004');
  assert res->'project'->'readinessMandatory' = '[]', res::text;
  assert public.read_work_site(990102, s2)->'site'->>'status' = 'ready', 'empty mandatory set';
  begin perform public.update_work_project_settings(990102, 999999999, 1, '{}', null, 'wp2-set-bad3'); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  -- Technicians: a manager with an active team in the project may set readiness, nothing else.
  foreach q in array array[
    format($q$select public.set_work_site_readiness(990106, %s, array[%s], '{"qty_available": "ok"}', null, 'wp2-tm-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990107, %s, array[%s], '{"qty_available": "ok"}', null, 'wp2-tm-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990103, %s, array[%s], '{"qty_available": "ok"}', null, 'wp2-tm-bad1')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990104, %s, array[%s], '{"qty_available": "ok"}', null, 'wp2-tm-bad1')$q$, p, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  insert into public.work_project_teams (project_id, manager_technician_id, created_by) values (p, manager, 990102)
  returning id into team;
  res := public.set_work_site_readiness(990106, p, array[s1], '{"qty_available": "ok"}', null, 'wp2-tm-0001');
  assert (select actor_user_id from public.work_site_events where site_id = s1 and action = 'readiness_set'
    order by id desc limit 1) = 990106, 'team manager event';
  assert (select x->>'setByName' from jsonb_array_elements(public.read_work_site(990102, s1)->'readiness'->'conditions') x
    where x->>'key' = 'qty_available') = 'Synthetic Team Manager', res::text;
  v := (public.read_work_project(990102, p)->'project'->>'version')::int;
  foreach q in array array[
    format($q$select public.set_work_site_readiness(990107, %s, array[%s], '{"qty_available": "n_a"}', null, 'wp2-tm-bad2')$q$, p, s1),
    format($q$select public.set_work_site_readiness(990106, %s, array[%s], '{"qty_available": "n_a"}', null, 'wp2-tm-bad2')$q$, p2, sx),
    format($q$select public.set_work_site_readiness_override(990106, %s, 'r', 'wp2-tm-bad2')$q$, s1),
    format($q$select public.set_work_site_readiness_override(990103, %s, 'r', 'wp2-tm-bad2')$q$, s1),
    format($q$select public.update_work_project_settings(990106, %s, %s, '{}', null, 'wp2-tm-bad2')$q$, p, v),
    format($q$select public.update_work_project_settings(990103, %s, %s, '{}', null, 'wp2-tm-bad2')$q$, p, v),
    format($q$select public.read_work_site(990106, %s)$q$, s1)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  -- Deactivated team: refused on the next call; reactivated: allowed again.
  update public.work_project_teams set active = false, deactivated_at = now(), deactivated_by = 990102,
    deactivate_reason = 'r' where id = team;
  begin perform public.set_work_site_readiness(990106, p, array[s1], '{"qty_available": "n_a"}', null, 'wp2-tm-bad3');
    assert false, 'deactivated team';
  exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', sqlerrm; end;
  update public.work_project_teams set active = true, deactivated_at = null, deactivated_by = null, deactivate_reason = null
  where id = team;
  perform public.set_work_site_readiness(990106, p, array[s1], '{"qty_available": "n_a"}', null, 'wp2-tm-0002');

  -- Writes on a project that is not active.
  res := public.cancel_work_project(990102, p2, 'stop', 'wp2-rd-cxlp2');
  foreach q in array array[
    format($q$select public.update_work_project_settings(990102, %s, %s, '{}', null, 'wp2-na-0001')$q$, p2, res->'project'->>'version'),
    format($q$select public.set_work_site_readiness(990102, %s, array[%s], '{"qty_available": "ok"}', null, 'wp2-na-0001')$q$, p2, sx),
    format($q$select public.set_work_site_readiness_override(990102, %s, 'r', 'wp2-na-0001')$q$, sx)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', q || ': ' || sqlerrm; end;
  end loop;

  perform set_config('wp2.project', p::text, true);
  perform set_config('wp2.site', s1::text, true);
end $$;
reset role;

-- A technician manager whose row becomes a member is refused on the next call.
update public.technicians set team_role = 'member' where user_id = 990106;
set local role service_role;
do $$ begin
  perform public.set_work_site_readiness(990106, current_setting('wp2.project')::bigint,
    array[current_setting('wp2.site')::bigint], '{"qty_available": "ok"}', null, 'wp2-tm-bad4');
  assert false, 'member kept readiness access';
exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', sqlerrm;
end $$;
reset role;
update public.technicians set team_role = 'manager' where user_id = 990106;
-- An inactive users row is refused too.
update public.users set status = 'disabled' where id = 990106;
set local role service_role;
do $$ begin
  perform public.set_work_site_readiness(990106, current_setting('wp2.project')::bigint,
    array[current_setting('wp2.site')::bigint], '{"qty_available": "ok"}', null, 'wp2-tm-bad5');
  assert false, 'disabled user kept readiness access';
exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', sqlerrm;
end $$;
reset role;
update public.users set status = 'active' where id = 990106;

-- The new commands run for service_role only; the new helpers for nobody.
do $$
declare f regprocedure; n int := 0;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('set_work_site_readiness', 'set_work_site_readiness_override',
      'update_work_project_settings', 'read_work_project', 'read_work_sites', 'read_work_site')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert has_function_privilege('service_role', f, 'execute'), format('service_role cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('authenticated runs %s', f);
  end loop;
  assert n = 6, format('expected 6 functions, found %s', n);
  n := 0;
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('work_actor_team_manager', 'work_line_delivered_qty',
      'work_site_readiness_json', 'work_site_status_with', 'work_site_status', 'work_site_lines_json')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert not has_function_privilege('service_role', f, 'execute'), format('service_role runs helper %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs helper %s', f);
  end loop;
  assert n = 6, format('expected 6 helpers, found %s', n);
end $$;

-- Team and delivery RPCs (Task 3).
do $$ begin
  perform set_config('wp.team_member', (select id::text from public.technicians where user_id = 990107), true);
end $$;
set local role service_role;
do $$
declare
  res jsonb; again jsonb; r jsonb; c jsonb; q text; v int; tv int;
  p bigint; p4 bigint; a bigint; sa bigint; sb bigint; sc bigint; sd bigint; se bigint;
  manager bigint; member bigint; team bigint; d1 bigint; d2 bigint; d3 bigint; d4 bigint;
  one jsonb;
begin
  manager := current_setting('wp.team_manager')::bigint;
  member := current_setting('wp.team_member')::bigint;
  res := public.create_work_project(990102, 'Teams Project', null, null, null, array['East'], 'wp3-create-01');
  p := (res->'project'->>'id')::bigint;
  a := (res->'project'->'areas'->0->>'id')::bigint;
  one := jsonb_build_object('areaId', a, 'siteType', 'school', 'name', 'Site',
    'lines', jsonb_build_array(jsonb_build_object('equipmentTypeCode', 'split', 'plannedQty', 12)));
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one, one, one, one), 'manual', 'wp3-sites-01');
  sa := (res->'created'->0->>'id')::bigint; sb := (res->'created'->1->>'id')::bigint;
  sc := (res->'created'->2->>'id')::bigint; sd := (res->'created'->3->>'id')::bigint;
  se := (res->'created'->4->>'id')::bigint;

  -- Teams: only a valid technician manager, once per project.
  foreach q in array array[
    format($q$select public.add_work_team(990102, %s, %s, null, 'wp3-team-bad1')$q$, p, member),
    format($q$select public.add_work_team(990102, %s, 999999999, null, 'wp3-team-bad1')$q$, p),
    format($q$select public.add_work_team(990102, %s, null, null, 'wp3-team-bad1')$q$, p),
    format($q$select public.add_work_team(990102, %s, %s, '{"duct": 5}', 'wp3-team-bad1')$q$, p, manager),
    format($q$select public.add_work_team(990102, %s, %s, '{"split": 0}', 'wp3-team-bad1')$q$, p, manager),
    format($q$select public.add_work_team(990102, %s, %s, '[5]', 'wp3-team-bad1')$q$, p, manager)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  begin perform public.add_work_team(990102, 999999999, manager, null, 'wp3-team-bad2'); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  res := public.add_work_team(990102, p, manager, '{"split": 5}', 'wp3-team-0001');
  team := (res->'team'->>'id')::bigint;
  assert public.add_work_team(990102, p, manager, '{"split": 5}', 'wp3-team-0001') = res, 'team replay';
  assert res->'team'->>'managerTechnicianId' = manager::text and res->'team'->>'managerName' = 'Synthetic Team Manager'
    and res->'team'->>'managerPhone' = '+966500000106' and res->'team'->>'active' = 'true'
    and res->'team'->>'version' = '1' and res->'team'->'deactivateReason' = 'null', res::text;
  assert res->'team'->'capacities' = '[{"code": "split", "labelAr": "سبليت", "dailyCapacity": 5, "isOverride": true},
    {"code": "window", "labelAr": "شباك", "dailyCapacity": 7, "isOverride": false}]', res->'team'->>'capacities';
  assert res->'team'->'members' = jsonb_build_array(jsonb_build_object('id', member, 'name', 'Synthetic Team Member')),
    res->'team'->>'members';
  -- The readiness project of the checks above has an active team of the same manager.
  assert exists (select 1 from jsonb_array_elements(res->'team'->'otherProjects') x
    where (x->>'id')::bigint = current_setting('wp2.project')::bigint and x->>'name' = 'Readiness Project'), res::text;
  assert not exists (select 1 from jsonb_array_elements(res->'team'->'otherProjects') x where (x->>'id')::bigint = p),
    'own project in otherProjects';
  assert (select count(*) from public.work_site_events where project_id = p and site_id is null and action = 'team_added'
    and actor_user_id = 990102) = 1, 'team_added event';
  begin perform public.add_work_team(990102, p, manager, null, 'wp3-team-bad3'); assert false, 'team twice';
  exception when raise_exception then assert sqlerrm = 'WORK_TEAM_EXISTS', sqlerrm; end;

  r := public.read_work_teams(990102, p);
  assert jsonb_array_length(r->'teams') = 1 and r->'teams'->0 = res->'team', r::text;
  r := public.read_work_team_candidates(990102, p);
  assert (select x from jsonb_array_elements(r->'managers') x where (x->>'technicianId')::bigint = manager)
    = jsonb_build_object('technicianId', manager, 'name', 'Synthetic Team Manager', 'zone', 'Synthetic',
      'memberCount', 1, 'inProject', true), r::text;
  assert not exists (select 1 from jsonb_array_elements(r->'managers') x where (x->>'technicianId')::bigint = member),
    'member listed as candidate';
  assert (select jsonb_agg(x->'name' order by ord) from jsonb_array_elements(r->'managers') with ordinality t(x, ord))
    = (select jsonb_agg(x->'name' order by x->>'name', ord) from jsonb_array_elements(r->'managers') with ordinality t(x, ord)),
    'candidates by name';

  -- Capacity overrides: set, then null removes one.
  res := public.update_work_team(990102, team, 1, '{"split": 6, "window": 3}', 'wp3-team-0002');
  assert res->'team'->>'version' = '2' and res->'team'->'capacities'->1->>'dailyCapacity' = '3'
    and res->'team'->'capacities'->1->>'isOverride' = 'true', res::text;
  assert public.update_work_team(990102, team, 1, '{"split": 6, "window": 3}', 'wp3-team-0002') = res, 'update replay';
  res := public.update_work_team(990102, team, 2, '{"window": null}', 'wp3-team-0003');
  assert res->'team'->'capacities' = '[{"code": "split", "labelAr": "سبليت", "dailyCapacity": 6, "isOverride": true},
    {"code": "window", "labelAr": "شباك", "dailyCapacity": 7, "isOverride": false}]', res::text;
  assert (select before = jsonb_build_object('teamId', team, 'capacities', '{"window": 3}'::jsonb)
      and after = jsonb_build_object('teamId', team, 'capacities', '{"window": null}'::jsonb)
    from public.work_site_events where project_id = p and action = 'team_updated' order by id desc limit 1),
    'team_updated holds only the changed type';
  begin perform public.update_work_team(990102, team, 2, '{"split": 7}', 'wp3-team-bad4'); assert false, 'stale team';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  tv := (res->'team'->>'version')::int;
  foreach q in array array[
    format($q$select public.update_work_team(990102, %s, %s, '{}', 'wp3-team-bad5')$q$, team, tv),
    format($q$select public.update_work_team(990102, %s, %s, null, 'wp3-team-bad5')$q$, team, tv),
    format($q$select public.update_work_team(990102, %s, null, '{"split": 5}', 'wp3-team-bad5')$q$, team),
    format($q$select public.update_work_team(990102, %s, %s, '{"split": 101}', 'wp3-team-bad5')$q$, team, tv),
    format($q$select public.update_work_team(990102, %s, %s, '{"split": "5"}', 'wp3-team-bad5')$q$, team, tv),
    format($q$select public.update_work_team(990102, %s, %s, '{"split": 1.5}', 'wp3-team-bad5')$q$, team, tv),
    format($q$select public.update_work_team(990102, %s, %s, '{"duct": 5}', 'wp3-team-bad5')$q$, team, tv)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  begin perform public.update_work_team(990102, 999999999, 1, '{"split": 5}', 'wp3-team-bad6'); assert false, 'no team';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  -- Deactivate needs a reason; the same state is refused; reactivating clears the reason.
  foreach q in array array[
    format($q$select public.set_work_team_active(990102, %s, %s, false, null, 'wp3-team-bad7')$q$, team, tv),
    format($q$select public.set_work_team_active(990102, %s, %s, false, '  ', 'wp3-team-bad7')$q$, team, tv),
    format($q$select public.set_work_team_active(990102, %s, %s, false, repeat('x', 501), 'wp3-team-bad7')$q$, team, tv),
    format($q$select public.set_work_team_active(990102, %s, %s, true, null, 'wp3-team-bad7')$q$, team, tv),
    format($q$select public.set_work_team_active(990102, %s, %s, null, 'r', 'wp3-team-bad7')$q$, team, tv)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  begin perform public.set_work_team_active(990102, team, tv - 1, false, 'r', 'wp3-team-bad8'); assert false, 'stale';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  res := public.set_work_team_active(990102, team, tv, false, ' on leave ', 'wp3-team-0004');
  assert res->'team'->>'active' = 'false' and res->'team'->>'deactivateReason' = 'on leave'
    and (res->'team'->>'version')::int = tv + 1, res::text;
  assert (select deactivated_by = 990102 and deactivated_at is not null from public.work_project_teams where id = team),
    'deactivated by and at';
  assert (select count(*) from public.work_site_events where project_id = p and site_id is null
    and action = 'team_deactivated' and reason = 'on leave') = 1, 'team_deactivated event';
  -- An inactive team is not an active team elsewhere.
  r := public.read_work_teams(990102, current_setting('wp2.project')::bigint);
  assert not exists (select 1 from jsonb_array_elements(r->'teams'->0->'otherProjects') x where (x->>'id')::bigint = p),
    r::text;
  res := public.set_work_team_active(990102, team, tv + 1, true, null, 'wp3-team-0005');
  assert res->'team'->>'active' = 'true' and res->'team'->'deactivateReason' = 'null', res::text;
  assert (select num_nulls(deactivated_at, deactivated_by, deactivate_reason) = 3 from public.work_project_teams
    where id = team), 'reactivation kept the deactivation';
  assert (select count(*) from public.work_site_events where project_id = p and site_id is null
    and action = 'team_reactivated') = 1, 'team_reactivated event';
  -- The table refuses an inactive team without why, who and when.
  foreach q in array array[
    'active = false',
    'active = false, deactivated_at = now(), deactivated_by = 990102',
    'active = false, deactivated_at = now(), deactivated_by = 990102, deactivate_reason = ''  ''',
    'active = false, deactivated_at = now(), deactivated_by = 990102, deactivate_reason = repeat(''x'', 501)'
  ] loop
    begin execute format('update public.work_project_teams set %s where id = %s', q, team);
      assert false, 'team accepted: ' || q;
    exception when check_violation then null; end;
  end loop;

  -- A project that is not active takes no team writes.
  res := public.create_work_project(990102, 'Teams Cancelled', null, null, null, array['West'], 'wp3-create-02');
  p4 := (res->'project'->>'id')::bigint;
  perform public.cancel_work_project(990102, p4, 'stop', 'wp3-cxl-p4');
  begin perform public.add_work_team(990102, p4, manager, null, 'wp3-team-bad9'); assert false, 'team on cancelled project';
  exception when raise_exception then assert sqlerrm = 'WORK_PROJECT_NOT_ACTIVE', sqlerrm; end;

  -- Deliveries drive ac_delivered (mandatory by default).
  res := public.add_work_delivery(990102, sa, '{"equipmentTypeCode": "split", "qty": 12, "plannedDate": "2027-01-10",
    "vehicle": " TRK-1 "}', 'wp3-dlv-0001');
  d1 := (res->'delivery'->>'id')::bigint;
  assert public.add_work_delivery(990102, sa, '{"equipmentTypeCode": "split", "qty": 12, "plannedDate": "2027-01-10",
    "vehicle": " TRK-1 "}', 'wp3-dlv-0001') = res, 'delivery replay';
  assert res->'warnings' = '[]' and res->'delivery'->>'status' = 'scheduled' and res->'delivery'->>'vehicle' = 'TRK-1'
    and res->'delivery'->>'code' = 'split' and res->'delivery'->>'labelAr' = 'سبليت'
    and res->'delivery'->>'plannedDate' = '2027-01-10' and (res->'delivery'->>'siteId')::bigint = sa
    and res->'delivery'->>'version' = '1' and res->'delivery'->'receivedQty' = 'null', res::text;
  select x into c from jsonb_array_elements(public.read_work_site(990102, sa)->'readiness'->'conditions') x
  where x->>'key' = 'ac_delivered';
  assert c->>'state' = 'missing', c::text;
  res := public.update_work_delivery(990102, d1, 1, jsonb_build_object('status', 'delivered', 'receivedQty', 12,
    'deliveredAt', '2027-01-10T09:00:00+03:00', 'receivingPerson', 'Guard'), 'wp3-dlv-0002');
  assert res->'delivery'->>'status' = 'delivered' and res->'delivery'->>'version' = '2' and res->'warnings' = '[]', res::text;
  r := public.read_work_site(990102, sa);
  select x into c from jsonb_array_elements(r->'readiness'->'conditions') x where x->>'key' = 'ac_delivered';
  assert c->>'state' = 'ok' and r->'lines'->0->>'deliveredQty' = '12', r::text;
  assert jsonb_array_length(r->'deliveries') = 1 and (r->'deliveries'->0->>'id')::bigint = d1
    and r->'deliveries'->0->>'receivingPerson' = 'Guard', r->>'deliveries';
  -- Delivered, then cancelled: the quantity drops out and the key goes back to not_checked.
  begin perform public.update_work_delivery(990102, d1, 2, '{"status": "cancelled"}', 'wp3-dlv-bad1');
    assert false, 'cancel without reason';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  begin perform public.update_work_delivery(990102, d1, 2, '{"status": "in_transit"}', 'wp3-dlv-bad1');
    assert false, 'delivered to in_transit';
  exception when raise_exception then assert sqlerrm = 'WORK_DELIVERY_STATUS_INVALID', sqlerrm; end;
  begin perform public.update_work_delivery(990102, d1, 2, '{"qty": 10}', 'wp3-dlv-bad1'); assert false, 'qty on delivered';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  begin perform public.update_work_delivery(990102, d1, 1, '{"note": "late"}', 'wp3-dlv-bad1'); assert false, 'stale delivery';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  res := public.update_work_delivery(990102, d1, 2, '{"status": "cancelled", "reason": " wrong site "}', 'wp3-dlv-0003');
  assert res->'delivery'->>'status' = 'cancelled' and res->'delivery'->>'statusReason' = 'wrong site'
    and res->'delivery'->'receivedQty' = 'null' and res->'delivery'->'deliveredAt' = 'null', res::text;
  r := public.read_work_site(990102, sa);
  select x into c from jsonb_array_elements(r->'readiness'->'conditions') x where x->>'key' = 'ac_delivered';
  assert c->>'state' = 'not_checked' and r->'lines'->0->>'deliveredQty' = '0', r::text;
  begin perform public.update_work_delivery(990102, d1, 3, '{"status": "scheduled"}', 'wp3-dlv-bad2');
    assert false, 'cancelled to scheduled';
  exception when raise_exception then assert sqlerrm = 'WORK_DELIVERY_STATUS_INVALID', sqlerrm; end;
  assert (select count(*) from public.work_site_events where site_id = sa and action = 'delivery_added') = 1,
    'delivery_added event';
  assert (select count(*) from public.work_site_events where site_id = sa and action = 'delivery_updated') = 2,
    'two delivery_updated events';
  assert (select before = '{"status": "delivered", "receivedQty": 12, "deliveredAt": "2027-01-10T06:00:00+00:00",
      "statusReason": null}'
      and after = '{"status": "cancelled", "receivedQty": null, "deliveredAt": null, "statusReason": "wrong site"}'
      and reason = 'wrong site'
    from public.work_site_events where site_id = sa and action = 'delivery_updated' order by id desc limit 1),
    (select before::text || ' -> ' || after::text from public.work_site_events where site_id = sa
      and action = 'delivery_updated' order by id desc limit 1);

  -- Partial 6 of 12: missing. Over the still-undelivered need: a warning, not a refusal.
  res := public.add_work_delivery(990102, sb, jsonb_build_object('equipmentTypeCode', 'split', 'qty', 12, 'status', 'partial',
    'receivedQty', 6, 'deliveredAt', now()), 'wp3-dlv-0004');
  d2 := (res->'delivery'->>'id')::bigint;
  r := public.read_work_site(990102, sb);
  assert r->'readiness'->'missing' @> '["ac_delivered"]' and r->'lines'->0->>'deliveredQty' = '6', r::text;
  begin perform public.update_work_delivery(990102, d2, 1, '{"status": "delivered", "receivedQty": 12}', 'wp3-dlv-bad3');
    assert false, 'partial to delivered';
  exception when raise_exception then assert sqlerrm = 'WORK_DELIVERY_STATUS_INVALID', sqlerrm; end;
  res := public.add_work_delivery(990102, sb, '{"equipmentTypeCode": "split", "qty": 6}', 'wp3-dlv-0005');
  assert res->'warnings' = '[]', res::text;
  res := public.add_work_delivery(990102, sc, '{"equipmentTypeCode": "split", "qty": 20}', 'wp3-dlv-0006');
  assert res->'warnings' = '["over_need"]', res::text;
  d3 := (res->'delivery'->>'id')::bigint;
  res := public.update_work_delivery(990102, d3, 1, '{"qty": 12, "status": "in_transit", "driver": "Ali"}', 'wp3-dlv-0007');
  assert res->'warnings' = '[]' and res->'delivery'->>'qty' = '12' and res->'delivery'->>'status' = 'in_transit', res::text;
  res := public.update_work_delivery(990102, d3, 2, '{"status": "problem", "reason": "truck broke"}', 'wp3-dlv-0008');
  assert res->'delivery'->>'statusReason' = 'truck broke', res::text;
  res := public.update_work_delivery(990102, d3, 3, '{"status": "scheduled", "plannedDate": null}', 'wp3-dlv-0009');
  assert res->'delivery'->>'status' = 'scheduled' and res->'delivery'->'statusReason' = 'null'
    and res->'delivery'->'plannedDate' = 'null', res::text;

  -- Owner decision 2027-01-02: committed deliveries (scheduled, in_transit, problem) count against the
  -- remaining need, so a second delivery over it warns before anything arrives. Undone by the UNDO raise.
  begin
    res := public.add_work_delivery(990102, sc, '{"equipmentTypeCode": "split", "qty": 8}', 'wp3-dlv-need1');
    assert res->'warnings' = '["over_need"]', 'scheduled 12 counts: ' || res::text;
    d4 := (res->'delivery'->>'id')::bigint;
    perform public.update_work_delivery(990102, d3, 4, '{"status": "in_transit"}', 'wp3-dlv-need2');
    res := public.update_work_delivery(990102, d4, 1, '{"note": "n1"}', 'wp3-dlv-need3');
    assert res->'warnings' = '["over_need"]', 'in_transit counts: ' || res::text;
    perform public.update_work_delivery(990102, d3, 5, '{"status": "problem", "reason": "late"}', 'wp3-dlv-need4');
    res := public.update_work_delivery(990102, d4, 2, '{"note": "n2"}', 'wp3-dlv-need5');
    assert res->'warnings' = '["over_need"]', 'problem counts: ' || res::text;
    perform public.update_work_delivery(990102, d3, 6, '{"status": "cancelled", "reason": "dup"}', 'wp3-dlv-need6');
    res := public.update_work_delivery(990102, d4, 3, '{"note": "n3"}', 'wp3-dlv-need7');
    assert res->'warnings' = '[]', 'cancelled does not count: ' || res::text;
    raise exception 'UNDO';
  exception when raise_exception then
    if sqlerrm <> 'UNDO' then raise; end if;
  end;

  -- Bad delivery input: nothing written.
  foreach q in array array[
    format($q$select public.add_work_delivery(990102, %s, '{"qty": 1}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "duct", "qty": 1}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 0}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 10001}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": "5"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 1.5}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 1, "foo": 1}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 1, "status": "foo"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 1, "status": "cancelled", "reason": "r"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "status": "delivered", "receivedQty": 2}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "status": "partial", "receivedQty": 2, "deliveredAt": "2027-01-01T10:00:00Z"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "receivedQty": 2}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "status": "problem"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "plannedDate": "soon"}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "deliveredAt": "x", "status": "delivered", "receivedQty": 2}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '{"equipmentTypeCode": "split", "qty": 2, "vehicle": 5}', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, jsonb_build_object('equipmentTypeCode', 'split', 'qty', 2, 'vehicle', repeat('x', 61)), 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, jsonb_build_object('equipmentTypeCode', 'split', 'qty', 2, 'note', repeat('x', 1001)), 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.add_work_delivery(990102, %s, '[]', 'wp3-dlv-bad4')$q$, sd),
    format($q$select public.update_work_delivery(990102, %s, 4, '{}', 'wp3-dlv-bad4')$q$, d3),
    format($q$select public.update_work_delivery(990102, %s, 4, '{"equipmentTypeCode": "window"}', 'wp3-dlv-bad4')$q$, d3),
    format($q$select public.update_work_delivery(990102, %s, null, '{"note": "x"}', 'wp3-dlv-bad4')$q$, d3),
    format($q$select public.update_work_delivery(990102, %s, 4, '{"receivedQty": 3}', 'wp3-dlv-bad4')$q$, d3),
    format($q$select public.update_work_delivery(990102, %s, 4, '{"qty": 0}', 'wp3-dlv-bad4')$q$, d3)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  assert not exists (select 1 from public.work_deliveries where site_id = sd), 'a failed call added a delivery';
  assert not exists (select 1 from public.work_command_receipts where request_id like 'wp3-dlv-bad%'), 'failed call receipt';
  begin perform public.update_work_delivery(990102, 999999999, 1, '{"note": "x"}', 'wp3-dlv-bad5'); assert false, 'no delivery';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  begin perform public.add_work_delivery(990102, 999999999, '{"equipmentTypeCode": "split", "qty": 1}', 'wp3-dlv-bad5');
    assert false, 'no site';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;

  -- A site that is not open takes no delivery writes.
  res := public.add_work_delivery(990102, se, '{"equipmentTypeCode": "split", "qty": 3}', 'wp3-dlv-0010');
  perform public.cancel_work_site(990102, se, 'gone', 'wp3-cxl-se');
  begin perform public.add_work_delivery(990102, se, '{"equipmentTypeCode": "split", "qty": 1}', 'wp3-dlv-bad6');
    assert false, 'delivery on a cancelled site';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;
  begin perform public.update_work_delivery(990102, (res->'delivery'->>'id')::bigint, 1, '{"note": "x"}', 'wp3-dlv-bad6');
    assert false, 'delivery update on a cancelled site';
  exception when raise_exception then assert sqlerrm = 'WORK_SITE_NOT_OPEN', sqlerrm; end;

  -- The project list: newest planned date first (no date first), counts by status, a status filter.
  perform public.add_work_delivery(990102, sd, '{"equipmentTypeCode": "window", "qty": 2, "plannedDate": "2027-02-01"}',
    'wp3-dlv-0011');
  r := public.read_work_deliveries(990102, p, null);
  assert jsonb_array_length(r->'deliveries') = 6, r::text;
  assert r->'counts' = '{"scheduled": 4, "in_transit": 0, "delivered": 0, "partial": 1, "problem": 0, "cancelled": 1}',
    r->>'counts';
  assert (select jsonb_agg(x->'plannedDate' order by ord) from jsonb_array_elements(r->'deliveries') with ordinality t(x, ord))
    = '[null, null, null, null, "2027-02-01", "2027-01-10"]', r::text;
  assert (select x from jsonb_array_elements(r->'deliveries') x where (x->>'id')::bigint = d1) ?& array['id', 'siteId',
    'siteCode', 'siteName', 'code', 'labelAr', 'qty', 'receivedQty', 'plannedDate', 'deliveredAt', 'status', 'vehicle',
    'driver', 'referenceNumber', 'receivingPerson', 'note', 'statusReason', 'version', 'updatedAt'], 'delivery shape';
  r := public.read_work_deliveries(990102, p, 'partial');
  assert jsonb_array_length(r->'deliveries') = 1 and (r->'deliveries'->0->>'id')::bigint = d2
    and r->'counts'->>'scheduled' = '4', r::text;
  begin perform public.read_work_deliveries(990102, p, 'foo'); assert false, 'bad status filter';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  begin perform public.read_work_deliveries(990102, 999999999, null); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  begin perform public.read_work_teams(990102, 999999999); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  begin perform public.read_work_team_candidates(990102, 999999999); assert false, 'no project';
  exception when raise_exception then assert sqlerrm = 'WORK_NOT_FOUND', sqlerrm; end;
  assert (select jsonb_agg((x->>'id')::bigint) from jsonb_array_elements(public.read_work_site(990102, sb)->'deliveries') x)
    @> jsonb_build_array(d2) and jsonb_array_length(public.read_work_site(990102, sb)->'deliveries') = 2, 'site deliveries';

  -- Technicians, the team manager included, call none of these.
  foreach q in array array[
    format($q$select public.add_work_team(%%s, %s, %s, null, 'wp3-tech-bad1')$q$, p, manager),
    format($q$select public.update_work_team(%%s, %s, 1, '{"split": 5}', 'wp3-tech-bad1')$q$, team),
    format($q$select public.set_work_team_active(%%s, %s, 1, false, 'r', 'wp3-tech-bad1')$q$, team),
    format($q$select public.read_work_teams(%%s, %s)$q$, p),
    format($q$select public.read_work_team_candidates(%%s, %s)$q$, p),
    format($q$select public.add_work_delivery(%%s, %s, '{"equipmentTypeCode": "split", "qty": 1}', 'wp3-tech-bad1')$q$, sd),
    format($q$select public.update_work_delivery(%%s, %s, 1, '{"note": "x"}', 'wp3-tech-bad1')$q$, d2),
    format($q$select public.read_work_deliveries(%%s, %s, null)$q$, p)
  ] loop
    foreach v in array array[990103, 990106, 990107, 990104] loop
      begin execute format(q, v); assert false, format(q, v);
      exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', format(q, v) || ': ' || sqlerrm; end;
    end loop;
  end loop;
end $$;
reset role;

-- The Task 3 commands and reads run for service_role only; their helpers for nobody.
do $$
declare f regprocedure; n int := 0;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('add_work_team', 'update_work_team', 'set_work_team_active',
      'read_work_teams', 'read_work_team_candidates', 'add_work_delivery', 'update_work_delivery', 'read_work_deliveries')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert has_function_privilege('service_role', f, 'execute'), format('service_role cannot run %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs %s', f);
    assert not has_function_privilege('authenticated', f, 'execute'), format('authenticated runs %s', f);
  end loop;
  assert n = 8, format('expected 8 functions, found %s', n);
  n := 0;
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
    where ns.nspname = 'public' and p.proname in ('work_team_json', 'work_set_team_capacities', 'work_deliveries_json',
      'work_delivery_check', 'work_delivery_warnings')
  loop
    n := n + 1;
    assert (select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = f), format('unsafe: %s', f);
    assert not has_function_privilege('service_role', f, 'execute'), format('service_role runs helper %s', f);
    assert not has_function_privilege('anon', f, 'execute'), format('anon runs helper %s', f);
  end loop;
  assert n = 5, format('expected 5 helpers, found %s', n);
end $$;
