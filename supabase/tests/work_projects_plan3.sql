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

-- Plan RPCs (20270103121000_work_plan_commands.sql). A second technician manager (990108) has a
-- login; a third (990109) has none active, so he gets no notices.
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (990108,'Synthetic Second Manager','wp-manager2@example.test','x','technician','active'),
  (990109,'Synthetic Disabled Manager','wp-manager3@example.test','x','technician','disabled');
insert into public.technicians (user_id, name, phone, zone, team_role) values
  (990108, 'Synthetic Second Manager', '+966500000108', 'Synthetic', 'manager'),
  (990109, 'Synthetic Disabled Manager', '+966500000109', 'Synthetic', 'manager');
do $$ begin
  perform set_config('wp.team_manager2', (select id::text from public.technicians where user_id = 990108), true);
  perform set_config('wp.team_manager3', (select id::text from public.technicians where user_id = 990109), true);
end $$;

set local role service_role;
do $$
declare
  res jsonb; again jsonb; r jsonb; it jsonb; q text; n int; v int; d date; notes0 int; notes1 int;
  p bigint; p2 bigint; a bigint; s1 bigint; s2 bigint; s3 bigint; s4 bigint; s5 bigint; sx bigint; split bigint;
  m1 bigint; m2 bigint; m3 bigint; t1 bigint; t2 bigint; t3 bigint; tx bigint;
  i1 bigint; i2 bigint; i3 bigint; i4 bigint; ipast bigint; inew bigint; s6 bigint; s7 bigint; s8 bigint; ia bigint; ib bigint;
  one jsonb;
begin
  m1 := current_setting('wp.team_manager')::bigint;
  m2 := current_setting('wp.team_manager2')::bigint;
  m3 := current_setting('wp.team_manager3')::bigint;
  res := public.create_work_project(990102, 'Plan Board', null, null, null, array['North', 'South'], 'pl3-create-01');
  p := (res->'project'->>'id')::bigint;
  a := (res->'project'->'areas'->0->>'id')::bigint;
  select id into split from public.work_equipment_types where project_id = p and code = 'split';
  d := (now() at time zone 'Asia/Riyadh')::date;
  assert (public.read_work_plan(990102, p, null, 1)->>'today')::date = d, 'project today';
  one := jsonb_build_object('areaId', a, 'siteType', 'school', 'name', 'Site',
    'lines', jsonb_build_array(jsonb_build_object('equipmentTypeCode', 'split', 'plannedQty', 12)));
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one, one, one, one), 'manual', 'pl3-sites-01');
  s1 := (res->'created'->0->>'id')::bigint; s2 := (res->'created'->1->>'id')::bigint;
  s3 := (res->'created'->2->>'id')::bigint; s4 := (res->'created'->3->>'id')::bigint;
  s5 := (res->'created'->4->>'id')::bigint;
  t1 := (public.add_work_team(990102, p, m1, null, 'pl3-team-01')->'team'->>'id')::bigint;
  t2 := (public.add_work_team(990102, p, m2, null, 'pl3-team-02')->'team'->>'id')::bigint;
  -- add_work_team refuses a manager without an active login; his login was disabled after he joined.
  insert into public.work_project_teams (project_id, manager_technician_id, created_by)
  values (p, m3, 990102) returning id into t3;
  -- The same first manager in a second active project.
  res := public.create_work_project(990102, 'Plan Board Other', null, null, null, array['East'], 'pl3-create-02');
  p2 := (res->'project'->>'id')::bigint;
  res := public.add_work_sites(990102, p2, jsonb_build_array(one || jsonb_build_object('areaId',
    res->'project'->'areas'->0->'id')), 'manual', 'pl3-sites-02');
  sx := (res->'created'->0->>'id')::bigint;
  tx := (public.add_work_team(990102, p2, m1, null, 'pl3-team-04')->'team'->>'id')::bigint;

  -- Creating drafts.
  res := public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s1, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 4), 'pl3-item-0001');
  it := res->'item';
  i1 := (it->>'id')::bigint;
  assert it->>'status' = 'draft' and it->>'source' = 'manual' and (it->>'qty')::int = 4
    and (it->>'workDate')::date = d + 1 and (it->>'siteId')::bigint = s1 and (it->>'teamId')::bigint = t1
    and it->>'code' = 'split' and it->>'labelAr' = 'سبليت' and it->>'managerName' = 'Synthetic Team Manager'
    and it->>'siteName' = 'Site' and it ? 'siteCode' and (it->>'version')::int = 1 and it->'part' = 'null'
    and it->'replacesItemId' = 'null' and it->'withdrawReason' = 'null'
    and jsonb_typeof(it->'warnings') = 'array', it::text;
  assert public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s1, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 4), 'pl3-item-0001') = res, 'create replay';
  assert public.read_work_site(990102, s1)->'site'->>'status' in ('new', 'ready'), 'a draft plans nothing';
  assert (select x->'lines'->0->>'unplanned' from jsonb_array_elements(public.read_work_plan(990102, p, d, 1)->'unplanned') x
    where (x->>'siteId')::bigint = s1) = '8', 'unplanned';
  begin perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s1, 'teamId', t2,
      'equipmentTypeCode', 'split', 'workDate', d + 2, 'qty', 9), 'pl3-item-bad1'); assert false, 'qty over unplanned';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_QTY_EXCEEDED', sqlerrm; end;
  foreach q in array array[
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1}', 'pl3-item-bad2')$q$, p, s1, t1, d - 1),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1}', 'pl3-item-bad2')$q$, p, s1, t1, d + 181),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 0}', 'pl3-item-bad2')$q$, p, s1, t1, d),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "foo", "workDate": "%s", "qty": 1}', 'pl3-item-bad2')$q$, p, s1, t1, d),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1}', 'pl3-item-bad2')$q$, p, s1, tx, d),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1}', 'pl3-item-bad2')$q$, p, sx, t1, d),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1, "foo": 1}', 'pl3-item-bad2')$q$, p, s1, t1, d),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "x", "qty": 1}', 'pl3-item-bad2')$q$, p, s1, t1),
    format($q$select public.create_work_plan_item(990102, %s, '{"siteId": %s, "teamId": %s, "equipmentTypeCode": "split", "workDate": "%s", "qty": 1.5}', 'pl3-item-bad2')$q$, p, s1, t1, d),
    format($q$select public.create_work_plan_item(990102, %s, '[]', 'pl3-item-bad2')$q$, p)
  ] loop
    begin execute q; assert false, q;
    exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', q || ': ' || sqlerrm; end;
  end loop;
  begin perform public.create_work_plan_item(990103, p, jsonb_build_object('siteId', s1, 'teamId', t1,
      'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 1), 'pl3-item-bad3'); assert false, 'technician planned';
  exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', sqlerrm; end;
  begin perform public.read_work_plan(990103, p, d, 7); assert false, 'technician read the board';
  exception when raise_exception then assert sqlerrm = 'WORK_ACTOR_INVALID', sqlerrm; end;
  -- An inactive team.
  perform public.set_work_team_active(990102, t3, (select version from public.work_project_teams where id = t3), false,
    'away', 'pl3-team-off1');
  begin perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s1, 'teamId', t3,
      'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 1), 'pl3-item-bad4'); assert false, 'inactive team';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  assert not exists (select 1 from public.work_command_receipts where request_id like 'pl3-item-bad%'), 'failed receipt';

  -- Approving.
  notes0 := (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan');
  res := public.approve_work_plan(990102, p, array[i1], null, null, 'pl3-appr-0001');
  assert res->'items'->0->>'status' = 'approved' and (res->>'notified')::int = 1
    and jsonb_typeof(res->'warnings') = 'object', res::text;
  assert (select status = 'approved' and approved_by = 990102 and approved_at is not null and version = 2
    from public.work_plan_items where id = i1), 'approved row';
  assert public.read_work_site(990102, s1)->'site'->>'status' = 'planned', 'site planned';
  assert (select x->>'status' from jsonb_array_elements(public.read_work_sites(990102, p)->'sites') x
    where (x->>'id')::bigint = s1) = 'planned', 'list planned';
  assert (select count(*) from public.work_site_events where site_id = s1 and action = 'plan_approved'
    and actor_user_id = 990102 and jsonb_array_length(after->'items') = 1) = 1, 'one plan_approved event';
  notes1 := (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan');
  assert notes1 = notes0 + 1, 'one approval notice';
  assert (select title = 'خطة عمل جديدة' and target_role = 'technician' and related_order_id is null
    and body = 'Plan Board: 1 مهمة من ' || (d + 1)::text || ' إلى ' || (d + 1)::text
    from public.notifications where user_id = 990106 and kind = 'work_plan' order by id desc limit 1), 'notice text';
  assert public.approve_work_plan(990102, p, array[i1], null, null, 'pl3-appr-0001') = res, 'approve replay';
  assert (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan') = notes1,
    'replay notified again';
  begin perform public.approve_work_plan(990102, p, array[i1], null, null, 'pl3-appr-bad1'); assert false, 'approved twice';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;
  r := public.read_work_sites(990102, p);
  assert (select x->'plan' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s1)
    = jsonb_build_object('approvedFuture', 1, 'nextDate', d + 1), r::text;
  r := public.read_work_site(990102, s1);
  assert jsonb_array_length(r->'planItems') = 1 and (r->'planItems'->0->>'id')::bigint = i1
    and r->'site'->'plan' = jsonb_build_object('approvedFuture', 1, 'nextDate', d + 1), r::text;

  -- A manager with no active login gets nothing, and the approval still succeeds.
  perform public.set_work_team_active(990102, t3, (select version from public.work_project_teams where id = t3), true,
    null, 'pl3-team-on1');
  i4 := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s5, 'teamId', t3,
    'equipmentTypeCode', 'split', 'workDate', d + 3, 'qty', 1), 'pl3-item-0009')->'item'->>'id')::bigint;
  res := public.approve_work_plan(990102, p, array[i4], null, null, 'pl3-appr-0009');
  assert (res->>'notified')::int = 0 and res->'items'->0->>'status' = 'approved', res::text;
  assert not exists (select 1 from public.notifications where user_id = 990109), 'disabled manager notified';

  -- Capacity across projects: 4 split (capacity 4) here plus 4 approved in the other project.
  res := public.create_work_plan_item(990102, p2, jsonb_build_object('siteId', sx, 'teamId', tx,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 4), 'pl3-item-0002');
  perform public.approve_work_plan(990102, p2, null, null, null, 'pl3-appr-0002');
  r := public.read_work_plan(990102, p, d, 7);
  assert r->>'today' = d::text and jsonb_array_length(r->'days') = 7, r::text;
  select x into it from jsonb_array_elements(r->'teams') x where (x->>'id')::bigint = t1;
  assert (it->'days'->((d + 1)::text)->>'load')::numeric = 2
    and (it->'days'->((d + 1)::text)->>'otherProjectsLoad')::numeric = 1, it::text;
  assert it->'days'->((d + 1)::text)->'items'->0->'warnings' ? 'over_capacity', it::text;
  assert it->'days'->((d + 1)::text)->'items'->0->'warnings' ? 'not_ready', it::text;
  assert (r->'counts'->>'approved')::int = 2 and (r->'counts'->>'draft')::int = 0, r->>'counts';
  assert (select count(*) from jsonb_array_elements(r->'unplanned') x where (x->>'siteId')::bigint = s1) = 1
    and (select x->'lines' from jsonb_array_elements(r->'unplanned') x where (x->>'siteId')::bigint = s1)
      = '[{"code": "split", "labelAr": "سبليت", "unplanned": 8}]', r->>'unplanned';
  begin perform public.read_work_plan(990102, p, d, 15); assert false, '15 days';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  -- Moving to another team: old withdrawn with the reason, new approved, one notice per manager.
  notes0 := (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan');
  notes1 := (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan');
  res := public.move_work_plan_item(990102, i1, 2, jsonb_build_object('teamId', t2, 'workDate', d + 2), ' rain ',
    'pl3-move-0001');
  assert res->'withdrawn'->>'status' = 'withdrawn' and res->'withdrawn'->>'withdrawReason' = 'rain'
    and res->'item'->>'status' = 'approved' and (res->'item'->>'replacesItemId')::bigint = i1
    and (res->'item'->>'teamId')::bigint = t2 and (res->'item'->>'workDate')::date = d + 2
    and (res->'item'->>'qty')::int = 4, res::text;
  inew := (res->'item'->>'id')::bigint;
  assert public.move_work_plan_item(990102, i1, 2, jsonb_build_object('teamId', t2, 'workDate', d + 2), ' rain ',
    'pl3-move-0001') = res, 'move replay';
  assert (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan'
    and title = 'سحب مهمة') = 1
    and (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan') = notes0 + 1,
    'old manager notice';
  assert (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan') = notes1 + 1
    and (select title from public.notifications where user_id = 990108 and kind = 'work_plan' order by id desc limit 1)
      = 'خطة عمل جديدة', 'new manager notice';
  assert (select count(*) from public.work_site_events where site_id = s1 and action = 'plan_moved'
    and reason = 'rain') = 1, 'plan_moved event';
  assert (select before->>'status' = 'approved' and before->>'withdrawReason' is null
      and after->>'status' = 'approved' from public.work_site_events where site_id = s1 and action = 'plan_moved'
    and reason = 'rain'), 'plan_moved shows the item as it was before the move';
  -- The first move again under a new request id: its version is stale now.
  begin perform public.move_work_plan_item(990102, i1, 2, jsonb_build_object('teamId', t2, 'workDate', d + 2), 'rain',
      'pl3-move-bad1'); assert false, 'stale move';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.move_work_plan_item(990102, i1, 3, jsonb_build_object('workDate', d + 3), 'again',
      'pl3-move-bad2'); assert false, 'moved a withdrawn item';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;
  -- Same team: one «تعديل مهمة».
  notes1 := (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan');
  res := public.move_work_plan_item(990102, inew, 1, jsonb_build_object('workDate', d + 3), 'later', 'pl3-move-0002');
  assert (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan') = notes1 + 1
    and (select title from public.notifications where user_id = 990108 and kind = 'work_plan' order by id desc limit 1)
      = 'تعديل مهمة', 'same team notice';
  assert (select body from public.notifications where user_id = 990108 and kind = 'work_plan' order by id desc limit 1)
      like '%: % من ' || to_char(d + 2, 'YYYY-MM-DD') || ' إلى ' || to_char(d + 3, 'YYYY-MM-DD') || ' — later',
    'same team notice body';
  inew := (res->'item'->>'id')::bigint;
  assert (select count(*) from public.work_plan_items where site_id = s1 and status = 'approved') = 1, 'one successor';

  -- Editing: drafts only.
  i2 := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s2, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 2), 'pl3-item-0003')->'item'->>'id')::bigint;
  res := public.update_work_plan_item(990102, i2, 1, jsonb_build_object('qty', 3, 'teamId', t2), 'pl3-edit-0001');
  assert (res->'item'->>'qty')::int = 3 and (res->'item'->>'teamId')::bigint = t2 and (res->'item'->>'version')::int = 2,
    res::text;
  begin perform public.update_work_plan_item(990102, i2, 1, jsonb_build_object('qty', 4), 'pl3-edit-bad1');
    assert false, 'stale edit';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.update_work_plan_item(990102, i2, 2, jsonb_build_object('qty', 13), 'pl3-edit-bad2');
    assert false, 'edit over unplanned';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_QTY_EXCEEDED', sqlerrm; end;
  begin perform public.update_work_plan_item(990102, inew, 1, jsonb_build_object('qty', 1), 'pl3-edit-bad3');
    assert false, 'edited an approved item';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;

  -- Withdrawing: a draft needs no reason, an approved item does.
  res := public.withdraw_work_plan_item(990102, i2, 2, null, 'pl3-wd-0001');
  assert res->'item'->>'status' = 'withdrawn' and res->'item'->'withdrawReason' = 'null', res::text;
  assert not exists (select 1 from public.work_site_events where site_id = s2 and action like 'plan_%'),
    'a draft wrote history';
  begin perform public.withdraw_work_plan_item(990102, inew, 1, null, 'pl3-wd-bad1'); assert false, 'no reason';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;
  begin perform public.withdraw_work_plan_item(990102, i2, 3, null, 'pl3-wd-bad2'); assert false, 'withdrawn twice';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;

  -- Suggested drafts: a second call over the same range replaces the first set; manual drafts stay.
  i3 := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s3, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 4, 'qty', 2), 'pl3-item-0004')->'item'->>'id')::bigint;
  assert public.read_work_plan_drafts_receipt(990102, p, d + 4, d + 5, false, 'pl3-sugg-0001') is null,
    'receipt before the first call';
  res := public.create_work_plan_drafts(990102, p, d + 4, d + 5, jsonb_build_array(
    jsonb_build_object('siteId', s3, 'teamId', t2, 'equipmentTypeCode', 'split', 'workDate', d + 4, 'qty', 4),
    jsonb_build_object('siteId', s2, 'teamId', t2, 'equipmentTypeCode', 'split', 'workDate', d + 5, 'qty', 4)),
    false, 'pl3-sugg-0001');
  assert jsonb_array_length(res->'items') = 2 and (res->>'withdrawnCount')::int = 0
    and res->'items'->0->>'source' = 'suggested', res::text;
  assert public.read_work_plan_drafts_receipt(990102, p, d + 4, d + 5, false, 'pl3-sugg-0001') = res,
    'receipt after the first call';
  assert public.create_work_plan_drafts(990102, p, d + 4, d + 5, '[]'::jsonb, false, 'pl3-sugg-0001') = res,
    'the same request with other items returns the first result';
  assert (select count(*) from public.work_plan_items where project_id = p and source = 'suggested'
    and status = 'draft') = 2, 'a replay changed drafts';
  begin perform public.create_work_plan_drafts(990102, p, d + 4, d + 5, '[]'::jsonb, true, 'pl3-sugg-0001');
    assert false, 'reused id with another includeFriday';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  begin perform public.read_work_plan_drafts_receipt(990102, p, d + 4, d + 5, true, 'pl3-sugg-0001');
    assert false, 'receipt with another includeFriday';
  exception when raise_exception then assert sqlerrm = 'WORK_REQUEST_CONFLICT', sqlerrm; end;
  res := public.create_work_plan_drafts(990102, p, d + 4, d + 5, jsonb_build_array(
    jsonb_build_object('siteId', s2, 'teamId', t1, 'equipmentTypeCode', 'split', 'workDate', d + 5, 'qty', 6)),
    false, 'pl3-sugg-0002');
  assert jsonb_array_length(res->'items') = 1 and (res->>'withdrawnCount')::int = 2, res::text;
  assert (select count(*) from public.work_plan_items where project_id = p and source = 'suggested'
    and status = 'draft') = 1, 'only the second set';
  assert (select status from public.work_plan_items where id = i3) = 'draft', 'manual draft kept';
  begin perform public.create_work_plan_drafts(990102, p, d + 4, d + 5, jsonb_build_array(
      jsonb_build_object('siteId', s2, 'teamId', t1, 'equipmentTypeCode', 'split', 'workDate', d + 6, 'qty', 1)),
      false, 'pl3-sugg-bad1'); assert false, 'item outside the range';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  -- Parts: three items on one site, numbered in date order.
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s3, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 2, 'qty', 2), 'pl3-item-0005');
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s3, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 6, 'qty', 2), 'pl3-item-0006');
  r := public.read_work_site(990102, s3);
  assert (select jsonb_agg(x->'part' order by (x->>'workDate')::date) from jsonb_array_elements(r->'planItems') x)
    = '[{"no": 1, "count": 3}, {"no": 2, "count": 3}, {"no": 3, "count": 3}]', r->>'planItems';

  -- Approve with no ids approves every future draft of the project.
  res := public.approve_work_plan(990102, p, null, null, null, 'pl3-appr-0003');
  assert jsonb_array_length(res->'items') = 4 and (res->>'notified')::int = 2, res::text;
  assert not exists (select 1 from public.work_plan_items where project_id = p and status = 'draft'), 'drafts left';

  -- Over remaining: cutting the line below the approved future quantity warns on the item.
  v := (select version from public.work_sites where id = s3);
  perform public.set_work_site_line(990102, s3, v, 'split', 5, 'fewer units', 'pl3-line-0001');
  r := public.read_work_plan(990102, p, d, 7);
  select x into it from jsonb_array_elements(r->'teams') t, jsonb_each(t->'days') dd,
    jsonb_array_elements(dd.value->'items') x where (x->>'id')::bigint = i3;
  assert it->'warnings' ? 'over_remaining', it::text;

  -- Site cancel: future approved items and drafts are withdrawn, a past approved item stays.
  insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty, status,
    created_by, approved_by, approved_at)
  values (p, s4, t1, split, d - 1, 2, 'approved', 990102, 990102, now()) returning id into ipast;
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s4, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 2), 'pl3-item-0007');
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s4, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 2, 'qty', 2), 'pl3-item-0008');
  perform public.approve_work_plan(990102, p, null, null, null, 'pl3-appr-0004');
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s4, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 3, 'qty', 2), 'pl3-item-0010');
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s4, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 4, 'qty', 2), 'pl3-item-0011');
  perform public.approve_work_plan(990102, p, (select array_agg(id) from public.work_plan_items
    where site_id = s4 and status = 'draft' and work_date = d + 3), null, null, 'pl3-appr-0005');
  notes0 := (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan');
  notes1 := (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan');
  perform public.cancel_work_site(990102, s4, 'school closed', 'pl3-cxl-0001');
  assert (select status from public.work_plan_items where id = ipast) = 'approved', 'past item withdrawn';
  assert not exists (select 1 from public.work_plan_items where site_id = s4 and id <> ipast and status <> 'withdrawn'),
    'future items left';
  assert (select bool_and(withdraw_reason = 'إلغاء الموقع: school closed') from public.work_plan_items
    where site_id = s4 and id <> ipast), 'cancel reason';
  assert (select count(*) from public.notifications where user_id = 990106 and kind = 'work_plan') = notes0 + 1
    and (select count(*) from public.notifications where user_id = 990108 and kind = 'work_plan') = notes1 + 1,
    'one cancel notice per manager';
  perform public.restore_work_site(990102, s4, 'reopened', 'pl3-rst-0001');
  assert not exists (select 1 from public.work_plan_items where site_id = s4 and id <> ipast and status <> 'withdrawn'),
    'restore brought items back';

  -- Team guard.
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s5, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 5, 'qty', 1), 'pl3-item-0012');
  begin perform public.set_work_team_active(990102, t2, (select version from public.work_project_teams where id = t2),
      false, 'leaving', 'pl3-team-bad1'); assert false, 'deactivated a team with a plan';
  exception when raise_exception then assert sqlerrm = 'WORK_TEAM_HAS_PLAN', sqlerrm; end;

  -- Inputs: a blocked site is left out, a not_checked one is in with ready=false.
  perform public.set_work_site_readiness(990102, p, array[s2], '{"access_confirmed": "missing"}', null, 'pl3-rd-0001');
  r := public.read_work_plan_inputs(990102, p, d, 7);
  assert r->>'today' = d::text and r ? 'targetDate', r::text;
  assert not exists (select 1 from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s2), 'blocked site in';
  assert (select x->>'ready' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s5) = 'false'
    and (select x->>'blocked' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s5) = 'false', r::text;
  assert (select x->'lines' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s5)
    = '[{"code": "split", "unplanned": 10}]', r::text;
  select x into it from jsonb_array_elements(r->'teams') x where (x->>'id')::bigint = t1;
  assert it->'capacities' = '{"split": 4, "window": 7}' and (it->>'managerTechnicianId')::bigint = m1
    and (it->'load'->>((d + 1)::text))::numeric = 1, it::text;

  -- Past approved items stay for history: no move, no withdraw.
  begin perform public.move_work_plan_item(990102, ipast, 1, jsonb_build_object('workDate', d + 1), 'late',
      'pl3-move-bad3'); assert false, 'moved a past item';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;
  begin perform public.withdraw_work_plan_item(990102, ipast, 1, 'late', 'pl3-wd-bad3'); assert false, 'withdrew a past item';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_STATUS_INVALID', sqlerrm; end;
  assert (select status = 'approved' and version = 1 from public.work_plan_items where id = ipast), 'past item changed';

  -- Suggested drafts on a site of another project are refused.
  begin perform public.create_work_plan_drafts(990102, p, d + 1, d + 2, jsonb_build_array(
      jsonb_build_object('siteId', sx, 'teamId', t1, 'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 1)),
      false, 'pl3-sugg-bad2'); assert false, 'site of another project';
  exception when raise_exception then assert sqlerrm = 'WORK_INPUT_INVALID', sqlerrm; end;

  -- Approval counts approved items and this call's items against what is left, not other drafts.
  res := public.add_work_sites(990102, p, jsonb_build_array(one, one), 'manual', 'pl3-sites-03');
  s6 := (res->'created'->0->>'id')::bigint; s7 := (res->'created'->1->>'id')::bigint;
  ia := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s6, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 4), 'pl3-item-0013')->'item'->>'id')::bigint;
  ib := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s6, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 2, 'qty', 8), 'pl3-item-0014')->'item'->>'id')::bigint;
  perform public.set_work_site_line(990102, s6, (select version from public.work_sites where id = s6), 'split', 8,
    'fewer units', 'pl3-line-0002');
  begin perform public.approve_work_plan(990102, p, array[ib, ia], null, null, 'pl3-appr-bad2');
    assert false, 'approved 12 of 8';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_QTY_EXCEEDED', sqlerrm; end;
  assert (select bool_and(status = 'draft' and version = 1) from public.work_plan_items where id in (ia, ib)),
    'failed approval changed items';
  res := public.approve_work_plan(990102, p, array[ia], null, null, 'pl3-appr-0006');
  assert res->'items'->0->>'status' = 'approved', res::text;
  -- A approved, then B over what is left: nothing changes.
  ia := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s7, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 1, 'qty', 6), 'pl3-item-0015')->'item'->>'id')::bigint;
  perform public.approve_work_plan(990102, p, array[ia], null, null, 'pl3-appr-0007');
  ib := (public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s7, 'teamId', t2,
    'equipmentTypeCode', 'split', 'workDate', d + 2, 'qty', 6), 'pl3-item-0016')->'item'->>'id')::bigint;
  perform public.set_work_site_line(990102, s7, (select version from public.work_sites where id = s7), 'split', 10,
    'fewer units', 'pl3-line-0003');
  n := (select count(*) from public.work_site_events where site_id = s7);
  begin perform public.approve_work_plan(990102, p, array[ib], null, null, 'pl3-appr-bad3');
    assert false, 'approved 12 of 10';
  exception when raise_exception then assert sqlerrm = 'WORK_PLAN_QTY_EXCEEDED', sqlerrm; end;
  assert (select status = 'draft' and version = 1 from public.work_plan_items where id = ib)
    and (select status = 'approved' from public.work_plan_items where id = ia)
    and (select count(*) from public.work_site_events where site_id = s7) = n
    and not exists (select 1 from public.work_command_receipts where request_id like 'pl3-appr-bad%'),
    'failed approval changed something';

  -- R8: the inputs leave out the suggested drafts in the range; a manual draft still counts.
  res := public.add_work_sites(990102, p, jsonb_build_array(one), 'manual', 'pl3-sites-04');
  s8 := (res->'created'->0->>'id')::bigint;
  perform public.create_work_plan_drafts(990102, p, d + 8, d + 9, jsonb_build_array(
    jsonb_build_object('siteId', s8, 'teamId', t1, 'equipmentTypeCode', 'split', 'workDate', d + 8, 'qty', 4)),
    false, 'pl3-sugg-0003');
  r := public.read_work_plan_inputs(990102, p, d + 8, 2);
  assert (select x->'lines' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s8)
    = '[{"code": "split", "unplanned": 12}]', r::text;
  select x into it from jsonb_array_elements(r->'teams') x where (x->>'id')::bigint = t1;
  assert (it->'load'->>((d + 8)::text))::numeric = 0, it::text;
  -- The board still shows the suggestion.
  assert (select x->'lines'->0->>'unplanned' from jsonb_array_elements(public.read_work_plan(990102, p, d + 8, 2)
    ->'unplanned') x where (x->>'siteId')::bigint = s8) = '8', 'board unplanned';
  perform public.create_work_plan_item(990102, p, jsonb_build_object('siteId', s8, 'teamId', t1,
    'equipmentTypeCode', 'split', 'workDate', d + 9, 'qty', 4), 'pl3-item-0017');
  r := public.read_work_plan_inputs(990102, p, d + 8, 2);
  assert (select x->'lines' from jsonb_array_elements(r->'sites') x where (x->>'id')::bigint = s8)
    = '[{"code": "split", "unplanned": 8}]', r::text;
  select x into it from jsonb_array_elements(r->'teams') x where (x->>'id')::bigint = t1;
  assert (it->'load'->>((d + 8)::text))::numeric = 0 and (it->'load'->>((d + 9)::text))::numeric = 1, it::text;
end $$;
reset role;

do $$ begin
  assert not has_function_privilege('service_role', 'public.work_plan_withdraw(bigint, bigint, text, boolean)', 'execute'),
    'helper granted';
  assert has_function_privilege('service_role',
    'public.approve_work_plan(bigint, bigint, bigint[], date, date, text)', 'execute'), 'command not granted';
  assert has_function_privilege('service_role',
    'public.read_work_plan_drafts_receipt(bigint, bigint, date, date, boolean, text)', 'execute')
    and not has_function_privilege('authenticated',
      'public.read_work_plan_drafts_receipt(bigint, bigint, date, date, boolean, text)', 'execute'),
    'receipt read grants';
end $$;
