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
  insert into public.work_site_contacts (site_id, role_label, phone_e164) values (s, 'guard', '+966501234567');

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
  assert n = 10, format('expected 10 work tables, found %s', n);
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
