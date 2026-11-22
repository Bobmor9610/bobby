-- Live Excel imports insert every row without an explicit policy as provider_otp,
-- including customer-service/other-company/project sources. The capture guard must
-- not treat those explicit non-Zamil sources as Zamil, or every non-Zamil Excel
-- import fails with ZAMIL_CAPTURE_REQUIRED. Literal 'zamil' values, blank-source
-- legacy provider_otp rows and unrecognised labels stay guarded (fail closed).
create function public.zamil_capture_guard_applies(p_provider text,p_source text,p_import text,p_policy text)
returns boolean language sql stable security invoker set search_path='' as $$
 with v(x) as (values (lower(btrim(coalesce(p_provider,'')))),(lower(btrim(coalesce(p_source,'')))),(lower(btrim(coalesce(p_import,'')))))
 select exists(select 1 from v where x='zamil')
  or (btrim(coalesce(p_policy,''))='provider_otp' and not exists(
   select 1 from v where x<>'' and (x like 'other\_company:%' escape '\' or exists(
    select 1 from public.order_sources s where s.code<>'zamil'
     and (x=lower(s.code) or x=any(array(select lower(btrim(a)) from unnest(coalesce(s.aliases,'{}'::text[])) a)))))))
$$;
revoke all on function public.zamil_capture_guard_applies(text,text,text,text) from public,anon,authenticated;
grant execute on function public.zamil_capture_guard_applies(text,text,text,text) to service_role;

create or replace function public.guard_zamil_capture_write() returns trigger
language plpgsql security invoker set search_path='' as $$
declare identity text; is_zamil boolean; old_zamil boolean:=false; claim jsonb;
begin
 is_zamil:=public.zamil_capture_guard_applies(new.provider_id,new.source,new.import_source,to_jsonb(new)->>'closure_policy');
 if tg_op='UPDATE' then
  old_zamil:=public.zamil_capture_guard_applies(old.provider_id,old.source,old.import_source,to_jsonb(old)->>'closure_policy');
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
