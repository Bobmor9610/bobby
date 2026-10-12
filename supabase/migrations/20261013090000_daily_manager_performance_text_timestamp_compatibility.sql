-- Keep the report compatible with legacy service_orders timestamp columns stored as text.

create or replace function public.parse_service_order_instant(p_value text)
returns timestamptz
language plpgsql
immutable
set search_path = ''
as $$
begin
  if nullif(btrim(p_value), '') is null then
    return null;
  end if;
  return p_value::timestamptz;
exception when others then
  return null;
end;
$$;

revoke all on function public.parse_service_order_instant(text) from public, anon, authenticated;
grant execute on function public.parse_service_order_instant(text) to service_role;

create or replace function public.parse_service_order_date(p_value text)
returns date
language plpgsql
immutable
set search_path = ''
as $$
begin
  if nullif(btrim(p_value), '') is null then
    return null;
  end if;
  return p_value::date;
exception when others then
  return null;
end;
$$;

revoke all on function public.parse_service_order_date(text) from public, anon, authenticated;
grant execute on function public.parse_service_order_date(text) to service_role;

-- Bounded backend-only input for the versioned end-of-day manager performance report.

create index if not exists service_orders_created_at_priority_idx
  on public.service_orders (created_at, priority, id);

create index if not exists service_orders_effective_date_completion_idx
  on public.service_orders (
    coalesce(scheduled_date, preferred_date, (created_at at time zone 'Asia/Riyadh')::date),
    completed_at,
    canceled_at,
    id
  );

create or replace function public.read_daily_manager_performance_input(
  p_operational_date date,
  p_limit integer default 5000
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count bigint;
  v_orders jsonb;
begin
  if p_operational_date is null then
    raise exception using errcode = '22023', message = 'Operational date is required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 5000 then
    raise exception using errcode = '22023', message = 'Report limit must be between 1 and 5000';
  end if;

  select count(*)
    into v_count
  from public.service_orders orders
  where (
    coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) = p_operational_date
    or (
      coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) < p_operational_date
      and (orders.completed_at is null or (public.parse_service_order_instant(orders.completed_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
      and (orders.canceled_at is null or (public.parse_service_order_instant(orders.canceled_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
    )
    or (
      lower(coalesce(orders.priority, '')) in ('urgent', 'emergency', 'عاجل', 'طارئ')
      and (orders.created_at at time zone 'Asia/Riyadh')::date = p_operational_date
    )
  );

  if v_count > p_limit then
    raise exception using
      errcode = '54000',
      message = 'Daily manager performance report exceeds the supported order limit',
      detail = jsonb_build_object('count', v_count, 'limit', p_limit)::text;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', source.id,
    'numericId', source.id,
    'requestNumber', source.request_number,
    'status', source.status,
    'statusAtEnd', source.status_at_end,
    'scheduledDate', source.scheduled_date,
    'preferredDate', source.preferred_date,
    'taskDate', source.effective_date,
    'createdAt', source.created_at,
    'completedAt', source.completed_at,
    'completedOnDate', source.completed_on_date,
    'actionableAtStart', source.actionable_at_start,
    'priority', source.priority,
    'source', source.source,
    'customerAction', source.customer_action,
    'cancellationReason', source.cancellation_reason,
    'delayReason', source.delay_reason,
    'technicianId', source.technician_id,
    'technicianName', source.technician_name,
    'managerTechnicianId', source.manager_technician_id,
    'managerName', source.manager_name,
    'ownershipReconstructed', true,
    'acCount', source.ac_count,
    'city', source.city,
    'externalStatus', source.zamil_status,
    'exceedSLA', source.exceed_sla,
    'returnOpen', source.return_open,
    'returnOverdue', source.return_overdue,
    'returnDeadline', source.return_deadline,
    'statusMismatch', source.status_mismatch
  ) order by source.effective_date, source.id), '[]'::jsonb)
    into v_orders
  from (
    select
      orders.*,
      coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) as effective_date,
      case
        when orders.completed_at is not null and (public.parse_service_order_instant(orders.completed_at::text) at time zone 'Asia/Riyadh')::date <= p_operational_date then 'completed'
        when orders.canceled_at is not null and (public.parse_service_order_instant(orders.canceled_at::text) at time zone 'Asia/Riyadh')::date <= p_operational_date then 'canceled'
        when lower(orders.status) in ('completed', 'canceled', 'cancelled', 'returned', 'refunded') then 'pending'
        else orders.status
      end as status_at_end,
      (orders.completed_at is not null and (public.parse_service_order_instant(orders.completed_at::text) at time zone 'Asia/Riyadh')::date = p_operational_date) as completed_on_date,
      (
        coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) < p_operational_date
        and (orders.completed_at is null or (public.parse_service_order_instant(orders.completed_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
        and (orders.canceled_at is null or (public.parse_service_order_instant(orders.canceled_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
      ) as actionable_at_start,
      technician.name as technician_name,
      technician.manager_technician_id,
      manager.name as manager_name,
      (lower(coalesce(orders.notes, '')) like '%completed exceed sla%' or lower(coalesce(orders.notes, '')) like '%exceed sla: yes%') as exceed_sla,
      (
        lower(coalesce(orders.return_phase, '')) = 'open'
        or lower(coalesce(orders.status, '')) = 'return_request'
        or lower(coalesce(orders.zamil_status, '')) like '%return%'
      ) and lower(coalesce(orders.status, '')) not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded') as return_open,
      (
        orders.return_deadline is not null
        and public.parse_service_order_date(orders.return_deadline::text) < p_operational_date
        and lower(coalesce(orders.status, '')) not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded')
      ) as return_overdue,
      (
        coalesce(orders.zamil_status, '') <> ''
        and (lower(orders.status) in ('completed', 'canceled', 'cancelled', 'returned', 'refunded'))
          <> (lower(orders.zamil_status) similar to '%(completed|canceled|cancelled|returned|refunded)%')
      ) as status_mismatch
    from public.service_orders orders
    left join public.technicians technician on technician.id = orders.technician_id
    left join public.technicians manager on manager.id = technician.manager_technician_id
      and manager.team_role = 'manager'
      and manager.manager_technician_id is null
    where (
      coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) = p_operational_date
      or (
        coalesce(orders.scheduled_date, orders.preferred_date, (orders.created_at at time zone 'Asia/Riyadh')::date) < p_operational_date
        and (orders.completed_at is null or (public.parse_service_order_instant(orders.completed_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
        and (orders.canceled_at is null or (public.parse_service_order_instant(orders.canceled_at::text) at time zone 'Asia/Riyadh')::date >= p_operational_date)
      )
      or (
        lower(coalesce(orders.priority, '')) in ('urgent', 'emergency', 'عاجل', 'طارئ')
        and (orders.created_at at time zone 'Asia/Riyadh')::date = p_operational_date
      )
    )
    order by effective_date, orders.id
    limit p_limit
  ) source;

  return jsonb_build_object(
    'operationalDate', p_operational_date,
    'candidateCount', v_count,
    'ownershipMode', 'current_hierarchy_reconstruction',
    'orders', v_orders
  );
end;
$$;

revoke all on function public.read_daily_manager_performance_input(date, integer) from public, anon, authenticated;
grant execute on function public.read_daily_manager_performance_input(date, integer) to service_role;

