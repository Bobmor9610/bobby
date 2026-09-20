-- Scheduled reads preserve previous RPC signatures for rollback.
create or replace function public.assign_project_site_technician(
  p_project_id bigint,
  p_project_site_id bigint,
  p_expected_version integer,
  p_manager_user_id bigint,
  p_assigned_user_id bigint,
  p_actor_user_id bigint,
  p_actor jsonb,
  p_scheduled_installation_date date default null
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
      scheduled_installation_date = coalesce(p_scheduled_installation_date, scheduled_installation_date),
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
    jsonb_build_object('assignedUserId', p_assigned_user_id, 'version', v_execution.version, 'scheduledInstallationDate', p_scheduled_installation_date),
    jsonb_build_object('projectId', p_project_id, 'teamId', v_execution.team_id),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object(
    'projectId', p_project_id,
    'siteId', p_project_site_id,
    'teamId', v_execution.team_id,
    'assignedUserId', p_assigned_user_id,
    'stage', v_execution.stage,
    'version', v_execution.version,
    'scheduledInstallationDate', v_execution.scheduled_installation_date
  );
end;
$$;

revoke all on function public.assign_project_site_technician(
  bigint, bigint, integer, bigint, bigint, bigint, jsonb, date
) from public, anon, authenticated;
grant execute on function public.assign_project_site_technician(
  bigint, bigint, integer, bigint, bigint, bigint, jsonb, date
) to service_role;
-- Customer submissions never change school execution or publish internal evidence.
alter table public.complaint_cases
  add column project_id bigint references public.projects(id) on delete restrict,
  add column project_site_id bigint,
  add constraint complaint_cases_school_fkey foreign key (project_id, project_site_id)
    references public.project_sites(project_id, id) on delete restrict;
create index complaint_cases_school_idx on public.complaint_cases(project_id, project_site_id);

create table public.project_customer_submissions (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.projects(id) on delete restrict,
  project_site_id bigint not null,
  customer_user_id bigint not null references public.users(id) on delete restrict,
  kind text not null check (kind in ('photos', 'installation_complaint', 'other_complaint')),
  details text not null check (length(details) between 1 and 4000),
  complaint_case_id bigint references public.complaint_cases(id) on delete restrict,
  idempotency_key uuid not null,
  fingerprint text not null,
  created_at timestamptz not null default now(),
  foreign key (project_id, project_site_id) references public.project_sites(project_id, id) on delete restrict,
  unique(customer_user_id, idempotency_key)
);
create table public.project_customer_submission_files (
  id bigint generated always as identity primary key,
  submission_id bigint not null references public.project_customer_submissions(id) on delete restrict,
  object_key text not null unique,
  file_name text not null,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  sha256 text not null,
  created_at timestamptz not null default now()
);
create index project_customer_submissions_school_idx on public.project_customer_submissions(project_id, project_site_id, created_at desc, id desc);
create index project_customer_submissions_complaint_idx on public.project_customer_submissions(complaint_case_id);
create index project_customer_submission_files_parent_idx on public.project_customer_submission_files(submission_id);
alter table public.project_customer_submissions enable row level security;
alter table public.project_customer_submission_files enable row level security;
revoke all on public.project_customer_submissions, public.project_customer_submission_files from public, anon, authenticated, service_role;
grant select, insert on public.project_customer_submissions, public.project_customer_submission_files to service_role;
grant usage, select on sequence public.project_customer_submissions_id_seq, public.project_customer_submission_files_id_seq to service_role;

create or replace function public.submit_project_customer_school(
  p_project_id bigint, p_site_id bigint, p_customer_user_id bigint,
  p_kind text, p_details text, p_phone text, p_key uuid, p_fingerprint text, p_files jsonb
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_site public.project_sites%rowtype;
  v_customer public.users%rowtype;
  v_previous public.project_customer_submissions%rowtype;
  v_complaint_id bigint;
  v_id bigint;
begin
  select * into v_customer from public.users where id=p_customer_user_id and status='active';
  if not found or not (v_customer.role='customer' or exists(select 1 from public.user_workspace_roles where user_id=p_customer_user_id and role='customer')) then
    raise exception 'CUSTOMER_ACCESS_REQUIRED' using errcode='42501';
  end if;
  perform 1 from public.project_customer_access a join public.projects p on p.id=a.project_id
    where a.project_id=p_project_id and a.user_id=p_customer_user_id and a.status='active' and p.status <> 'canceled' for share of a, p;
  if not found then raise exception 'CUSTOMER_ACCESS_REQUIRED' using errcode='42501'; end if;
  select * into v_site from public.project_sites where project_id=p_project_id and id=p_site_id
    and site_type='school' and status='active' and source_presence_status='present' for share;
  if not found then raise exception 'SCHOOL_NOT_FOUND' using errcode='P0002'; end if;
  if p_kind not in ('photos','installation_complaint','other_complaint') or p_kind is null
    or coalesce(length(btrim(p_details)),0) not between 1 and 4000
    or p_key is null or coalesce(length(p_fingerprint),0) <> 64
    or jsonb_typeof(p_files) is distinct from 'array' or jsonb_array_length(p_files)>5
    or (p_kind='photos' and jsonb_array_length(p_files)=0)
    or (p_kind<>'photos' and (length(btrim(p_details))<10 or coalesce(p_phone,'') !~ '^\+?[0-9]{9,15}$')) then
    raise exception 'INVALID_CUSTOMER_SUBMISSION' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_customer_user_id::text || ':' || p_key::text,0));
  select * into v_previous from public.project_customer_submissions where customer_user_id=p_customer_user_id and idempotency_key=p_key;
  if found then
    if v_previous.fingerprint <> p_fingerprint or v_previous.project_id <> p_project_id or v_previous.project_site_id <> p_site_id then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode='40001';
    end if;
    return jsonb_build_object('id',v_previous.id,'complaintId',v_previous.complaint_case_id,'replayed',true);
  end if;
  if p_kind<>'photos' then
    insert into public.complaint_cases(reference,customer_name,customer_phone,city,address_text,category,channel,details,created_by_user_id,created_by_role,project_id,project_site_id)
    values('SCH-'||p_key::text,coalesce(nullif(v_customer.name,''),'Customer'),p_phone,'',v_site.address,p_kind,'customer_portal',p_details,p_customer_user_id,'customer',p_project_id,p_site_id)
    returning id into v_complaint_id;
    insert into public.complaint_events(complaint_case_id,event_type,actor_user_id,actor_role,to_status,to_stage,note,metadata_json)
    values(v_complaint_id,'created',p_customer_user_id,'customer','open','customer_service','School complaint submitted',jsonb_build_object('projectId',p_project_id,'siteId',p_site_id));
  end if;
  insert into public.project_customer_submissions(project_id,project_site_id,customer_user_id,kind,details,complaint_case_id,idempotency_key,fingerprint)
  values(p_project_id,p_site_id,p_customer_user_id,p_kind,btrim(p_details),v_complaint_id,p_key,p_fingerprint) returning id into v_id;
  insert into public.project_customer_submission_files(submission_id,object_key,file_name,content_type,size_bytes,sha256)
  select v_id,f->>'objectKey',f->>'fileName',f->>'contentType',(f->>'sizeBytes')::integer,f->>'sha256' from jsonb_array_elements(p_files) f;
  insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,after_json,metadata_json)
  values('project_customer_submission',p_customer_user_id,'customer','project_site',p_site_id::text,'customer_school_submission_created',jsonb_build_object('submissionId',v_id,'complaintId',v_complaint_id,'kind',p_kind),jsonb_build_object('projectId',p_project_id));
  return jsonb_build_object('id',v_id,'complaintId',v_complaint_id,'replayed',false);
end;
$$;
revoke all on function public.submit_project_customer_school(bigint,bigint,bigint,text,text,text,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.submit_project_customer_school(bigint,bigint,bigint,text,text,text,uuid,text,jsonb) to service_role;

-- Restores site location and contact fields while preserving the current
-- optional assigned-user filter introduced by the preceding migration.
create or replace function public.read_project_execution_sites_scheduled(
  p_project_id bigint,
  p_site_id bigint default null,
  p_area_id bigint default null,
  p_team_ids bigint[] default null,
  p_stage text default '',
  p_query text default '',
  p_city_code text default '',
  p_limit integer default 50,
  p_offset bigint default 0,
  p_assigned_user_id bigint default null,
  p_scheduled_date date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stage text := btrim(coalesce(p_stage, ''));
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_city_code text := lower(btrim(coalesce(p_city_code, '')));
  v_limit integer := least(100, greatest(1, coalesce(p_limit, 50)));
  v_offset bigint := least(100000, greatest(0, coalesce(p_offset, 0)));
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0
    or (p_site_id is not null and p_site_id <= 0)
    or (p_area_id is not null and p_area_id <= 0)
    or (p_assigned_user_id is not null and p_assigned_user_id <= 0)
    or cardinality(p_team_ids) > 1000
    or exists (select 1 from unnest(coalesce(p_team_ids, '{}'::bigint[])) team_id where team_id is null or team_id <= 0)
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed')
    or (v_city_code <> '' and v_city_code !~ '^[a-z0-9][a-z0-9_-]{0,79}$') then
    raise exception 'INVALID_PROJECT_EXECUTION_READ_SCOPE' using errcode = '22023';
  end if;

  with base_sites as materialized (
    select
      site.id,
      site.project_id,
      site.project_area_id,
      site.site_code,
      site.name,
      site.address,
      site.latitude,
      site.longitude,
      site.status,
      site.source_presence_status,
      coalesce(site.education_office, '') as education_office,
      coalesce(site.contact_name, '') as contact_name,
      coalesce(site.contact_phone, '') as contact_phone,
      coalesce(site.engineer_name, '') as engineer_name,
      coalesce(site.engineer_phone, '') as engineer_phone,
      coalesce(site.supervisor_name, '') as supervisor_name,
      coalesce(site.supervisor_phone, '') as supervisor_phone,
      coalesce(site.guard_name, '') as guard_name,
      coalesce(site.guard_phone, '') as guard_phone,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.id as execution_id,
      execution.team_id,
      execution.assigned_user_id,
      execution.stage as execution_stage,
      execution.version as execution_version,
      execution.scheduled_installation_date,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.correction_reason,
      execution.correction_requested_at,
      execution.updated_at as execution_updated_at,
      assigned_user.name as assigned_user_name,
      assigned_user.email as assigned_user_email,
      assigned_user.status as assigned_user_status
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    left join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    left join public.users assigned_user
      on assigned_user.id = execution.assigned_user_id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (p_site_id is null or site.id = p_site_id)
      and (p_area_id is null or site.project_area_id = p_area_id)
      and (p_team_ids is null or execution.team_id = any(p_team_ids))
      and (p_assigned_user_id is null or execution.assigned_user_id = p_assigned_user_id)
      and (p_scheduled_date is null or execution.scheduled_installation_date = p_scheduled_date)
      and (v_city_code = '' or project_city.city_code = v_city_code)
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
      )
  ),
  filtered_sites as materialized (
    select *
    from base_sites
    where v_stage = ''
       or (v_stage = 'unassigned' and (execution_id is null or execution_stage = 'unassigned'))
       or (v_stage <> 'unassigned' and execution_stage = v_stage)
  ),
  stage_counts as (
    select jsonb_build_object(
      'unassigned', count(*) filter (where execution_id is null or execution_stage = 'unassigned'),
      'assigned', count(*) filter (where execution_stage = 'assigned'),
      'delivered', count(*) filter (where execution_stage = 'delivered'),
      'installed', count(*) filter (where execution_stage = 'installed'),
      'correction_required', count(*) filter (where execution_stage = 'correction_required'),
      'inspected', count(*) filter (where execution_stage = 'inspected'),
      'closed', count(*) filter (where execution_stage = 'closed')
    ) as value,
    count(*) filter (where installed_at is not null and installed_at::date = current_date) as installed_today
    from base_sites
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'installedToday', stage_counts.installed_today,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'project_id', paged.project_id,
      'project_area_id', paged.project_area_id,
      'site_code', paged.site_code,
      'name', paged.name,
      'address', paged.address,
      'latitude', paged.latitude,
      'longitude', paged.longitude,
      'status', paged.status,
      'source_presence_status', paged.source_presence_status,
      'education_office', paged.education_office,
      'contact_name', paged.contact_name,
      'contact_phone', paged.contact_phone,
      'engineer_name', paged.engineer_name,
      'engineer_phone', paged.engineer_phone,
      'supervisor_name', paged.supervisor_name,
      'supervisor_phone', paged.supervisor_phone,
      'guard_name', paged.guard_name,
      'guard_phone', paged.guard_phone,
      'project_area_cities', jsonb_build_object(
        'city_code', coalesce(paged.city_code, ''),
        'operational_cities', jsonb_build_object('code', coalesce(paged.city_code, ''), 'name_ar', coalesce(paged.city_name_ar, ''), 'name_en', coalesce(paged.city_name_en, ''))
      ),
      'project_site_equipment_targets', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', target.equipment_type_id,
          'equipment_type_code', target.equipment_type_code,
          'planned_unit_count', target.planned_unit_count,
          'baseline_unit_count', target.baseline_unit_count,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by target.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_targets target
        left join public.project_equipment_types equipment
          on equipment.project_id = target.project_id and equipment.id = target.equipment_type_id
        where target.project_site_id = paged.id and target.project_id = paged.project_id
      ),
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'id', paged.execution_id,
        'team_id', paged.team_id,
        'assigned_user_id', paged.assigned_user_id,
        'stage', paged.execution_stage,
        'version', paged.execution_version,
        'scheduled_installation_date', paged.scheduled_installation_date,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'correction_reason', paged.correction_reason,
        'correction_requested_at', paged.correction_requested_at,
        'updated_at', paged.execution_updated_at,
        'users', case when paged.assigned_user_id is null then null else jsonb_build_object('id', paged.assigned_user_id, 'name', coalesce(paged.assigned_user_name, ''), 'email', coalesce(paged.assigned_user_email, ''), 'status', coalesce(paged.assigned_user_status, '')) end
      ) end,
      'equipment', (
        select coalesce(jsonb_agg(jsonb_build_object(
          'equipment_type_id', actual.equipment_type_id,
          'baseline_unit_count', actual.baseline_unit_count,
          'delivered_unit_count', actual.delivered_unit_count,
          'installed_unit_count', actual.installed_unit_count,
          'accepted_unit_count', actual.accepted_unit_count,
          'version', actual.version,
          'project_equipment_types', jsonb_build_object('code', coalesce(equipment.code, ''), 'name_ar', coalesce(equipment.name_ar, ''), 'name_en', coalesce(equipment.name_en, ''), 'unit_name', coalesce(equipment.unit_name, ''))
        ) order by actual.equipment_type_id), '[]'::jsonb)
        from public.project_site_equipment_executions actual
        left join public.project_equipment_types equipment
          on equipment.project_id = actual.project_id and equipment.id = actual.equipment_type_id
        where actual.project_site_id = paged.id
          and actual.project_id = paged.project_id
          and actual.execution_id = paged.execution_id
      )
    ) order by paged.name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;

revoke all on function public.read_project_execution_sites_scheduled(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint, bigint, date)
  from public, anon, authenticated;
grant execute on function public.read_project_execution_sites_scheduled(bigint, bigint, bigint, bigint[], text, text, text, integer, bigint, bigint, date)
  to service_role;

-- Adds an `installedToday` count to the customer school list, independent of
-- whatever search/stage/date filters the customer currently has active, so
-- a small "installed today" summary can be shown above the school list.
-- Body-only replace of the function from
-- 20260916090000_project_customer_sites_installed_date_filter.sql.

create or replace function public.read_project_customer_sites_scheduled(
  p_project_id bigint,
  p_customer_user_id bigint,
  p_query text default '',
  p_stage text default '',
  p_limit integer default 20,
  p_offset bigint default 0,
  p_installed_from date default null,
  p_installed_to date default null,
  p_scheduled_date date default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_query text := left(btrim(coalesce(p_query, '')), 120);
  v_stage text := btrim(coalesce(p_stage, ''));
  v_limit integer := least(50, greatest(1, coalesce(p_limit, 20)));
  v_offset bigint := greatest(0, coalesce(p_offset, 0));
  v_can_view_evidence boolean;
  v_result jsonb;
begin
  if coalesce(p_project_id, 0) <= 0 or coalesce(p_customer_user_id, 0) <= 0
    or v_stage not in ('', 'unassigned', 'assigned', 'delivered', 'installed', 'correction_required', 'inspected', 'closed')
    or (p_installed_from is not null and p_installed_to is not null and p_installed_from > p_installed_to) then
    raise exception 'INVALID_PROJECT_CUSTOMER_READ_SCOPE' using errcode = '22023';
  end if;

  select access.can_view_evidence
  into v_can_view_evidence
  from public.project_customer_access access
  where access.project_id = p_project_id
    and access.user_id = p_customer_user_id
    and access.status = 'active';

  if not found then
    raise exception 'PROJECT_CUSTOMER_ACCESS_REQUIRED' using errcode = '42501';
  end if;

  v_can_view_evidence := coalesce(v_can_view_evidence, false);

  with base_sites as materialized (
    select
      site.id,
      site.site_code,
      site.name as school_name,
      site.project_area_id,
      coalesce(site.education_office, '') as education_office,
      project_city.city_code,
      operational_city.name_ar as city_name_ar,
      operational_city.name_en as city_name_en,
      execution.id as execution_id,
      execution.stage as execution_stage,
      execution.scheduled_installation_date,
      execution.assigned_at,
      execution.delivered_at,
      execution.installed_at,
      execution.inspected_at,
      execution.closed_at,
      execution.updated_at,
      case when v_can_view_evidence then coalesce(evidence_counts.evidence_count, 0) else 0 end as evidence_count
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    left join public.project_area_cities project_city
      on project_city.id = site.project_area_city_id
     and project_city.project_id = site.project_id
     and project_city.project_area_id = site.project_area_id
    left join public.operational_cities operational_city
      on operational_city.code = project_city.city_code
    left join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    left join lateral (
      select count(*)::int as evidence_count
      from public.project_execution_events evt
      join public.project_execution_evidence evd
        on evd.event_id = evt.id
       and evd.project_id = evt.project_id
       and evd.visibility = 'client'
      where evt.project_id = site.project_id
        and evt.project_site_id = site.id
    ) evidence_counts on true
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and (
        v_query = ''
        or site.site_code ilike '%' || v_query || '%'
        or site.name ilike '%' || v_query || '%'
        or coalesce(site.education_office, '') ilike '%' || v_query || '%'
        or coalesce(project_city.city_code, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_ar, '') ilike '%' || v_query || '%'
        or coalesce(operational_city.name_en, '') ilike '%' || v_query || '%'
      )
      and (p_scheduled_date is null or execution.scheduled_installation_date = p_scheduled_date)
      and (p_installed_from is null or (execution.installed_at is not null and execution.installed_at::date >= p_installed_from))
      and (p_installed_to is null or (execution.installed_at is not null and execution.installed_at::date <= p_installed_to))
  ),
  filtered_sites as materialized (
    select *
    from base_sites
    where v_stage = ''
       or (v_stage = 'unassigned' and (execution_id is null or execution_stage = 'unassigned'))
       or (v_stage <> 'unassigned' and execution_stage = v_stage)
  ),
  stage_counts as (
    select jsonb_build_object(
      'unassigned', count(*) filter (where execution_id is null or execution_stage = 'unassigned'),
      'assigned', count(*) filter (where execution_stage = 'assigned'),
      'delivered', count(*) filter (where execution_stage = 'delivered'),
      'installed', count(*) filter (where execution_stage = 'installed'),
      'correction_required', count(*) filter (where execution_stage = 'correction_required'),
      'inspected', count(*) filter (where execution_stage = 'inspected'),
      'closed', count(*) filter (where execution_stage = 'closed')
    ) as value
    from base_sites
  ),
  today_count as (
    select count(*) as installed_today
    from public.project_sites site
    join public.project_site_imports committed_import
      on committed_import.id = site.last_seen_import_id
     and committed_import.project_id = site.project_id
     and committed_import.status = 'committed'
    join public.project_site_executions execution
      on execution.project_id = site.project_id
     and execution.project_site_id = site.id
    where site.project_id = p_project_id
      and site.site_type = 'school'
      and site.status = 'active'
      and site.source_presence_status = 'present'
      and execution.installed_at is not null
      and (execution.installed_at at time zone 'Asia/Riyadh')::date = (now() at time zone 'Asia/Riyadh')::date
  ),
  paged_sites as (
    select *
    from filtered_sites
    order by school_name asc nulls last, id asc
    limit v_limit offset v_offset
  )
  select jsonb_build_object(
    'rows', page_rows.value,
    'stageCounts', stage_counts.value,
    'installedToday', today_count.installed_today,
    'page', jsonb_build_object('limit', v_limit, 'offset', v_offset, 'total', (select count(*) from filtered_sites))
  ) into v_result
  from stage_counts
  cross join today_count
  cross join lateral (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', paged.id,
      'school_code', paged.site_code,
      'school_name', paged.school_name,
      'project_area_id', paged.project_area_id,
      'city', jsonb_build_object('code', coalesce(paged.city_code, ''), 'nameAr', coalesce(paged.city_name_ar, ''), 'nameEn', coalesce(paged.city_name_en, '')),
      'education_office', paged.education_office,
      'evidenceCount', paged.evidence_count,
      'execution', case when paged.execution_id is null then null else jsonb_build_object(
        'stage', paged.execution_stage,
        'scheduled_installation_date', paged.scheduled_installation_date,
        'assigned_at', paged.assigned_at,
        'delivered_at', paged.delivered_at,
        'installed_at', paged.installed_at,
        'inspected_at', paged.inspected_at,
        'closed_at', paged.closed_at,
        'updated_at', paged.updated_at
      ) end
    ) order by paged.school_name asc nulls last, paged.id asc), '[]'::jsonb) as value
    from paged_sites paged
  ) page_rows;

  return v_result;
end;
$$;

-- The 8-param overload introduced in 20260916090000 was never explicitly
-- revoked/granted, leaving it at Postgres's default PUBLIC execute grant.
-- Lock it down the same way every other RPC in this schema is locked down.
revoke all on function public.read_project_customer_sites_scheduled(bigint, bigint, text, text, integer, bigint, date, date, date)
  from public, anon, authenticated;
grant execute on function public.read_project_customer_sites_scheduled(bigint, bigint, text, text, integer, bigint, date, date, date)
  to service_role;

create or replace function public.assign_project_sites_to_team(
  p_project_id bigint,
  p_team_id bigint,
  p_assignments jsonb,
  p_actor_user_id bigint,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_role text := lower(btrim(coalesce(p_actor->>'role', '')));
  v_team public.project_execution_teams%rowtype;
  v_item jsonb;
  v_site public.project_sites%rowtype;
  v_execution public.project_site_executions%rowtype;
  v_execution_id bigint;
  v_from_stage text;
  v_event_type text;
  v_expected_version integer;
  v_scheduled_date date;
  v_configuration_id bigint;
  v_result jsonb := '[]'::jsonb;
begin
  if v_role not in ('admin', 'operations_manager')
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = v_role
           or exists (
             select 1 from public.user_workspace_roles workspace_role
             where workspace_role.user_id = actor.id and workspace_role.role = v_role
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_ASSIGNMENT_ROLE_DENIED';
  end if;
  if jsonb_typeof(p_assignments) <> 'array'
     or jsonb_array_length(p_assignments) not between 1 and 500
     or exists (
       select 1 from jsonb_array_elements(p_assignments) source(item)
       where jsonb_typeof(item) <> 'object'
          or coalesce((item->>'siteId')::bigint, 0) <= 0
          or coalesce((item->>'expectedVersion')::integer, 0) < 0
     )
     or (select count(*) from jsonb_array_elements(p_assignments)) <>
        (select count(distinct (item->>'siteId')::bigint) from jsonb_array_elements(p_assignments) source(item)) then
    raise exception using errcode = '22023', message = 'ASSIGNMENTS_REQUIRED';
  end if;

  select * into v_team
  from public.project_execution_teams
  where project_id = p_project_id and id = p_team_id and status = 'active'
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'EXECUTION_TEAM_NOT_FOUND';
  end if;

  select configuration.id into v_configuration_id
  from public.project_configuration_versions configuration
  where configuration.project_id = p_project_id
    and configuration.status = 'published'
  for share;
  if v_configuration_id is null then
    raise exception using errcode = '23514', message = 'PROJECT_ASSIGNMENT_BASELINE_REQUIRED';
  end if;

  for v_item in
    select value from jsonb_array_elements(p_assignments) order by (value->>'siteId')::bigint
  loop
    v_scheduled_date := nullif(v_item->>'scheduledInstallationDate', '')::date;
    if v_scheduled_date is null then
      raise exception 'SCHEDULED_INSTALLATION_DATE_REQUIRED' using errcode = '22023';
    end if;
    v_expected_version := coalesce((v_item->>'expectedVersion')::integer, 0);
    select * into v_site
    from public.project_sites
    where project_id = p_project_id
      and id = (v_item->>'siteId')::bigint
      and status = 'active'
      and source_presence_status = 'present'
    for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'PROJECT_SITE_NOT_FOUND';
    end if;
    if v_team.project_area_id is not null
       and v_team.project_area_id is distinct from v_site.project_area_id then
      raise exception using errcode = '42501', message = 'PROJECT_ASSIGNMENT_AREA_MISMATCH';
    end if;
    if not exists (
      select 1
      from public.project_configuration_site_targets target
      where target.project_id = p_project_id
        and target.configuration_version_id = v_configuration_id
        and target.project_site_id = v_site.id
        and target.source_presence_status = 'present'
    ) then
      raise exception using errcode = '23514', message = 'PROJECT_ASSIGNMENT_BASELINE_REQUIRED';
    end if;

    select * into v_execution
    from public.project_site_executions
    where project_id = p_project_id and project_site_id = v_site.id
    for update;

    if not found then
      if v_expected_version <> 0 then
        raise exception using errcode = '40001', message = 'EXECUTION_VERSION_CONFLICT';
      end if;
      insert into public.project_site_executions (
        project_id, project_area_id, project_site_id, team_id, stage, version,
        scheduled_installation_date, assigned_user_id, assigned_by_user_id, assigned_at, updated_by_user_id
      ) values (
        p_project_id, v_site.project_area_id, v_site.id, p_team_id, 'assigned', 1,
        v_scheduled_date, null, p_actor_user_id, now(), p_actor_user_id
      ) returning id, version into v_execution_id, v_execution.version;
      v_from_stage := 'unassigned';
      v_event_type := 'assigned';
    else
      if v_execution.version <> v_expected_version then
        raise exception using errcode = '40001', message = 'EXECUTION_VERSION_CONFLICT';
      end if;
      if v_execution.stage not in ('unassigned', 'assigned') then
        raise exception using errcode = '23514', message = 'EXECUTION_ALREADY_STARTED';
      end if;
      v_execution_id := v_execution.id;
      v_from_stage := v_execution.stage;
      v_event_type := case when v_execution.team_id is null then 'assigned' else 'reassigned' end;
      update public.project_site_executions
      set team_id = p_team_id,
          scheduled_installation_date = v_scheduled_date,
          assigned_user_id = null,
          stage = 'assigned',
          version = version + 1,
          assigned_by_user_id = p_actor_user_id,
          assigned_at = now(),
          updated_by_user_id = p_actor_user_id
      where id = v_execution_id
      returning version into v_execution.version;
    end if;

    insert into public.project_site_equipment_executions (
      project_id, execution_id, project_site_id, configuration_version_id,
      equipment_type_id, baseline_unit_count
    )
    select
      p_project_id, v_execution_id, v_site.id, target.configuration_version_id,
      target.equipment_type_id, target.baseline_unit_count
    from public.project_configuration_site_targets target
    where target.project_id = p_project_id
      and target.configuration_version_id = v_configuration_id
      and target.project_site_id = v_site.id
      and target.source_presence_status = 'present'
    on conflict (project_id, execution_id, equipment_type_id) do update
    set configuration_version_id = excluded.configuration_version_id,
        baseline_unit_count = excluded.baseline_unit_count,
        version = public.project_site_equipment_executions.version + 1;

    insert into public.project_execution_events (
      project_id, project_area_id, project_site_id, execution_id, team_id,
      assigned_user_id, event_type, from_stage, to_stage, actor_user_id,
      request_metadata
    ) values (
      p_project_id, v_site.project_area_id, v_site.id, v_execution_id, p_team_id,
      null, v_event_type, v_from_stage, 'assigned', p_actor_user_id,
      coalesce(p_actor->'requestMetadata', '{}'::jsonb) || jsonb_build_object('scheduledInstallationDate', v_scheduled_date)
    );

    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'siteId', v_site.id, 'executionId', v_execution_id, 'teamId', p_team_id,
      'stage', 'assigned', 'version', v_execution.version, 'scheduledInstallationDate', v_scheduled_date
    ));
  end loop;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, after_json, metadata_json,
    ip_address, user_agent
  ) values (
    'project_execution', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), v_role,
    'project', p_project_id::text, p_project_id::text, 'project_sites_assigned',
    jsonb_build_object('teamId', p_team_id, 'assignmentCount', jsonb_array_length(v_result)),
    jsonb_build_object(
      'siteIds', (select jsonb_agg((item->>'siteId')::bigint) from jsonb_array_elements(v_result) item),
      'configurationVersionId', v_configuration_id
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  return jsonb_build_object('assignments', v_result);
end;
$$;

-- The manager identity is the authenticated actor. It cannot be supplied as a
-- trusted scope selector on behalf of another caller.
