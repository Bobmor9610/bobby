-- New snapshots only: legacy archives are not assigned fabricated missing data.
alter table public.service_order_archives add column snapshot_json jsonb;
alter table public.service_order_archives add column snapshot_version smallint not null default 0;
alter table public.service_order_archives add constraint service_order_archive_snapshot_shape
 check((snapshot_version=0 and snapshot_json is null) or (snapshot_version=1 and jsonb_typeof(snapshot_json)='object'));

create function public.capture_order_archive_snapshot() returns trigger language plpgsql
security invoker set search_path='' as $$
declare saved jsonb;
begin
 if tg_op='UPDATE' then
  if (new.snapshot_json,new.snapshot_version) is distinct from (old.snapshot_json,old.snapshot_version) then
   raise exception using errcode='PT409',message='ARCHIVE_SNAPSHOT_IMMUTABLE';
  end if;return new;
 end if;
 select to_jsonb(s)-'zamil_otp_code' into saved from public.service_orders s where s.id=new.original_order_id for share;
 new.snapshot_json:=saved;new.snapshot_version:=case when saved is null then 0 else 1 end;
 new.zamil_otp_code:='';
 return new;
end $$;
create trigger capture_order_archive_snapshot before insert or update on public.service_order_archives
for each row execute function public.capture_order_archive_snapshot();

-- Owner archive UI remains disabled. Existing automatic archival must never
-- silently cascade away photos/messages or detach complaint/warehouse evidence.
create function public.guard_order_archive_dependencies() returns trigger language plpgsql
security invoker set search_path='' as $$
declare fk record; present boolean;
begin
 if not exists(select 1 from public.service_order_archives a where a.original_order_id=old.id) then return old;end if;
 for fk in select c.conrelid::regclass as relation,a.attname from pg_catalog.pg_constraint c
  join pg_catalog.pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
  where c.contype='f' and c.confrelid='public.service_orders'::regclass and array_length(c.conkey,1)=1 loop
  execute format('select exists(select 1 from %s where %I=$1)',fk.relation,fk.attname) into present using old.id;
  if present then raise exception using errcode='PT409',message='ARCHIVE_DEPENDENCIES_PRESENT';end if;
 end loop;
 return old;
end $$;
create trigger guard_order_archive_dependencies before delete on public.service_orders
for each row execute function public.guard_order_archive_dependencies();

create function public.restore_zamil_captured_archive(p_capture_id bigint,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.service_order_archives; saved public.service_orders; identity text; decision text; state text;
 data jsonb; k text; cols text; vals text; actor_id bigint;
 allowed constant text[]:=array['customer_name','phone','secondary_phone','whatsapp_phone','district','city','address','address_text','landmark','map_link','ac_type','service_category','work_type','ac_count','status','priority','delivery_type','preferred_date','preferred_time','scheduled_date','scheduled_time','notes','source','provider_id','import_source','external_order_id','external_work_order_id','closure_policy','service_items_json','zamil_status','zamil_history_json','return_phase','return_started_at','return_deadline','return_source','completed_at','canceled_at','audit_log_json'];
begin
 if p_payload->>'kind' is distinct from 'archive_restore' or jsonb_typeof(p_payload->'patch') is distinct from 'object' then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_WRITE_INVALID';end if;
 actor_id:=(p_payload->>'actorUserId')::bigint;
 if not exists(select 1 from public.users u where u.id=actor_id and u.status='active' and
  (u.role in ('admin','operations_manager','customer_service','excel_uploader') or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role in ('admin','operations_manager','customer_service','excel_uploader')))) then
  raise exception using errcode='42501',message='ARCHIVE_MANAGEMENT_REQUIRED';end if;
 for k in select jsonb_object_keys(p_payload->'patch') loop
  if not(k=any(allowed)) then raise exception using errcode='PT400',message='ZAMIL_CAPTURE_PATCH_FIELD_INVALID';end if;
 end loop;
 lock table public.service_orders in share row exclusive mode nowait;
 select * into a from public.service_order_archives where id=(p_payload->>'archiveId')::bigint for update;
 identity:=public.zamil_capture_identity(p_payload);
 if a.id is null then
  decision:=public.claim_zamil_capture_item(p_capture_id,p_payload);
  if decision='replay' then
   select * into saved from public.service_orders where id=(p_payload->'archiveSnapshot'->>'id')::bigint;
   if saved.id is not null then return jsonb_build_object('action','replay','order',to_jsonb(saved)-'zamil_otp_code');end if;
  end if;
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';
 end if;
 if a.snapshot_version<>1 or a.snapshot_json is null then raise exception using errcode='PT409',message='ZAMIL_SOURCE_ARCHIVE_SNAPSHOT_REQUIRED';end if;
 if a.snapshot_json is distinct from (p_payload->'archiveSnapshot') or identity is distinct from public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',a.snapshot_json->>'external_work_order_id','externalOrderId',a.snapshot_json->>'external_order_id'))
  or exists(select 1 from public.service_orders s where s.id=a.original_order_id or public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',s.external_work_order_id,'externalOrderId',s.external_order_id))=identity) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
 data:=a.snapshot_json||(p_payload->'patch');
 if (data->>'id')::bigint<>a.original_order_id or public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',data->>'external_work_order_id','externalOrderId',data->>'external_order_id')) is distinct from identity then
  raise exception using errcode='PT409',message='ZAMIL_SOURCE_IDENTITY_MISMATCH';end if;
 if a.snapshot_json->>'status' in ('completed','canceled','cancelled') then
  data:=data||jsonb_build_object('status',a.snapshot_json->'status','scheduled_date',a.snapshot_json->'scheduled_date','preferred_date',a.snapshot_json->'preferred_date','completed_at',a.snapshot_json->'completed_at','canceled_at',a.snapshot_json->'canceled_at');
 end if;
 select c.state into state from public.zamil_capture_cycles c where id=p_capture_id;
 if state='capturing' then perform public.seal_zamil_capture(p_capture_id,jsonb_build_array(p_payload));end if;
 decision:=public.claim_zamil_capture_item(p_capture_id,p_payload);
 if decision<>'apply' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
 data:=data||jsonb_build_object('zamil_otp_code','','updated_at',clock_timestamp(),'control_version',coalesce((a.snapshot_json->>'control_version')::bigint,0)+1);
 select string_agg(format('%I',x.attname),','),string_agg(format('v.%I',x.attname),',') into cols,vals
 from pg_catalog.pg_attribute x where x.attrelid='public.service_orders'::regclass and x.attnum>0 and not x.attisdropped and x.attgenerated='' and data?x.attname;
 execute format('insert into public.service_orders(%s) overriding system value select %s from jsonb_populate_record(null::public.service_orders,$1) v returning *',cols,vals) into saved using data;
 delete from public.service_order_archives where id=a.id;
 return jsonb_build_object('action','restored','order',to_jsonb(saved)-'zamil_otp_code');
end $$;

create function public.current_zamil_reference_claim(p_order_id bigint,p_version bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
 select i.payload from public.zamil_source_watermarks w join public.zamil_capture_items i on i.capture_id=w.capture_id and i.identity_key=w.identity_key
 join public.users u on u.id=(i.payload->>'actorUserId')::bigint and u.status='active'
 join public.system_authority_grants g on g.user_id=u.id and g.authority='system_owner' and g.revoked_at is null
 where w.transaction_id=pg_catalog.txid_current() and w.claim_nonce::text=pg_catalog.current_setting('rentit.zamil_capture_claim',true)
 and i.payload->>'kind'='owner_reference_correction' and (i.payload->>'orderId')::bigint=p_order_id and (i.payload->>'expectedVersion')::bigint=p_version
 and (u.role='admin' or exists(select 1 from public.user_workspace_roles r where r.user_id=u.id and r.role='admin')) limit 1
$$;

create function public.apply_zamil_reference_source_date() returns trigger
language plpgsql security invoker set search_path='' as $$
declare claim jsonb; source_date date;
begin
 claim:=public.current_zamil_reference_claim(old.id,old.control_version);
 if claim is not null and new.external_work_order_id is distinct from old.external_work_order_id then
  new.zamil_history_json:=coalesce(claim->'sourceHistory','{}'::jsonb);new.zamil_status:=coalesce(claim->>'sourceStatus','');
  new.zamil_closure_status:='idle';new.zamil_close_requested_at:=null;new.zamil_otp_submitted_at:=null;new.zamil_closed_at:=null;new.zamil_otp_code:='';
 end if;
 if claim is not null and old.status not in ('completed','canceled','cancelled') then
  source_date:=nullif(claim->>'sourceDate','')::date;
  if source_date is not null and (new.scheduled_date,new.preferred_date) is distinct from (source_date,source_date) then
   new.scheduled_date:=source_date;new.preferred_date:=source_date;
   new.audit_log_json:=coalesce(new.audit_log_json,'[]'::jsonb)||jsonb_build_array(jsonb_build_object('type','zamil_date_sync','actor','system','source','zamil','previousDate',old.scheduled_date,'scheduledDate',source_date,'message','Source date refreshed after verified reference correction','createdAt',clock_timestamp()));
  end if;
 end if;
 return new;
end $$;
create trigger aa_zamil_reference_source_date before update on public.service_orders
for each row execute function public.apply_zamil_reference_source_date();

create function public.apply_zamil_reference_correction(p_capture_id bigint,p_payload jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb; state text; decision text; current_row public.service_orders; detached jsonb;
begin
 if p_payload->>'kind' is distinct from 'owner_reference_correction' then raise exception using errcode='PT400',message='ZAMIL_CAPTURE_WRITE_INVALID';end if;
 if not exists(select 1 from public.users u join public.system_authority_grants g on g.user_id=u.id and g.authority='system_owner' and g.revoked_at is null
  where u.id=(p_payload->>'actorUserId')::bigint and u.status='active' and (u.role='admin' or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role='admin'))) then
   raise exception using errcode='42501',message='SYSTEM_OWNER_REQUIRED';end if;
 lock table public.service_orders in share row exclusive mode nowait;
 if exists(select 1 from public.service_orders s where s.id=(p_payload->>'orderId')::bigint and s.zamil_closure_status<>'closed' and
  (s.zamil_close_requested_at>clock_timestamp()-interval '60 seconds' or s.zamil_otp_submitted_at>clock_timestamp()-interval '60 seconds')) then
   raise exception using errcode='PT409',message='ZAMIL_CLOSURE_IN_PROGRESS';end if;
 begin
  select * into current_row from public.service_orders where id=(p_payload->>'orderId')::bigint for update;
  if current_row.id is null then result:=jsonb_build_object('outcome','not_found');raise exception using errcode='P0002',message='ROLLBACK_REJECTED_REFERENCE_CLAIM';end if;
  if public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',current_row.external_work_order_id,'externalOrderId',current_row.external_order_id)) is distinct from public.zamil_capture_identity(p_payload) then
   detached:=jsonb_build_object('kind','reference_detach','externalWorkOrderId',current_row.external_work_order_id,'externalOrderId',current_row.external_order_id,'orderId',current_row.id);
  end if;
  select c.state into state from public.zamil_capture_cycles c where id=p_capture_id;
  if state='capturing' then perform public.seal_zamil_capture(p_capture_id,case when detached is null then jsonb_build_array(p_payload) else jsonb_build_array(p_payload,detached) end);end if;
  if state='sealed' then select i.payload into detached from public.zamil_capture_items i where i.capture_id=p_capture_id and i.payload->>'kind'='reference_detach' limit 1;end if;
  if detached is not null then perform public.claim_zamil_capture_item(p_capture_id,detached);end if;
  decision:=public.claim_zamil_capture_item(p_capture_id,p_payload);
  if decision='replay' then
   select jsonb_build_object('outcome','updated','order_id',s.id,'control_version',s.control_version,'event_id',e.id) into result
    from public.service_orders s join public.service_order_control_events e on e.order_id=s.id and e.expected_version=(p_payload->>'expectedVersion')::bigint and e.action='order.correct_references'
    where s.id=(p_payload->>'orderId')::bigint order by e.id desc limit 1;
   return result;
  end if;
  if decision<>'apply' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_ORDER_CONFLICT';end if;
  result:=public.apply_system_owner_order_command((p_payload->>'orderId')::bigint,'order.correct_references',(p_payload->>'expectedVersion')::bigint,(p_payload->>'actorUserId')::bigint,p_payload->>'reason',p_payload->>'confirmationReference',p_payload->'references',coalesce(p_payload->'actor','{}'::jsonb),coalesce(p_payload->'requestMetadata','{}'::jsonb));
  if result->>'outcome'<>'updated' then raise exception using errcode='P0002',message='ROLLBACK_REJECTED_REFERENCE_CLAIM';end if;
  return result;
 exception when no_data_found then
  perform public.abort_zamil_capture(p_capture_id);return result;
 end;
end $$;

revoke all on function public.capture_order_archive_snapshot(),public.guard_order_archive_dependencies(),public.restore_zamil_captured_archive(bigint,jsonb),public.current_zamil_reference_claim(bigint,bigint),public.apply_zamil_reference_source_date(),public.apply_zamil_reference_correction(bigint,jsonb) from public,anon,authenticated;
grant execute on function public.capture_order_archive_snapshot(),public.guard_order_archive_dependencies(),public.restore_zamil_captured_archive(bigint,jsonb),public.current_zamil_reference_claim(bigint,bigint),public.apply_zamil_reference_source_date(),public.apply_zamil_reference_correction(bigint,jsonb) to service_role;

create or replace function public.guard_zamil_capture_write() returns trigger
language plpgsql security invoker set search_path='' as $$
declare identity text; is_zamil boolean; old_zamil boolean:=false; claim jsonb;
begin
 is_zamil:=lower(btrim(coalesce(new.provider_id,'')))='zamil' or lower(btrim(coalesce(new.source,'')))='zamil' or lower(btrim(coalesce(new.import_source,'')))='zamil'
   or btrim(coalesce(to_jsonb(new)->>'closure_policy',''))='provider_otp';
 if tg_op='UPDATE' then
  old_zamil:=lower(btrim(coalesce(old.provider_id,'')))='zamil' or lower(btrim(coalesce(old.source,'')))='zamil' or lower(btrim(coalesce(old.import_source,'')))='zamil'
    or btrim(coalesce(to_jsonb(old)->>'closure_policy',''))='provider_otp';
  -- Local assignment/status/coordination are separate authorities. Provider-owned
  -- appointments, identity, raw provider status and history require a source claim.
  if (new.scheduled_date,new.preferred_date,new.external_work_order_id,new.external_order_id,new.provider_id,new.source,new.import_source,new.zamil_status,new.zamil_history_json,to_jsonb(new)->'closure_policy')
    is not distinct from
    (old.scheduled_date,old.preferred_date,old.external_work_order_id,old.external_order_id,old.provider_id,old.source,old.import_source,old.zamil_status,old.zamil_history_json,to_jsonb(old)->'closure_policy') then return new;end if;
 end if;
 if not is_zamil and not old_zamil then return new;end if;
 identity:=public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',new.external_work_order_id,'externalOrderId',new.external_order_id));
 if not exists(select 1 from public.zamil_source_watermarks w where w.identity_key=identity and w.transaction_id=pg_catalog.txid_current()
   and w.claim_nonce::text=pg_catalog.current_setting('rentit.zamil_capture_claim',true)) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_REQUIRED';
 end if;
 if tg_op='INSERT' and exists(select 1 from public.service_order_archives a where public.zamil_capture_identity(jsonb_build_object('externalWorkOrderId',a.external_work_order_id,'externalOrderId',a.external_order_id))=identity) then
  if not exists(select 1 from public.zamil_source_watermarks w join public.zamil_capture_items i on i.capture_id=w.capture_id and i.identity_key=w.identity_key
   join public.service_order_archives a on a.id=(i.payload->>'archiveId')::bigint
   where w.identity_key=identity and w.transaction_id=pg_catalog.txid_current() and w.claim_nonce::text=pg_catalog.current_setting('rentit.zamil_capture_claim',true)
   and i.payload->>'kind'='archive_restore' and a.original_order_id=new.id) then
   raise exception using errcode='PT409',message='ZAMIL_SOURCE_ARCHIVE_RESTORE_REQUIRED';
  end if;
 end if;
 if tg_op='UPDATE' and (new.external_work_order_id,new.external_order_id,new.provider_id,new.source,new.import_source)
   is distinct from (old.external_work_order_id,old.external_order_id,old.provider_id,old.source,old.import_source) then
  claim:=public.current_zamil_reference_claim(old.id,old.control_version);
  if claim is null or (new.provider_id,new.source,new.import_source) is distinct from (old.provider_id,old.source,old.import_source)
    or new.external_work_order_id is distinct from coalesce(claim->'references'->>'woId',old.external_work_order_id)
    or new.external_order_id is distinct from coalesce(claim->'references'->>'soId',old.external_order_id)
    or new.request_number is distinct from coalesce(claim->'references'->>'requestNumber',old.request_number)
    or (old.status in ('completed','canceled','cancelled') and (new.scheduled_date,new.preferred_date) is distinct from (old.scheduled_date,old.preferred_date))
    or (old.status not in ('completed','canceled','cancelled') and nullif(claim->>'sourceDate','') is not null and (new.scheduled_date,new.preferred_date) is distinct from ((claim->>'sourceDate')::date,(claim->>'sourceDate')::date)) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IDENTITY_CHANGE';
  end if;
 end if;
 return new;
end
$$;
