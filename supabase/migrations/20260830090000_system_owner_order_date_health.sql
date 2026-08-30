create or replace function public.get_system_owner_order_date_health()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'totalOrders', count(*)::integer,
    'missingPreferredDate', count(*) filter (where preferred_date is null)::integer,
    'missingScheduledDate', count(*) filter (where scheduled_date is null)::integer,
    'preferredScheduledMismatch', count(*) filter (
      where preferred_date is not null
        and scheduled_date is not null
        and preferred_date <> scheduled_date
    )::integer,
    'openPastDate', count(*) filter (
      where status in ('pending', 'scheduled', 'in_transit', 'suspended', 'rescheduled')
        and coalesce(scheduled_date, preferred_date, created_at::date) < current_date
    )::integer,
    'checkedAt', now()
  )
  from public.service_orders;
$$;

revoke all on function public.get_system_owner_order_date_health() from public, anon, authenticated;
grant execute on function public.get_system_owner_order_date_health() to service_role;
