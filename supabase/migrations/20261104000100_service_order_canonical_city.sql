-- Canonicalize future writes only. Historical repair is explicit, bounded and audited.
create function public.normalize_order_city_label(p_value text)
returns text language sql immutable strict parallel safe set search_path='' as $$
 select lower(regexp_replace(btrim(replace(replace(normalize(p_value,NFKC),'_',' '),'-',' ')),'[[:space:]]+',' ','g'));
$$;
revoke all on function public.normalize_order_city_label(text) from public,anon,authenticated;
grant execute on function public.normalize_order_city_label(text) to service_role;

create function public.resolve_order_city_code(p_label text)
returns text language sql stable security invoker set search_path='' as $$
 with matches as (
  select distinct c.code from public.operational_cities c
  cross join lateral unnest(array[c.code,c.name_ar,c.name_en] || c.aliases) a(label)
  where c.is_active and public.normalize_order_city_label(p_label)<>''
    and public.normalize_order_city_label(a.label)=public.normalize_order_city_label(p_label)
 ) select case when count(*)=1 and min(code)<>'qassim' then min(code) end from matches;
$$;
revoke all on function public.resolve_order_city_code(text) from public,anon,authenticated;
grant execute on function public.resolve_order_city_code(text) to service_role;

create function public.canonicalize_service_order_city()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 -- A changed label with an unchanged code is an implicit old code, not a new selection.
 if TG_OP='UPDATE' then
  if new.city is distinct from old.city and new.city_code is not distinct from old.city_code then
   new.city_code:=public.resolve_order_city_code(new.city);
   return new;
  end if;
 end if;
 if nullif(btrim(new.city_code),'') is null then
  new.city_code:=public.resolve_order_city_code(new.city);
 end if;
 -- Explicit nonempty codes are never silently rewritten. The assignment resolver
 -- rejects unknown/ambiguous labels and code/name conflicts before assignment.
 return new;
end $$;
revoke all on function public.canonicalize_service_order_city() from public,anon,authenticated;
grant execute on function public.canonicalize_service_order_city() to service_role;
create trigger canonicalize_service_order_city
 before insert or update of city,city_code on public.service_orders
 for each row execute function public.canonicalize_service_order_city();

create function public.repair_service_order_city_codes(
 p_actor_user_id bigint,p_operation_id uuid,p_reason text,p_items jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare actor public.users; item jsonb; row_before public.service_orders; row_after public.service_orders;
 target_code text; before_rows jsonb:='[]'; after_rows jsonb:='[]'; request_hash text;
 previous public.audit_logs; guard_enabled boolean; item_count integer;
begin
 if p_operation_id is null or p_reason is null or char_length(btrim(p_reason)) not between 10 and 500
  or p_items is null or jsonb_typeof(p_items)<>'array' then
  raise exception 'Invalid city repair command' using errcode='22023';
 end if;
 item_count:=jsonb_array_length(p_items);
 if item_count not between 1 and 500 then raise exception 'City repair requires 1..500 items' using errcode='22023'; end if;
 select * into actor from public.users where id=p_actor_user_id for share;
 if not found or actor.status is distinct from 'active' or coalesce(actor.role,'') not in ('admin','operations_manager') then
  raise exception 'City repair actor forbidden' using errcode='42501';
 end if;
 for item in select value from jsonb_array_elements(p_items) loop
  if jsonb_typeof(item)<>'object' or not (item ?& array['orderId','expectedVersion','expectedCity','expectedCityCode','targetCityCode'])
   or (item-array['orderId','expectedVersion','expectedCity','expectedCityCode','targetCityCode'])<>'{}'::jsonb
   or coalesce(item->>'orderId','') !~ '^[1-9][0-9]*$'
   or coalesce(item->>'expectedVersion','') !~ '^[0-9]+$'
   or jsonb_typeof(item->'expectedCity')<>'string' or jsonb_typeof(item->'targetCityCode')<>'string'
   or jsonb_typeof(item->'expectedCityCode') not in ('string','null') then
   raise exception 'Invalid city repair item' using errcode='22023';
  end if;
 end loop;
 if (select count(distinct (value->>'orderId')::bigint) from jsonb_array_elements(p_items))<>item_count then
  raise exception 'Duplicate city repair order' using errcode='22023';
 end if;
 request_hash:=md5(jsonb_build_object('actor',p_actor_user_id,'reason',p_reason,'items',p_items)::text);
 perform pg_advisory_xact_lock(hashtextextended('order-city-repair:'||p_operation_id::text,0));
 select * into previous from public.audit_logs where action='order.city_codes_repaired' and target_id=p_operation_id::text;
 if found then
  if previous.metadata_json->>'requestHash' is distinct from request_hash then
   raise exception 'City repair operation conflict' using errcode='40001';
  end if;
  return jsonb_build_object('outcome','replayed','repairedCount',jsonb_array_length(previous.after_json->'orders'));
 end if;
 -- Hold the guard row until commit; automation cannot be enabled during repair.
 select write_guard_enabled into guard_enabled from public.assignment_policy_state where id=1 for update;
 if not found or guard_enabled is distinct from false then
  raise exception 'City repair requires assignment guard closed' using errcode='55000';
 end if;
 lock table public.operational_cities in share mode;
 perform 1 from public.service_orders where id in (select (value->>'orderId')::bigint from jsonb_array_elements(p_items)) order by id for update;
 for item in select value from jsonb_array_elements(p_items) order by (value->>'orderId')::bigint loop
  select * into row_before from public.service_orders where id=(item->>'orderId')::bigint;
  if not found or row_before.control_version is distinct from (item->>'expectedVersion')::bigint
   or row_before.city is distinct from item->>'expectedCity'
   or row_before.city_code is distinct from item->>'expectedCityCode' then
   raise exception 'City repair snapshot stale' using errcode='40001';
  end if;
  if nullif(btrim(row_before.city_code),'') is not null then
   raise exception 'City repair only fills missing codes' using errcode='22023';
  end if;
  target_code:=public.resolve_order_city_code(row_before.city);
  if target_code is null or target_code is distinct from item->>'targetCityCode' then
   raise exception 'City repair requires a unique active city match' using errcode='22023';
  end if;
  update public.service_orders set city_code=target_code where id=row_before.id returning * into row_after;
  before_rows:=before_rows || jsonb_build_array(jsonb_build_object('orderId',row_before.id,'city',row_before.city,'cityCode',row_before.city_code,'version',row_before.control_version));
  after_rows:=after_rows || jsonb_build_array(jsonb_build_object('orderId',row_after.id,'city',row_after.city,'cityCode',row_after.city_code,'version',row_after.control_version));
 end loop;
 insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,before_json,after_json,metadata_json)
 values('order_updated',actor.id,actor.role,'service_order_batch',p_operation_id::text,'order.city_codes_repaired',
  jsonb_build_object('orders',before_rows),jsonb_build_object('orders',after_rows),jsonb_build_object('reason',btrim(p_reason),'requestHash',request_hash));
 return jsonb_build_object('outcome','repaired','repairedCount',item_count);
end $$;
revoke all on function public.repair_service_order_city_codes(bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.repair_service_order_city_codes(bigint,uuid,text,jsonb) to service_role;
