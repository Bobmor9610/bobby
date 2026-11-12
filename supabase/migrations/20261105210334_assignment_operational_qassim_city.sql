-- Forward correction: active catalog identities are the authority.
-- The owner uses Qassim (QAS) and Buraidah as separate operational cities.
-- No catalog activation, policies, orders, assignment flags or migration history are changed here.


create or replace function public.resolve_order_city_code(p_label text)
returns text language sql stable security invoker set search_path='' as $$
 with compatibility(code,label) as (values
  ('qassim','qas'),
  ('ahsa','hofuf'),('ahsa','al hassa'),('ahsa','alhassa'),
  ('ahsa','hassa'),('ahsa','al ahsa'),('ahsa','alahsa'),
  ('abqaiq','bqaiq'),('abqaiq','buqyq'),('abqaiq','buqayq'),
  ('madinah','medina'),('buraidah','buraydah'),('buraidah','buraida'),
  ('ras_tanura','ras tanurah'),('ras_tanura','rastanura'),
  ('kharj','al kharj'),('ula','al ula'),
  ('unayzah','unaizah'),('unayzah','unaiza'),('baha','al baha')
 ), labels as (
  select c.code,a.label from public.operational_cities c
  cross join lateral unnest(array[c.code,c.name_ar,c.name_en] || c.aliases) a(label)
  where c.is_active
  union all
  select c.code,a.label from public.operational_cities c
  join compatibility a on a.code=c.code where c.is_active
 ), matches as (
  select distinct code from labels
  where public.normalize_order_city_label(p_label)<>''
    and public.normalize_order_city_label(label)=public.normalize_order_city_label(p_label)
 ) select case when count(*)=1 then min(code) end from matches;
$$;

-- Preserve all existing transaction, coverage, lease and capacity checks.
create or replace function public.assignment_guard_check_changes(p_old jsonb,p_new jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare f record; p public.assignment_area_policies; membership public.assignment_area_managers;
 lim public.assignment_manager_limits; t public.technicians; matches integer;
 go_delta bigint; gd_delta bigint; co_delta bigint; cd_delta bigint; do_delta bigint; dd_delta bigint;
 global_orders bigint;global_devices bigint;area_orders bigint;area_devices bigint;
begin
 if not (select write_guard_enabled from public.assignment_policy_state where id=1) then return; end if;
 if exists(select 1 from public.assignment_guard_changed_rows(p_old,p_new) n where not n.valid_owner
   or n.task_day is null or n.device_count is null or n.device_count<=0 or n.district_key is null
   or not exists(select 1 from public.operational_cities c where c.code=n.city_code and c.is_active)) then
   raise exception 'INVALID_ASSIGNMENT_FACTS' using errcode='PT409';
 end if;
 for f in select distinct manager_id,task_day,city_code,district_key from public.assignment_guard_changed_rows(p_old,p_new)
   order by manager_id,task_day,city_code,district_key loop
   with delta as (
     select n.*,1 sign from public.assignment_guard_fact_rows(p_new) n where n.charged
     union all select o.*,-1 sign from public.assignment_guard_fact_rows(p_old) o where o.charged
   ) select coalesce(sum(sign),0),coalesce(sum(sign*device_count::bigint),0),
     coalesce(sum(sign) filter(where city_code=f.city_code),0),
     coalesce(sum(sign*device_count::bigint) filter(where city_code=f.city_code),0),
     coalesce(sum(sign) filter(where city_code=f.city_code and district_key=f.district_key),0),
     coalesce(sum(sign*device_count::bigint) filter(where city_code=f.city_code and district_key=f.district_key),0)
     into go_delta,gd_delta,co_delta,cd_delta,do_delta,dd_delta from delta where manager_id=f.manager_id and task_day=f.task_day;
   if go_delta<=0 and gd_delta<=0 and co_delta<=0 and cd_delta<=0 and do_delta<=0 and dd_delta<=0 then continue; end if;
   select count(*) into matches from public.assignment_area_policies a where a.city_code=f.city_code
     and f.task_day between a.valid_from and a.valid_to and
     (public.normalize_assignment_district(a.district_key)=f.district_key and a.district_key<>''
       or a.district_key='' and not exists(select 1 from public.assignment_area_policies d where d.city_code=f.city_code
         and d.district_key<>'' and public.normalize_assignment_district(d.district_key)=f.district_key and f.task_day between d.valid_from and d.valid_to));
   select * into p from public.assignment_area_policies a where a.city_code=f.city_code
     and f.task_day between a.valid_from and a.valid_to and
     (public.normalize_assignment_district(a.district_key)=f.district_key and a.district_key<>''
       or a.district_key='' and not exists(select 1 from public.assignment_area_policies d where d.city_code=f.city_code
         and d.district_key<>'' and public.normalize_assignment_district(d.district_key)=f.district_key and f.task_day between d.valid_from and d.valid_to)) limit 1;
   if matches<>1 or not found or not p.enabled then
     raise exception 'ASSIGNMENT_POLICY_REQUIRES_REVIEW' using errcode='PT409';
   end if;
   select * into membership from public.assignment_area_managers where policy_key=p.policy_key and manager_id=f.manager_id and enabled;
   if not found then raise exception 'MANAGER_OUTSIDE_POOL' using errcode='PT409'; end if;
   select * into t from public.technicians where id=f.manager_id;
   if t.status<>'available' or not exists(select 1 from public.users u where u.id=t.user_id and u.status='active')
     or not (f.city_code=any(public.assignment_manager_coverage_city_codes(t.id))) then
     raise exception 'MANAGER_INELIGIBLE' using errcode='PT409';
   end if;
   if exists(select 1 from public.service_orders o left join public.technicians ot on ot.id=o.technician_id
     left join public.technicians om on om.id=case when ot.team_role='member' then ot.manager_technician_id else ot.id end
     where o.technician_id is not null and o.status<>'canceled'
       and (coalesce(o.scheduled_date,o.preferred_date)=f.task_day or coalesce(o.scheduled_date,o.preferred_date) is null)
       and (coalesce(o.scheduled_date,o.preferred_date) is null or o.ac_count is null or o.ac_count<=0
         or om.id is null or om.team_role<>'manager' or om.manager_technician_id is not null
         or not exists(select 1 from public.operational_cities c where c.code=o.city_code))) then
     raise exception 'CAPACITY_INCOMPLETE' using errcode='PT409';
   end if;
   select count(*),coalesce(sum(o.ac_count),0),
     count(*) filter(where o.city_code=f.city_code and (p.district_key='' or public.normalize_assignment_district(o.district)=f.district_key)),
     coalesce(sum(o.ac_count) filter(where o.city_code=f.city_code and (p.district_key='' or public.normalize_assignment_district(o.district)=f.district_key)),0)
     into global_orders,global_devices,area_orders,area_devices
   from public.service_orders o join public.technicians ot on ot.id=o.technician_id
   where o.status<>'canceled' and coalesce(o.scheduled_date,o.preferred_date)=f.task_day
     and case when ot.team_role='member' then ot.manager_technician_id else ot.id end=f.manager_id;
   select * into lim from public.assignment_manager_limits where manager_id=f.manager_id;
   if not found then raise exception 'INVALID_MANAGER_LIMITS' using errcode='PT409'; end if;
   if (global_orders>lim.daily_orders and go_delta>0)
     or (area_orders>membership.daily_orders and (case when p.district_key='' then co_delta else do_delta end)>0) then
     raise exception 'DAILY_ORDER_LIMIT' using errcode='PT409';
   end if;
   if (global_devices>lim.daily_devices and gd_delta>0)
     or (area_devices>membership.daily_devices and (case when p.district_key='' then cd_delta else dd_delta end)>0) then
     raise exception 'DAILY_DEVICE_LIMIT' using errcode='PT409';
   end if;
 end loop;
end $$;

-- Preserve all existing transaction, coverage, lease and capacity checks.
create or replace function public.commit_assignment_policy_preview_core(p_actor_user_id bigint,p_preview_id uuid,p_idempotency_key text,p_run_id uuid,p_lease_token uuid)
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
    if not exists(select 1 from public.operational_cities where code=o.city_code and is_active) then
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

revoke all on function public.resolve_order_city_code(text), public.assignment_guard_check_changes(jsonb,jsonb), public.commit_assignment_policy_preview_core(bigint,uuid,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.resolve_order_city_code(text), public.assignment_guard_check_changes(jsonb,jsonb), public.commit_assignment_policy_preview_core(bigint,uuid,text,uuid,uuid) to service_role;
