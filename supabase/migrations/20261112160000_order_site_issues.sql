-- Technician site-problem reports (owner decision 2026-11-12).
--
-- Technicians can neither request nor perform rescheduling. Instead, the assigned
-- technician or their top-level team manager reports why the work cannot proceed.
-- A report never changes the order's status, date or assignment; it is recorded,
-- posted to the order's internal chat and audited, and operations or customer
-- service resolve it (and may then reschedule through the dedicated scheduling update).
--
-- All functions are SECURITY INVOKER with an empty search_path and executable only
-- by service_role after Worker authorization; each re-checks the actor itself.
-- Errors are stable codes (message = code):
--   SITE_ISSUE_ACTOR_INVALID            inactive actor or wrong role
--   SITE_ISSUE_ORDER_NOT_FOUND          missing order or outside the actor's scope
--   SITE_ISSUE_ORDER_CLOSED             order is completed or canceled
--   SITE_ISSUE_CATEGORY_INVALID         unknown category
--   SITE_ISSUE_NOTE_REQUIRED            "other" without a note, or resolution without a note
--   SITE_ISSUE_NOTE_TOO_LONG            note longer than 1000 characters
--   SITE_ISSUE_IDEMPOTENCY_INVALID      missing idempotency key
--   SITE_ISSUE_IDEMPOTENCY_KEY_REUSED   same key, different report
--   SITE_ISSUE_NOT_FOUND                missing issue
--   SITE_ISSUE_ALREADY_RESOLVED         resolving an issue that is not open

create table public.order_site_issues (
  id bigint generated always as identity primary key,
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  technician_id bigint not null references public.technicians(id) on delete restrict,
  reported_by_user_id bigint not null references public.users(id) on delete restrict,
  reporter_role text not null check (reporter_role in ('technician', 'technician_manager')),
  category text not null check (category in (
    'customer_unreachable', 'site_not_ready', 'access_refused', 'missing_parts',
    'customer_refused', 'wrong_address', 'safety_hazard', 'other'
  )),
  note text not null default '' check (length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolved_by_user_id bigint references public.users(id) on delete restrict,
  resolved_by_role text check (resolved_by_role in ('admin', 'operations_manager', 'customer_service')),
  resolved_at timestamptz,
  resolution_note text not null default '' check (length(resolution_note) <= 1000),
  idempotency_key uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint order_site_issues_other_needs_note check (category <> 'other' or length(btrim(note)) > 0),
  constraint order_site_issues_resolution check (
    (status = 'open' and resolved_by_user_id is null and resolved_by_role is null and resolved_at is null)
    or (status = 'resolved' and resolved_by_user_id is not null and resolved_by_role is not null
        and resolved_at is not null and length(btrim(resolution_note)) > 0)
  ),
  constraint order_site_issues_idempotency unique (reported_by_user_id, idempotency_key)
);

-- Order detail lookup and the open queue (newest first).
create index order_site_issues_order_idx on public.order_site_issues (service_order_id, created_at desc, id desc);
create index order_site_issues_open_idx on public.order_site_issues (created_at desc, id desc) where status = 'open';

create or replace function public.guard_order_site_issue()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'order site issues are never deleted' using errcode = 'P0001';
  end if;
  if old.status <> 'open' or new.status <> 'resolved'
    or (to_jsonb(new) - array['status', 'resolved_by_user_id', 'resolved_by_role', 'resolved_at', 'resolution_note', 'updated_at'])
       is distinct from
       (to_jsonb(old) - array['status', 'resolved_by_user_id', 'resolved_by_role', 'resolved_at', 'resolution_note', 'updated_at'])
  then
    raise exception 'an order site issue can only move from open to resolved' using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger order_site_issues_guard
  before update or delete on public.order_site_issues
  for each row execute function public.guard_order_site_issue();

alter table public.order_site_issues enable row level security;
revoke all on public.order_site_issues from public, anon, authenticated;
grant select, insert, update on public.order_site_issues to service_role;

create or replace function public.order_site_issue_json(p_issue public.order_site_issues)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_issue.id,
    'serviceOrderId', p_issue.service_order_id,
    'technicianId', p_issue.technician_id,
    'reportedByUserId', p_issue.reported_by_user_id,
    'reportedByName', (select u.name from public.users u where u.id = p_issue.reported_by_user_id),
    'reporterRole', p_issue.reporter_role,
    'category', p_issue.category,
    'note', p_issue.note,
    'status', p_issue.status,
    'resolvedByUserId', p_issue.resolved_by_user_id,
    'resolvedByName', (select u.name from public.users u where u.id = p_issue.resolved_by_user_id),
    'resolvedByRole', p_issue.resolved_by_role,
    'resolvedAt', p_issue.resolved_at,
    'resolutionNote', p_issue.resolution_note,
    'createdAt', p_issue.created_at
  );
$$;

create or replace function public.record_order_site_issue_event(
  p_issue public.order_site_issues,
  p_action text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_body text,
  p_worker_request_id text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor public.users;
begin
  select * into actor from public.users where id = p_actor_user_id;
  insert into public.order_messages (order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, metadata_json)
  values (
    p_issue.service_order_id, p_body, 'system', 'internal', p_actor_user_id, coalesce(actor.name, ''), p_actor_role,
    jsonb_build_object('siteIssueId', p_issue.id, 'action', p_action, 'category', p_issue.category)
  );
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'order_site_issue', p_actor_user_id, coalesce(actor.name, ''), coalesce(actor.email, ''), p_actor_role,
    'service_order', p_issue.service_order_id::text, 'site-issue-' || p_issue.id, p_action,
    '{}'::jsonb, public.order_site_issue_json(p_issue),
    jsonb_build_object('workerRequestId', left(btrim(coalesce(p_worker_request_id, '')), 200)), '', ''
  );
end;
$$;

-- Internal delivery handles are returned only to the Worker, never to clients.
create or replace function public.site_issue_delivery_outbox_ids(p_issue_id bigint, p_order_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(o.id order by o.id), '[]'::jsonb)
  from public.notifications n join public.assignment_push_outbox o on o.notification_id = n.id
  where n.related_order_id = p_order_id and n.kind = 'site_issue'
    and o.payload_json->>'siteIssueId' = p_issue_id::text
    and o.status = 'pending';
$$;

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
      'أبلغ الفني عن مشكلة في موقع الطلب #' || p_order_id::text || ': ' || p_category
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

create or replace function public.resolve_order_site_issue(
  p_issue_id bigint,
  p_actor_user_id bigint,
  p_actor_role text,
  p_resolution_note text,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note text := btrim(coalesce(p_resolution_note, ''));
  target public.order_site_issues;
  updated public.order_site_issues;
begin
  if p_actor_role is null or p_actor_role not in ('admin', 'operations_manager', 'customer_service')
    or not exists (
      select 1 from public.users u
      where u.id = p_actor_user_id and u.status = 'active'
        and (u.role = p_actor_role or exists (
          select 1 from public.user_workspace_roles r where r.user_id = u.id and r.role = p_actor_role))
    )
  then
    raise exception 'SITE_ISSUE_ACTOR_INVALID';
  end if;
  if v_note = '' then
    raise exception 'SITE_ISSUE_NOTE_REQUIRED';
  end if;
  if length(v_note) > 1000 then
    raise exception 'SITE_ISSUE_NOTE_TOO_LONG';
  end if;

  select * into target from public.order_site_issues where id = p_issue_id for update;
  if not found then
    raise exception 'SITE_ISSUE_NOT_FOUND';
  end if;
  if target.status <> 'open' then
    raise exception 'SITE_ISSUE_ALREADY_RESOLVED';
  end if;

  update public.order_site_issues
  set status = 'resolved',
      resolved_by_user_id = p_actor_user_id,
      resolved_by_role = p_actor_role,
      resolved_at = now(),
      resolution_note = v_note
  where id = target.id
  returning * into updated;

  perform public.record_order_site_issue_event(
    updated, 'site_issue_resolved', p_actor_user_id, p_actor_role,
    'Site problem resolved: ' || updated.category || E'\n' || v_note,
    p_worker_request_id
  );

  return public.order_site_issue_json(updated);
end;
$$;

create or replace function public.read_order_site_issues(p_order_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(public.order_site_issue_json(i) order by i.created_at desc, i.id desc), '[]'::jsonb)
  from (select * from public.order_site_issues where service_order_id = p_order_id order by created_at desc, id desc limit 50) i;
$$;

create or replace function public.read_open_site_issues(p_limit integer default 50)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    public.order_site_issue_json(i) || jsonb_build_object(
      'orderReference', o.request_number, 'customerName', o.customer_name, 'city', o.city,
      'orderStatus', o.status, 'scheduledDate', o.scheduled_date
    ) order by i.created_at desc, i.id desc), '[]'::jsonb)
  from (
    select * from public.order_site_issues where status = 'open'
    order by created_at desc, id desc
    limit greatest(1, least(coalesce(p_limit, 50), 200))
  ) i
  join public.service_orders o on o.id = i.service_order_id;
$$;

do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'guard_order_site_issue', 'order_site_issue_json', 'record_order_site_issue_event',
      'site_issue_delivery_outbox_ids', 'report_order_site_issue', 'resolve_order_site_issue', 'read_order_site_issues', 'read_open_site_issues'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    if fn::text not like 'guard_order_site_issue%' then
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end;
$$;
