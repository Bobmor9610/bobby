-- Separate who receives work (guarded) from when already-owned work happens (operational).
create or replace function public.assignment_guard_check_changes(p_old jsonb,p_new jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare context jsonb := nullif(current_setting('rentit.manual_assignment',true),'')::jsonb;
  before_row jsonb; after_row jsonb; manager public.technicians; moved bigint[];
begin
  if context is null then
    if not (select write_guard_enabled from public.assignment_policy_state where id=1) then return; end if;
    -- The guard governs who receives work. Moving work its current team already owns is an
    -- operational decision, so a lapsed policy or a full day must not freeze the order.
    select coalesce(array_agg(n.row_id),'{}') into moved
    from public.assignment_guard_fact_rows(p_new) n
    join public.assignment_guard_fact_rows(p_old) o on o.row_id=n.row_id
    where n.charged and o.charged and n.manager_id=o.manager_id;
    -- Bad facts would still block capacity checks for the whole team.
    if exists(select 1 from public.assignment_guard_changed_rows(p_old,p_new) n where n.row_id=any(moved)
      and (not n.valid_owner or n.task_day is null or n.device_count is null or n.device_count<=0 or n.district_key is null
        or not exists(select 1 from public.operational_cities c where c.code=n.city_code and c.is_active))) then
      raise exception 'INVALID_ASSIGNMENT_FACTS' using errcode='PT409';
    end if;
    perform public.assignment_guard_check_automatic_changes(
      (select coalesce(jsonb_agg(r),'[]') from jsonb_array_elements(p_old) r where not ((r->>'id')::bigint=any(moved))),
      (select coalesce(jsonb_agg(r),'[]') from jsonb_array_elements(p_new) r where not ((r->>'id')::bigint=any(moved))));
    return;
  end if;
  if jsonb_array_length(p_old)<>1 or jsonb_array_length(p_new)<>1 then
    raise exception 'INVALID_MANUAL_ASSIGNMENT_SCOPE' using errcode='42501';
  end if;
  before_row:=p_old->0; after_row:=p_new->0;
  if (after_row->>'id')::bigint<>(context->>'orderId')::bigint
    or before_row->>'id' is distinct from after_row->>'id'
    or (before_row-array['technician_id','audit_log_json','updated_at','control_version'])
       is distinct from (after_row-array['technician_id','audit_log_json','updated_at','control_version'])
    or char_length(btrim(context->>'reason')) not between 10 and 1000
    or not exists(select 1 from public.users u where u.id=(context->>'actorId')::bigint and u.status='active'
      and (u.role in ('admin','operations_manager') or exists(select 1 from public.user_workspace_roles r where r.user_id=u.id and r.role in ('admin','operations_manager')))) then
    raise exception 'INVALID_MANUAL_ASSIGNMENT_SCOPE' using errcode='42501';
  end if;
  if after_row->>'technician_id' is null then return; end if;
  if coalesce(after_row->>'scheduled_date',after_row->>'preferred_date') is null
    or coalesce((after_row->>'ac_count')::integer,0)<=0 then
    raise exception 'INVALID_ASSIGNMENT_FACTS' using errcode='PT409';
  end if;
  select * into manager from public.technicians where id=(after_row->>'technician_id')::bigint;
  if not found or manager.team_role is distinct from 'manager' or manager.manager_technician_id is not null
    or manager.status is distinct from 'available'
    or not exists(select 1 from public.users u where u.id=manager.user_id and u.status='active')
    or (after_row->>'city_code'=any(public.assignment_manager_coverage_city_codes(manager.id))) is not true then
    raise exception 'MANAGER_INELIGIBLE' using errcode='PT409';
  end if;
end $$;
