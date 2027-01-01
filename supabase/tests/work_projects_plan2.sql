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
