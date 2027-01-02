-- Behavioural checks for 20270103120000_work_plan_items.sql. Run only through
-- run_work_projects_checks.sh, after work_projects_plan2.sql in the same rolled-back transaction
-- (it creates the technician manager 990106 and sets wp.team_manager). Silent on success.

set local role service_role;
do $$
declare
  p bigint; p2 bigint; a bigint; split bigint; other_type bigint; s bigint; s2 bigint; manager bigint; team bigint;
  other_team bigint; i bigint; j bigint; q text;
begin
  insert into public.work_projects (name, created_by) values ('Plan3 Project', 990102) returning id into p;
  insert into public.work_projects (name, created_by) values ('Plan3 Other', 990102) returning id into p2;
  insert into public.work_areas (project_id, name) values (p, 'Area') returning id into a;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p, 'split', 'سبليت', 4) returning id into split;
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (p2, 'split', 'سبليت', 4) returning id into other_type;
  insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
  values (p, a, 'school', '90001', 'Plan3 School', 'plan3 school', 'manual', 990102) returning id into s;
  insert into public.work_areas (project_id, name) values (p2, 'Area') returning id into a;
  insert into public.work_sites (project_id, area_id, site_type, site_code, name, normalized_name, source, created_by)
  values (p2, a, 'school', '90001', 'Plan3 Other School', 'plan3 other school', 'manual', 990102) returning id into s2;
  manager := current_setting('wp.team_manager')::bigint;
  insert into public.work_project_teams (project_id, manager_technician_id, created_by)
  values (p, manager, 990102) returning id into team;
  insert into public.work_project_teams (project_id, manager_technician_id, created_by)
  values (p2, manager, 990102) returning id into other_team;

  insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty, created_by)
  values (p, s, team, split, current_date, 1, 990102) returning id into i;
  assert (select status = 'draft' and source = 'manual' and version = 1 and created_at is not null
    from public.work_plan_items where id = i), 'plan item defaults';

  -- The accepted shape of each status.
  foreach q in array array[
    'qty = 10000', 'qty = 1', 'source = ''suggested''',
    'status = ''approved'', approved_by = 990102, approved_at = now()',
    'status = ''withdrawn'', withdrawn_by = 990102, withdrawn_at = now(), withdraw_reason = repeat(''x'', 500)',
    -- A discarded draft: no approval, no reason needed.
    'status = ''withdrawn'', approved_by = null, approved_at = null, withdraw_reason = null',
    'status = ''draft'', withdrawn_by = null, withdrawn_at = null'
  ] loop
    execute format('update public.work_plan_items set %s where id = %s', q, i);
  end loop;

  -- Refused shapes, from a draft.
  foreach q in array array[
    'qty = 0', 'qty = 10001', 'status = ''done''', 'source = ''imported''',
    'approved_by = 990102', 'approved_at = now()', 'approved_by = 990102, approved_at = now()',
    'withdrawn_by = 990102, withdrawn_at = now()', 'withdraw_reason = ''r''',
    'status = ''approved''', 'status = ''approved'', approved_by = 990102', 'status = ''approved'', approved_at = now()',
    'status = ''approved'', approved_by = 990102, approved_at = now(), withdrawn_by = 990102, withdrawn_at = now()',
    'status = ''withdrawn''', 'status = ''withdrawn'', withdrawn_by = 990102',
    'status = ''withdrawn'', withdrawn_at = now()',
    'status = ''withdrawn'', withdrawn_by = 990102, withdrawn_at = now(), approved_by = 990102',
    'status = ''withdrawn'', withdrawn_by = 990102, withdrawn_at = now(), withdraw_reason = ''  ''',
    'status = ''withdrawn'', withdrawn_by = 990102, withdrawn_at = now(), withdraw_reason = repeat(''x'', 501)'
  ] loop
    begin execute format('update public.work_plan_items set %s where id = %s', q, i);
      assert false, 'plan item accepted: ' || q;
    exception when check_violation then null; end;
  end loop;

  -- Approved work is never withdrawn without a reason.
  update public.work_plan_items set status = 'approved', approved_by = 990102, approved_at = now() where id = i;
  begin update public.work_plan_items set status = 'withdrawn', withdrawn_by = 990102, withdrawn_at = now() where id = i;
    assert false, 'approved item withdrawn without a reason';
  exception when check_violation then null; end;

  -- Site, team, type and the item itself share one project.
  foreach q in array array[
    format('%s, %s, %s', s2, team, split), format('%s, %s, %s', s, other_team, split),
    format('%s, %s, %s', s, team, other_type)
  ] loop
    begin execute format('insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, '
        || 'work_date, qty, created_by) values (%s, %s, current_date, 1, 990102)', p, q);
      assert false, 'mixed projects accepted: ' || q;
    exception when foreign_key_violation then null; end;
  end loop;

  -- One successor per item.
  insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty, replaces_item_id,
    created_by) values (p, s, team, split, current_date, 1, i, 990102) returning id into j;
  begin insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty,
      replaces_item_id, created_by) values (p, s, team, split, current_date, 1, i, 990102);
    assert false, 'two successors';
  exception when unique_violation then null; end;

  begin delete from public.work_plan_items where id = j; assert false, 'service_role deleted a plan item';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

do $$ begin
  assert (select relrowsecurity from pg_class where oid = 'public.work_plan_items'::regclass), 'plan items RLS';
  assert not has_table_privilege('service_role', 'public.work_plan_items', 'delete, truncate'), 'service_role delete';
  assert not has_table_privilege('anon', 'public.work_plan_items', 'select, insert, update, delete'), 'anon access';
  assert not has_table_privilege('authenticated', 'public.work_plan_items', 'select, insert, update, delete'),
    'authenticated access';
end $$;
