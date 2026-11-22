-- Historical rows stay untouched/untrusted until reviewed; only version1 rows
-- participate in the new scoped conversation/window and provider identity contract.
alter table public.whatsapp_messages add column source_timestamp timestamptz;
alter table public.whatsapp_messages add column status_timestamp timestamptz;
alter table public.whatsapp_messages add column ingest_version integer not null default 0;
create unique index whatsapp_messages_verified_identity
 on public.whatsapp_messages(phone_number_id,wa_message_id)
 where ingest_version=1 and wa_message_id<>'';
create table public.whatsapp_webhook_events (
 event_key text primary key,
 phone_number_id text not null,
 wa_message_id text not null,
 event_kind text not null check(event_kind in ('inbound','status')),
 event_status text not null default '',
 source_timestamp timestamptz,
 payload_json jsonb not null,
 received_at timestamptz not null default now()
);
alter table public.whatsapp_webhook_events enable row level security;
revoke all on public.whatsapp_webhook_events from public,anon,authenticated;
grant select,insert on public.whatsapp_webhook_events to service_role;

create function public.reconcile_whatsapp_status(p_phone text,p_id text)
returns void language plpgsql security invoker set search_path='' as $$
declare r record;current_state text:='accepted';applied_time timestamptz;message_id bigint;
begin
 select id into message_id from public.whatsapp_messages where phone_number_id=p_phone
  and wa_message_id=p_id and direction='outbound' and ingest_version=1 for update;
 if not found then return;end if;
 for r in select event_status,source_timestamp from public.whatsapp_webhook_events
  where phone_number_id=p_phone and wa_message_id=p_id and event_kind='status'
   and source_timestamp is not null and source_timestamp<=now()
  order by source_timestamp,case event_status when 'sent' then 1 when 'failed' then 2 when 'delivered' then 3 when 'read' then 4 else 0 end
 loop
  if r.event_status='read' or (r.event_status='delivered' and current_state<>'read')
   or (r.event_status='failed' and current_state in ('accepted','sent'))
   or (r.event_status='sent' and current_state='accepted') then
   current_state:=r.event_status;applied_time:=r.source_timestamp;
  end if;
 end loop;
 update public.whatsapp_messages set status=current_state,status_timestamp=applied_time,updated_at=now() where id=message_id;
end;$$;

create function public.ingest_whatsapp_event(p_phone text,p_event jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare event_id text:=btrim(coalesce(p_event->>'id',''));kind text:=p_event->>'kind';state text:=coalesce(p_event->>'status','');
 source_time timestamptz:=(p_event->>'sourceTimestamp')::timestamptz;key_value text;inserted_count integer;linked_order bigint;linked_reference text;
begin
 if btrim(coalesce(p_phone,''))='' or event_id='' or kind not in ('inbound','status') or kind is null then
  raise exception 'Invalid WhatsApp event' using errcode='22023';end if;
 -- A per-provider-message transaction lock also serializes early status vs outbound recording.
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_phone,event_id)::text,77));
 key_value:=jsonb_build_array(p_phone,event_id,kind,case when kind='status' then state else '' end,
  case when kind='status' then p_event->>'sourceTimestamp' else null end)::text;
 insert into public.whatsapp_webhook_events(event_key,phone_number_id,wa_message_id,event_kind,event_status,source_timestamp,payload_json)
  values(key_value,p_phone,event_id,kind,state,source_time,p_event) on conflict(event_key) do nothing;
 get diagnostics inserted_count=row_count;
 if inserted_count=0 then return jsonb_build_object('stored',false);end if;
 if kind='inbound' then
  -- Only a reply to a verified outbound message for this same customer can bind an order.
  select service_order_id,request_number into linked_order,linked_reference from public.whatsapp_messages
   where phone_number_id=p_phone and wa_message_id=p_event->>'contextId'
    and direction='outbound' and ingest_version=1 and to_phone=p_event->>'from';
  insert into public.whatsapp_messages(wa_message_id,direction,from_phone,to_phone,contact_name,message_type,body,status,
   service_order_id,request_number,phone_number_id,raw_json,source_timestamp,ingest_version)
  values(event_id,'inbound',coalesce(p_event->>'from',''),'',coalesce(p_event->>'contactName',''),coalesce(p_event->>'type','text'),
   coalesce(p_event->>'text',''),'received',linked_order,coalesce(linked_reference,''),p_phone,p_event::text,source_time,1);
 else perform public.reconcile_whatsapp_status(p_phone,event_id);
 end if;
 return jsonb_build_object('stored',true,'orderId',linked_order);
end;$$;

create function public.record_whatsapp_outbound(p_entry jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare phone text:=btrim(coalesce(p_entry->>'phoneNumberId',''));message_id text:=btrim(coalesce(p_entry->>'waMessageId',''));
 row_id bigint;
begin
 if phone='' or message_id='' or coalesce((p_entry->>'orderId')::bigint,0)<=0 then
  raise exception 'Invalid WhatsApp outbound identity' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(phone,message_id)::text,77));
 insert into public.whatsapp_messages(wa_message_id,direction,to_phone,contact_name,message_type,body,status,service_order_id,
  request_number,phone_number_id,raw_json,ingest_version)
 values(message_id,'outbound',coalesce(p_entry->>'to',''),coalesce(p_entry->>'contactName',''),coalesce(p_entry->>'type','text'),
  coalesce(p_entry->>'body',''),'accepted',(p_entry->>'orderId')::bigint,coalesce(p_entry->>'requestNumber',''),phone,p_entry::text,1)
 on conflict(phone_number_id,wa_message_id) where ingest_version=1 and wa_message_id<>'' do nothing returning id into row_id;
 perform public.reconcile_whatsapp_status(phone,message_id);
 return jsonb_build_object('recorded',row_id is not null);
end;$$;
revoke all on function public.reconcile_whatsapp_status(text,text) from public,anon,authenticated;
revoke all on function public.ingest_whatsapp_event(text,jsonb) from public,anon,authenticated;
revoke all on function public.record_whatsapp_outbound(jsonb) from public,anon,authenticated;
grant execute on function public.reconcile_whatsapp_status(text,text) to service_role;
grant execute on function public.ingest_whatsapp_event(text,jsonb) to service_role;
grant execute on function public.record_whatsapp_outbound(jsonb) to service_role;
