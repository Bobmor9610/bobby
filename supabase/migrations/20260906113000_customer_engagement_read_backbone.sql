create index if not exists customer_interactions_global_timeline_idx
  on public.customer_interactions (occurred_at desc, id desc);

create index if not exists customer_follow_ups_workspace_open_due_idx
  on public.customer_follow_ups (due_at, id, assigned_user_id)
  where status = 'open';

create or replace function public.is_customer_engagement_actor(
  p_actor_user_id bigint,
  p_actor_role text,
  p_allowed_roles text[]
)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.users actor
    where actor.id = p_actor_user_id
      and actor.status = 'active'
      and lower(btrim(coalesce(p_actor_role, ''))) = any (p_allowed_roles)
      and (
        actor.role = lower(btrim(coalesce(p_actor_role, '')))
        or exists (
          select 1
          from public.user_workspace_roles workspace_role
          where workspace_role.user_id = actor.id
            and workspace_role.role = lower(btrim(coalesce(p_actor_role, '')))
        )
      )
  );
$$;

create or replace function public.read_customer_engagement_summary(
  p_actor_user_id bigint,
  p_actor_role text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_today date := (current_timestamp at time zone 'Asia/Riyadh')::date;
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_result jsonb;
begin
  if not public.is_customer_engagement_actor(
    p_actor_user_id,
    v_role,
    array['admin', 'customer_service', 'operations_manager']::text[]
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;

  select pg_catalog.jsonb_build_object(
    'generated_at', current_timestamp,
    'operational_date', v_today,
    'mine', pg_catalog.jsonb_build_object(
      'overdue', count(*) filter (
        where follow_up.assigned_user_id = p_actor_user_id
          and (follow_up.due_at at time zone 'Asia/Riyadh')::date < v_today
      ),
      'today', count(*) filter (
        where follow_up.assigned_user_id = p_actor_user_id
          and (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today
      ),
      'tomorrow', count(*) filter (
        where follow_up.assigned_user_id = p_actor_user_id
          and (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today + 1
      ),
      'upcoming', count(*) filter (
        where follow_up.assigned_user_id = p_actor_user_id
          and (follow_up.due_at at time zone 'Asia/Riyadh')::date > v_today + 1
      ),
      'urgent', count(*) filter (
        where follow_up.assigned_user_id = p_actor_user_id
          and follow_up.priority = 'urgent'
      ),
      'total', count(*) filter (where follow_up.assigned_user_id = p_actor_user_id)
    ),
    'workspace', pg_catalog.jsonb_build_object(
      'overdue', count(*) filter (
        where (follow_up.due_at at time zone 'Asia/Riyadh')::date < v_today
      ),
      'today', count(*) filter (
        where (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today
      ),
      'tomorrow', count(*) filter (
        where (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today + 1
      ),
      'upcoming', count(*) filter (
        where (follow_up.due_at at time zone 'Asia/Riyadh')::date > v_today + 1
      ),
      'urgent', count(*) filter (where follow_up.priority = 'urgent'),
      'total', count(*)
    )
  ) into v_result
  from public.customer_follow_ups follow_up
  join public.users assignee on assignee.id = follow_up.assigned_user_id
  where follow_up.status = 'open'
    and assignee.status = 'active'
    and (
      assignee.role in ('admin', 'customer_service')
      or exists (
        select 1
        from public.user_workspace_roles assignee_role
        where assignee_role.user_id = assignee.id
          and assignee_role.role in ('admin', 'customer_service')
      )
    );

  return coalesce(v_result, '{}'::jsonb);
end;
$$;

create or replace function public.list_customer_engagement_follow_ups(
  p_actor_user_id bigint,
  p_actor_role text,
  p_scope text default 'mine',
  p_due text default 'all',
  p_before_due_at timestamptz default null,
  p_before_id bigint default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_today date := (current_timestamp at time zone 'Asia/Riyadh')::date;
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_scope text := lower(btrim(coalesce(p_scope, 'mine')));
  v_due text := lower(btrim(coalesce(p_due, 'all')));
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows jsonb;
begin
  if not public.is_customer_engagement_actor(
    p_actor_user_id,
    v_role,
    array['admin', 'customer_service', 'operations_manager']::text[]
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;
  if v_scope not in ('mine', 'workspace')
     or v_due not in ('all', 'overdue', 'today', 'tomorrow', 'upcoming')
     or (p_before_due_at is null) <> (p_before_id is null)
     or coalesce(p_before_id, 1) <= 0 then
    raise exception using errcode = '22023', message = 'CUSTOMER_ENGAGEMENT_READ_INVALID';
  end if;

  with page as (
    select
      follow_up.*,
      assignee.name as assignee_name,
      coalesce(
        nullif(order_row.request_number, ''),
        nullif(order_row.external_order_id, ''),
        nullif(order_row.external_work_order_id, ''),
        complaint.reference,
        school.site_code,
        '—'
      ) as subject_reference,
      coalesce(order_row.customer_name, complaint.customer_name, school.name, '—') as subject_name,
      case
        when order_row.id is not null then right(regexp_replace(coalesce(order_row.phone, ''), '[^0-9]', '', 'g'), 4)
        when complaint.id is not null then right(regexp_replace(coalesce(complaint.customer_phone, ''), '[^0-9]', '', 'g'), 4)
        else right(regexp_replace(coalesce(school.contact_phone, ''), '[^0-9]', '', 'g'), 4)
      end as phone_last4
    from public.customer_follow_ups follow_up
    join public.users assignee on assignee.id = follow_up.assigned_user_id
    left join public.service_orders order_row on order_row.id = follow_up.service_order_id
    left join public.complaint_cases complaint on complaint.id = follow_up.complaint_case_id
    left join public.project_sites school
      on school.id = follow_up.project_site_id
     and school.project_id = follow_up.project_id
     and school.site_type = 'school'
    where follow_up.status = 'open'
      and assignee.status = 'active'
      and (
        assignee.role in ('admin', 'customer_service')
        or exists (
          select 1 from public.user_workspace_roles assignee_role
          where assignee_role.user_id = assignee.id
            and assignee_role.role in ('admin', 'customer_service')
        )
      )
      and (v_scope = 'workspace' or follow_up.assigned_user_id = p_actor_user_id)
      and (
        v_due = 'all'
        or (v_due = 'overdue' and (follow_up.due_at at time zone 'Asia/Riyadh')::date < v_today)
        or (v_due = 'today' and (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today)
        or (v_due = 'tomorrow' and (follow_up.due_at at time zone 'Asia/Riyadh')::date = v_today + 1)
        or (v_due = 'upcoming' and (follow_up.due_at at time zone 'Asia/Riyadh')::date > v_today + 1)
      )
      and (
        p_before_due_at is null
        or (follow_up.due_at, follow_up.id) > (p_before_due_at, p_before_id)
      )
    order by follow_up.due_at asc, follow_up.id asc
    limit v_limit + 1
  ), numbered as (
    select page.*, row_number() over (order by page.due_at asc, page.id asc) as page_row
    from page
  )
  select pg_catalog.jsonb_build_object(
    'results', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', numbered.id,
        'version', numbered.version,
        'due_at', numbered.due_at,
        'reason', numbered.reason,
        'priority', numbered.priority,
        'assigned_user_id', numbered.assigned_user_id,
        'assignee_name', numbered.assignee_name,
        'service_order_id', numbered.service_order_id,
        'complaint_case_id', numbered.complaint_case_id,
        'project_id', numbered.project_id,
        'project_site_id', numbered.project_site_id,
        'subject_reference', numbered.subject_reference,
        'subject_name', numbered.subject_name,
        'contact_phone_last4', numbered.phone_last4
      ) order by numbered.due_at asc, numbered.id asc
    ) filter (where numbered.page_row <= v_limit), '[]'::jsonb),
    'has_more', count(*) > v_limit
  ) into v_rows
  from numbered;

  return coalesce(v_rows, pg_catalog.jsonb_build_object('results', '[]'::jsonb, 'has_more', false));
end;
$$;

create or replace function public.list_customer_engagement_timeline(
  p_actor_user_id bigint,
  p_actor_role text,
  p_before_occurred_at timestamptz default null,
  p_before_id bigint default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_role text := lower(btrim(coalesce(p_actor_role, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_rows jsonb;
begin
  if not public.is_customer_engagement_actor(
    p_actor_user_id,
    v_role,
    array['admin', 'customer_service', 'operations_manager']::text[]
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;
  if (p_before_occurred_at is null) <> (p_before_id is null)
     or coalesce(p_before_id, 1) <= 0 then
    raise exception using errcode = '22023', message = 'CUSTOMER_ENGAGEMENT_READ_INVALID';
  end if;

  with page as (
    select
      interaction.*,
      actor.name as actor_name,
      coalesce(
        nullif(order_row.request_number, ''),
        nullif(order_row.external_order_id, ''),
        nullif(order_row.external_work_order_id, ''),
        complaint.reference,
        school.site_code,
        '—'
      ) as subject_reference,
      coalesce(order_row.customer_name, complaint.customer_name, school.name, '—') as subject_name
    from public.customer_interactions interaction
    join public.users actor on actor.id = interaction.actor_user_id
    left join public.service_orders order_row on order_row.id = interaction.service_order_id
    left join public.complaint_cases complaint on complaint.id = interaction.complaint_case_id
    left join public.project_sites school
      on school.id = interaction.project_site_id
     and school.project_id = interaction.project_id
     and school.site_type = 'school'
    where p_before_occurred_at is null
       or (interaction.occurred_at, interaction.id) < (p_before_occurred_at, p_before_id)
    order by interaction.occurred_at desc, interaction.id desc
    limit v_limit + 1
  ), numbered as (
    select page.*, row_number() over (order by page.occurred_at desc, page.id desc) as page_row
    from page
  )
  select pg_catalog.jsonb_build_object(
    'results', coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', numbered.id,
        'service_order_id', numbered.service_order_id,
        'complaint_case_id', numbered.complaint_case_id,
        'project_id', numbered.project_id,
        'project_site_id', numbered.project_site_id,
        'channel', numbered.channel,
        'direction', numbered.direction,
        'outcome', numbered.outcome,
        'contact_person_name', numbered.contact_person_name,
        'contact_phone_last4', numbered.contact_phone_last4,
        'public_note', numbered.public_note,
        'actor_user_id', numbered.actor_user_id,
        'actor_name', numbered.actor_name,
        'occurred_at', numbered.occurred_at,
        'subject_reference', numbered.subject_reference,
        'subject_name', numbered.subject_name
      ) order by numbered.occurred_at desc, numbered.id desc
    ) filter (where numbered.page_row <= v_limit), '[]'::jsonb),
    'has_more', count(*) > v_limit
  ) into v_rows
  from numbered;

  return coalesce(v_rows, pg_catalog.jsonb_build_object('results', '[]'::jsonb, 'has_more', false));
end;
$$;

create or replace function public.guard_customer_follow_up_assignee()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.users assignee
    where assignee.id = new.assigned_user_id
      and assignee.status = 'active'
      and (
        assignee.role in ('admin', 'customer_service')
        or exists (
          select 1 from public.user_workspace_roles workspace_role
          where workspace_role.user_id = assignee.id
            and workspace_role.role in ('admin', 'customer_service')
        )
      )
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_FOLLOW_UP_ASSIGNEE_INVALID';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_customer_follow_ups_assignee_guard on public.customer_follow_ups;
create trigger trg_customer_follow_ups_assignee_guard
before insert or update of assigned_user_id on public.customer_follow_ups
for each row execute function public.guard_customer_follow_up_assignee();

revoke all on function public.is_customer_engagement_actor(bigint, text, text[]) from public, anon, authenticated;
revoke all on function public.read_customer_engagement_summary(bigint, text) from public, anon, authenticated;
revoke all on function public.list_customer_engagement_follow_ups(bigint, text, text, text, timestamptz, bigint, integer) from public, anon, authenticated;
revoke all on function public.list_customer_engagement_timeline(bigint, text, timestamptz, bigint, integer) from public, anon, authenticated;
revoke all on function public.guard_customer_follow_up_assignee() from public, anon, authenticated;

grant execute on function public.is_customer_engagement_actor(bigint, text, text[]) to service_role;
grant execute on function public.read_customer_engagement_summary(bigint, text) to service_role;
grant execute on function public.list_customer_engagement_follow_ups(bigint, text, text, text, timestamptz, bigint, integer) to service_role;
grant execute on function public.list_customer_engagement_timeline(bigint, text, timestamptz, bigint, integer) to service_role;
grant execute on function public.guard_customer_follow_up_assignee() to service_role;
