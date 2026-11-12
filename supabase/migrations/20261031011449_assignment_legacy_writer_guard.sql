-- Additive, disabled by default. No deployment/runtime activation is implied.
alter table public.assignment_policy_state add column write_guard_enabled boolean not null default false;

create or replace function public.read_assignment_policy_snapshot()
returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object('version',s.version,'ledgerReady',s.ledger_ready,'writeGuardEnabled',s.write_guard_enabled,
 'policies',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('managers',
   coalesce((select jsonb_agg(to_jsonb(m) order by m.priority,m.manager_id) from public.assignment_area_managers m where m.policy_key=p.policy_key),'[]'::jsonb)) order by p.policy_key)
   from public.assignment_area_policies p),'[]'::jsonb),
 'managerLimits',coalesce((select jsonb_agg(to_jsonb(l) order by l.manager_id) from public.assignment_manager_limits l),'[]'::jsonb))
from public.assignment_policy_state s where s.id=1;
$$;

create function public.assignment_guard_fact_rows(p_rows jsonb)
returns table(row_id bigint,technician_id bigint,manager_id bigint,task_day date,city_code text,district_key text,device_count integer,charged boolean,valid_owner boolean)
language sql stable security invoker set search_path='' as $$
select r.id,r.technician_id,m.id,coalesce(r.scheduled_date,r.preferred_date),r.city_code,
 public.normalize_assignment_district(r.district),r.ac_count,
 r.technician_id is not null and r.status is distinct from 'canceled',
 m.id is not null and m.team_role='manager' and m.manager_technician_id is null and r.status is not null
from jsonb_to_recordset(p_rows) r(id bigint,technician_id bigint,scheduled_date date,preferred_date date,city_code text,district text,ac_count integer,status text)
left join public.technicians t on t.id=r.technician_id
left join public.technicians m on m.id=case when t.team_role='member' then t.manager_technician_id else t.id end;
$$;

-- The changed-row helper has a named return type to keep invoker call sites explicit.
create function public.assignment_guard_changed_rows(p_old jsonb,p_new jsonb)
returns table(row_id bigint,technician_id bigint,manager_id bigint,task_day date,city_code text,district_key text,device_count integer,charged boolean,valid_owner boolean)
language sql stable security invoker set search_path='' as $$
select n.* from public.assignment_guard_fact_rows(p_new) n
left join public.assignment_guard_fact_rows(p_old) o on o.row_id=n.row_id
where n.charged and (o.row_id is null or row(n.manager_id,n.task_day,n.city_code,n.district_key,n.device_count,n.charged,n.valid_owner)
 is distinct from row(o.manager_id,o.task_day,o.city_code,o.district_key,o.device_count,o.charged,o.valid_owner));
$$;

create function public.assignment_guard_before_write()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare guard_enabled boolean;
begin
 -- Lock even when off: a stale REPEATABLE READ snapshot must not bypass later activation.
 select write_guard_enabled into guard_enabled from public.assignment_policy_state where id=1 for share nowait;
 if not guard_enabled then return null; end if;
 if tg_op='TRUNCATE' then raise exception 'ASSIGNMENT_BULK_RESET_REQUIRES_REVIEW' using errcode='PT409'; end if;
 if current_setting('transaction_isolation')<>'read committed' then
   raise exception 'ASSIGNMENT_GUARD_REQUIRES_READ_COMMITTED' using errcode='PT409';
 end if;
 -- DML already holds ROW EXCLUSIVE. NOWAIT avoids lock-upgrade deadlocks between legacy writers.
 lock table public.service_orders in share row exclusive mode nowait;
 lock table public.technicians,public.users,public.operational_cities,
   public.assignment_area_policies,public.assignment_area_managers,public.assignment_manager_limits in share mode nowait;
 return null;
exception when serialization_failure then
 raise exception 'ASSIGNMENT_SNAPSHOT_STALE' using errcode='PT409';
when lock_not_available then
 raise exception 'ASSIGNMENT_WRITE_BUSY' using errcode='PT409';
end $$;
create trigger assignment_guard_before_write before insert or update or delete or truncate on public.service_orders
 for each statement execute function public.assignment_guard_before_write();

create function public.assignment_guard_check_changes(p_old jsonb,p_new jsonb)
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
   if matches<>1 or not found or not p.enabled or f.city_code='qassim' then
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

create function public.assignment_guard_after_write()
returns trigger language plpgsql security invoker set search_path='' as $$
declare previous jsonb:='[]'; following jsonb:='[]';
begin
 if not (select write_guard_enabled from public.assignment_policy_state where id=1) then return null; end if;
 if tg_op in ('UPDATE','DELETE') then
   select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'technician_id',r.technician_id,'scheduled_date',r.scheduled_date,
     'preferred_date',r.preferred_date,'city_code',r.city_code,'district',r.district,'ac_count',r.ac_count,'status',r.status)),'[]') into previous from old_rows r;
 end if;
 if tg_op in ('INSERT','UPDATE') then
   select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'technician_id',r.technician_id,'scheduled_date',r.scheduled_date,
     'preferred_date',r.preferred_date,'city_code',r.city_code,'district',r.district,'ac_count',r.ac_count,'status',r.status)),'[]') into following from new_rows r;
 end if;
 perform public.assignment_guard_check_changes(previous,following);
 return null;
end $$;
create trigger assignment_guard_after_insert after insert on public.service_orders referencing new table as new_rows
 for each statement execute function public.assignment_guard_after_write();
create trigger assignment_guard_after_update after update on public.service_orders referencing old table as old_rows new table as new_rows
 for each statement execute function public.assignment_guard_after_write();
create trigger assignment_guard_after_delete after delete on public.service_orders referencing old table as old_rows
 for each statement execute function public.assignment_guard_after_write();

create function public.assignment_guard_team_lifecycle()
returns trigger language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare guard_enabled boolean;
begin
 select write_guard_enabled into guard_enabled from public.assignment_policy_state where id=1 for share nowait;
 if not guard_enabled then if tg_op='DELETE' then return old; else return new; end if; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ASSIGNMENT_GUARD_REQUIRES_READ_COMMITTED' using errcode='PT409'; end if;
 if tg_op='UPDATE' and row(new.manager_technician_id,new.team_role,new.user_id) is not distinct from row(old.manager_technician_id,old.team_role,old.user_id) then return new; end if;
 lock table public.service_orders in share row exclusive mode nowait;
 if exists(select 1 from public.service_orders o where o.status<>'canceled' and
   (o.technician_id=old.id or o.technician_id in (select id from public.technicians where manager_technician_id=old.id))) then
   raise exception 'TEAM_REASSIGNMENT_REQUIRES_REVIEW' using errcode='PT409';
 end if;
 if tg_op='DELETE' then return old; else return new; end if;
exception when serialization_failure then raise exception 'ASSIGNMENT_SNAPSHOT_STALE' using errcode='PT409';
when lock_not_available then raise exception 'ASSIGNMENT_WRITE_BUSY' using errcode='PT409';
end $$;
create trigger assignment_guard_team_update before update of manager_technician_id,team_role,user_id on public.technicians
 for each row execute function public.assignment_guard_team_lifecycle();
create trigger assignment_guard_team_delete before delete on public.technicians
 for each row execute function public.assignment_guard_team_lifecycle();

create function public.set_assignment_write_guard(p_actor_user_id bigint,p_expected_version integer,p_enabled boolean,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare v integer;
begin
 if p_enabled is null or p_reason is null or length(btrim(p_reason)) not between 1 and 500 then raise exception 'Invalid guard command' using errcode='22023'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ASSIGNMENT_GUARD_REQUIRES_READ_COMMITTED' using errcode='PT409'; end if;
 lock table public.service_orders in share row exclusive mode;
 lock table public.technicians,public.users,public.operational_cities in share mode;
 if not exists(select 1 from public.users where id=p_actor_user_id and status='active' and role='admin') then
   raise exception 'Guard administration denied' using errcode='42501'; end if;
 select version into v from public.assignment_policy_state where id=1 for update;
 if v is distinct from p_expected_version then return jsonb_build_object('outcome','conflict','reason','POLICY_STALE'); end if;
 if p_enabled and exists(select 1 from public.service_orders o left join public.technicians t on t.id=o.technician_id
   left join public.technicians m on m.id=case when t.team_role='member' then t.manager_technician_id else t.id end
   where o.technician_id is not null and o.status is distinct from 'canceled' and (coalesce(o.scheduled_date,o.preferred_date) is null
   or o.status is null or o.ac_count is null or o.ac_count<=0 or m.id is null or m.team_role<>'manager' or m.manager_technician_id is not null
   or not exists(select 1 from public.operational_cities c where c.code=o.city_code))) then
   return jsonb_build_object('outcome','conflict','reason','CAPACITY_RECONCILIATION_REQUIRED'); end if;
 update public.assignment_policy_state set write_guard_enabled=p_enabled,version=version+1 where id=1;
 insert into public.assignment_policy_events(version,actor_user_id,reason,snapshot)
   values(v+1,p_actor_user_id,btrim(p_reason),public.read_assignment_policy_snapshot());
 return jsonb_build_object('outcome','saved','snapshot',public.read_assignment_policy_snapshot());
end $$;

revoke all on function public.assignment_guard_fact_rows(jsonb),public.assignment_guard_changed_rows(jsonb,jsonb),
 public.assignment_guard_before_write(),public.assignment_guard_check_changes(jsonb,jsonb),public.assignment_guard_after_write(),
 public.assignment_guard_team_lifecycle(),public.set_assignment_write_guard(bigint,integer,boolean,text) from public,anon,authenticated;
grant execute on function public.assignment_guard_fact_rows(jsonb),public.assignment_guard_changed_rows(jsonb,jsonb),
 public.assignment_guard_before_write(),public.assignment_guard_check_changes(jsonb,jsonb),public.assignment_guard_after_write(),
 public.assignment_guard_team_lifecycle(),public.set_assignment_write_guard(bigint,integer,boolean,text) to service_role;

-- A Worker write flag cannot bypass the database guard readiness requirement.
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
    applied := public.apply_auto_assignment_batch(jsonb_build_array(candidate),'[]',
      jsonb_build_object('id',actor.id,'name',actor.name,'email',actor.email,'role',actor.role),jsonb_build_object('requestId',preview.id::text));
    if coalesce(jsonb_array_length(applied->'assignments'),0)<>1 then raise exception 'ORDER_STALE' using errcode='P0002'; end if;
    results := results || (applied->'assignments');
  end loop;
  applied:=jsonb_build_object('outcome','committed','previewId',preview.id,'assignments',results);
  update public.assignment_policy_previews set idempotency_key=p_idempotency_key,result=applied where id=preview.id;
  return applied;
exception when no_data_found then
  -- The exception subtransaction rolls back ALL assignments, audit, notifications and outbox writes.
  return jsonb_build_object('outcome','conflict','reason',sqlerrm);
end $$;

