-- Inactive until Worker integration. No old endpoint is redirected by this migration.
create table public.assignment_policy_previews (
  id uuid primary key default gen_random_uuid(),
  actor_user_id bigint not null references public.users(id),
  policy_version integer not null,
  entries jsonb not null check (jsonb_typeof(entries) = 'array'),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  idempotency_key text check (length(idempotency_key) between 1 and 100),
  result jsonb,
  created_at timestamptz not null default now(),
  unique(actor_user_id, idempotency_key)
);
alter table public.assignment_policy_previews enable row level security;
revoke all on public.assignment_policy_previews from public,anon,authenticated,service_role;
grant select,insert,update on public.assignment_policy_previews to service_role;

create function public.create_assignment_policy_preview(p_actor_user_id bigint,p_expected_policy_version integer,p_assignments jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare v_version integer; v_id uuid; item jsonb; o public.service_orders; t public.technicians; entries jsonb := '[]';
begin
  if not exists(select 1 from public.users where id=p_actor_user_id and status='active' and role in ('admin','operations_manager')) then
    raise exception 'Assignment access denied' using errcode='42501';
  end if;
  if jsonb_typeof(p_assignments) is distinct from 'array' then raise exception 'Invalid preview' using errcode='22023'; end if;
  if jsonb_array_length(p_assignments) not between 1 and 500 then raise exception 'Invalid preview size' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_assignments) x where jsonb_typeof(x) <> 'object'
    or coalesce(x->>'orderId','') !~ '^[1-9][0-9]*$' or coalesce(x->>'managerId','') !~ '^[1-9][0-9]*$'
    or coalesce(x->>'expectedOrderVersion','') !~ '^[0-9]+$' or coalesce(x->>'policyKey','') = '') then
    raise exception 'Invalid preview entry' using errcode='22023';
  end if;
  if (select count(distinct x->>'orderId') from jsonb_array_elements(p_assignments) x) <> jsonb_array_length(p_assignments) then
    raise exception 'Duplicate preview order' using errcode='22023';
  end if;
  select version into v_version from public.assignment_policy_state where id=1 for share;
  if v_version is distinct from p_expected_policy_version then return jsonb_build_object('outcome','conflict','reason','POLICY_STALE'); end if;
  for item in select value from jsonb_array_elements(p_assignments) order by (value->>'orderId')::bigint loop
    select * into o from public.service_orders where id=(item->>'orderId')::bigint;
    if not found or o.control_version is distinct from (item->>'expectedOrderVersion')::bigint
      or o.technician_id is not null or o.status in ('completed','canceled') then
      return jsonb_build_object('outcome','conflict','reason','ORDER_STALE');
    end if;
    select * into t from public.technicians where id=(item->>'managerId')::bigint;
    if not found then return jsonb_build_object('outcome','conflict','reason','MANAGER_STALE'); end if;
    entries := entries || jsonb_build_array(jsonb_build_object('orderId',o.id,'managerId',t.id,
      'policyKey',item->>'policyKey','orderFingerprint',md5(to_jsonb(o)::text),'managerFingerprint',md5(to_jsonb(t)::text)));
  end loop;
  insert into public.assignment_policy_previews(actor_user_id,policy_version,entries)
    values(p_actor_user_id,v_version,entries) returning id into v_id;
  return jsonb_build_object('outcome','created','previewId',v_id,'expiresInSeconds',600);
end $$;

-- Same district identity normalization as the pure engine (NFKC, whitespace, case).
create function public.normalize_assignment_district(p_value text)
returns text language sql immutable strict security invoker set search_path = '' as $$
  select lower(btrim(regexp_replace(normalize(p_value,NFKC),'[[:space:]]+',' ','g')));
$$;
revoke all on function public.normalize_assignment_district(text) from public,anon,authenticated;
grant execute on function public.normalize_assignment_district(text) to service_role;

create function public.commit_assignment_policy_preview(p_actor_user_id bigint,p_preview_id uuid,p_idempotency_key text)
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
  lock table public.assignment_area_policies,public.assignment_area_managers,public.assignment_manager_limits,public.assignment_settings in share mode;
  select * into preview from public.assignment_policy_previews where id=p_preview_id and actor_user_id=p_actor_user_id for update;
  if not found then raise exception 'PREVIEW_NOT_FOUND' using errcode='P0002'; end if;
  if preview.result is not null then raise exception 'PREVIEW_CONSUMED' using errcode='P0002'; end if;
  if preview.expires_at <= clock_timestamp() then raise exception 'PREVIEW_EXPIRED' using errcode='P0002'; end if;
  if preview.policy_version <> v_version then raise exception 'POLICY_STALE' using errcode='P0002'; end if;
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
    covered:=false;
    if jsonb_typeof(t.coverage_json::jsonb)='array' then
      for coverage_key in select jsonb_array_elements_text(t.coverage_json::jsonb) loop
        canonical_key := case coverage_key when 'hofuf' then 'ahsa' when 'bqaiq' then 'abqaiq'
          when 'al_kharj' then 'kharj' when 'al_ula' then 'ula' when 'unaizah' then 'unayzah' when 'al_baha' then 'baha' else coverage_key end;
        if canonical_key=o.city_code then
          marker := substring(coalesce(t.notes,'') from 'Coverage availability JSON: ([^\n\r]+)');
          if marker is not null then
            availability := marker::jsonb->coverage_key;
            if availability is not null and availability->>'isAvailable' is distinct from 'true' then continue; end if;
          end if;
          covered:=true;
        end if;
      end loop;
    end if;
    if not covered then raise exception 'MANAGER_COVERAGE_UNVERIFIED' using errcode='P0002'; end if;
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
revoke all on function public.create_assignment_policy_preview(bigint,integer,jsonb) from public,anon,authenticated;
revoke all on function public.commit_assignment_policy_preview(bigint,uuid,text) from public,anon,authenticated;
grant execute on function public.create_assignment_policy_preview(bigint,integer,jsonb) to service_role;
grant execute on function public.commit_assignment_policy_preview(bigint,uuid,text) to service_role;
