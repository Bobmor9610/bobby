-- Additive, explicitly activated operating model. Applying this migration does not activate projects.
alter table public.projects add column school_operations_enabled boolean not null default false;

create table public.school_operation_equipment (
  project_id bigint not null, site_id bigint not null, equipment_code text not null,
  source_total integer, provenance jsonb not null default '{}', total integer not null check(total >= 0),
  installed integer not null default 0 check(installed >= 0),
  connected integer check(connected >= 0), inspected integer check(inspected >= 0),
  version integer not null default 1 check(version > 0), updated_at timestamptz not null default now(),
  primary key(project_id, site_id, equipment_code),
  foreign key(project_id, site_id) references public.project_sites(project_id,id) on delete restrict,
  check(installed <= total and connected <= installed and inspected <= installed),
  check(equipment_code in ('split','window'))
);
create table public.school_operation_visits (
  id bigint generated always as identity primary key,
  project_id bigint not null, site_id bigint not null, team_id bigint not null,
  visit_date date not null, sequence integer not null default 0 check(sequence >= 0),
  work_type text not null check(work_type in ('installation','connection','inspection','maintenance')),
  quantity integer check(quantity >= 0),
  status text not null default 'assigned' check(status in ('assigned','in_progress','completed','not_done','cancelled')),
  actual_date date, version integer not null default 1 check(version > 0),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(project_id,site_id,id),
  foreign key(project_id,site_id) references public.project_sites(project_id,id) on delete restrict,
  foreign key(project_id,team_id) references public.project_execution_teams(project_id,id) on delete restrict
);
create index school_operation_visits_daily on public.school_operation_visits(project_id,visit_date,team_id,sequence,id);
create table public.school_operation_events (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.projects(id), site_id bigint, visit_id bigint,
  event_type text not null, actor_user_id bigint not null references public.users(id), request_id text,
  public_note text not null default '', before_data jsonb not null default '{}', after_data jsonb not null default '{}',
  actual_date date, created_at timestamptz not null default now(),
  foreign key(project_id,site_id) references public.project_sites(project_id,id) on delete restrict,
  foreign key(project_id,site_id,visit_id) references public.school_operation_visits(project_id,site_id,id) on delete restrict
);
create index school_operation_events_history on public.school_operation_events(project_id,created_at desc,id desc);
create table public.school_operation_receipts (
  project_id bigint not null references public.projects(id), actor_user_id bigint not null references public.users(id),
  idempotency_key text not null, command jsonb not null, result jsonb not null,
  created_at timestamptz not null default now(), primary key(project_id,actor_user_id,idempotency_key)
);
alter table public.school_operation_equipment enable row level security;
alter table public.school_operation_visits enable row level security;
alter table public.school_operation_events enable row level security;
alter table public.school_operation_receipts enable row level security;
revoke all on public.school_operation_equipment,public.school_operation_visits,public.school_operation_events,public.school_operation_receipts from public,anon,authenticated;
grant select,insert,update on public.school_operation_equipment,public.school_operation_visits to service_role;
grant select,insert on public.school_operation_events,public.school_operation_receipts to service_role;
grant usage,select on sequence public.school_operation_visits_id_seq,public.school_operation_events_id_seq to service_role;

create function public.assert_school_operations_actor(p_project_id bigint,p_actor_user_id bigint,p_actor_role text,p_write boolean)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if p_actor_role is null or p_actor_role not in ('admin','operations_manager','customer') or not exists (
    select 1 from public.users u where u.id=p_actor_user_id and u.status='active'
      and (u.role=p_actor_role or exists(select 1 from public.user_workspace_roles r where r.user_id=u.id and r.role=p_actor_role))
  ) then raise exception 'SCHOOL_OPERATIONS_FORBIDDEN'; end if;
  if p_actor_role='customer' and (p_write or not exists(
    select 1 from public.project_customer_access a where a.project_id=p_project_id and a.user_id=p_actor_user_id and a.status='active'
  )) then raise exception 'SCHOOL_OPERATIONS_FORBIDDEN'; end if;
  if not exists(select 1 from public.projects where id=p_project_id) then raise exception 'SCHOOL_OPERATIONS_NOT_FOUND'; end if;
end $$;

create function public.read_school_operations(p_project_id bigint,p_actor_user_id bigint,p_actor_role text,p_filters jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_result jsonb; v_limit integer; v_offset integer; v_view text; v_enabled boolean;
begin
  perform public.assert_school_operations_actor(p_project_id,p_actor_user_id,p_actor_role,false);
  if jsonb_typeof(p_filters) is distinct from 'object' then raise exception 'SCHOOL_OPERATIONS_INVALID_FILTER'; end if;
  v_limit:=least(50,greatest(1,coalesce((p_filters->>'limit')::integer,50)));
  v_offset:=greatest(0,coalesce((p_filters->>'offset')::integer,0));
  v_view:=coalesce(p_filters->>'view','schools');
  if v_view not in ('schools','visits','activity') then raise exception 'SCHOOL_OPERATIONS_INVALID_FILTER'; end if;
  select school_operations_enabled into v_enabled from public.projects where id=p_project_id;
  with equipment as (
    select e.site_id,jsonb_agg(jsonb_build_object('code',e.equipment_code,'total',e.total,'installed',e.installed,'connected',e.connected,'inspected',e.inspected,'version',e.version) order by e.equipment_code) as items,
      sum(e.total) as units,sum(e.installed) as installed,sum(e.connected) as connected,max(e.updated_at) as updated
    from public.school_operation_equipment e where e.project_id=p_project_id group by e.site_id
  ), site_rows as (
    select s.id,s.site_code,s.name,a.name as city,coalesce(latest.team_id,legacy.team_id) as team_id,t.name as team_name,
      coalesce(e.items,'[]'::jsonb) as equipment,e.units,e.installed,e.connected,
      case when e.units is null or e.units=0 then 'unknown' when e.installed=0 then 'not_started' when e.installed=e.units then 'installed' else 'partial' end as installation_status,
      greatest(s.updated_at,e.updated,latest.updated_at) as updated_at
    from public.project_sites s join public.project_areas a on a.project_id=s.project_id and a.id=s.project_area_id
    left join equipment e on e.site_id=s.id
    left join lateral(select v.team_id,v.updated_at from public.school_operation_visits v where v.project_id=s.project_id and v.site_id=s.id and v.status<>'cancelled' order by v.updated_at desc,v.id desc limit 1) latest on true
    left join public.project_site_executions legacy on legacy.project_id=s.project_id and legacy.project_site_id=s.id
    left join public.project_execution_teams t on t.project_id=s.project_id and t.id=coalesce(latest.team_id,legacy.team_id)
    where s.project_id=p_project_id
  ), scoped as (
    select s.* from site_rows s where
      (coalesce(p_filters->>'search','')='' or s.name ilike '%'||(p_filters->>'search')||'%' or s.site_code ilike '%'||(p_filters->>'search')||'%')
      and (coalesce(p_filters->>'city','')='' or s.city=p_filters->>'city')
      and (nullif(p_filters->>'siteId','') is null or s.id=(p_filters->>'siteId')::bigint)
      and (coalesce(p_filters->>'installationStatus','')='' or s.installation_status=p_filters->>'installationStatus')
      and (nullif(p_filters->>'teamId','') is null or s.team_id=(p_filters->>'teamId')::bigint)
      and (v_view<>'schools' or nullif(p_filters->>'date','') is null or exists(select 1 from public.school_operation_visits v where v.project_id=p_project_id and v.site_id=s.id and v.visit_date=(p_filters->>'date')::date))
  ), paged as (
    select * from scoped order by case when p_filters->>'sort'='updated' then updated_at end desc,name,id limit v_limit offset v_offset
  ), visits as (
    select v.*,s.name as site_name,s.site_code,s.equipment,t.name as team_name from public.school_operation_visits v
    join scoped s on s.id=v.site_id join public.project_execution_teams t on t.project_id=v.project_id and t.id=v.team_id
    where v.project_id=p_project_id and (nullif(p_filters->>'date','') is null or v.visit_date=(p_filters->>'date')::date)
    and (nullif(p_filters->>'teamId','') is null or v.team_id=(p_filters->>'teamId')::bigint)
  ), activity as (
    select e.*,u.name as actor_name,s.site_code,s.name as site_name from public.school_operation_events e
    join public.users u on u.id=e.actor_user_id left join scoped s on s.id=e.site_id
    where e.project_id=p_project_id and (s.id is not null or (e.site_id is null and coalesce(p_filters->>'search','')='' and coalesce(p_filters->>'city','')='' and nullif(p_filters->>'siteId','') is null and nullif(p_filters->>'teamId','') is null and coalesce(p_filters->>'installationStatus','')=''))
    and (nullif(p_filters->>'date','') is null or (e.created_at at time zone 'Asia/Riyadh')::date=(p_filters->>'date')::date)
  )
  select jsonb_build_object(
    'enabled',v_enabled,'project',(select jsonb_build_object('id',id,'name',name) from public.projects where id=p_project_id),
    'sites',case when v_view='schools' then coalesce((select jsonb_agg(jsonb_build_object('id',id,'siteCode',site_code,'name',name,'city',city,'teamId',team_id,'teamName',team_name,'equipment',equipment,'installationStatus',installation_status,'updatedAt',updated_at)) from paged),'[]'::jsonb) else '[]'::jsonb end,
    'total',case v_view when 'visits' then (select count(*) from visits) when 'activity' then (select count(*) from activity) else (select count(*) from scoped) end,
    'summary',(select jsonb_build_object('schools',count(*),'installedSchools',count(*) filter(where installation_status='installed'),'partialSchools',count(*) filter(where installation_status='partial'),'notStartedSchools',count(*) filter(where installation_status='not_started'),'unknownSchools',count(*) filter(where installation_status='unknown'),'installedUnits',coalesce(sum(installed),0),'connectedUnits',sum(connected)) from scoped),
    'teams',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name) order by name,id) from public.project_execution_teams where project_id=p_project_id and status='active'),'[]'::jsonb),
    'visits',case when v_view='visits' then coalesce((select jsonb_agg(jsonb_build_object('id',id,'siteId',site_id,'siteCode',site_code,'siteName',site_name,'teamId',team_id,'teamName',team_name,'date',visit_date,'sequence',sequence,'workType',work_type,'quantity',quantity,'status',status,'actualDate',actual_date,'version',version,'equipment',equipment)) from (select * from visits order by visit_date,team_id,sequence,id limit v_limit offset v_offset) v),'[]'::jsonb) else '[]'::jsonb end,
    'events',case when v_view='activity' then coalesce((select jsonb_agg(jsonb_build_object('id',id,'siteId',site_id,'siteCode',site_code,'siteName',site_name,'visitId',visit_id,'type',event_type,'actorName',actor_name,'note',public_note,'before',before_data,'after',after_data,'actualDate',actual_date,'createdAt',created_at)) from (select * from activity order by created_at desc,id desc limit v_limit offset v_offset) e),'[]'::jsonb) else '[]'::jsonb end,
    'filters',jsonb_build_object('cities',coalesce((select jsonb_agg(city order by city) from (select distinct city from site_rows) c),'[]'::jsonb))
  ) into v_result;
  return v_result;
end $$;

-- Locks are shared with activation. An old execution command cannot commit behind the snapshot.
create function public.guard_legacy_school_execution() returns trigger
language plpgsql security invoker set search_path='' as $$
declare v_project bigint; v_enabled boolean;
begin
  v_project := case when tg_op='DELETE' then old.project_id else new.project_id end;
  select school_operations_enabled into v_enabled from public.projects where id=v_project for update;
  if v_enabled then raise exception 'SCHOOL_OPERATIONS_LEGACY_WRITE_DISABLED'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
create trigger school_operations_guard_execution before insert or update or delete on public.project_site_executions
for each row execute function public.guard_legacy_school_execution();
create trigger school_operations_guard_equipment_execution before insert or update or delete on public.project_site_equipment_executions
for each row execute function public.guard_legacy_school_execution();

create function public.command_school_operations(p_project_id bigint,p_actor_user_id bigint,p_actor_role text,p_idempotency_key text,p_command jsonb,p_request_id text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  v_enabled boolean; v_type text:=p_command->>'type'; v_site bigint; v_visit bigint;
  v_equipment public.school_operation_equipment%rowtype; v_row public.school_operation_visits%rowtype;
  v_receipt public.school_operation_receipts%rowtype; v_before jsonb:='{}'; v_after jsonb:='{}';
  v_result jsonb; v_reason text; v_event bigint; v_version integer; v_installed integer; v_connected integer; v_inspected integer; v_date date;
begin
  perform public.assert_school_operations_actor(p_project_id,p_actor_user_id,p_actor_role,true);
  if jsonb_typeof(p_command) is distinct from 'object' or length(coalesce(p_idempotency_key,'')) not between 1 and 200
    then raise exception 'SCHOOL_OPERATIONS_INVALID_COMMAND'; end if;
  select school_operations_enabled into v_enabled from public.projects where id=p_project_id for update;
  select * into v_receipt from public.school_operation_receipts where project_id=p_project_id and actor_user_id=p_actor_user_id and idempotency_key=p_idempotency_key;
  if found then
    if v_receipt.command<>p_command then raise exception 'SCHOOL_OPERATIONS_IDEMPOTENCY_CONFLICT'; end if;
    return v_receipt.result;
  end if;
  if v_type='activate' then
    if p_actor_role<>'admin' then raise exception 'SCHOOL_OPERATIONS_FORBIDDEN'; end if;
    if v_enabled then raise exception 'SCHOOL_OPERATIONS_ALREADY_ENABLED'; end if;
    -- One authoritative execution row per site/type is required; never sum revisions.
    if exists(select 1 from public.project_site_equipment_executions x join public.project_equipment_types t on t.id=x.equipment_type_id and t.project_id=x.project_id
      where x.project_id=p_project_id group by x.project_site_id,t.code having count(*)>1)
      then raise exception 'SCHOOL_OPERATIONS_BASELINE_REVIEW_REQUIRED'; end if;
    if exists(select 1 from public.project_site_equipment_executions x join public.project_equipment_types t on t.project_id=x.project_id and t.id=x.equipment_type_id where x.project_id=p_project_id and t.code not in ('split','window'))
      or exists(select 1 from public.project_configuration_site_targets b join public.project_equipment_types t on t.project_id=b.project_id and t.id=b.equipment_type_id where b.project_id=p_project_id and t.code not in ('split','window'))
      then raise exception 'SCHOOL_OPERATIONS_BASELINE_REVIEW_REQUIRED'; end if;
    insert into public.school_operation_equipment(project_id,site_id,equipment_code,source_total,total,installed,provenance)
    select p_project_id,s.id,c.code,src.planned_unit_count,
      coalesce(b.baseline_unit_count,src.baseline_unit_count,x.baseline_unit_count,src.planned_unit_count),coalesce(x.installed_unit_count,0),
      jsonb_build_object('configurationVersionId',cv.id,'sourceImportId',src.source_import_id,'legacyExecutionId',x.id,'legacyDelivered',x.delivered_unit_count,'legacyAccepted',x.accepted_unit_count)
    from public.project_sites s cross join (values('split'),('window')) c(code)
    left join public.project_equipment_types t on t.project_id=s.project_id and t.code=c.code
    left join public.project_site_equipment_targets src on src.project_id=s.project_id and src.project_site_id=s.id and (src.equipment_type_code=c.code or src.equipment_type_id=t.id)
    left join public.project_site_equipment_executions x on x.project_id=s.project_id and x.project_site_id=s.id and x.equipment_type_id=t.id
    left join public.project_configuration_versions cv on cv.project_id=s.project_id and cv.status='published'
    left join public.project_configuration_site_targets b on b.project_id=s.project_id and b.project_site_id=s.id and b.equipment_type_id=t.id and b.configuration_version_id=cv.id
    where s.project_id=p_project_id and coalesce(b.baseline_unit_count,src.baseline_unit_count,x.baseline_unit_count,src.planned_unit_count) is not null;
    if exists(select 1 from public.school_operation_equipment where project_id=p_project_id and total<greatest((provenance->>'legacyDelivered')::integer,(provenance->>'legacyAccepted')::integer))
      then raise exception 'SCHOOL_OPERATIONS_BASELINE_REVIEW_REQUIRED'; end if;
    -- Carry forward real, unfinished scheduled assignments only; no invented visit dates.
    insert into public.school_operation_visits(project_id,site_id,team_id,visit_date,work_type)
    select project_id,project_site_id,team_id,scheduled_installation_date,'installation'
    from public.project_site_executions where project_id=p_project_id and team_id is not null
      and scheduled_installation_date is not null and stage in ('assigned','delivered','correction_required');
    update public.projects set school_operations_enabled=true where id=p_project_id;
    v_after:=jsonb_build_object('enabled',true); v_reason:='تفعيل إدارة تنفيذ المدارس';
  else
    if not v_enabled then raise exception 'SCHOOL_OPERATIONS_NOT_ENABLED'; end if;
    v_site:=(p_command->>'siteId')::bigint;
    if not exists(select 1 from public.project_sites where project_id=p_project_id and id=v_site and status='active')
      then raise exception 'SCHOOL_OPERATIONS_SITE_NOT_FOUND'; end if;
    v_reason:=btrim(coalesce(nullif(btrim(p_command->>'reason'),''),p_command->>'note',''));
    if length(v_reason)>2000 then raise exception 'SCHOOL_OPERATIONS_INVALID_REASON'; end if;
    if v_type='set_quantity' then
      if length(v_reason)<20 or p_command->>'equipmentCode' not in ('split','window') then raise exception 'SCHOOL_OPERATIONS_INVALID_COMMAND'; end if;
      select * into v_equipment from public.school_operation_equipment where project_id=p_project_id and site_id=v_site and equipment_code=p_command->>'equipmentCode' for update;
      if not found then raise exception 'SCHOOL_OPERATIONS_BASELINE_REQUIRED'; end if;
      if v_equipment.version is distinct from (p_command->>'expectedVersion')::integer then raise exception 'SCHOOL_OPERATIONS_VERSION_CONFLICT'; end if;
      v_before:=jsonb_build_object('total',v_equipment.total,'equipmentCode',v_equipment.equipment_code);
      update public.school_operation_equipment set total=(p_command->>'total')::integer,version=version+1,updated_at=now()
      where project_id=p_project_id and site_id=v_site and equipment_code=p_command->>'equipmentCode' returning version into v_version;
      v_after:=jsonb_build_object('total',(p_command->>'total')::integer,'equipmentCode',p_command->>'equipmentCode');
    elsif v_type='save_visit' then
      if not exists(select 1 from public.project_execution_teams where project_id=p_project_id and id=(p_command->>'teamId')::bigint and status='active') then raise exception 'SCHOOL_OPERATIONS_TEAM_NOT_FOUND'; end if;
      v_visit:=nullif(p_command->>'visitId','')::bigint;
      if v_visit is not null then
        select * into v_row from public.school_operation_visits where project_id=p_project_id and site_id=v_site and id=v_visit for update;
        if not found then raise exception 'SCHOOL_OPERATIONS_VISIT_NOT_FOUND'; end if;
        if v_row.version is distinct from (p_command->>'expectedVersion')::integer then raise exception 'SCHOOL_OPERATIONS_VERSION_CONFLICT'; end if;
        if v_row.status not in ('assigned','in_progress') then raise exception 'SCHOOL_OPERATIONS_VISIT_FINAL'; end if;
        if length(v_reason)<20 then raise exception 'SCHOOL_OPERATIONS_INVALID_REASON'; end if;
        v_before:=jsonb_build_object('teamId',v_row.team_id,'date',v_row.visit_date,'quantity',v_row.quantity,'sequence',v_row.sequence);
        update public.school_operation_visits set team_id=(p_command->>'teamId')::bigint,visit_date=(p_command->>'date')::date,
          sequence=coalesce((p_command->>'sequence')::integer,0),work_type=p_command->>'workType',quantity=(p_command->>'quantity')::integer,
          version=version+1,updated_at=now() where id=v_visit returning * into v_row;
      else
        if coalesce((p_command->>'expectedVersion')::integer,0)<>0 then raise exception 'SCHOOL_OPERATIONS_VERSION_CONFLICT'; end if;
        insert into public.school_operation_visits(project_id,site_id,team_id,visit_date,sequence,work_type,quantity)
        values(p_project_id,v_site,(p_command->>'teamId')::bigint,(p_command->>'date')::date,coalesce((p_command->>'sequence')::integer,0),p_command->>'workType',(p_command->>'quantity')::integer)
        returning * into v_row;
        v_visit:=v_row.id;
      end if;
      v_version:=v_row.version;
      v_after:=jsonb_build_object('teamId',v_row.team_id,'date',v_row.visit_date,'quantity',v_row.quantity,'sequence',v_row.sequence,'workType',v_row.work_type);
    elsif v_type='record_work' then
      v_visit:=(p_command->>'visitId')::bigint;
      select * into v_row from public.school_operation_visits where project_id=p_project_id and site_id=v_site and id=v_visit for update;
      if not found then raise exception 'SCHOOL_OPERATIONS_VISIT_NOT_FOUND'; end if;
      if v_row.version is distinct from (p_command->>'expectedVersion')::integer then raise exception 'SCHOOL_OPERATIONS_VERSION_CONFLICT'; end if;
      if v_row.status not in ('assigned','in_progress') then raise exception 'SCHOOL_OPERATIONS_VISIT_FINAL'; end if;
      v_date:=(p_command->>'actualDate')::date;
      if v_date is null or v_date>(now() at time zone 'Asia/Riyadh')::date then raise exception 'SCHOOL_OPERATIONS_INVALID_DATE'; end if;
      v_installed:=coalesce((p_command->>'installed')::integer,0); v_connected:=coalesce((p_command->>'connected')::integer,0); v_inspected:=coalesce((p_command->>'inspected')::integer,0);
      if least(v_installed,v_connected,v_inspected)<0 or p_command->>'result' is null or p_command->>'result' not in ('completed','not_done')
        or (p_command->>'result'='not_done' and (v_installed+v_connected+v_inspected<>0 or length(v_reason)<20))
        or (v_row.work_type='maintenance' and v_installed+v_connected+v_inspected<>0)
        then raise exception 'SCHOOL_OPERATIONS_INVALID_COMMAND'; end if;
      if p_command->>'equipmentCode' not in ('split','window') then raise exception 'SCHOOL_OPERATIONS_INVALID_COMMAND'; end if;
      select * into v_equipment from public.school_operation_equipment where project_id=p_project_id and site_id=v_site and equipment_code=p_command->>'equipmentCode' for update;
      if not found then raise exception 'SCHOOL_OPERATIONS_BASELINE_REQUIRED'; end if;
      v_before:=jsonb_build_object('installed',v_equipment.installed,'connected',v_equipment.connected,'inspected',v_equipment.inspected);
      update public.school_operation_equipment set installed=installed+v_installed,
        connected=case when v_connected>0 then coalesce(connected,0)+v_connected else connected end,
        inspected=case when v_inspected>0 then coalesce(inspected,0)+v_inspected else inspected end,
        version=version+1,updated_at=now() where project_id=p_project_id and site_id=v_site and equipment_code=p_command->>'equipmentCode';
      update public.school_operation_visits set status=p_command->>'result',actual_date=v_date,version=version+1,updated_at=now() where id=v_visit returning version into v_version;
      v_after:=jsonb_build_object('installedDelta',v_installed,'connectedDelta',v_connected,'inspectedDelta',v_inspected,'equipmentCode',p_command->>'equipmentCode','result',p_command->>'result');
    else raise exception 'SCHOOL_OPERATIONS_INVALID_COMMAND'; end if;
  end if;
  insert into public.school_operation_events(project_id,site_id,visit_id,event_type,actor_user_id,public_note,before_data,after_data,actual_date,request_id)
  values(p_project_id,v_site,v_visit,v_type,p_actor_user_id,coalesce(v_reason,''),v_before,v_after,v_date,left(p_request_id,200)) returning id into v_event;
  v_result:=jsonb_build_object('ok',true,'type',v_type,'siteId',v_site,'visitId',v_visit,'version',v_version,'eventId',v_event);
  insert into public.school_operation_receipts(project_id,actor_user_id,idempotency_key,command,result) values(p_project_id,p_actor_user_id,p_idempotency_key,p_command,v_result);
  return v_result;
end $$;

create trigger school_operations_guard_source before insert or update or delete on public.project_site_equipment_targets
for each row execute function public.guard_legacy_school_execution();
create trigger school_operations_guard_sites before insert or update or delete on public.project_sites
for each row execute function public.guard_legacy_school_execution();
create trigger school_operations_guard_configuration before insert or update or delete on public.project_configuration_versions
for each row execute function public.guard_legacy_school_execution();
create trigger school_operations_guard_configuration_targets before insert or update or delete on public.project_configuration_site_targets
for each row execute function public.guard_legacy_school_execution();

revoke all on function public.assert_school_operations_actor(bigint,bigint,text,boolean),public.guard_legacy_school_execution(),public.read_school_operations(bigint,bigint,text,jsonb),public.command_school_operations(bigint,bigint,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.assert_school_operations_actor(bigint,bigint,text,boolean),public.guard_legacy_school_execution(),public.read_school_operations(bigint,bigint,text,jsonb),public.command_school_operations(bigint,bigint,text,text,jsonb,text) to service_role;
