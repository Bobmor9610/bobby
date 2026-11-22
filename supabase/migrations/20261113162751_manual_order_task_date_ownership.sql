-- Internal appointments follow the local schedule; provider note precedence is preserved.
-- No rows or authorization grants are broadened. Forward replacement of the existing summary.
create or replace function public.get_technician_workspace_summary(
  p_user_id bigint,
  p_operational_date date
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  result jsonb;
begin
  if p_user_id is null or p_user_id <= 0 then
    raise exception 'Technician user is required' using errcode = '22023';
  end if;
  if p_operational_date is null then
    raise exception 'Operational date is required' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.technicians t
    join public.users u on u.id = t.user_id and u.status = 'active'
    where t.user_id = p_user_id
      and t.status <> 'inactive'
  ) then
    raise exception 'Technician profile not found' using errcode = 'P0002';
  end if;

  with actor as materialized (
    select
      t.id,
      t.team_role = 'manager' and t.manager_technician_id is null as is_regional_lead
    from public.technicians t
    join public.users u on u.id = t.user_id and u.status = 'active'
    where t.user_id = p_user_id
      and t.status <> 'inactive'
    limit 1
  ),
  scoped_technicians as materialized (
    select t.id, t.excel_technician_code
    from public.technicians t
    join actor a on t.id = a.id
      or (a.is_regional_lead and t.team_role = 'member' and t.manager_technician_id = a.id)
    where t.status <> 'inactive'
  ),
  scoped_codes as materialized (
    select distinct
      upper(btrim(code)) as full_code,
      upper(regexp_replace(btrim(code), '^.*-', '')) as short_code
    from scoped_technicians st
    cross join lateral regexp_split_to_table(coalesce(st.excel_technician_code, ''), ',') code
    where btrim(code) <> ''
  ),
  owned_orders as materialized (
    select
      so.id,
      so.technician_id,
      lower(btrim(coalesce(so.status, ''))) as status,
      lower(btrim(coalesce(so.return_phase, ''))) as return_phase,
      lower(btrim(coalesce(so.zamil_status, ''))) as zamil_status,
      lower(btrim(coalesce(so.zamil_closure_status, ''))) as closure_status,
      so.warehouse_received_at,
      greatest(coalesce(so.ac_count, 0), 0) as device_count,
      coalesce(
        case when so.closure_policy = 'internal_direct'
          then coalesce(so.scheduled_date, so.preferred_date) end,
        case
          when substring(so.notes from '(?im)^Installation date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})') is not null
            then to_date(substring(so.notes from '(?im)^Installation date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})'), 'YYYY-MM-DD')
        end,
        so.scheduled_date,
        so.preferred_date,
        case
          when substring(so.notes from '(?im)^Delivery date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})') is not null
            then to_date(substring(so.notes from '(?im)^Delivery date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})'), 'YYYY-MM-DD')
        end,
        case
          when substring(so.notes from '(?im)^Pickup date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})') is not null
            then to_date(substring(so.notes from '(?im)^Pickup date\s*:\s*([0-9]{4}-[0-9]{1,2}-[0-9]{1,2})'), 'YYYY-MM-DD')
        end,
        (so.created_at at time zone 'UTC')::date
      ) as task_date
    from (
      select direct_order.*
      from public.service_orders direct_order
      where direct_order.technician_id in (select id from scoped_technicians)

      union all

      select imported_order.*
      from public.service_orders imported_order
      where imported_order.technician_id is null
        and (
          imported_order.status in ('canceled', 'return_request')
          or imported_order.return_phase in ('open', 'resolved', 'canceled')
          or lower(coalesce(imported_order.zamil_status, '')) like '%return%'
          or lower(coalesce(imported_order.zamil_status, '')) like '%partial%'
          or lower(coalesce(imported_order.notes, '')) like '%excel status: return request%'
          or lower(coalesce(imported_order.notes, '')) like '%excel status: partially completed%'
        )
        and exists (
          select 1
          from scoped_codes sc
          where upper(btrim(substring(imported_order.notes from '(?im)^Tech ID\s*:\s*([^\r\n]+)'))) = sc.full_code
             or upper(btrim(substring(imported_order.notes from '(?im)^Tech Code\s*:\s*([^\r\n]+)'))) = sc.short_code
        )
    ) so
  ),
  classified as materialized (
    select
      oo.*,
      oo.status not in ('completed', 'canceled', 'cancelled') as is_active,
      (
        oo.status = 'return_request'
        or oo.return_phase = 'open'
        or (
          oo.zamil_status like '%return%'
          and oo.zamil_status not like '%return completed%'
        )
      ) and oo.status not in ('completed', 'canceled', 'cancelled', 'returned', 'refunded') as is_open_return
    from owned_orders oo
  )
  select jsonb_build_object(
    'operationalDate', p_operational_date,
    'isRegionalLead', coalesce((select is_regional_lead from actor), false),
    'activeOrders', count(*) filter (where is_active),
    'todayOrders', count(*) filter (where is_active and task_date = p_operational_date),
    'todayDevices', coalesce(sum(device_count) filter (where is_active and task_date = p_operational_date), 0),
    'tomorrowOrders', count(*) filter (where is_active and task_date = p_operational_date + 1),
    'weekOrders', count(*) filter (
      where is_active and task_date between p_operational_date and p_operational_date + 6
    ),
    'followUpOrders', count(*) filter (
      where is_active and (
        is_open_return
        or status in ('suspended', 'rescheduled', 'in_transit')
        or closure_status in ('requested', 'otp_submitted')
        or task_date < p_operational_date
      )
    ),
    'openReturns', count(*) filter (where is_open_return),
    'completedOrders', count(*) filter (where status = 'completed'),
    'warehouseNotReceived', count(*) filter (where is_active and warehouse_received_at is null),
    'pendingDistribution', count(*) filter (
      where is_active
        and technician_id = (select id from actor where is_regional_lead)
    )
  )
  into result
  from classified;

  return coalesce(result, '{}'::jsonb);
end
$$;

revoke all on function public.get_technician_workspace_summary(bigint, date)
  from public, anon, authenticated;
grant execute on function public.get_technician_workspace_summary(bigint, date)
  to service_role;

comment on function public.get_technician_workspace_summary(bigint, date) is
  'Returns exact scoped technician dashboard counts for the actor and, for a top-level manager, direct active team members.';
