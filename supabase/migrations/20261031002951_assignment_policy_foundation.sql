-- Inert foundation: no routes, triggers on orders, or automatic activation.
create table public.assignment_policy_state (
  id integer primary key check (id = 1),
  version integer not null default 0 check (version >= 0),
  ledger_ready boolean not null default false check (ledger_ready = false)
);
insert into public.assignment_policy_state(id) values (1);

create table public.assignment_area_policies (
  policy_key text primary key check (policy_key ~ '^[a-z0-9][a-z0-9_-]{0,79}$'),
  city_code text not null references public.operational_cities(code),
  district_key text not null default '' check (district_key = btrim(district_key)),
  valid_from date not null,
  valid_to date not null check (valid_to >= valid_from),
  enabled boolean not null default false,
  strategy text not null check (strategy in ('balanced', 'priority')),
  excel_mode text not null default 'disabled' check (excel_mode in ('disabled', 'prefer', 'match_only')),
  unmatched_action text not null default 'review' check (unmatched_action in ('review', 'area_pool'))
);
create table public.assignment_manager_limits (
  manager_id bigint primary key references public.technicians(id),
  daily_orders integer not null check (daily_orders between 0 and 10000),
  daily_devices integer not null check (daily_devices between 0 and 100000)
);
create table public.assignment_area_managers (
  policy_key text not null references public.assignment_area_policies(policy_key),
  manager_id bigint not null references public.assignment_manager_limits(manager_id),
  enabled boolean not null default false,
  daily_orders integer not null check (daily_orders between 0 and 10000),
  daily_devices integer not null check (daily_devices between 0 and 100000),
  priority integer not null check (priority between 0 and 1000),
  primary key (policy_key, manager_id)
);
create table public.assignment_policy_events (
  version integer primary key,
  actor_user_id bigint not null references public.users(id),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
-- Shadow ledger only. No consumers may use it for capacity until all writers are integrated.
create table public.assignment_capacity_ledger (
  order_id bigint primary key references public.service_orders(id),
  manager_id bigint not null references public.technicians(id),
  task_date date not null,
  policy_key text references public.assignment_area_policies(policy_key),
  city_code text references public.operational_cities(code),
  district_key text not null default '',
  device_count integer not null check (device_count > 0),
  state text not null check (state in ('reserved', 'completed', 'released')),
  updated_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['assignment_policy_state','assignment_area_policies','assignment_manager_limits',
    'assignment_area_managers','assignment_policy_events','assignment_capacity_ledger'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to service_role', t);
  end loop;
end $$;
-- Invoker RPC needs only these mutation privileges; no backend delete on audit/ledger.
grant update on public.assignment_policy_state to service_role;
grant insert, update on public.assignment_area_policies, public.assignment_manager_limits to service_role;
grant insert, delete on public.assignment_area_managers to service_role;
grant insert on public.assignment_policy_events to service_role;

create function public.read_assignment_policy_snapshot()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('version', s.version, 'ledgerReady', s.ledger_ready,
    'policies', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('managers',
      coalesce((select jsonb_agg(to_jsonb(m) order by m.priority, m.manager_id)
        from public.assignment_area_managers m where m.policy_key = p.policy_key), '[]'::jsonb))
      order by p.policy_key) from public.assignment_area_policies p), '[]'::jsonb),
    'managerLimits', coalesce((select jsonb_agg(to_jsonb(l) order by l.manager_id)
      from public.assignment_manager_limits l), '[]'::jsonb))
  from public.assignment_policy_state s where s.id = 1;
$$;

create function public.save_assignment_area_policy(
  p_expected_version integer, p_actor_user_id bigint, p_reason text,
  p_policy jsonb, p_managers jsonb, p_manager_limits jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_version integer; v_key text; v_policy public.assignment_area_policies;
begin
  -- Worker authorization remains mandatory; actor identity is independently checked here.
  if not exists (select 1 from public.users where id = p_actor_user_id
    and role in ('admin', 'operations_manager') and status = 'active') then
    raise exception 'Assignment policy access denied' using errcode = '42501';
  end if;
  if p_expected_version is null or p_reason is null or length(btrim(p_reason)) not between 1 and 500
    or jsonb_typeof(p_policy) is distinct from 'object'
    or jsonb_typeof(p_managers) is distinct from 'array'
    or jsonb_typeof(p_manager_limits) is distinct from 'array' then
    raise exception 'Invalid policy command' using errcode = '22023';
  end if;
  if jsonb_array_length(p_managers) not between 1 and 100 or jsonb_array_length(p_manager_limits) not between 1 and 100 then
    raise exception 'Invalid manager count' using errcode = '22023';
  end if;
  select version into v_version from public.assignment_policy_state where id = 1 for update;
  if v_version <> p_expected_version then
    return jsonb_build_object('outcome', 'conflict', 'version', v_version);
  end if;
  select * into v_policy from jsonb_populate_record(null::public.assignment_area_policies, p_policy);
  v_key := v_policy.policy_key;
  if v_policy.enabled and not exists (select 1 from jsonb_array_elements(p_managers) m where (m->>'enabled')::boolean) then
    raise exception 'Enabled policy requires an enabled manager' using errcode = '22023';
  end if;
  if not exists (select 1 from public.operational_cities where code = v_policy.city_code and is_active) then
    raise exception 'Active canonical city required' using errcode = '22023';
  end if;
  if exists (select 1 from public.assignment_area_policies p where p.policy_key <> v_key
    and p.enabled and v_policy.enabled and p.city_code = v_policy.city_code
    and p.district_key = v_policy.district_key
    and daterange(p.valid_from, p.valid_to, '[]') && daterange(v_policy.valid_from, v_policy.valid_to, '[]')) then
    raise exception 'Overlapping area policy' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_managers) m
    left join public.technicians t on t.id = (m->>'manager_id')::bigint
    left join public.users u on u.id = t.user_id
    where t.id is null or t.team_role <> 'manager' or t.manager_technician_id is not null
      or u.status is distinct from 'active') then
    raise exception 'Active top-level managers required' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_array_elements(p_manager_limits) l
    where not exists (select 1 from jsonb_array_elements(p_managers) m
      where (m->>'manager_id')::bigint = (l->>'manager_id')::bigint)) then
    raise exception 'Limits may only change managers in this policy' using errcode = '22023';
  end if;
  if not exists (select 1 from public.assignment_area_policies where policy_key = v_key)
    and (select count(*) from public.assignment_area_policies) >= 500 then
    raise exception 'Policy catalog limit reached' using errcode = '22023';
  end if;
  -- Coverage is revalidated by the decision engine before activation/use; this foundation has no runner.
  insert into public.assignment_manager_limits select * from jsonb_populate_recordset(null::public.assignment_manager_limits, p_manager_limits)
    on conflict (manager_id) do update set daily_orders = excluded.daily_orders, daily_devices = excluded.daily_devices;
  if exists (select 1 from jsonb_array_elements(p_managers) m
    where not exists (select 1 from public.assignment_manager_limits l where l.manager_id = (m->>'manager_id')::bigint)) then
    raise exception 'Global manager limits required' using errcode = '22023';
  end if;
  insert into public.assignment_area_policies select v_policy.*
    on conflict (policy_key) do update set city_code = excluded.city_code, district_key = excluded.district_key,
      valid_from = excluded.valid_from, valid_to = excluded.valid_to, enabled = excluded.enabled,
      strategy = excluded.strategy, excel_mode = excluded.excel_mode, unmatched_action = excluded.unmatched_action;
  delete from public.assignment_area_managers where policy_key = v_key;
  insert into public.assignment_area_managers(policy_key, manager_id, enabled, daily_orders, daily_devices, priority)
    select v_key, m.manager_id, m.enabled, m.daily_orders, m.daily_devices, m.priority
    from jsonb_to_recordset(p_managers) m(manager_id bigint, enabled boolean, daily_orders integer, daily_devices integer, priority integer);
  update public.assignment_policy_state set version = version + 1 where id = 1;
  insert into public.assignment_policy_events(version, actor_user_id, reason, snapshot)
    values (v_version + 1, p_actor_user_id, btrim(p_reason), public.read_assignment_policy_snapshot());
  return jsonb_build_object('outcome', 'saved', 'snapshot', public.read_assignment_policy_snapshot());
end $$;
revoke all on function public.read_assignment_policy_snapshot() from public, anon, authenticated;
revoke all on function public.save_assignment_area_policy(integer,bigint,text,jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.read_assignment_policy_snapshot() to service_role;
grant execute on function public.save_assignment_area_policy(integer,bigint,text,jsonb,jsonb,jsonb) to service_role;

-- Seed only facts with a real work date, a valid quantity, and a known top-level manager.
-- No guessed dates/quantities. This remains a migration-time shadow baseline, never live capacity.
insert into public.assignment_capacity_ledger(order_id, manager_id, task_date, city_code, district_key, device_count, state)
select o.id, m.id, coalesce(o.scheduled_date, o.preferred_date), c.code, btrim(o.district), o.ac_count,
  case when o.status = 'completed' then 'completed' else 'reserved' end
from public.service_orders o
join public.technicians t on t.id = o.technician_id
join public.technicians m on m.id = case when t.team_role = 'member' then t.manager_technician_id else t.id end
left join public.operational_cities c on c.code = o.city_code
where o.status <> 'canceled' and coalesce(o.scheduled_date, o.preferred_date) is not null
  and o.ac_count > 0 and m.team_role = 'manager' and m.manager_technician_id is null;

create function public.read_assignment_capacity_snapshot(p_date_from date, p_date_to date)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if p_date_from is null or p_date_to is null or p_date_to < p_date_from or p_date_to - p_date_from > 30 then
    raise exception 'Capacity window must be between 1 and 31 days' using errcode = '22023';
  end if;
  with facts as (
    select o.id, m.id manager_id, coalesce(o.scheduled_date,o.preferred_date) task_date,
      c.code city_code, btrim(o.district) district_key, o.ac_count,
      m.id is not null and m.team_role = 'manager' and m.manager_technician_id is null manager_valid
    from public.service_orders o
    left join public.technicians t on t.id = o.technician_id
    left join public.technicians m on m.id = case when t.team_role = 'member' then t.manager_technician_id else t.id end
    left join public.operational_cities c on c.code = o.city_code
    where o.technician_id is not null and o.status <> 'canceled'
      and (coalesce(o.scheduled_date,o.preferred_date) between p_date_from and p_date_to
        or coalesce(o.scheduled_date,o.preferred_date) is null)
  ), loads as (
    select manager_id, task_date, city_code, district_key, count(*) used_orders, sum(ac_count) used_devices
    from facts where manager_valid and ac_count > 0 and task_date is not null and city_code is not null
    group by manager_id, task_date, city_code, district_key
  )
  select jsonb_build_object('dateFrom',p_date_from,'dateTo',p_date_to,'ledgerReady',false,
    'loads',coalesce((select jsonb_agg(to_jsonb(l) order by manager_id,task_date,city_code,district_key) from loads l),'[]'::jsonb),
    'incompleteCount',(select count(*) from facts where not manager_valid or ac_count is null or ac_count <= 0
      or task_date is null or city_code is null)) into result;
  return result;
end $$;
revoke all on function public.read_assignment_capacity_snapshot(date,date) from public,anon,authenticated;
grant execute on function public.read_assignment_capacity_snapshot(date,date) to service_role;
