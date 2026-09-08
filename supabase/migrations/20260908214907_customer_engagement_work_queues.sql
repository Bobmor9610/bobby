create or replace function public.list_customer_engagement_follow_ups(
  p_actor_user_id bigint,
  p_actor_role text,
  p_scope text default 'mine',
  p_due text default 'all',
  p_subject_type text default 'all',
  p_search text default '',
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
  v_subject_type text := lower(btrim(coalesce(p_subject_type, 'all')));
  v_search text := lower(btrim(coalesce(p_search, '')));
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
     or v_subject_type not in ('all', 'zamil', 'school', 'complaint')
     or char_length(v_search) > 120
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
        v_subject_type = 'all'
        or (v_subject_type = 'zamil' and order_row.id is not null and order_row.closure_policy = 'provider_otp')
        or (v_subject_type = 'school' and school.id is not null and school.site_type = 'school')
        or (v_subject_type = 'complaint' and complaint.id is not null)
      )
      and (
        v_search = ''
        or strpos(lower(coalesce(order_row.request_number, '')), v_search) > 0
        or strpos(lower(coalesce(order_row.external_order_id, '')), v_search) > 0
        or strpos(lower(coalesce(order_row.external_work_order_id, '')), v_search) > 0
        or strpos(lower(coalesce(order_row.customer_name, '')), v_search) > 0
        or (
          regexp_replace(v_search, '[^0-9]', '', 'g') <> ''
          and strpos(
            regexp_replace(coalesce(order_row.phone, ''), '[^0-9]', '', 'g'),
            regexp_replace(v_search, '[^0-9]', '', 'g')
          ) > 0
        )
        or strpos(lower(coalesce(complaint.reference, '')), v_search) > 0
        or strpos(lower(coalesce(complaint.customer_name, '')), v_search) > 0
        or strpos(lower(coalesce(school.site_code, '')), v_search) > 0
        or strpos(lower(coalesce(school.name, '')), v_search) > 0
      )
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

revoke all on function public.list_customer_engagement_follow_ups(
  bigint, text, text, text, text, text, timestamptz, bigint, integer
) from public, anon, authenticated;
grant execute on function public.list_customer_engagement_follow_ups(
  bigint, text, text, text, text, text, timestamptz, bigint, integer
) to service_role;
