-- Backend-only bridge: seal the server's observation, claim its fence, compare
-- the order and persist the patch in ONE PostgREST transaction.
create function public.apply_zamil_captured_write(p_capture_id bigint,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare current_row public.service_orders; saved public.service_orders; capture_state text;
 decision text; identity text; order_id bigint; patch jsonb; expectation jsonb; k text;
 columns_sql text; assignments_sql text; existing_collision boolean:=false;
 allowed constant text[]:=array['customer_name','request_number','phone','secondary_phone','whatsapp_phone','district','city','address','address_text','landmark','map_link','ac_type','service_category','work_type','ac_count','status','priority','delivery_type','preferred_date','preferred_time','scheduled_date','scheduled_time','notes','source','provider_id','import_source','external_order_id','external_work_order_id','closure_policy','service_items_json','zamil_status','zamil_history_json','return_phase','return_started_at','return_deadline','return_source','completed_at','canceled_at','created_by_user_id','audit_log_json','technician_id'];
begin
 if p_payload is null or jsonb_typeof(p_payload)<>'object' or coalesce(p_payload->>'kind','') not in ('source_ingest','closure_read') then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_WRITE_INVALID';
 end if;
 identity:=public.zamil_capture_identity(p_payload);
 order_id:=nullif(p_payload->>'orderId','')::bigint;
 patch:=p_payload->'patch';expectation:=coalesce(p_payload->'expected','{}'::jsonb);
 if identity is null or patch is null or jsonb_typeof(patch)<>'object' or jsonb_typeof(expectation)<>'object' then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_WRITE_INVALID';
 end if;
 for k in select jsonb_object_keys(patch) loop
  if not(k=any(allowed)) then raise exception using errcode='PT400',message='ZAMIL_CAPTURE_PATCH_FIELD_INVALID';end if;
 end loop;
 if p_payload->>'kind'='closure_read' and exists(select 1 from jsonb_object_keys(patch) x where x not in ('scheduled_date','preferred_date','audit_log_json')) then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_PATCH_FIELD_INVALID';
 end if;
 lock table public.service_orders in share row exclusive mode nowait;
 if order_id is not null then
  select * into current_row from public.service_orders where id=order_id for update;
  if not found or identity is distinct from public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',current_row.external_work_order_id,'externalOrderId',current_row.external_order_id)) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';
  end if;
 else
  select * into current_row from public.service_orders s
   where public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',s.external_work_order_id,'externalOrderId',s.external_order_id))=identity
   order by id limit 1 for update;
  existing_collision:=found;
  if p_payload->>'kind'='closure_read' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
 end if;
 select state into capture_state from public.zamil_capture_cycles where id=p_capture_id;
 if capture_state='capturing' then perform public.seal_zamil_capture(p_capture_id,jsonb_build_array(p_payload));end if;
 decision:=public.claim_zamil_capture_item(p_capture_id,p_payload);
 if decision in ('stale','replay') then return jsonb_build_object('action',decision,'order',to_jsonb(current_row));end if;
 if order_id is null and existing_collision then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
 if order_id is not null then
  if not(expectation ? 'status') or not(expectation ? 'scheduled_date') or not(expectation ? 'technician_id') or not(expectation ? 'updated_at') then
   raise exception using errcode='PT400',message='ZAMIL_CAPTURE_EXPECTATION_REQUIRED';
  end if;
  for k in select jsonb_object_keys(expectation) loop
   if k not in ('status','scheduled_date','technician_id','updated_at','control_version') then
    raise exception using errcode='PT400',message='ZAMIL_CAPTURE_EXPECTATION_INVALID';
   end if;
   if k='updated_at' then
    if current_row.updated_at is distinct from (expectation->>k)::timestamptz then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
   elsif k='scheduled_date' then
    if current_row.scheduled_date is distinct from nullif(expectation->>k,'')::date then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
   elsif (to_jsonb(current_row)->k) is distinct from (expectation->k) then
    raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';
   end if;
  end loop;
  if not exists(select 1 from jsonb_each(patch-'audit_log_json') p where p.value is distinct from (to_jsonb(current_row)->p.key)) then
   return jsonb_build_object('action','unchanged','order',to_jsonb(current_row));
  end if;
  select string_agg(format('%I=v.%I',x,x),',') into assignments_sql from jsonb_object_keys(patch) x;
  execute format('update public.service_orders s set %s,updated_at=clock_timestamp() from jsonb_populate_record(null::public.service_orders,$1) v where s.id=$2 returning s.*',assignments_sql)
   into saved using to_jsonb(current_row)||patch,order_id;
  return jsonb_build_object('action','updated','order',to_jsonb(saved));
 end if;
 if coalesce(patch->>'provider_id','')<>'zamil' or coalesce(patch->>'external_work_order_id','')='' then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_WRITE_INVALID';
 end if;
 select string_agg(format('%I',x),','),string_agg(format('v.%I',x),',') into columns_sql,assignments_sql from jsonb_object_keys(patch) x;
 execute format('insert into public.service_orders(%s) select %s from jsonb_populate_record(null::public.service_orders,$1) v returning *',columns_sql,assignments_sql)
  into saved using patch;
 return jsonb_build_object('action','inserted','order',to_jsonb(saved));
end
$$;
revoke all on function public.apply_zamil_captured_write(bigint,jsonb) from public,anon,authenticated;
grant execute on function public.apply_zamil_captured_write(bigint,jsonb) to service_role;

-- The closure's short provider-call lease protects its appointment between the
-- local CAS preflight and the external request. Unknown outcomes are reconciled
-- by a new read; this is not a distributed transaction with the provider.
create function public.guard_zamil_closure_source_date() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if (new.scheduled_date,new.preferred_date) is distinct from (old.scheduled_date,old.preferred_date)
  and (lower(btrim(coalesce(old.provider_id,'')))='zamil' or to_jsonb(old)->>'closure_policy'='provider_otp')
  and coalesce(to_jsonb(old)->>'zamil_closure_status','idle')<>'closed'
  and (nullif(to_jsonb(old)->>'zamil_close_requested_at','')::timestamptz>clock_timestamp()-interval '60 seconds'
    or nullif(to_jsonb(old)->>'zamil_otp_submitted_at','')::timestamptz>clock_timestamp()-interval '60 seconds') then
   raise exception using errcode='PT409',message='ZAMIL_CLOSURE_IN_PROGRESS';
 end if;
 return new;
end
$$;
create trigger zamil_capture_closure_date_guard before update on public.service_orders
for each row execute function public.guard_zamil_closure_source_date();
revoke all on function public.guard_zamil_closure_source_date() from public,anon,authenticated;
grant execute on function public.guard_zamil_closure_source_date() to service_role;
