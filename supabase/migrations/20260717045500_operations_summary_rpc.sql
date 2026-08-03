create or replace function public.operations_summary()
returns table (
  total_orders bigint,
  pending_orders bigint,
  active_orders bigint,
  completed_orders bigint,
  in_transit_orders bigint,
  canceled_orders bigint,
  return_request_orders bigint,
  return_overdue_orders bigint,
  total_devices bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    count(*) filter (where status <> 'canceled') as total_orders,
    count(*) filter (where status = 'pending') as pending_orders,
    count(*) filter (where status in ('scheduled', 'in_transit')) as active_orders,
    count(*) filter (where status = 'completed') as completed_orders,
    count(*) filter (where status = 'in_transit') as in_transit_orders,
    count(*) filter (where status = 'canceled') as canceled_orders,
    count(*) filter (where status = 'return_request' and coalesce(return_phase, '') = 'open') as return_request_orders,
    count(*) filter (
      where status = 'return_request'
        and coalesce(return_phase, '') = 'open'
        and nullif(return_deadline::text, '') ~ '^\d{4}-\d{2}-\d{2}'
        and (return_deadline::text)::timestamptz < now()
    ) as return_overdue_orders,
    coalesce(sum(coalesce(ac_count, 0)) filter (where status not in ('canceled', 'completed')), 0) as total_devices
  from public.service_orders;
$$;

revoke all on function public.operations_summary() from public;
revoke all on function public.operations_summary() from anon;
revoke all on function public.operations_summary() from authenticated;
grant execute on function public.operations_summary() to service_role;
