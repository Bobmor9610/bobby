alter table public.users
  add column if not exists must_change_password boolean not null default true,
  add column if not exists password_changed_at timestamptz;

-- Legacy application-only identities cannot use the Supabase password-change
-- endpoint. Managed Supabase identities are rotated once after this release.
update public.users
set must_change_password = (
  auth_user_id is not null
  and lower(email) not like 'e2e.%@staging.kumeelalnahab.com'
)
where must_change_password is distinct from (
  auth_user_id is not null
  and lower(email) not like 'e2e.%@staging.kumeelalnahab.com'
);

comment on column public.users.must_change_password is
  'When true, the authenticated account is restricted to session, logout, refresh, and password-change routes.';

comment on column public.users.password_changed_at is
  'Last successful completion of the application-managed Supabase password-change flow.';

create or replace function public.complete_user_password_change(
  p_user_id bigint,
  p_auth_user_id uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  updated_user public.users%rowtype;
begin
  update public.users
  set must_change_password = false,
      password_changed_at = clock_timestamp(),
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
    and auth_user_id = p_auth_user_id
    and status = 'active'
  returning * into updated_user;

  if updated_user.id is null then
    raise exception 'Active managed user not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'userId', updated_user.id,
    'mustChangePassword', updated_user.must_change_password,
    'passwordChangedAt', updated_user.password_changed_at,
    'sessionVersion', updated_user.session_version
  );
end
$$;

revoke all on function public.complete_user_password_change(bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.complete_user_password_change(bigint, uuid)
  to service_role;

create or replace function public.require_user_password_change(
  p_user_id bigint,
  p_auth_user_id uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.users
  set must_change_password = true,
      password_changed_at = null,
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
    and auth_user_id = p_auth_user_id
    and status = 'active';

  if not found then
    raise exception 'Active managed user not found' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function public.require_user_password_change(bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.require_user_password_change(bigint, uuid)
  to service_role;

create or replace function public.set_service_order_warehouse_receipt(
  p_order_id bigint,
  p_manager_user_id bigint,
  p_received boolean
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  manager_row public.technicians%rowtype;
  order_row public.service_orders%rowtype;
  changed_at timestamptz := clock_timestamp();
  previous_received boolean;
begin
  if p_received is null then
    raise exception 'received must be a boolean' using errcode = '22023';
  end if;

  select technician.* into manager_row
  from public.technicians technician
  where technician.user_id = p_manager_user_id
    and technician.team_role = 'manager'
    and technician.manager_technician_id is null
    and technician.status <> 'inactive';

  if manager_row.id is null then
    raise exception 'Regional technician manager access required' using errcode = '42501';
  end if;

  select service_order.* into order_row
  from public.service_orders service_order
  where service_order.id = p_order_id
  for update;

  if order_row.id is null then
    raise exception 'Order not found' using errcode = 'P0002';
  end if;

  if order_row.technician_id is null or not exists (
    select 1
    from public.technicians scoped
    where scoped.id = order_row.technician_id
      and scoped.status <> 'inactive'
      and (
        scoped.id = manager_row.id
        or (
          scoped.team_role = 'member'
          and scoped.manager_technician_id = manager_row.id
        )
      )
  ) then
    raise exception 'Order access denied' using errcode = '42501';
  end if;

  if order_row.status in ('completed', 'canceled', 'cancelled') then
    raise exception 'Closed orders cannot change warehouse receipt' using errcode = '55000';
  end if;

  previous_received := order_row.warehouse_received_at is not null;
  if previous_received = p_received then
    return jsonb_build_object(
      'orderId', order_row.id,
      'changed', false,
      'received', previous_received
    );
  end if;

  update public.service_orders
  set warehouse_received_at = case when p_received then changed_at else null end,
      warehouse_received_by_user_id = case when p_received then p_manager_user_id else null end,
      audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(
        jsonb_build_object(
          'type', 'warehouse_receipt',
          'actor', 'technician_manager',
          'actorUserId', p_manager_user_id,
          'received', p_received,
          'message', case
            when p_received then 'أكد مدير الفنيين استلام الطلب من المستودع'
            else 'ألغى مدير الفنيين تأكيد استلام الطلب من المستودع'
          end,
          'createdAt', changed_at
        )
      ),
      updated_at = changed_at
  where id = order_row.id;

  return jsonb_build_object(
    'orderId', order_row.id,
    'changed', true,
    'previousReceived', previous_received,
    'received', p_received,
    'changedAt', changed_at
  );
end
$$;

revoke all on function public.set_service_order_warehouse_receipt(bigint, bigint, boolean)
  from public, anon, authenticated;
grant execute on function public.set_service_order_warehouse_receipt(bigint, bigint, boolean)
  to service_role;

drop function if exists public.get_technician_manager_team_summary(bigint);

create function public.get_technician_manager_team_summary(p_manager_user_id bigint)
returns table (
  technician_id bigint,
  user_id bigint,
  technician_name text,
  technician_status text,
  team_role text,
  email text,
  phone text,
  notes text,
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
      t.team_role,
      u.email,
      t.phone,
      t.notes,
      coalesce(t.coverage_json::jsonb, '[]'::jsonb) as coverage_json
    from public.technicians t
    join public.users u on u.id = t.user_id and u.status = 'active'
    join manager_row m
      on t.id = m.id
      or (t.team_role = 'member' and t.manager_technician_id = m.id)
    where t.status <> 'inactive'
  ),
  order_counts as (
    select
      so.technician_id,
      count(*) filter (where so.status not in ('completed', 'canceled', 'cancelled')) as active_order_count,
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
    tr.team_role,
    tr.email,
    tr.phone,
    tr.notes,
    tr.coverage_json,
    coalesce(oc.active_order_count, 0),
    coalesce(oc.follow_up_order_count, 0),
    coalesce(pc.project_site_count, 0)
  from team_rows tr
  left join order_counts oc on oc.technician_id = tr.id
  left join project_counts pc on pc.user_id = tr.user_id
  order by case when tr.id = (select id from manager_row) then 0 else 1 end, tr.name, tr.id
$$;

revoke all on function public.get_technician_manager_team_summary(bigint)
  from public, anon, authenticated;
grant execute on function public.get_technician_manager_team_summary(bigint)
  to service_role;
