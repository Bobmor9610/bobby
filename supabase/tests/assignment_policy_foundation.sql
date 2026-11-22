-- Run only in the isolated synthetic database created by the companion script.
insert into public.users values (1,'admin','active'),(2,'technician','active'),(3,'technician','active'),(4,'technician','active');
insert into public.technicians values (10,2,'manager',null),(20,3,'manager',null),(30,4,'member',10);
insert into public.operational_cities values ('dammam',true);
insert into public.service_orders values
  (1,10,'2026-10-31',null,'dammam','A',2,'pending'),
  (2,30,'2026-10-31',null,'dammam','A',3,'completed'),
  (3,10,'2026-10-31',null,'dammam','A',99,'canceled'),
  (4,10,null,null,'dammam','A',1,'pending');
set role service_role;
do $$
declare p jsonb := '{"policy_key":"dammam","city_code":"dammam","district_key":"","valid_from":"2026-10-31","valid_to":"2026-12-31","enabled":true,"strategy":"balanced","excel_mode":"disabled","unmatched_action":"review"}';
m jsonb := '[{"manager_id":10,"enabled":true,"daily_orders":10,"daily_devices":40,"priority":0},{"manager_id":20,"enabled":true,"daily_orders":5,"daily_devices":20,"priority":1}]';
l jsonb := '[{"manager_id":10,"daily_orders":20,"daily_devices":80},{"manager_id":20,"daily_orders":10,"daily_devices":40}]';
r jsonb;
begin
  r := public.save_assignment_area_policy(0,1,'initial',p,m,l);
  assert r->>'outcome' = 'saved';
  assert jsonb_array_length(r#>'{snapshot,policies,0,managers}') = 2;
  assert r#>>'{snapshot,ledgerReady}' = 'false';
  assert (select count(*) from public.assignment_capacity_ledger) = 2;
  assert (select device_count from public.assignment_capacity_ledger where order_id=2) = 3;
  assert (select manager_id from public.assignment_capacity_ledger where order_id=2) = 10;
  assert (select count(*) from public.assignment_policy_events) = 1;
  assert public.save_assignment_area_policy(0,1,'stale',p,m,l)->>'outcome' = 'conflict';
  begin
    perform public.save_assignment_area_policy(1,2,'unauthorized',p,m,l);
    raise exception 'authorization accepted';
  exception when insufficient_privilege then null; end;
  begin
    perform public.save_assignment_area_policy(1,1,'overlap',jsonb_set(p,'{policy_key}','"overlap"'),m,l);
    raise exception 'overlap accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_assignment_area_policy(1,1,'duplicate',p,m || m,l);
    raise exception 'duplicate accepted';
  exception when unique_violation then null; end;
  begin
    perform public.save_assignment_area_policy(1,1,'member',p,jsonb_set(m,'{0,manager_id}','30'),l);
    raise exception 'member accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.save_assignment_area_policy(1,1,'negative',p,jsonb_set(m,'{0,daily_orders}','-1'),l);
    raise exception 'negative accepted';
  exception when check_violation then null; end;
  assert (public.read_assignment_policy_snapshot()->>'version')::int = 1;
  assert (select count(*) from public.assignment_area_managers) = 2;
  begin
    perform public.save_assignment_area_policy(1,1,'reversed dates',jsonb_set(p,'{valid_to}','"2026-10-30"'),m,l);
    raise exception 'reversed dates accepted';
  exception when check_violation then null; end;
  begin
    perform public.save_assignment_area_policy(1,1,'missing limit',p,m - 0,'[]');
    raise exception 'empty limits accepted';
  exception when invalid_parameter_value then null; end;
  r := public.save_assignment_area_policy(1,1,'disable first manager and zero second limit',p,
    jsonb_set(jsonb_set(m,'{0,enabled}','false'),'{1,daily_orders}','0'),l);
  assert r->>'outcome' = 'saved';
  assert r#>>'{snapshot,policies,0,managers,0,enabled}' = 'false';
  assert r#>>'{snapshot,policies,0,managers,1,daily_orders}' = '0';
  assert (select count(*) from public.assignment_policy_events) = 2;
  assert (select snapshot#>>'{policies,0,managers,0,enabled}' from public.assignment_policy_events where version=1) = 'true';
  assert not has_table_privilege('service_role','public.assignment_policy_events','UPDATE');
  assert not has_table_privilege('service_role','public.assignment_capacity_ledger','INSERT');
  assert not has_table_privilege('anon','public.assignment_area_policies','SELECT');
  assert not has_function_privilege('authenticated','public.save_assignment_area_policy(integer,bigint,text,jsonb,jsonb,jsonb)','EXECUTE');
end $$;
reset role;
do $$ begin
  assert (select bool_and(relrowsecurity) from pg_class where oid in
    ('public.assignment_policy_state'::regclass,'public.assignment_area_policies'::regclass,
    'public.assignment_manager_limits'::regclass,'public.assignment_area_managers'::regclass,
    'public.assignment_policy_events'::regclass,'public.assignment_capacity_ledger'::regclass));
end $$;

set role service_role;
do $$ declare r jsonb; begin
  r := public.read_assignment_capacity_snapshot('2026-10-31','2026-10-31');
  assert r#>>'{loads,0,used_orders}' = '2';
  assert r#>>'{loads,0,used_devices}' = '5';
  assert r#>>'{loads,0,manager_id}' = '10';
  assert r->>'incompleteCount' = '1';
  begin
    perform public.read_assignment_capacity_snapshot('2026-10-31','2027-01-01');
    raise exception 'unbounded window accepted';
  exception when invalid_parameter_value then null; end;
end $$;
reset role;
