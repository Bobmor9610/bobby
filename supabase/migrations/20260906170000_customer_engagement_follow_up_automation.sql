alter table public.customer_follow_ups
  add column if not exists automation_rule text,
  add column if not exists automation_key text;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conname = 'customer_follow_ups_automation_pair'
      and conrelid = 'public.customer_follow_ups'::regclass
  ) then
    alter table public.customer_follow_ups
      add constraint customer_follow_ups_automation_pair check (
        (automation_rule is null) = (automation_key is null)
        and (automation_rule is null or (btrim(automation_rule) <> '' and char_length(automation_rule) <= 80))
        and (automation_key is null or (btrim(automation_key) <> '' and char_length(automation_key) <= 300))
      );
  end if;
end
$$;

create unique index if not exists customer_follow_ups_automation_key_uidx
  on public.customer_follow_ups (automation_key)
  where automation_key is not null;

create index if not exists customer_engagement_zamil_follow_up_source_idx
  on public.service_orders (scheduled_date, id)
  where closure_policy = 'provider_otp'
    and lower(coalesce(status, '')) not in ('completed', 'closed', 'canceled', 'cancelled');

create index if not exists customer_engagement_complaint_follow_up_source_idx
  on public.complaint_cases (follow_up_date, id)
  where status <> 'closed' and follow_up_date is not null;

create or replace function public.materialize_customer_engagement_follow_ups(
  p_requested_by_user_id bigint default null,
  p_requested_by_role text default 'system',
  p_limit integer default 100
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_today date := (current_timestamp at time zone 'Asia/Riyadh')::date;
  v_role text := lower(btrim(coalesce(p_requested_by_role, '')));
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 250);
  v_candidate record;
  v_assignee_id bigint;
  v_follow_up_id bigint;
  v_created integer := 0;
  v_skipped_no_assignee integer := 0;
begin
  if not (
    (v_role = 'system' and p_requested_by_user_id is null)
    or public.is_customer_engagement_actor(
      p_requested_by_user_id,
      v_role,
      array['admin', 'customer_service']::text[]
    )
  ) then
    raise exception using errcode = '42501', message = 'CUSTOMER_ENGAGEMENT_ACCESS_DENIED';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('customer_engagement_follow_up_materializer', 0)
  );

  for v_candidate in
    with candidates as (
      select
        'zamil_schedule_confirmation'::text as automation_rule,
        ('zamil:' || service_order.id::text || ':' || service_order.scheduled_date::text || ':' || coalesce(nullif(service_order.scheduled_time, ''), 'unspecified'))::text as automation_key,
        service_order.id as service_order_id,
        null::bigint as complaint_case_id,
        null::bigint as project_id,
        null::bigint as project_site_id,
        greatest(
          current_timestamp,
          ((service_order.scheduled_date - 1) + time '16:00') at time zone 'Asia/Riyadh'
        ) as due_at,
        'تأكيد موعد طلب Zamil القادم / Confirm upcoming Zamil appointment'::text as reason,
        case when service_order.scheduled_date = v_today then 'urgent' else 'normal' end::text as priority
      from public.service_orders service_order
      where service_order.closure_policy = 'provider_otp'
        and lower(coalesce(service_order.status, '')) not in ('completed', 'closed', 'canceled', 'cancelled')
        and service_order.scheduled_date between v_today and v_today + 1

      union all

      select
        'complaint_due'::text,
        ('complaint:' || complaint.id::text || ':' || complaint.follow_up_date::text)::text,
        null::bigint,
        complaint.id,
        null::bigint,
        null::bigint,
        greatest(
          current_timestamp,
          (complaint.follow_up_date + time '09:00') at time zone 'Asia/Riyadh'
        ),
        'متابعة شكوى العميل / Follow up customer complaint'::text,
        case when complaint.urgency = 'urgent' or complaint.follow_up_date <= v_today then 'urgent' else 'normal' end::text
      from public.complaint_cases complaint
      where complaint.status <> 'closed'
        and complaint.follow_up_date is not null
        and complaint.follow_up_date <= v_today + 1

      union all

      select
        'school_coordination_due'::text,
        ('school:' || coordination.project_id::text || ':' || coordination.project_site_id::text || ':' || extract(epoch from coordination.next_follow_up_at)::bigint::text)::text,
        null::bigint,
        null::bigint,
        coordination.project_id,
        coordination.project_site_id,
        greatest(current_timestamp, coordination.next_follow_up_at),
        'تنسيق جاهزية المدرسة / Coordinate school readiness'::text,
        case when coordination.escalation_state in ('operations_required', 'escalated') then 'urgent' else 'normal' end::text
      from public.project_site_coordination coordination
      join public.project_sites school
        on school.project_id = coordination.project_id
       and school.id = coordination.project_site_id
       and school.site_type = 'school'
      where coordination.next_follow_up_at is not null
        and coordination.next_follow_up_at <= current_timestamp + interval '2 days'
    )
    select candidate.*
    from candidates candidate
    where not exists (
      select 1 from public.customer_follow_ups existing_origin
      where existing_origin.automation_key = candidate.automation_key
    )
      and not exists (
        select 1 from public.customer_follow_ups open_follow_up
        where open_follow_up.status = 'open'
          and open_follow_up.service_order_id is not distinct from candidate.service_order_id
          and open_follow_up.complaint_case_id is not distinct from candidate.complaint_case_id
          and open_follow_up.project_id is not distinct from candidate.project_id
          and open_follow_up.project_site_id is not distinct from candidate.project_site_id
      )
    order by candidate.due_at, candidate.automation_key
    limit v_limit
  loop
    v_assignee_id := null;
    v_follow_up_id := null;

    select assignee.id into v_assignee_id
    from public.users assignee
    left join public.customer_follow_ups open_follow_up
      on open_follow_up.assigned_user_id = assignee.id
     and open_follow_up.status = 'open'
    where assignee.status = 'active'
      and (
        assignee.role = 'customer_service'
        or exists (
          select 1 from public.user_workspace_roles workspace_role
          where workspace_role.user_id = assignee.id
            and workspace_role.role = 'customer_service'
        )
      )
    group by assignee.id
    order by count(open_follow_up.id), assignee.id
    limit 1;

    if v_assignee_id is null then
      v_skipped_no_assignee := v_skipped_no_assignee + 1;
      continue;
    end if;

    insert into public.customer_follow_ups (
      service_order_id, complaint_case_id, project_id, project_site_id,
      due_at, reason, priority, status, assigned_user_id, created_by_user_id,
      automation_rule, automation_key
    ) values (
      v_candidate.service_order_id, v_candidate.complaint_case_id,
      v_candidate.project_id, v_candidate.project_site_id,
      v_candidate.due_at, v_candidate.reason, v_candidate.priority, 'open',
      v_assignee_id, v_assignee_id, v_candidate.automation_rule, v_candidate.automation_key
    )
    on conflict do nothing
    returning id into v_follow_up_id;

    if v_follow_up_id is null then
      continue;
    end if;

    v_created := v_created + 1;
    insert into public.audit_logs (
      event_type, actor_user_id, actor_role, target_type, target_id,
      target_label, action, after_json, metadata_json
    ) values (
      'customer_follow_up_automated', p_requested_by_user_id, v_role,
      'customer_follow_up', v_follow_up_id::text, v_candidate.automation_key,
      'materialize',
      pg_catalog.jsonb_build_object(
        'id', v_follow_up_id,
        'assignedUserId', v_assignee_id,
        'dueAt', v_candidate.due_at,
        'priority', v_candidate.priority
      ),
      pg_catalog.jsonb_build_object(
        'automationRule', v_candidate.automation_rule,
        'automationKey', v_candidate.automation_key
      )
    );
  end loop;

  return pg_catalog.jsonb_build_object(
    'outcome', 'materialized',
    'created_count', v_created,
    'skipped_no_assignee_count', v_skipped_no_assignee,
    'limit', v_limit,
    'generated_at', current_timestamp
  );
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
        'automation_rule', numbered.automation_rule,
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

revoke all on function public.materialize_customer_engagement_follow_ups(bigint, text, integer)
  from public, anon, authenticated;
grant execute on function public.materialize_customer_engagement_follow_ups(bigint, text, integer)
  to service_role;
