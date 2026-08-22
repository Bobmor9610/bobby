create function public.get_technician_manager_team_summary(p_manager_user_id bigint)
returns table (
  technician_id bigint,
  user_id bigint,
  technician_name text,
  technician_status text,
  coverage_json jsonb,
  active_order_count bigint,
  follow_up_order_count bigint,
  project_site_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with manager_row as (
    select t.id, t.user_id
    from public.technicians t
    where t.user_id = p_manager_user_id
      and t.team_role = 'manager'
      and t.manager_technician_id is null
      and t.status <> 'inactive'
  ),
  team_rows as (
    select
      t.id,
      t.user_id,
      t.name,
      t.status,
      coalesce(t.coverage_json::jsonb, '[]'::jsonb) as coverage_json
    from public.technicians t
    join manager_row m
      on t.id = m.id
      or (t.team_role = 'member' and t.manager_technician_id = m.id)
    where t.status <> 'inactive'
  ),
  order_counts as (
    select
      so.technician_id,
      count(*) filter (where so.status not in ('completed', 'canceled')) as active_order_count,
      count(*) filter (where
        so.status in ('suspended', 'rescheduled', 'in_transit', 'delayed', 'return', 'return_request')
        or so.return_phase = 'open'
        or so.zamil_closure_status in ('requested', 'otp_submitted')
        or so.exception_status not in ('', 'none', 'closed', 'resolved')
      ) as follow_up_order_count
    from public.service_orders so
    join team_rows tr on tr.id = so.technician_id
    group by so.technician_id
  ),
  project_counts as (
    select
      pse.assigned_user_id as user_id,
      count(*) as project_site_count
    from public.project_site_executions pse
    join team_rows tr on tr.user_id = pse.assigned_user_id
    where pse.stage <> 'closed'
    group by pse.assigned_user_id
  )
  select
    tr.id,
    tr.user_id,
    tr.name,
    tr.status,
    tr.coverage_json,
    coalesce(oc.active_order_count, 0),
    coalesce(oc.follow_up_order_count, 0),
    coalesce(pc.project_site_count, 0)
  from team_rows tr
  left join order_counts oc on oc.technician_id = tr.id
  left join project_counts pc on pc.user_id = tr.user_id
  order by case when tr.id = (select id from manager_row) then 0 else 1 end, tr.name, tr.id
$$;

revoke all on function public.get_technician_manager_team_summary(bigint) from public, anon, authenticated;
grant execute on function public.get_technician_manager_team_summary(bigint) to service_role;
