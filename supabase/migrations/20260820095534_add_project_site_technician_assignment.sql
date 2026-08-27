-- A project team assignment identifies the manager's crew. This additional
-- assignee records the individual field technician selected by that manager.
alter table public.project_site_executions
  add column assigned_user_id bigint references public.users(id) on delete set null;

create index idx_project_site_executions_assigned_user
  on public.project_site_executions (project_id, assigned_user_id, stage, project_site_id)
  where assigned_user_id is not null;

alter table public.project_execution_events
  add column assigned_user_id bigint references public.users(id) on delete set null;

alter table public.project_execution_events
  drop constraint project_execution_events_event_type_check;

alter table public.project_execution_events
  add constraint project_execution_events_event_type_check
  check (event_type in (
    'assigned', 'reassigned', 'technician_assigned',
    'delivered', 'installed', 'inspected', 'closed'
  ));

create or replace function public.assign_project_site_technician(
  p_project_id bigint,
  p_project_site_id bigint,
  p_expected_version integer,
  p_manager_user_id bigint,
  p_assigned_user_id bigint,
  p_actor_user_id bigint,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_execution public.project_site_executions%rowtype;
  v_manager public.technicians%rowtype;
  v_assignee public.technicians%rowtype;
  v_previous_assigned_user_id bigint;
begin
  select * into v_manager
  from public.technicians
  where user_id = p_manager_user_id
    and team_role = 'manager'
    and manager_technician_id is null;
  if not found then
    raise exception using errcode = '42501', message = 'TECHNICIAN_MANAGER_ACCESS_REQUIRED';
  end if;

  select * into v_assignee
  from public.technicians
  where user_id = p_assigned_user_id
    and (
      id = v_manager.id
      or (team_role = 'member' and manager_technician_id = v_manager.id)
    );
  if not found or not exists (
    select 1
    from public.users u
    join public.user_workspace_roles uwr
      on uwr.user_id = u.id and uwr.role = 'technician'
    where u.id = p_assigned_user_id and u.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'TECHNICIAN_OUTSIDE_MANAGER_TEAM';
  end if;

  select * into v_execution
  from public.project_site_executions
  where project_id = p_project_id
    and project_site_id = p_project_site_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_SITE_EXECUTION_NOT_FOUND';
  end if;
  if v_execution.version <> p_expected_version then
    raise exception using errcode = '40001', message = 'EXECUTION_VERSION_CONFLICT';
  end if;
  if v_execution.stage <> 'assigned' or v_execution.team_id is null then
    raise exception using errcode = '23514', message = 'EXECUTION_ALREADY_STARTED';
  end if;
  if not exists (
    select 1
    from public.project_execution_team_members member
    where member.project_id = p_project_id
      and member.team_id = v_execution.team_id
      and member.user_id = p_manager_user_id
      and member.member_role = 'lead'
      and member.status = 'active'
  ) then
    raise exception using errcode = '42501', message = 'PROJECT_TEAM_LEAD_ACCESS_REQUIRED';
  end if;

  insert into public.project_execution_team_members (
    project_id, team_id, user_id, member_role, status, created_by_user_id
  ) values (
    p_project_id, v_execution.team_id, p_assigned_user_id, 'member', 'active', p_actor_user_id
  )
  on conflict (team_id, user_id) do update
  set status = 'active', updated_at = now();

  v_previous_assigned_user_id := v_execution.assigned_user_id;
  update public.project_site_executions
  set assigned_user_id = p_assigned_user_id,
      version = version + 1,
      updated_by_user_id = p_actor_user_id
  where id = v_execution.id
  returning * into v_execution;

  insert into public.project_execution_events (
    project_id, project_area_id, project_site_id, execution_id, team_id,
    assigned_user_id, event_type, from_stage, to_stage, actor_user_id,
    request_metadata
  ) values (
    p_project_id, v_execution.project_area_id, p_project_site_id, v_execution.id,
    v_execution.team_id, p_assigned_user_id, 'technician_assigned', 'assigned',
    'assigned', p_actor_user_id, coalesce(p_actor->'requestMetadata', '{}'::jsonb)
  );

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), coalesce(p_actor->>'role', ''),
    'project_site', p_project_site_id::text, p_project_site_id::text,
    'project_site_technician_assigned',
    jsonb_build_object('assignedUserId', v_previous_assigned_user_id, 'version', p_expected_version),
    jsonb_build_object('assignedUserId', p_assigned_user_id, 'version', v_execution.version),
    jsonb_build_object('projectId', p_project_id, 'teamId', v_execution.team_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'teamId', v_execution.team_id,
    'assignedUserId', p_assigned_user_id,
    'stage', v_execution.stage,
    'version', v_execution.version
  );
end;
$$;

revoke all on function public.assign_project_site_technician(bigint, bigint, integer, bigint, bigint, bigint, jsonb)
  from public, anon, authenticated;
grant execute on function public.assign_project_site_technician(bigint, bigint, integer, bigint, bigint, bigint, jsonb)
  to service_role;
