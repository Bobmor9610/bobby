-- Site issue inbox and push text use the Arabic category label, as the Worker did
-- before delivery moved into the report transaction (20261112160000). That migration
-- is already applied on Staging and stays unchanged; this one only replaces the
-- notification wording. No table, grant or data change; existing rows keep their text.

create or replace function public.site_issue_category_label(p_category text)
returns text language sql immutable set search_path = '' as $$
  select case p_category
    when 'customer_unreachable' then 'العميل لا يرد / غير موجود'
    when 'site_not_ready' then 'الموقع غير جاهز'
    when 'access_refused' then 'تعذر الدخول للموقع'
    when 'missing_parts' then 'نقص قطع أو معدات'
    when 'customer_refused' then 'العميل رفض التنفيذ'
    when 'wrong_address' then 'العنوان غير صحيح'
    when 'safety_hazard' then 'خطر على السلامة'
    when 'other' then 'سبب آخر'
    else p_category
  end;
$$;

revoke all on function public.site_issue_category_label(text) from public, anon, authenticated;
grant execute on function public.site_issue_category_label(text) to service_role;

create or replace function public.report_order_site_issue(
  p_order_id bigint,
  p_actor_user_id bigint,
  p_category text,
  p_note text,
  p_idempotency_key uuid,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  categories constant text[] := array[
    'customer_unreachable', 'site_not_ready', 'access_refused', 'missing_parts',
    'customer_refused', 'wrong_address', 'safety_hazard', 'other'
  ];
  v_note text := btrim(coalesce(p_note, ''));
  current_order record;
  actor_technician public.technicians;
  v_role text;
  existing public.order_site_issues;
  created public.order_site_issues;
  recipient record;
  delivery jsonb;
begin
  if p_idempotency_key is null then
    raise exception 'SITE_ISSUE_IDEMPOTENCY_INVALID';
  end if;
  if p_category is null or not (p_category = any(categories)) then
    raise exception 'SITE_ISSUE_CATEGORY_INVALID';
  end if;
  if length(v_note) > 1000 then
    raise exception 'SITE_ISSUE_NOTE_TOO_LONG';
  end if;
  if p_category = 'other' and v_note = '' then
    raise exception 'SITE_ISSUE_NOTE_REQUIRED';
  end if;
  if not exists (
    select 1 from public.users u
    where u.id = p_actor_user_id and u.status = 'active'
      and (u.role = 'technician' or exists (
        select 1 from public.user_workspace_roles r where r.user_id = u.id and r.role = 'technician'))
  ) then
    raise exception 'SITE_ISSUE_ACTOR_INVALID';
  end if;

  -- Serialize identical reporter/key retries before the existence check. A losing
  -- concurrent request sees the committed result instead of a unique violation.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'site-issue:' || p_actor_user_id::text || ':' || p_idempotency_key::text, 0));
  select * into existing from public.order_site_issues
  where reported_by_user_id = p_actor_user_id and idempotency_key = p_idempotency_key;
  if found then
    if existing.service_order_id = p_order_id and existing.category = p_category and existing.note = v_note then
      return public.order_site_issue_json(existing) || jsonb_build_object('replayed', true, 'deliveryOutboxIds', public.site_issue_delivery_outbox_ids(existing.id, existing.service_order_id));
    end if;
    raise exception 'SITE_ISSUE_IDEMPOTENCY_KEY_REUSED';
  end if;

  select o.id, o.status, o.technician_id into current_order from public.service_orders o where o.id = p_order_id for update;
  if not found or current_order.technician_id is null then
    raise exception 'SITE_ISSUE_ORDER_NOT_FOUND';
  end if;

  -- Same actor rule as closure: the assigned technician, or the top-level manager of
  -- the direct team member the order is assigned to.
  select * into actor_technician from public.technicians t
  where t.user_id = p_actor_user_id and t.status in ('available', 'busy')
  order by t.id limit 1;
  if not found then
    raise exception 'SITE_ISSUE_ORDER_NOT_FOUND';
  end if;
  if current_order.technician_id = actor_technician.id then
    v_role := 'technician';
  elsif exists (
    select 1 from public.technicians member
    join public.technicians manager on manager.id = member.manager_technician_id
    where member.id = current_order.technician_id
      and member.team_role = 'member'
      and manager.id = actor_technician.id
      and manager.team_role = 'manager'
      and manager.manager_technician_id is null
  ) then
    v_role := 'technician_manager';
  else
    raise exception 'SITE_ISSUE_ORDER_NOT_FOUND';
  end if;

  if current_order.status in ('completed', 'canceled') then
    raise exception 'SITE_ISSUE_ORDER_CLOSED';
  end if;

  insert into public.order_site_issues (
    service_order_id, technician_id, reported_by_user_id, reporter_role, category, note, idempotency_key
  ) values (
    current_order.id, current_order.technician_id, p_actor_user_id, v_role, p_category, v_note, p_idempotency_key
  )
  returning * into created;

  perform public.record_order_site_issue_event(
    created, 'site_issue_reported', p_actor_user_id, v_role,
    'Site problem reported: ' || p_category || case when v_note <> '' then E'\n' || v_note else '' end,
    p_worker_request_id
  );

  -- Inbox and durable push intent commit with the report. One recipient per user,
  -- including workspace roles, even when a user has several management roles.
  for recipient in
    select distinct on (u.id) u.id, r.role
    from public.users u
    cross join lateral (
      select u.role union select w.role from public.user_workspace_roles w where w.user_id = u.id
    ) r
    where u.status = 'active' and r.role in ('admin', 'operations_manager', 'customer_service')
    order by u.id, case r.role when 'admin' then 1 when 'operations_manager' then 2 else 3 end
  loop
    delivery := public.create_operational_notification(
      recipient.id, 'مشكلة في موقع العمل',
      'أبلغ الفني عن مشكلة في موقع الطلب #' || p_order_id::text || ': ' || public.site_issue_category_label(p_category)
        || case when v_note <> '' then ' — ' || v_note else '' end,
      'site_issue', p_order_id, recipient.role);
    update public.assignment_push_outbox
      set payload_json = payload_json || jsonb_build_object('siteIssueId', created.id)
      where id = (delivery->>'outboxId')::bigint;
  end loop;
  return public.order_site_issue_json(created) || jsonb_build_object('replayed', false,
    'deliveryOutboxIds', public.site_issue_delivery_outbox_ids(created.id, created.service_order_id));
end;
$$;
