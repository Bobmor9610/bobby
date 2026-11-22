create table public.whatsapp_send_intents (
 id uuid primary key default gen_random_uuid(),
 phone_number_id text not null,
 actor_user_id bigint not null references public.users(id),
 service_order_id bigint not null references public.service_orders(id),
 idempotency_key uuid not null,
 fingerprint text not null,
 payload_json jsonb not null,
 state text not null check(state in ('sending','accepted','rejected','unknown')),
 lease_token uuid not null,
 provider_message_id text,
 provider_evidence_json jsonb,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(phone_number_id,actor_user_id,idempotency_key)
);
alter table public.whatsapp_send_intents enable row level security;
revoke all on public.whatsapp_send_intents from public,anon,authenticated;
grant select,insert,update on public.whatsapp_send_intents to service_role;
alter table public.whatsapp_messages add column link_version integer not null default 0;
alter table public.whatsapp_messages add column link_origin text not null default '';
create table public.whatsapp_link_commands (
 actor_user_id bigint not null references public.users(id),
 idempotency_key uuid not null,
 request_json jsonb not null,
 result_json jsonb not null,
 created_at timestamptz not null default now(),
 primary key(actor_user_id,idempotency_key)
);
alter table public.whatsapp_link_commands enable row level security;
revoke all on public.whatsapp_link_commands from public,anon,authenticated;
grant select,insert on public.whatsapp_link_commands to service_role;

create function public.assert_whatsapp_actor(p_actor bigint,p_role text,p_order bigint,p_manage boolean default false)
returns void language plpgsql security invoker set search_path='' as $$
declare o public.service_orders%rowtype;
begin
 if p_role is null or (p_manage and p_role not in ('admin','operations_manager'))
  or p_role not in ('admin','operations_manager','technician') or not exists(
   select 1 from public.users u where id=p_actor and status='active' and
    (u.role=p_role or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role=p_role))) then
  raise exception 'WhatsApp access denied' using errcode='42501';end if;
 select * into o from public.service_orders where id=p_order for update;
 if not found then raise exception 'Order not found' using errcode='P0002';end if;
 if p_manage and o.archived_at is not null then raise exception 'Archived order cannot be linked' using errcode='PT409';end if;
 if p_role='technician' and not exists(
  select 1 from public.technicians acting join public.technicians assigned on assigned.id=o.technician_id
   where acting.user_id=p_actor and coalesce(acting.status,'')<>'inactive'
    and (acting.id=assigned.id or (acting.team_role='manager' and acting.manager_technician_id is null
     and assigned.team_role='member' and assigned.manager_technician_id=acting.id))) then
  raise exception 'Order access denied' using errcode='42501';end if;
end;$$;

create function public.whatsapp_attempt_result(p_row public.whatsapp_send_intents,p_claimed boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
 select jsonb_build_object('id',p_row.id,'state',p_row.state,'idempotencyKey',p_row.idempotency_key,
 'fingerprint',p_row.fingerprint,'createdAt',p_row.created_at,'providerMessageId',p_row.provider_message_id,
 'claimed',p_claimed)||case when p_claimed then jsonb_build_object('leaseToken',p_row.lease_token) else '{}'::jsonb end;
$$;

create function public.begin_whatsapp_send(p_actor bigint,p_role text,p_key uuid,p_token uuid,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare o_id bigint:=(p_payload->>'orderId')::bigint;phone text:=btrim(coalesce(p_payload->>'phoneNumberId',''));
 fp text:=encode(sha256(convert_to(jsonb_build_array(o_id,phone,p_payload->'transport')::text,'UTF8')),'hex');r public.whatsapp_send_intents%rowtype;
begin
 if phone='' or p_key is null or p_token is null or jsonb_typeof(p_payload->'request') is distinct from 'object' or jsonb_typeof(p_payload->'transport') is distinct from 'object' then raise exception 'Send identity required' using errcode='22023';end if;
 perform public.assert_whatsapp_actor(p_actor,p_role,o_id);
 if not exists(select 1 from public.service_orders so where so.id=o_id and public.normalize_whatsapp_link_phone(coalesce(nullif(btrim(so.whatsapp_phone),''),so.phone))=p_payload->>'recipient') then
  raise exception 'Customer phone changed' using errcode='PT409';end if;
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(phone,p_actor,p_key)::text,104));
 select * into r from public.whatsapp_send_intents where phone_number_id=phone and actor_user_id=p_actor and idempotency_key=p_key for update;
 if found then
  if r.service_order_id<>o_id or r.payload_json->'request' is distinct from p_payload->'request' or r.payload_json->>'recipient' is distinct from p_payload->>'recipient' then raise exception 'Send payload fingerprint mismatch' using errcode='PT409';end if;
  if r.state='sending' and r.updated_at<now()-interval '2 minutes' then
   update public.whatsapp_send_intents set state='unknown',updated_at=now() where id=r.id returning * into r;
  end if;
  return public.whatsapp_attempt_result(r,false);
 end if;
 -- Global fingerprint lock prevents another actor/key from bypassing an unknown send.
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(phone,fp)::text,105));
 select * into r from public.whatsapp_send_intents where phone_number_id=phone and fingerprint=fp
  and state in ('sending','unknown') order by created_at limit 1;
 if found then
  if r.actor_user_id<>p_actor then raise exception 'Matching send outcome unresolved' using errcode='PT409';end if;
  return public.whatsapp_attempt_result(r,false);
 end if;
 insert into public.whatsapp_send_intents(phone_number_id,actor_user_id,service_order_id,idempotency_key,fingerprint,payload_json,state,lease_token)
 values(phone,p_actor,o_id,p_key,fp,p_payload,'sending',p_token) returning * into r;
 return public.whatsapp_attempt_result(r,true);
end;$$;

create function public.finish_whatsapp_send(p_id uuid,p_token uuid,p_state text,p_entry jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.whatsapp_send_intents%rowtype;o_id bigint;entry jsonb;actor_name text;
begin
 select service_order_id into o_id from public.whatsapp_send_intents where id=p_id;
 perform 1 from public.service_orders where id=o_id for update;
 select * into r from public.whatsapp_send_intents where id=p_id for update;
 if not found or r.lease_token<>p_token then raise exception 'Invalid send claim' using errcode='42501';end if;
 if r.state='rejected' and p_state<>'rejected' then raise exception 'Rejected send is terminal' using errcode='PT409';end if;
 if r.state='accepted' then return public.whatsapp_attempt_result(r,false);end if;
 if p_state not in ('accepted','rejected','unknown') or p_state is null or (r.state='unknown' and p_state='rejected') then
  raise exception 'Invalid send transition' using errcode='PT409';end if;
 if p_state='accepted' then
  if btrim(coalesce(p_entry->>'waMessageId',''))='' then raise exception 'Provider identity required' using errcode='22023';end if;
  entry:=p_entry||jsonb_build_object('orderId',r.service_order_id,'phoneNumberId',r.phone_number_id,'to',r.payload_json->>'recipient');
  perform public.record_whatsapp_outbound(entry);
  select name into actor_name from public.users where id=r.actor_user_id;
  update public.service_orders set audit_log_json=(case when jsonb_typeof(audit_log_json)='array' then audit_log_json else '[]'::jsonb end)
   ||jsonb_build_array(jsonb_build_object('type','whatsapp_cloud','actorUserId',r.actor_user_id,'actor',coalesce(actor_name,''),
     'message','قبل المزوّد طلب إرسال رسالة واتساب','attemptId',r.id,'createdAt',now())),updated_at=now() where id=r.service_order_id;
 end if;
 update public.whatsapp_send_intents set state=p_state,provider_message_id=coalesce(nullif(p_entry->>'waMessageId',''),provider_message_id),
  provider_evidence_json=case when nullif(p_entry->>'waMessageId','') is not null then p_entry else provider_evidence_json end,
  updated_at=now() where id=r.id returning * into r;
 return public.whatsapp_attempt_result(r,false);
end;$$;

create function public.normalize_whatsapp_link_phone(p_phone text)
returns text language plpgsql immutable security invoker set search_path='' as $$
declare v text:=regexp_replace(translate(coalesce(p_phone,''),'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'[^0-9]','','g');
begin
 if left(v,2)='00' then v:=substr(v,3);end if;
 if left(v,4)='9660' then return '966'||substr(v,5);end if;
 if left(v,3)='966' and length(v)>=12 then return left(v,12);end if;
 if left(v,1)='0' and length(v)=10 then return '966'||substr(v,2);end if;
 if left(v,1)='5' and length(v)=9 then return '966'||v;end if;
 return v;
end;$$;

create function public.command_whatsapp_link(p_actor bigint,p_role text,p_phone text,p_message bigint,p_order bigint,p_version integer,p_key uuid,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare m public.whatsapp_messages%rowtype;old_order bigint;request jsonb:=jsonb_build_array(p_phone,p_message,p_order,p_version,btrim(p_reason));
 prior public.whatsapp_link_commands%rowtype;target_phone text;reference text;result jsonb;
begin
 -- Reject unauthorized roles even on idempotent replay.
 if p_role is null or p_role not in ('admin','operations_manager') or not exists(select 1 from public.users u where u.id=p_actor and u.status='active'
  and (u.role=p_role or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role=p_role))) then
  raise exception 'WhatsApp triage access denied' using errcode='42501';end if;
 if p_key is null or p_version is null or p_version<0 or coalesce(p_message,0)<=0 or btrim(coalesce(p_phone,''))='' or length(p_reason)>1000 or btrim(coalesce(p_reason,''))='' then raise exception 'Reason and identity required' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended(jsonb_build_array(p_actor,p_key)::text,106));
 select * into prior from public.whatsapp_link_commands where actor_user_id=p_actor and idempotency_key=p_key;
 if found then
  if prior.request_json<>request then raise exception 'Command payload mismatch' using errcode='PT409';end if;
  return prior.result_json;
 end if;
 -- All link commands share a message lock, then lock affected orders in ascending order.
 perform pg_advisory_xact_lock(p_message);
 select service_order_id into old_order from public.whatsapp_messages where id=p_message;
 perform 1 from public.service_orders where id=any(array[old_order,p_order]) order by id for update;
 select * into m from public.whatsapp_messages where id=p_message for update;
 if not found or m.phone_number_id<>p_phone or m.direction<>'inbound' or m.ingest_version<>1 then
  raise exception 'Message unavailable' using errcode='P0002';end if;
 if m.link_version<>p_version then raise exception 'Link version conflict' using errcode='PT409';end if;
 if m.service_order_id is not null and m.link_origin<>'manual' then raise exception 'Trusted reply link cannot be changed' using errcode='PT409';end if;
 if old_order is not null then perform public.assert_whatsapp_actor(p_actor,p_role,old_order,true);end if;
 if p_order is not null then
  perform public.assert_whatsapp_actor(p_actor,p_role,p_order,true);
  select public.normalize_whatsapp_link_phone(coalesce(nullif(btrim(whatsapp_phone),''),phone)),request_number into target_phone,reference
   from public.service_orders where id=p_order;
  if target_phone='' or target_phone<>m.from_phone then raise exception 'Customer phone mismatch' using errcode='PT409';end if;
 end if;
 update public.whatsapp_messages set service_order_id=p_order,request_number=coalesce(reference,''),link_version=link_version+1,
  link_origin='manual',updated_at=now() where id=m.id returning * into m;
 update public.service_orders set audit_log_json=(case when jsonb_typeof(audit_log_json)='array' then audit_log_json else '[]'::jsonb end)
  ||jsonb_build_array(jsonb_build_object('type','whatsapp_message_link','actorUserId',p_actor,'messageId',m.id,'fromOrderId',old_order,
    'toOrderId',p_order,'reason',btrim(p_reason),'createdAt',now())),updated_at=now() where id=any(array[old_order,p_order]);
 result:=jsonb_build_object('id',m.id,'orderId',p_order,'version',m.link_version);
 insert into public.whatsapp_link_commands(actor_user_id,idempotency_key,request_json,result_json) values(p_actor,p_key,request,result);
 return result;
end;$$;
revoke all on function public.assert_whatsapp_actor(bigint,text,bigint,boolean) from public,anon,authenticated;
revoke all on function public.whatsapp_attempt_result(public.whatsapp_send_intents,boolean) from public,anon,authenticated;
revoke all on function public.begin_whatsapp_send(bigint,text,uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.finish_whatsapp_send(uuid,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.normalize_whatsapp_link_phone(text) from public,anon,authenticated;
revoke all on function public.command_whatsapp_link(bigint,text,text,bigint,bigint,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.assert_whatsapp_actor(bigint,text,bigint,boolean),public.whatsapp_attempt_result(public.whatsapp_send_intents,boolean),
 public.begin_whatsapp_send(bigint,text,uuid,uuid,jsonb),public.finish_whatsapp_send(uuid,uuid,text,jsonb),public.normalize_whatsapp_link_phone(text),
 public.command_whatsapp_link(bigint,text,text,bigint,bigint,integer,uuid,text) to service_role;

create function public.list_whatsapp_send_attempts(p_actor bigint,p_role text,p_phone text,p_order bigint)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare r public.whatsapp_send_intents%rowtype;results jsonb;
begin
 perform public.assert_whatsapp_actor(p_actor,p_role,p_order);
 for r in select * from public.whatsapp_send_intents where actor_user_id=p_actor and phone_number_id=p_phone and service_order_id=p_order
   and state in ('sending','unknown') and provider_evidence_json->>'waMessageId' is not null order by created_at
 loop
  -- This is recovery from a trusted server-received acceptance, never a client wamid or a new provider send.
  begin perform public.finish_whatsapp_send(r.id,r.lease_token,'accepted',r.provider_evidence_json);exception when others then null;end;
 end loop;
 update public.whatsapp_send_intents set state='unknown',updated_at=now() where actor_user_id=p_actor and phone_number_id=p_phone and service_order_id=p_order
  and state='sending' and updated_at<now()-interval '2 minutes';
 select coalesce(jsonb_agg(public.whatsapp_attempt_result(t,false) order by t.created_at desc),'[]') into results from
  (select * from public.whatsapp_send_intents where actor_user_id=p_actor and phone_number_id=p_phone and service_order_id=p_order
   order by case when state in ('sending','unknown') then 0 else 1 end,created_at desc limit 200) t;
 return results;
end;$$;
revoke all on function public.list_whatsapp_send_attempts(bigint,text,text,bigint) from public,anon,authenticated;
grant execute on function public.list_whatsapp_send_attempts(bigint,text,text,bigint) to service_role;
