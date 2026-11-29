-- Corrective actions saved at day closing become follow-up items (2026-11-29 design, 4.4 and 5.1).
create table if not exists public.end_of_day_action_items (
  id bigint generated always as identity primary key,
  snapshot_id bigint not null references public.operations_day_snapshots(id),
  operational_date date not null,
  manager_technician_id bigint references public.technicians(id),
  explanation text not null default '' check (length(explanation) <= 2000),
  corrective_action text not null default '' check (length(corrective_action) <= 2000),
  responsible_person text not null default '' check (length(responsible_person) <= 200),
  follow_up_date date,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  created_by_user_id bigint references public.users(id),
  closed_at timestamptz,
  closed_by_user_id bigint references public.users(id),
  closing_note text not null default '' check (length(closing_note) <= 1000)
);
create index if not exists end_of_day_action_items_open_due_idx on public.end_of_day_action_items (status, follow_up_date);
create index if not exists end_of_day_action_items_snapshot_idx on public.end_of_day_action_items (snapshot_id);
alter table public.end_of_day_action_items enable row level security;
revoke all on table public.end_of_day_action_items from public, anon, authenticated;
grant select, insert, update on table public.end_of_day_action_items to service_role;

create or replace function public.create_end_of_day_performance_snapshot(
  p_operational_date date,
  p_title text,
  p_report_fingerprint text,
  p_idempotency_key uuid,
  p_summary_json jsonb,
  p_technician_rows_json jsonb,
  p_city_rows_json jsonb,
  p_status_rows_json jsonb,
  p_attention_orders_json jsonb,
  p_orders_json jsonb,
  p_performance_json jsonb,
  p_management_actions_json jsonb,
  p_policy_json jsonb,
  p_created_by_user_id bigint,
  p_created_by_role text,
  p_created_by_email text,
  p_request_id text default ''
)
returns public.operations_day_snapshots
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  existing_snapshot public.operations_day_snapshots%rowtype;
  inserted_snapshot public.operations_day_snapshots%rowtype;
begin
  if p_operational_date is null
     or coalesce(length(p_report_fingerprint), 0) < 32
     or p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'invalid performance snapshot identity';
  end if;

  select * into existing_snapshot
    from public.operations_day_snapshots
   where idempotency_key = p_idempotency_key
   for update;

  if found then
    if existing_snapshot.operational_date = p_operational_date
       and existing_snapshot.report_fingerprint = p_report_fingerprint then
      return existing_snapshot;
    end if;
    raise exception using errcode = 'P0001', message = 'idempotency key reused with changed report';
  end if;

  insert into public.operations_day_snapshots (
    operational_date, title, summary_json, technician_rows_json, city_rows_json,
    status_rows_json, attention_orders_json, orders_json, created_by_user_id,
    created_by_role, created_by_email, report_version, report_fingerprint,
    idempotency_key, performance_json, management_actions_json, policy_json, request_id
  ) values (
    p_operational_date, coalesce(p_title, ''), coalesce(p_summary_json, '{}'::jsonb),
    coalesce(p_technician_rows_json, '[]'::jsonb), coalesce(p_city_rows_json, '[]'::jsonb),
    coalesce(p_status_rows_json, '[]'::jsonb), coalesce(p_attention_orders_json, '[]'::jsonb),
    coalesce(p_orders_json, '[]'::jsonb), p_created_by_user_id, coalesce(p_created_by_role, ''),
    coalesce(p_created_by_email, ''), 2, p_report_fingerprint, p_idempotency_key,
    coalesce(p_performance_json, '{}'::jsonb), coalesce(p_management_actions_json, '[]'::jsonb),
    coalesce(p_policy_json, '{}'::jsonb), left(coalesce(p_request_id, ''), 160)
  ) returning * into inserted_snapshot;

  insert into public.end_of_day_action_items (
    snapshot_id, operational_date, manager_technician_id, explanation, corrective_action,
    responsible_person, follow_up_date, created_by_user_id
  )
  select inserted_snapshot.id, p_operational_date,
    (select t.id from public.technicians t where t.id = case when action ->> 'managerTechnicianId' ~ '^[1-9][0-9]{0,15}$' then (action ->> 'managerTechnicianId')::bigint end),
    left(coalesce(action ->> 'explanation', ''), 2000),
    left(coalesce(action ->> 'correctiveAction', ''), 2000),
    left(coalesce(action ->> 'responsiblePerson', ''), 200),
    public.parse_service_order_date(action ->> 'followUpDate'),
    p_created_by_user_id
  from jsonb_array_elements(coalesce(p_management_actions_json, '[]'::jsonb)) as action
  where btrim(coalesce(action ->> 'correctiveAction', '')) <> '' or public.parse_service_order_date(action ->> 'followUpDate') is not null;

  return inserted_snapshot;
exception
  when unique_violation then
    select * into existing_snapshot
      from public.operations_day_snapshots
     where idempotency_key = p_idempotency_key;
    if found
       and existing_snapshot.operational_date = p_operational_date
       and existing_snapshot.report_fingerprint = p_report_fingerprint then
      return existing_snapshot;
    end if;
    raise exception using errcode = 'P0001', message = 'idempotency key reused with changed report';
end;
$$;

revoke all on function public.create_end_of_day_performance_snapshot(
  date, text, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb,
  bigint, text, text, text
) from public, anon, authenticated;

grant execute on function public.create_end_of_day_performance_snapshot(
  date, text, text, uuid, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb, jsonb,
  bigint, text, text, text
) to service_role;
