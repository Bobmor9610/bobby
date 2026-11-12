-- Reuse the leased/replayed push outbox for all Worker-created notifications.
-- This transaction owns notification + delivery intent; it does not replace
-- the existing transaction contracts of service-order commands.
-- Arrival deduplication probes this exact predicate for each recipient. The
-- existing user/role/id index scanned 20,000 synthetic rows on a missing-order
-- probe; the partial index reduced that probe to an indexed lookup.
create index notifications_arrival_lookup_idx
  on public.notifications(related_order_id, user_id, target_role)
  where kind in ('new_order', 'new_order_today', 'task_received');

create function public.create_operational_notification(
  p_user_id bigint,
  p_title text,
  p_body text,
  p_kind text default 'info',
  p_related_order_id bigint default null,
  p_target_role text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  notification_id bigint;
  outbox_id bigint;
begin
  if p_user_id is null or p_user_id <= 0 or coalesce(length(p_title), 0) = 0 then
    raise exception 'Invalid notification' using errcode = '22023';
  end if;
  if p_target_role not in ('', 'admin', 'operations_manager', 'technician', 'customer_service', 'excel_uploader') then
    raise exception 'Invalid notification role' using errcode = '22023';
  end if;
  -- Intake callers and the database intake trigger share one arrival event.
  -- The order row lock serializes arrivals without a historical unique index
  -- that would fail on old duplicate notifications.
  if p_related_order_id is not null and ((p_target_role = 'operations_manager' and p_kind in ('new_order', 'new_order_today')) or (p_target_role = 'technician' and p_kind = 'task_received')) then
    perform 1 from public.service_orders where id = p_related_order_id for update;
    select n.id, o.id into notification_id, outbox_id
      from public.notifications n
      left join public.assignment_push_outbox o on o.notification_id = n.id
      where n.user_id = p_user_id and n.target_role = p_target_role
        and n.related_order_id = p_related_order_id and n.kind in ('new_order', 'new_order_today', 'task_received')
        and ((p_kind = 'task_received' and n.kind = 'task_received') or (p_kind in ('new_order', 'new_order_today') and n.kind in ('new_order', 'new_order_today')))
      order by n.id desc limit 1;
    if notification_id is not null then
      return jsonb_build_object('notificationId', notification_id, 'outboxId', outbox_id, 'existing', true);
    end if;
  end if;
  insert into public.notifications(user_id, title, body, kind, related_order_id, is_read, target_role)
    values (p_user_id, p_title, p_body, p_kind, p_related_order_id, false, p_target_role)
    returning id into notification_id;
  insert into public.assignment_push_outbox(notification_id, user_id, payload_json)
    values (notification_id, p_user_id, jsonb_build_object(
      'title', p_title, 'body', p_body, 'kind', p_kind,
      'notificationId', notification_id, 'relatedOrderId', p_related_order_id,
      'role', p_target_role, 'tag', 'notification-' || notification_id
    )) returning id into outbox_id;
  return jsonb_build_object('notificationId', notification_id, 'outboxId', outbox_id);
end;
$$;

revoke all on function public.create_operational_notification(bigint, text, text, text, bigint, text)
  from public, anon, authenticated;
grant execute on function public.create_operational_notification(bigint, text, text, text, bigint, text)
  to service_role;

-- Runs even when a bulk import deliberately suppresses application-level
-- per-row notifications. Arrival and its durable delivery intent commit with
-- the order, and retries of the same persisted order cannot replay INSERT.
create function public.notify_operational_order_event()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  recipient record;
  task_date date;
  reference text;
  same_day boolean;
  manager_user_id bigint;
begin
  reference := coalesce(nullif(btrim(new.external_order_id), ''), new.request_number, new.id::text);
    select m.user_id into manager_user_id
      from public.technicians t
      join public.technicians m on m.id = coalesce(t.manager_technician_id, t.id)
      join public.users u on u.id = m.user_id
      where t.id = new.technician_id and m.team_role = 'manager'
        and m.manager_technician_id is null and u.status = 'active'
        and (u.role = 'technician' or exists (
          select 1 from public.user_workspace_roles r where r.user_id = u.id and r.role = 'technician'
        ));
  if tg_op = 'INSERT' then
    if new.status in ('completed', 'canceled', 'returned', 'refunded') then return new; end if;
    task_date := coalesce(new.scheduled_date, new.preferred_date);
    same_day := coalesce(task_date = (now() at time zone 'Asia/Riyadh')::date, false);
    for recipient in
      select u.id from public.users u where u.status = 'active' and (
        u.role = 'operations_manager' or exists (
          select 1 from public.user_workspace_roles r where r.user_id = u.id and r.role = 'operations_manager'
        )
      )
    loop
      perform public.create_operational_notification(recipient.id,
        case when same_day then 'Urgent: new task due today' else 'New task awaiting operations' end,
        'SO ID ' || reference || ', task date: ' || coalesce(task_date::text, 'not scheduled') || case when same_day then '. Action is required today.' else '.' end,
        case when same_day then 'new_order_today' else 'new_order' end, new.id, 'operations_manager');
    end loop;
    for recipient in
      select u.id from public.technicians t join public.users u on u.id = t.user_id
        where t.id = new.technician_id and u.status = 'active' and (
          u.role = 'technician' or exists (select 1 from public.user_workspace_roles r where r.user_id = u.id and r.role = 'technician')
        )
      union select manager_user_id where manager_user_id is not null
    loop
      perform public.create_operational_notification(recipient.id,
        'New task received', 'A new task has been assigned to you or your team: SO ID ' || reference || '.',
        'task_received', new.id, 'technician');
    end loop;
  elsif new.status is distinct from old.status then
    -- The manager's relationship is persisted, never supplied by the browser.
    if manager_user_id is not null then
      perform public.create_operational_notification(manager_user_id,
        case when new.status in ('suspended', 'rescheduled') then 'Team task blocked' else 'Team task updated' end,
        'SO ID ' || reference || ': ' || new.status || case when new.status in ('suspended', 'rescheduled') then '. Reason: ' || coalesce(nullif(new.suspension_reason, ''), 'not specified') || case when coalesce(new.suspension_note, '') <> '' then '. ' || new.suspension_note else '' end else '' end,
        'team_status_update', new.id, 'technician');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.notify_operational_order_event() from public, anon, authenticated;
grant execute on function public.notify_operational_order_event() to service_role;
create trigger operational_order_notifications
  after insert or update of status on public.service_orders
  for each row execute function public.notify_operational_order_event();
