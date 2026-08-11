create or replace function public.operations_dashboard_analytics(
  p_date_from date,
  p_date_to date,
  p_statuses text[] default '{}',
  p_technician_id bigint default null,
  p_unassigned boolean default false,
  p_city_values text[] default '{}',
  p_sla_risk boolean default false
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  analytics_result jsonb;
begin
  if p_date_from is null or p_date_to is null then
    raise exception 'Analytics date range is required'
      using errcode = '22023';
  end if;

  if p_date_to < p_date_from then
    raise exception 'Analytics date range is reversed'
      using errcode = '22023';
  end if;

  if p_date_to - p_date_from > 30 then
    raise exception 'Analytics date range cannot exceed 31 calendar days'
      using errcode = '22023';
  end if;

  with bounded as materialized (
    select
      so.id,
      so.status,
      so.technician_id,
      so.ac_count,
      so.notes,
      coalesce(so.scheduled_date, so.preferred_date, (so.created_at at time zone 'UTC')::date) as effective_task_date,
      coalesce(nullif(btrim(so.city), ''), 'Unspecified') as normalized_city
    from public.service_orders as so
    where coalesce(so.scheduled_date, so.preferred_date, (so.created_at at time zone 'UTC')::date)
        between p_date_from and p_date_to
      and (
        cardinality(coalesce(p_statuses, '{}'::text[])) = 0
        or so.status = any(coalesce(p_statuses, '{}'::text[]))
      )
      and (p_technician_id is null or so.technician_id = p_technician_id)
      and (not coalesce(p_unassigned, false) or so.technician_id is null)
      and (
        cardinality(coalesce(p_city_values, '{}'::text[])) = 0
        or coalesce(nullif(btrim(so.city), ''), 'Unspecified') = any(coalesce(p_city_values, '{}'::text[]))
      )
      and (
        not coalesce(p_sla_risk, false)
        or so.status in ('delayed', 'suspended')
        or lower(coalesce(so.notes, '')) like '%completed exceed sla:%yes%'
      )
  ),
  status_rows as (
    select status, count(*) as count
    from bounded
    group by status
  ),
  date_rows as (
    select
      effective_task_date as date,
      count(*) as total,
      count(*) filter (where status not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded')) as actionable,
      count(*) filter (where status in ('completed', 'returned', 'refunded')) as historical,
      count(*) filter (where status in ('canceled', 'cancelled')) as canceled
    from bounded
    group by effective_task_date
  ),
  technician_rows as (
    select
      b.technician_id,
      coalesce(t.name, 'Unassigned') as technician_name,
      count(*) as count
    from bounded as b
    left join public.technicians as t on t.id = b.technician_id
    group by b.technician_id, t.name
    order by count desc, b.technician_id asc nulls last
    limit 20
  ),
  area_rows as (
    select normalized_city as area, count(*) as count
    from bounded
    group by normalized_city
    order by count desc, normalized_city asc
    limit 20
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'orders', count(*),
      'devices', coalesce(sum(coalesce(ac_count, 0)), 0),
      'completed', count(*) filter (where status = 'completed'),
      'canceled', count(*) filter (where status in ('canceled', 'cancelled')),
      'unassigned', count(*) filter (
        where technician_id is null
          and status not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded')
      ),
      'slaRisk', count(*) filter (
        where status in ('delayed', 'suspended')
          or lower(coalesce(notes, '')) like '%completed exceed sla:%yes%'
      )
    ),
    'byStatus', coalesce((
      select jsonb_agg(jsonb_build_object('status', status, 'count', count) order by count desc, status asc)
      from status_rows
    ), '[]'::jsonb),
    'byDate', coalesce((
      select jsonb_agg(jsonb_build_object(
        'date', date,
        'total', total,
        'actionable', actionable,
        'historical', historical,
        'canceled', canceled
      ) order by date asc)
      from date_rows
    ), '[]'::jsonb),
    'byTechnician', coalesce((
      select jsonb_agg(jsonb_build_object(
        'technicianId', technician_id,
        'technicianName', technician_name,
        'count', count
      ) order by count desc, technician_id asc nulls last)
      from technician_rows
    ), '[]'::jsonb),
    'byArea', coalesce((
      select jsonb_agg(jsonb_build_object('area', area, 'count', count) order by count desc, area asc)
      from area_rows
    ), '[]'::jsonb),
    'updatedAt', now()
  ) into analytics_result
  from bounded;

  return analytics_result;
end;
$$;

revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from public;
revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from anon;
revoke all on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) from authenticated;
grant execute on function public.operations_dashboard_analytics(date, date, text[], bigint, boolean, text[], boolean) to service_role;
