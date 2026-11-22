-- Local acceptance candidate. Coordinated runner/API rollout is mandatory: legacy
-- Zamil appointment/history writers fail closed as soon as this migration applies.
create table public.zamil_capture_cycles (
 id bigint generated always as identity primary key,
 state text not null check (state in ('capturing','sealed','expired','failed')),
 started_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 sealed_at timestamptz
);
create table public.zamil_capture_control (
 singleton boolean primary key default true check (singleton),
 active_capture_id bigint references public.zamil_capture_cycles(id)
);
insert into public.zamil_capture_control(singleton) values(true);
create table public.zamil_capture_items (
 capture_id bigint not null references public.zamil_capture_cycles(id),
 identity_key text not null,
 payload jsonb not null check (jsonb_typeof(payload)='object'),
 primary key(capture_id,identity_key)
);
create table public.zamil_source_watermarks (
 identity_key text primary key,
 capture_id bigint not null,
 transaction_id bigint not null,
 claim_nonce uuid not null,
 foreign key(capture_id,identity_key) references public.zamil_capture_items(capture_id,identity_key)
);
alter table public.zamil_capture_cycles enable row level security;
alter table public.zamil_capture_control enable row level security;
alter table public.zamil_capture_items enable row level security;
alter table public.zamil_source_watermarks enable row level security;
revoke all on public.zamil_capture_cycles,public.zamil_capture_control,public.zamil_capture_items,public.zamil_source_watermarks from public,anon,authenticated;
grant select,insert,update on public.zamil_capture_cycles,public.zamil_capture_control,public.zamil_capture_items,public.zamil_source_watermarks to service_role;
grant usage,select on sequence public.zamil_capture_cycles_id_seq to service_role;

-- Captured provider input is immutable. A retry cannot rewrite history to make
-- an old observation look newer, even through an accidental direct SQL update.
create function public.guard_zamil_capture_history() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_table_name='zamil_capture_items' then
  if tg_op<>'INSERT' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IMMUTABLE';end if;
  if not exists(select 1 from public.zamil_capture_cycles c join public.zamil_capture_control a on a.active_capture_id=c.id
    where c.id=new.capture_id and c.state='capturing' and c.expires_at>clock_timestamp()) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_EXPIRED';
  end if;
 elsif tg_table_name='zamil_capture_cycles' then
  if tg_op='DELETE' or old.state<>'capturing' or new.id<>old.id or new.started_at<>old.started_at then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IMMUTABLE';
  end if;
 elsif tg_table_name='zamil_source_watermarks' then
  if tg_op='DELETE' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IMMUTABLE';end if;
  if new.identity_key<>old.identity_key or new.capture_id<=old.capture_id then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_WATERMARK_REWIND';
  end if;
 end if;
 return new;
end
$$;
create trigger zamil_capture_items_immutable before insert or update or delete on public.zamil_capture_items
for each row execute function public.guard_zamil_capture_history();
create trigger zamil_capture_cycles_immutable before update or delete on public.zamil_capture_cycles
for each row execute function public.guard_zamil_capture_history();
create trigger zamil_source_watermarks_monotonic before update or delete on public.zamil_source_watermarks
for each row execute function public.guard_zamil_capture_history();

create function public.zamil_capture_identity(p_order jsonb) returns text
language sql immutable security invoker set search_path='' as $$
 select case
 when nullif(btrim(p_order->>'externalWorkOrderId'),'') is not null then 'WO:'||upper(btrim(p_order->>'externalWorkOrderId'))
 when nullif(btrim(p_order->>'externalOrderId'),'') is not null then 'SO:'||upper(btrim(p_order->>'externalOrderId'))
 else null end
$$;

create function public.begin_zamil_capture(p_ttl_seconds integer default 3600) returns bigint
language plpgsql security invoker set search_path='' as $$
declare active_id bigint; new_id bigint;
begin
 if p_ttl_seconds is null or p_ttl_seconds<1 or p_ttl_seconds>3600 then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_TTL_INVALID';
 end if;
 select active_capture_id into active_id from public.zamil_capture_control where singleton for update;
 if active_id is not null then
  if exists(select 1 from public.zamil_capture_cycles where id=active_id and state='capturing' and expires_at>clock_timestamp()) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_BUSY';
  end if;
  update public.zamil_capture_cycles set state='expired' where id=active_id and state='capturing';
 end if;
 insert into public.zamil_capture_cycles(state,expires_at) values('capturing',clock_timestamp()+make_interval(secs=>p_ttl_seconds)) returning id into new_id;
 update public.zamil_capture_control set active_capture_id=new_id where singleton;
 return new_id;
end
$$;

create function public.seal_zamil_capture(p_capture_id bigint,p_orders jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare active_id bigint;
begin
 select active_capture_id into active_id from public.zamil_capture_control where singleton for update;
 if active_id is distinct from p_capture_id or not exists(select 1 from public.zamil_capture_cycles where id=p_capture_id and state='capturing' and expires_at>clock_timestamp()) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_EXPIRED';
 end if;
 if p_orders is null or jsonb_typeof(p_orders)<>'array' then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_ITEMS_INVALID';
 end if;
 if jsonb_array_length(p_orders)>50000 or exists(select 1 from jsonb_array_elements(p_orders) x where jsonb_typeof(x)<>'object' or public.zamil_capture_identity(x) is null) then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_ITEMS_INVALID';
 end if;
 -- A duplicate work identity is ambiguous; do not silently pick a different page.
 if exists(select 1 from jsonb_array_elements(p_orders) x group by public.zamil_capture_identity(x) having count(*)>1) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_DUPLICATE_IDENTITY';
 end if;
 insert into public.zamil_capture_items(capture_id,identity_key,payload)
 select p_capture_id,public.zamil_capture_identity(x),x-'sourceCaptureId' from jsonb_array_elements(p_orders) x;
 update public.zamil_capture_cycles set state='sealed',sealed_at=clock_timestamp() where id=p_capture_id;
 update public.zamil_capture_control set active_capture_id=null where singleton;
end
$$;

create function public.abort_zamil_capture(p_capture_id bigint) returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public.zamil_capture_control where singleton for update;
 update public.zamil_capture_cycles set state='failed' where id=p_capture_id and state='capturing';
 update public.zamil_capture_control set active_capture_id=null where singleton and active_capture_id=p_capture_id;
end
$$;

create function public.claim_zamil_capture_item(p_capture_id bigint,p_order jsonb) returns text
language plpgsql security invoker set search_path='' as $$
declare identity text; stored jsonb; previous_id bigint; nonce uuid;
begin
 identity:=public.zamil_capture_identity(p_order);
 select i.payload into stored from public.zamil_capture_items i join public.zamil_capture_cycles c on c.id=i.capture_id
 where i.capture_id=p_capture_id and i.identity_key=identity and c.state='sealed';
 if stored is null or stored is distinct from (p_order-'sourceCaptureId') then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_PAYLOAD_MISMATCH';
 end if;
 -- Serialize even first observation of an identity. Held until the source write commits.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zamil-capture:'||identity,0));
 select capture_id into previous_id from public.zamil_source_watermarks where identity_key=identity for update;
 if previous_id>p_capture_id then return 'stale';end if;
 if previous_id=p_capture_id then return 'replay';end if;
 nonce:=pg_catalog.gen_random_uuid();
 insert into public.zamil_source_watermarks(identity_key,capture_id,transaction_id,claim_nonce)
 values(identity,p_capture_id,pg_catalog.txid_current(),nonce)
 on conflict(identity_key) do update set capture_id=excluded.capture_id,transaction_id=excluded.transaction_id,claim_nonce=excluded.claim_nonce;
 perform pg_catalog.set_config('rentit.zamil_capture_claim',nonce::text,true);
 return 'apply';
end
$$;

create function public.guard_zamil_capture_write() returns trigger
language plpgsql security invoker set search_path='' as $$
declare identity text; is_zamil boolean; old_zamil boolean:=false;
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
 if tg_op='UPDATE' and (new.external_work_order_id,new.external_order_id,new.provider_id,new.source,new.import_source)
   is distinct from (old.external_work_order_id,old.external_order_id,old.provider_id,old.source,old.import_source) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IDENTITY_CHANGE';
 end if;
 return new;
end
$$;
create trigger zamil_capture_write_guard before insert or update on public.service_orders
for each row execute function public.guard_zamil_capture_write();

revoke all on function public.zamil_capture_identity(jsonb),public.begin_zamil_capture(integer),public.seal_zamil_capture(bigint,jsonb),public.abort_zamil_capture(bigint),public.claim_zamil_capture_item(bigint,jsonb),public.guard_zamil_capture_write() from public,anon,authenticated;
grant execute on function public.zamil_capture_identity(jsonb),public.begin_zamil_capture(integer),public.seal_zamil_capture(bigint,jsonb),public.abort_zamil_capture(bigint),public.claim_zamil_capture_item(bigint,jsonb),public.guard_zamil_capture_write() to service_role;
revoke all on function public.guard_zamil_capture_history() from public,anon,authenticated;
grant execute on function public.guard_zamil_capture_history() to service_role;
