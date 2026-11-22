-- Durable scheduling only: no account selection or activation.
create table public.assignment_automation_runs (
 id uuid primary key default gen_random_uuid(), identity_version integer not null references public.assignment_automation_identity_events(version),
 actor_user_id bigint not null references public.users(id), date_from date not null,date_to date not null,
 trigger_kind text not null check(trigger_kind in ('interval','new_orders')),
 status text not null default 'active' check(status in ('active','completed','failed')),
 lease_token uuid,lease_expires_at timestamptz,after_order_id bigint not null default 0 check(after_order_id>=0),
 current_page_id uuid,attempt_count integer not null default 0,page_count integer not null default 0,
 created_at timestamptz not null default clock_timestamp(),completed_at timestamptz,last_error text,
 check(date_to between date_from and date_from+1)
);
create unique index assignment_automation_one_active on public.assignment_automation_runs(status) where status='active';
create table public.assignment_automation_run_state(id integer primary key check(id=1),run_id uuid references public.assignment_automation_runs(id));
insert into public.assignment_automation_run_state values(1,null);
create table public.assignment_automation_run_pages (
 id uuid primary key default gen_random_uuid(),run_id uuid not null references public.assignment_automation_runs(id),
 preview_id uuid unique references public.assignment_policy_previews(id),policy_version integer not null,
 candidate_ids jsonb not null,decisions jsonb not null,has_more boolean not null,
 start_cursor bigint not null,next_cursor bigint not null,
 status text not null default 'prepared' check(status in ('prepared','committed','conflict')),
 result jsonb,created_at timestamptz not null default clock_timestamp(),committed_at timestamptz
);
alter table public.assignment_automation_runs add foreign key(current_page_id) references public.assignment_automation_run_pages(id);
alter table public.assignment_policy_previews add column automation_run_id uuid references public.assignment_automation_runs(id);
alter table public.assignment_automation_runs enable row level security;
alter table public.assignment_automation_run_state enable row level security;
alter table public.assignment_automation_run_pages enable row level security;
revoke all on public.assignment_automation_runs,public.assignment_automation_run_state,public.assignment_automation_run_pages from public,anon,authenticated,service_role;
grant select,insert,update on public.assignment_automation_runs,public.assignment_automation_run_pages to service_role;
grant select,update on public.assignment_automation_run_state to service_role;

create function public.assignment_automation_settings_ready() returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.assignment_settings where id=1 and settings_json::jsonb->>'enabled'='true'
 and settings_json::jsonb->>'executionMode'='vps_automatic')
 and exists(select 1 from public.assignment_policy_state where id=1 and write_guard_enabled);
$$;
create function public.assert_assignment_automation_run(p_run_id uuid,p_token uuid,p_preview_id uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare r public.assignment_automation_runs;
begin
 -- Identity must already be locked by caller; never take identity after run.
 select * into r from public.assignment_automation_runs where id=p_run_id for update;
 if not found or r.status<>'active' or p_token is null or r.lease_token is distinct from p_token
 or r.lease_expires_at is null or r.lease_expires_at<=clock_timestamp() then raise exception 'RUN_LEASE_STALE' using errcode='P0002'; end if;
 if not public.assignment_automation_settings_ready() then raise exception 'AUTOMATION_DISABLED' using errcode='P0002'; end if;
 if p_preview_id is not null and not exists(select 1 from public.assignment_automation_run_pages
 where id=r.current_page_id and run_id=r.id and preview_id=p_preview_id and status='prepared') then
 raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
end $$;

create function public.claim_assignment_automation_run(p_trigger text) returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.assignment_automation_runs; a public.assignment_automation_identity; s jsonb; cadence integer:=15; d date; page jsonb;
begin
 if p_trigger is null or p_trigger not in ('interval','new_orders') then raise exception 'Invalid automation trigger' using errcode='22023'; end if;
 perform 1 from public.assignment_automation_run_state where id=1 for update;
 select * into r from public.assignment_automation_runs where id=(select run_id from public.assignment_automation_run_state where id=1) for update;
 select * into a from public.assignment_automation_identity where id=1;
 -- Claim never waits for identity/policy/order locks after coordinator/run.
 if r.status='active' and (a.version is distinct from r.identity_version or a.user_id is distinct from r.actor_user_id
 or a.enabled is not true or a.expires_at is null or a.expires_at<=clock_timestamp() or not exists(select 1 from public.users where id=a.user_id and status='active' and role in ('admin','operations_manager'))) then
 update public.assignment_automation_runs set status='failed',last_error='AUTOMATION_IDENTITY_STALE',lease_token=null,lease_expires_at=null,completed_at=clock_timestamp() where id=r.id;
 return jsonb_build_object('outcome','conflict','reason','AUTOMATION_IDENTITY_STALE','runId',r.id); end if;
 if not public.assignment_automation_settings_ready() then return jsonb_build_object('outcome','skipped','reason','AUTOMATION_DISABLED'); end if;
 select settings_json::jsonb into s from public.assignment_settings where id=1;
 if p_trigger='new_orders' and s->>'runOnNewOrders' is distinct from 'true' then return jsonb_build_object('outcome','skipped','reason','NEW_ORDERS_DISABLED'); end if;
 if r.status='active' then
 if r.lease_expires_at>clock_timestamp() and r.lease_token is not null then return jsonb_build_object('outcome','skipped','reason','RUN_BUSY','runId',r.id); end if;
 else
 if a.enabled is not true or a.user_id is null or a.expires_at is null or a.expires_at<=clock_timestamp()
 or not exists(select 1 from public.users where id=a.user_id and status='active' and role in ('admin','operations_manager')) then
 return jsonb_build_object('outcome','skipped','reason','AUTOMATION_IDENTITY_UNAVAILABLE'); end if;
 if coalesce(s->>'dateRange','') not in ('today','today_tomorrow') then return jsonb_build_object('outcome','skipped','reason','UNSUPPORTED_DATE_SCOPE'); end if;
 if coalesce(s->>'automationIntervalMinutes','') ~ '^[0-9]{1,9}$' then cadence:=greatest(1,least(1440,(s->>'automationIntervalMinutes')::integer)); end if;
 if r.completed_at is not null and clock_timestamp()<r.completed_at+(case when p_trigger='new_orders' then interval '60 seconds' else cadence*interval '1 minute' end) then
 return jsonb_build_object('outcome','skipped','reason','CADENCE_NOT_DUE'); end if;
 d:=(clock_timestamp() at time zone 'Asia/Riyadh')::date;
 insert into public.assignment_automation_runs(identity_version,actor_user_id,date_from,date_to,trigger_kind)
 values(a.version,a.user_id,d,d+case when s->>'dateRange'='today_tomorrow' then 1 else 0 end,p_trigger) returning * into r;
 update public.assignment_automation_run_state set run_id=r.id where id=1;
 end if;
 update public.assignment_automation_runs set lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '120 seconds',attempt_count=attempt_count+1 where id=r.id returning * into r;
 if r.current_page_id is not null then select jsonb_build_object('pageId',id,'previewId',preview_id) into page from public.assignment_automation_run_pages where id=r.current_page_id; end if;
 return jsonb_build_object('outcome','claimed','runId',r.id,'leaseToken',r.lease_token,'identityVersion',r.identity_version,'actorUserId',r.actor_user_id,'dateFrom',r.date_from,'dateTo',r.date_to,'afterOrderId',r.after_order_id,'page',page);
end $$;

create function public.prepare_assignment_automation_run_page(p_run_id uuid,p_lease_token uuid,p_expected_policy_version integer,p_candidate_ids jsonb,p_assignments jsonb,p_decisions jsonb,p_has_more boolean)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.assignment_automation_runs; saved jsonb; pid uuid:=gen_random_uuid(); preview_id uuid; n integer; ids jsonb; actual_ids jsonb; sanitized jsonb; next_id bigint;
begin
 select * into r from public.assignment_automation_runs where id=p_run_id;
 if not found then raise exception 'RUN_NOT_FOUND' using errcode='P0002'; end if;
 if jsonb_typeof(p_candidate_ids) is distinct from 'array' or jsonb_typeof(p_assignments) is distinct from 'array'
 or jsonb_typeof(p_decisions) is distinct from 'array' or p_has_more is null then raise exception 'Invalid run page arrays' using errcode='22023'; end if;
 n:=jsonb_array_length(p_candidate_ids);
 if n>500 or (p_has_more and n<>500) or jsonb_array_length(p_decisions)<>n then raise exception 'Invalid run page size' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_candidate_ids) x where jsonb_typeof(x)<>'number' or x::text !~ '^[1-9][0-9]{0,15}$' or (x::text)::numeric>9007199254740991 or (x::text)::bigint<=r.after_order_id) then raise exception 'Invalid run candidate IDs' using errcode='22023'; end if;
 select coalesce(jsonb_agg(id order by id),'[]'),coalesce(max(id),r.after_order_id) into ids,next_id from(select distinct (value::text)::bigint id from jsonb_array_elements(p_candidate_ids)) x;
 if ids<>p_candidate_ids then raise exception 'Candidates must be unique ascending IDs' using errcode='22023'; end if;
 -- Validate the exact first scanned page against the same canonical query used by the engine.
 select coalesce(jsonb_agg(id order by id),'[]') into actual_ids from(select id from public.list_assignment_policy_candidates(r.date_from,r.date_to,r.after_order_id,'') limit 500) x;
 if p_has_more is distinct from exists(select 1 from public.list_assignment_policy_candidates(r.date_from,r.date_to,r.after_order_id,'') offset 500) then raise exception 'RUN_HAS_MORE_STALE' using errcode='P0002'; end if;
 if actual_ids<>ids then raise exception 'RUN_CANDIDATES_STALE' using errcode='P0002'; end if;
 if exists(select 1 from jsonb_array_elements(p_decisions) x where x->'managerId' is not null and x->'managerId'<>'null'::jsonb and (jsonb_typeof(x->'managerId')<>'number' or x->>'managerId' !~ '^[1-9][0-9]{0,15}$' or (x->>'managerId')::numeric>9007199254740991)) then raise exception 'Invalid decision manager ID' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_decisions) x where x->>'action' is null or x->>'action' not in ('assign','review','reject') or not (ids @> jsonb_build_array(x->'orderId')))
 or (select count(distinct x->>'orderId') from jsonb_array_elements(p_decisions) x)<>n
 or exists(select 1 from jsonb_array_elements(p_assignments) x where not(ids @> jsonb_build_array(x->'orderId')))
 or exists(select 1 from jsonb_array_elements(p_decisions) x where (x->>'action'='assign') is distinct from exists(select 1 from jsonb_array_elements(p_assignments) y where y->'orderId'=x->'orderId' and y->'managerId'=x->'managerId')) then
 raise exception 'Invalid run decisions' using errcode='22023'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('orderId',x->'orderId','soId',o.request_number,'action',x->>'action','managerId',x->'managerId',
 'reasonCodes',case when jsonb_typeof(x->'reasonCodes')='array' then (select coalesce(jsonb_agg(v),'[]') from jsonb_array_elements(x->'reasonCodes') v where jsonb_typeof(v)='string' and v#>>'{}' ~ '^[A-Z][A-Z0-9_]{0,79}$') else '[]'::jsonb end) order by o.id),'[]') into sanitized
 from jsonb_array_elements(p_decisions) x join public.service_orders o on o.id=(x->>'orderId')::bigint;
 if jsonb_array_length(p_assignments)>0 then
 saved:=public.create_assignment_automation_preview(r.identity_version,p_expected_policy_version,p_assignments);
 if saved->>'outcome'<>'created' then return saved; end if;
 preview_id:=(saved->>'previewId')::uuid;
 else
 perform 1 from public.assignment_policy_state where id=1 and version=p_expected_policy_version for share;
 if not found then raise exception 'POLICY_STALE' using errcode='P0002'; end if;
 lock table public.assignment_settings in share mode;
 end if;
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(p_run_id,p_lease_token);
 select * into r from public.assignment_automation_runs where id=p_run_id;
 if r.current_page_id is not null then raise exception 'RUN_PAGE_EXISTS' using errcode='P0002'; end if;
 insert into public.assignment_automation_run_pages(id,run_id,preview_id,policy_version,candidate_ids,decisions,has_more,start_cursor,next_cursor)
 values(pid,r.id,preview_id,p_expected_policy_version,ids,sanitized,p_has_more,r.after_order_id,next_id);
 if preview_id is not null then update public.assignment_policy_previews set automation_run_id=r.id where id=preview_id; end if;
 update public.assignment_automation_runs set current_page_id=pid where id=r.id;
 return jsonb_build_object('outcome','prepared','pageId',pid,'previewId',preview_id);
exception when no_data_found then return jsonb_build_object('outcome','conflict','reason',sqlerrm);
end $$;

-- Original transaction retained with run fencing inside the same write transaction.
create function public.commit_assignment_policy_preview_core(p_actor_user_id bigint,p_preview_id uuid,p_idempotency_key text,p_run_id uuid,p_lease_token uuid)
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
  if preview.automation_run_id is not null then
    if p_run_id is distinct from preview.automation_run_id then raise exception 'RUN_LEASE_REQUIRED' using errcode='P0002'; end if;
    perform public.assert_assignment_automation_run(p_run_id,p_lease_token,preview.id);
  elsif p_run_id is not null then raise exception 'RUN_PREVIEW_REQUIRED' using errcode='P0002'; end if;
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
        'executionSource','scheduled_automation','automationIdentityVersion',preview.automation_identity_version,'automationRunId',preview.automation_run_id,
        'automationPageId',(select current_page_id from public.assignment_automation_runs where id=preview.automation_run_id)));
    end if;
    applied := public.apply_auto_assignment_batch(jsonb_build_array(candidate),'[]',
      jsonb_build_object('id',actor.id,'name',actor.name,'email',actor.email,'role',actor.role),jsonb_build_object('requestId',preview.id::text));
    if coalesce(jsonb_array_length(applied->'assignments'),0)<>1 then raise exception 'ORDER_STALE' using errcode='P0002'; end if;
    results := results || (applied->'assignments');
  end loop;
  if preview.automation_identity_version is not null then perform public.assert_assignment_automation_identity(preview.automation_identity_version,p_actor_user_id); end if;
  if preview.automation_run_id is not null then perform public.assert_assignment_automation_run(p_run_id,p_lease_token,preview.id); end if;
  applied:=jsonb_build_object('outcome','committed','previewId',preview.id,'assignments',results);
  update public.assignment_policy_previews set idempotency_key=p_idempotency_key,result=applied where id=preview.id;
  return applied;
exception when no_data_found then
  -- The exception subtransaction rolls back ALL assignments, audit, notifications and outbox writes.
  return jsonb_build_object('outcome','conflict','reason',sqlerrm);
end $$;

create or replace function public.commit_assignment_policy_preview(p_actor_user_id bigint,p_preview_id uuid,p_idempotency_key text)
returns jsonb language sql security invoker set search_path='' as $$
 select public.commit_assignment_policy_preview_core(p_actor_user_id,p_preview_id,p_idempotency_key,null,null);
$$;

create function public.commit_assignment_automation_run_page(p_run_id uuid,p_lease_token uuid,p_page_id uuid)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.assignment_automation_runs; page public.assignment_automation_run_pages; applied jsonb; answer jsonb;
begin
 select * into page from public.assignment_automation_run_pages where id=p_page_id and run_id=p_run_id;
 if not found then return jsonb_build_object('outcome','conflict','reason','RUN_PAGE_NOT_FOUND'); end if;
 -- A persisted success is read-only even after completion, expiry or revocation.
 if page.status='committed' then return page.result; end if;
 if page.status<>'prepared' then return coalesce(page.result,jsonb_build_object('outcome','conflict','reason','RUN_PAGE_STALE')); end if;
 select * into r from public.assignment_automation_runs where id=p_run_id;
 -- Never lock run before the core's order/principal/policy/preview/identity locks.
 if page.preview_id is not null then
 applied:=public.commit_assignment_policy_preview_core(r.actor_user_id,page.preview_id,'automation-page:'||page.id::text,r.id,p_lease_token);
 else
 lock table public.service_orders in share row exclusive mode;
 -- A concurrent duplicate may have read prepared state before waiting for this
 -- lock. Refresh the durable success before checking the now-cleared lease.
 select * into page from public.assignment_automation_run_pages where id=p_page_id and run_id=p_run_id;
 if page.status='committed' then return page.result; end if;
 lock table public.technicians,public.users,public.operational_cities in share mode;
 perform 1 from public.assignment_policy_state where id=1 and version=page.policy_version for share;
 if not found then raise exception 'POLICY_STALE' using errcode='P0002'; end if;
 lock table public.assignment_settings in share mode;
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 if r.current_page_id is distinct from page.id then raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
 applied:=jsonb_build_object('outcome','committed','assignments','[]'::jsonb);
 end if;
 if applied->>'outcome'<>'committed' then
 -- A bad former owner must not invalidate the new owner's prepared page.
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 update public.assignment_automation_run_pages set status='conflict',result=applied where id=page.id;
 update public.assignment_automation_runs set current_page_id=null,lease_token=null,lease_expires_at=null,last_error=applied->>'reason' where id=r.id;
 return applied;
 end if;
 select * into page from public.assignment_automation_run_pages where id=p_page_id;
 if page.status='committed' then return page.result; end if;
 -- Core has checked delegation and locked run; recheck clock at the actual cursor write.
 perform public.assert_assignment_automation_identity(r.identity_version,r.actor_user_id);
 perform public.assert_assignment_automation_run(r.id,p_lease_token);
 select * into r from public.assignment_automation_runs where id=r.id;
 if r.current_page_id is distinct from page.id or r.after_order_id<>page.start_cursor then raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
 answer:=jsonb_build_object('outcome','committed','runId',r.id,'pageId',page.id,'previewId',page.preview_id,
 'assignments',applied->'assignments','scannedCount',jsonb_array_length(page.candidate_ids),
 'reviewCount',(select count(*) from jsonb_array_elements(page.decisions) x where x->>'action'='review'),
 'hasMoreCandidates',page.has_more,'nextAfterOrderId',page.next_cursor,'completionStatus',case when page.has_more then 'partial' else 'complete' end,'decisions',page.decisions);
 update public.assignment_automation_run_pages set status='committed',result=answer,committed_at=clock_timestamp() where id=page.id;
 update public.assignment_automation_runs set after_order_id=page.next_cursor,current_page_id=null,page_count=page_count+1,
 status=case when page.has_more then 'active' else 'completed' end,
 completed_at=case when page.has_more then null else clock_timestamp() end,lease_token=null,lease_expires_at=null,last_error=null where id=r.id;
 return answer;
exception when no_data_found then
 -- The subtransaction rolled back assignments first; only the live owner may abandon this plan.
 answer:=jsonb_build_object('outcome','conflict','reason',sqlerrm);
 select * into r from public.assignment_automation_runs where id=p_run_id for update;
 if r.status='active' and r.lease_token=p_lease_token and r.lease_expires_at>clock_timestamp() and r.current_page_id=p_page_id then
 update public.assignment_automation_run_pages set status='conflict',result=answer where id=p_page_id and status='prepared';
 update public.assignment_automation_runs set current_page_id=null,lease_token=null,lease_expires_at=null,last_error=answer->>'reason' where id=p_run_id;
 end if;
 return answer;
end $$;

create function public.release_assignment_automation_run(p_run_id uuid,p_lease_token uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if p_reason is null or p_reason not in ('RETRY','PLANNING_FAILED','INFRASTRUCTURE_ERROR','WORKER_STOPPED') then raise exception 'Invalid release reason' using errcode='22023'; end if;
 update public.assignment_automation_runs set lease_token=null,lease_expires_at=null,last_error=p_reason
 where id=p_run_id and status='active' and lease_token=p_lease_token and lease_expires_at>clock_timestamp();
 if not found then return jsonb_build_object('outcome','conflict','reason','RUN_LEASE_STALE'); end if;
 return jsonb_build_object('outcome','released','runId',p_run_id);
end $$;
revoke all on function public.assignment_automation_settings_ready(),public.assert_assignment_automation_run(uuid,uuid,uuid),
 public.claim_assignment_automation_run(text),public.prepare_assignment_automation_run_page(uuid,uuid,integer,jsonb,jsonb,jsonb,boolean),
 public.commit_assignment_policy_preview_core(bigint,uuid,text,uuid,uuid),public.commit_assignment_automation_run_page(uuid,uuid,uuid),
 public.release_assignment_automation_run(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.assignment_automation_settings_ready(),public.assert_assignment_automation_run(uuid,uuid,uuid),
 public.claim_assignment_automation_run(text),public.prepare_assignment_automation_run_page(uuid,uuid,integer,jsonb,jsonb,jsonb,boolean),
 public.commit_assignment_policy_preview_core(bigint,uuid,text,uuid,uuid),public.commit_assignment_automation_run_page(uuid,uuid,uuid),
 public.release_assignment_automation_run(uuid,uuid,text) to service_role;
