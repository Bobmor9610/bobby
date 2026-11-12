-- Authorization foundation only. Does not configure an account or enable scheduling.
create table public.assignment_automation_identity (
  id integer primary key check (id=1),
  version integer not null default 0 check (version>=0),
  user_id bigint references public.users(id),
  enabled boolean not null default false,
  expires_at timestamptz,
  updated_by_user_id bigint references public.users(id),
  updated_at timestamptz not null default now(),
  check (not enabled or (user_id is not null and expires_at is not null))
);
insert into public.assignment_automation_identity(id) values(1);
create table public.assignment_automation_identity_events (
  version integer primary key,
  actor_user_id bigint not null references public.users(id),
  reason text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.assignment_automation_identity enable row level security;
alter table public.assignment_automation_identity_events enable row level security;
revoke all on public.assignment_automation_identity,public.assignment_automation_identity_events from public,anon,authenticated,service_role;
grant select,update on public.assignment_automation_identity to service_role;
grant select,insert on public.assignment_automation_identity_events to service_role;
alter table public.assignment_policy_previews add column automation_identity_version integer references public.assignment_automation_identity_events(version);

create function public.reject_assignment_automation_history_change()
returns trigger language plpgsql security invoker set search_path='' as $$
begin raise exception 'Automation history is immutable' using errcode='42501'; end $$;
create trigger assignment_automation_history_immutable before update or delete or truncate
on public.assignment_automation_identity_events for each statement execute function public.reject_assignment_automation_history_change();

create function public.read_assignment_automation_identity()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('outcome',case when a.user_id is null then 'unconfigured'
   when a.enabled and a.expires_at>statement_timestamp() and u.status='active' and u.role in ('admin','operations_manager') then 'ready'
   else 'unavailable' end,'version',a.version,'userId',a.user_id,'role',u.role,'enabled',a.enabled,'expiresAt',a.expires_at)
 from public.assignment_automation_identity a left join public.users u on u.id=a.user_id where a.id=1;
$$;

create function public.set_assignment_automation_identity(p_actor_user_id bigint,p_expected_version integer,p_user_id bigint,
 p_enabled boolean,p_expires_at timestamptz,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare current_row public.assignment_automation_identity; snapshot jsonb;
begin
 perform 1 from public.users where id=p_actor_user_id and status='active' and role='admin' for share;
 if not found then raise exception 'Automation administration denied' using errcode='42501'; end if;
 if p_enabled is null or p_expected_version is null or length(btrim(coalesce(p_reason,''))) not between 3 and 1000 then
   raise exception 'Invalid automation delegation' using errcode='22023';
 end if;
 select * into current_row from public.assignment_automation_identity where id=1 for update;
 if current_row.version is distinct from p_expected_version then return jsonb_build_object('outcome','conflict','reason','AUTOMATION_IDENTITY_STALE'); end if;
 if p_enabled then
   if p_expires_at is null or not isfinite(p_expires_at) or p_expires_at<=clock_timestamp() then
     raise exception 'Invalid automation expiry' using errcode='22023';
   end if;
   perform 1 from public.users where id=p_user_id and status='active' and role in ('admin','operations_manager') for share;
   if not found then raise exception 'Automation principal unavailable' using errcode='22023'; end if;
 end if;
 update public.assignment_automation_identity set version=version+1,user_id=p_user_id,enabled=p_enabled,
   expires_at=p_expires_at,updated_by_user_id=p_actor_user_id,updated_at=clock_timestamp() where id=1 returning * into current_row;
 snapshot:=to_jsonb(current_row);
 insert into public.assignment_automation_identity_events(version,actor_user_id,reason,snapshot)
   values(current_row.version,p_actor_user_id,btrim(p_reason),snapshot);
 return jsonb_build_object('outcome','saved','version',current_row.version,'identity',snapshot);
end $$;

-- Lock late, after the ordinary preview/commit locks. Changing delegation never
-- takes order/policy locks; this avoids reversing the normal assignment lock order.
create function public.assert_assignment_automation_identity(p_expected_version integer,p_user_id bigint)
returns void language plpgsql security invoker set search_path='' as $$
declare identity_row public.assignment_automation_identity;
begin
 select * into identity_row from public.assignment_automation_identity where id=1 for share;
 if not found or identity_row.version is distinct from p_expected_version or identity_row.user_id is distinct from p_user_id then
   raise exception 'AUTOMATION_IDENTITY_STALE' using errcode='P0002';
 end if;
 if not identity_row.enabled or identity_row.expires_at<=clock_timestamp() or identity_row.expires_at is null
   or not exists(select 1 from public.users where id=p_user_id and status='active' and role in ('admin','operations_manager')) then
   raise exception 'AUTOMATION_IDENTITY_UNAVAILABLE' using errcode='P0002';
 end if;
end $$;

create function public.create_assignment_automation_preview(p_expected_identity_version integer,p_expected_policy_version integer,p_assignments jsonb)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare identity_row public.assignment_automation_identity; saved jsonb;
begin
 select * into identity_row from public.assignment_automation_identity where id=1;
 if identity_row.version is distinct from p_expected_identity_version then
   raise exception 'AUTOMATION_IDENTITY_STALE' using errcode='P0002';
 end if;
 if not identity_row.enabled or identity_row.user_id is null or identity_row.expires_at<=clock_timestamp() then
   raise exception 'AUTOMATION_IDENTITY_UNAVAILABLE' using errcode='P0002';
 end if;
 -- Read first without a principal lock; recheck under lock after ordinary preview
 -- creation. An exception rolls back the just-created preview on concurrent revoke.
 saved:=public.create_assignment_policy_preview(identity_row.user_id,p_expected_policy_version,p_assignments);
 if saved->>'outcome'<>'created' then return saved; end if;
 perform public.assert_assignment_automation_identity(p_expected_identity_version,identity_row.user_id);
 update public.assignment_policy_previews set automation_identity_version=p_expected_identity_version
   where id=(saved->>'previewId')::uuid;
 return saved || jsonb_build_object('automationIdentityVersion',p_expected_identity_version);
exception when no_data_found then
 return jsonb_build_object('outcome','conflict','reason',sqlerrm);
end $$;

create function public.commit_assignment_automation_preview(p_preview_id uuid,p_idempotency_key text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare preview public.assignment_policy_previews;
begin
 select * into preview from public.assignment_policy_previews where id=p_preview_id;
 if not found or preview.automation_identity_version is null then
   return jsonb_build_object('outcome','conflict','reason','AUTOMATION_PREVIEW_REQUIRED');
 end if;
 -- Actor is derived from the owned preview, never supplied by the automation caller.
 -- Core commit revalidates delegation for new writes, even via the manual endpoint.
 return public.commit_assignment_policy_preview(preview.actor_user_id,p_preview_id,p_idempotency_key);
end $$;

revoke all on function public.reject_assignment_automation_history_change(),public.read_assignment_automation_identity(),
 public.set_assignment_automation_identity(bigint,integer,bigint,boolean,timestamptz,text),
 public.assert_assignment_automation_identity(integer,bigint),public.create_assignment_automation_preview(integer,integer,jsonb),
 public.commit_assignment_automation_preview(uuid,text) from public,anon,authenticated;
grant execute on function public.reject_assignment_automation_history_change(),public.read_assignment_automation_identity(),
 public.set_assignment_automation_identity(bigint,integer,bigint,boolean,timestamptz,text),
 public.assert_assignment_automation_identity(integer,bigint),public.create_assignment_automation_preview(integer,integer,jsonb),
 public.commit_assignment_automation_preview(uuid,text) to service_role;

-- Forward replacement preserves manual behavior and the guard requirement, while
-- binding automation-marked previews to the current expiring delegation.
create or replace function public.commit_assignment_policy_preview(p_actor_user_id bigint,p_preview_id uuid,p_idempotency_key text)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  preview public.assignment_policy_previews; replay public.assignment_policy_previews;
  actor public.users; item jsonb; o public.service_orders; t public.technicians;
  p public.assignment_area_policies; membership public.assignment_area_managers; lim public.assignment_manager_limits;
  v_version integer; task_day date; matches integer; global_orders bigint; global_devices bigint;
  area_orders bigint; area_devices bigint; coverage_key text; canonical_key text; covered boolean;
  availability jsonb; marker text; candidate jsonb; applied jsonb; results jsonb := '[]';
begin
  if p_idempotency_key is null or length(p_idempotency_key) not between 1 and 100 then
    raise exception 'Invalid idempotency key' using errcode='22023';
  end if;
  -- READ COMMITTED is required: after waiting for the lock, capacity reads need a fresh snapshot.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception 'Assignment requires read committed' using errcode='22023';
  end if;
  lock table public.service_orders in share row exclusive mode;
  lock table public.technicians,public.users,public.operational_cities in share mode;
  select * into actor from public.users where id=p_actor_user_id and status='active' and role in ('admin','operations_manager');
  if not found then raise exception 'Assignment access denied' using errcode='42501'; end if;
  select * into replay from public.assignment_policy_previews where actor_user_id=p_actor_user_id and idempotency_key=p_idempotency_key;
  if found then
    if replay.id <> p_preview_id then return jsonb_build_object('outcome','conflict','reason','IDEMPOTENCY_CONFLICT'); end if;
    return replay.result;
  end if;
  select version into v_version from public.assignment_policy_state where id=1 for share;
  if (select write_guard_enabled from public.assignment_policy_state where id=1) is not true then
    raise exception 'ASSIGNMENT_WRITE_GUARD_DISABLED' using errcode='P0002';
  end if;
  lock table public.assignment_area_policies,public.assignment_area_managers,public.assignment_manager_limits,public.assignment_settings in share mode;
  select * into preview from public.assignment_policy_previews where id=p_preview_id and actor_user_id=p_actor_user_id for update;
  if not found then raise exception 'PREVIEW_NOT_FOUND' using errcode='P0002'; end if;
  if preview.automation_identity_version is not null then perform public.assert_assignment_automation_identity(preview.automation_identity_version,p_actor_user_id); end if;
  if preview.result is not null then raise exception 'PREVIEW_CONSUMED' using errcode='P0002'; end if;
  if preview.expires_at <= clock_timestamp() then raise exception 'PREVIEW_EXPIRED' using errcode='P0002'; end if;
  if preview.policy_version <> v_version then raise exception 'POLICY_STALE' using errcode='P0002'; end if;
  if preview.manager_facts_fingerprint is distinct from public.assignment_manager_facts_fingerprint() then
    raise exception 'MANAGER_FACTS_STALE' using errcode='P0002';
  end if;
  if not exists(select 1 from public.assignment_settings where id=1 and (settings_json::jsonb->>'enabled')::boolean is true) then
    raise exception 'ASSIGNMENT_DISABLED' using errcode='P0002';
  end if;
  for item in select value from jsonb_array_elements(preview.entries) order by (value->>'orderId')::bigint loop
    select * into o from public.service_orders where id=(item->>'orderId')::bigint;
    if not found or md5(to_jsonb(o)::text) <> item->>'orderFingerprint'
      or o.technician_id is not null or o.status in ('completed','canceled') then
      raise exception 'ORDER_STALE' using errcode='P0002';
    end if;
    task_day := coalesce(o.scheduled_date,o.preferred_date);
    if task_day is null or o.ac_count is null or o.ac_count <= 0 then raise exception 'INVALID_ORDER_FACTS' using errcode='P0002'; end if;
    if o.city_code='qassim' or not exists(select 1 from public.operational_cities where code=o.city_code and is_active) then
      raise exception 'CITY_REQUIRES_REVIEW' using errcode='P0002';
    end if;
    select count(*) into matches from public.assignment_area_policies a
      where a.city_code=o.city_code and task_day between a.valid_from and a.valid_to
      and (a.district_key='' or public.normalize_assignment_district(a.district_key)=public.normalize_assignment_district(o.district))
      and (a.district_key<>'' or not exists(select 1 from public.assignment_area_policies d where d.city_code=o.city_code
        and d.district_key<>'' and public.normalize_assignment_district(d.district_key)=public.normalize_assignment_district(o.district) and task_day between d.valid_from and d.valid_to));
    select * into p from public.assignment_area_policies where policy_key=item->>'policyKey';
    if matches<>1 or not found or not p.enabled or p.city_code<>o.city_code or task_day not between p.valid_from and p.valid_to
      or (p.district_key<>'' and public.normalize_assignment_district(p.district_key)<>public.normalize_assignment_district(o.district))
      or (p.district_key='' and exists(select 1 from public.assignment_area_policies d where d.city_code=o.city_code
        and d.district_key<>'' and public.normalize_assignment_district(d.district_key)=public.normalize_assignment_district(o.district) and task_day between d.valid_from and d.valid_to)) then
      raise exception 'POLICY_CONFLICT' using errcode='P0002';
    end if;
    select * into membership from public.assignment_area_managers where policy_key=p.policy_key and manager_id=(item->>'managerId')::bigint and enabled;
    if not found then raise exception 'MANAGER_OUTSIDE_POOL' using errcode='P0002'; end if;
    select * into t from public.technicians where id=membership.manager_id;
    if not found or md5(to_jsonb(t)::text)<>item->>'managerFingerprint' or t.team_role<>'manager'
      or t.manager_technician_id is not null or t.status<>'available'
      or not exists(select 1 from public.users where id=t.user_id and status='active') then
      raise exception 'MANAGER_INELIGIBLE' using errcode='P0002';
    end if;
    if not (o.city_code=any(public.assignment_manager_coverage_city_codes(t.id))) then
      raise exception 'MANAGER_COVERAGE_UNVERIFIED' using errcode='P0002';
    end if;
    -- Missing/invalid facts are never converted to zero load.
    if exists(select 1 from public.service_orders x left join public.technicians xt on xt.id=x.technician_id
      left join public.technicians xm on xm.id=case when xt.team_role='member' then xt.manager_technician_id else xt.id end
      where x.technician_id is not null and x.status<>'canceled'
      and (coalesce(x.scheduled_date,x.preferred_date)=task_day or coalesce(x.scheduled_date,x.preferred_date) is null)
      and (x.ac_count is null or x.ac_count<=0 or coalesce(x.scheduled_date,x.preferred_date) is null
        or xm.id is null or xm.team_role<>'manager' or xm.manager_technician_id is not null
        or not exists(select 1 from public.operational_cities c where c.code=x.city_code))) then
      raise exception 'CAPACITY_INCOMPLETE' using errcode='P0002';
    end if;
    select count(*),coalesce(sum(x.ac_count),0),
      count(*) filter(where x.city_code=o.city_code and (p.district_key='' or public.normalize_assignment_district(x.district)=public.normalize_assignment_district(p.district_key))),
      coalesce(sum(x.ac_count) filter(where x.city_code=o.city_code and (p.district_key='' or public.normalize_assignment_district(x.district)=public.normalize_assignment_district(p.district_key))),0)
      into global_orders,global_devices,area_orders,area_devices
      from public.service_orders x join public.technicians xt on xt.id=x.technician_id
      where x.status<>'canceled' and coalesce(x.scheduled_date,x.preferred_date)=task_day
      and case when xt.team_role='member' then xt.manager_technician_id else xt.id end=t.id;
    select * into lim from public.assignment_manager_limits where manager_id=t.id;
    if not found then raise exception 'INVALID_MANAGER_LIMITS' using errcode='P0002'; end if;
    if global_orders+1>lim.daily_orders or area_orders+1>membership.daily_orders then raise exception 'DAILY_ORDER_LIMIT' using errcode='P0002'; end if;
    if global_devices+o.ac_count>lim.daily_devices or area_devices+o.ac_count>membership.daily_devices then raise exception 'DAILY_DEVICE_LIMIT' using errcode='P0002'; end if;
    candidate := jsonb_build_object('orderId',o.id,'requestNumber',o.request_number,'technicianId',t.id,'technicianName',t.name,
      'source','policy_engine','auditEntry',jsonb_build_object('type','assignment','source','policy_engine','autoAssigned',true,
        'technicianId',t.id,'policyKey',p.policy_key,'policyVersion',v_version,'previewId',preview.id),
      'metadata',jsonb_build_object('policyKey',p.policy_key,'policyVersion',v_version,'previewId',preview.id),
      'notification',jsonb_build_object('userId',t.user_id,'kind','assignment','targetRole','technician',
        'title','تم إسناد طلب جديد','body','تم إسناد الطلب ' || o.request_number));
    if preview.automation_identity_version is not null then
      perform public.assert_assignment_automation_identity(preview.automation_identity_version,p_actor_user_id);
      candidate:=jsonb_set(candidate,'{metadata}',(candidate->'metadata')||jsonb_build_object(
        'executionSource','scheduled_automation','automationIdentityVersion',preview.automation_identity_version));
    end if;
    applied := public.apply_auto_assignment_batch(jsonb_build_array(candidate),'[]',
      jsonb_build_object('id',actor.id,'name',actor.name,'email',actor.email,'role',actor.role),jsonb_build_object('requestId',preview.id::text));
    if coalesce(jsonb_array_length(applied->'assignments'),0)<>1 then raise exception 'ORDER_STALE' using errcode='P0002'; end if;
    results := results || (applied->'assignments');
  end loop;
  if preview.automation_identity_version is not null then perform public.assert_assignment_automation_identity(preview.automation_identity_version,p_actor_user_id); end if;
  applied:=jsonb_build_object('outcome','committed','previewId',preview.id,'assignments',results);
  update public.assignment_policy_previews set idempotency_key=p_idempotency_key,result=applied where id=preview.id;
  return applied;
exception when no_data_found then
  -- The exception subtransaction rolls back ALL assignments, audit, notifications and outbox writes.
  return jsonb_build_object('outcome','conflict','reason',sqlerrm);
end $$;

