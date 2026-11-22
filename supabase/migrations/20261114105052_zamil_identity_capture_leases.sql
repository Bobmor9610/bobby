-- Single-order HTTP captures no longer wait for the global (runner) lease.
-- Measured locally (B7): with one global lease, 9 of 10 parallel HTTP captures and
-- every HTTP capture during a runner fetch failed with ZAMIL_CAPTURE_BUSY, including
-- technician closures. Bulk runner cycles keep the single global lease; HTTP captures
-- lease only the identities they observe, so different orders proceed in parallel
-- and the same order stays serialized. Overlapping windows are resolved in
-- claim_zamil_capture_item by keeping the stored observation.
alter table public.zamil_capture_cycles add column kind text not null default 'bulk' check (kind in ('bulk','single'));

create table public.zamil_capture_identity_leases (
 identity_key text primary key,
 capture_id bigint not null references public.zamil_capture_cycles(id),
 expires_at timestamptz not null
);
alter table public.zamil_capture_identity_leases enable row level security;
revoke all on public.zamil_capture_identity_leases from public,anon,authenticated;
grant select,insert,update,delete on public.zamil_capture_identity_leases to service_role;

create function public.zamil_capture_window_open(p_capture_id bigint,p_identity text) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.zamil_capture_cycles c
  where c.id=p_capture_id and c.state='capturing' and c.expires_at>clock_timestamp() and (
   (c.kind='bulk' and exists(select 1 from public.zamil_capture_control a where a.singleton and a.active_capture_id=c.id))
   or (c.kind='single' and exists(select 1 from public.zamil_capture_identity_leases l
        where l.capture_id=c.id and l.identity_key=p_identity and l.expires_at>clock_timestamp()))))
$$;

create function public.begin_zamil_identity_capture(p_identities jsonb,p_ttl_seconds integer default 120) returns bigint
language plpgsql security invoker set search_path='' as $$
declare keys text[]; k text; new_id bigint;
begin
 if p_ttl_seconds is null or p_ttl_seconds<1 or p_ttl_seconds>600 then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_TTL_INVALID';
 end if;
 if p_identities is null or jsonb_typeof(p_identities)<>'array' or jsonb_array_length(p_identities) not between 1 and 4
   or exists(select 1 from jsonb_array_elements(p_identities) x where jsonb_typeof(x)<>'object' or public.zamil_capture_identity(x) is null) then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_ITEMS_INVALID';
 end if;
 keys:=array(select distinct public.zamil_capture_identity(x) from jsonb_array_elements(p_identities) x order by 1);
 -- Sorted per-identity locks: concurrent begins for the same order serialize, no deadlock.
 foreach k in array keys loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('zamil-capture-lease:'||k,0));
 end loop;
 if exists(select 1 from public.zamil_capture_identity_leases l join public.zamil_capture_cycles c on c.id=l.capture_id
   where l.identity_key=any(keys) and c.state='capturing' and l.expires_at>clock_timestamp() and c.expires_at>clock_timestamp()) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_BUSY';
 end if;
 update public.zamil_capture_cycles set state='expired'
  where state='capturing' and id in (select l.capture_id from public.zamil_capture_identity_leases l where l.identity_key=any(keys));
 insert into public.zamil_capture_cycles(state,expires_at,kind) values('capturing',clock_timestamp()+make_interval(secs=>p_ttl_seconds),'single') returning id into new_id;
 insert into public.zamil_capture_identity_leases(identity_key,capture_id,expires_at)
 select x,new_id,clock_timestamp()+make_interval(secs=>p_ttl_seconds) from unnest(keys) x
 on conflict(identity_key) do update set capture_id=excluded.capture_id,expires_at=excluded.expires_at;
 return new_id;
end
$$;

create or replace function public.seal_zamil_capture(p_capture_id bigint,p_orders jsonb) returns void
language plpgsql security invoker set search_path='' as $$
declare active_id bigint; capture_kind text;
begin
 select kind into capture_kind from public.zamil_capture_cycles where id=p_capture_id for update;
 if capture_kind='single' then
  if not exists(select 1 from public.zamil_capture_cycles where id=p_capture_id and state='capturing' and expires_at>clock_timestamp()) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_EXPIRED';
  end if;
 else
  select active_capture_id into active_id from public.zamil_capture_control where singleton for update;
  if active_id is distinct from p_capture_id or not exists(select 1 from public.zamil_capture_cycles where id=p_capture_id and state='capturing' and expires_at>clock_timestamp()) then
   raise exception using errcode='PT409',message='ZAMIL_CAPTURE_EXPIRED';
  end if;
 end if;
 if p_orders is null or jsonb_typeof(p_orders)<>'array' then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_ITEMS_INVALID';
 end if;
 if jsonb_array_length(p_orders)>50000 or exists(select 1 from jsonb_array_elements(p_orders) x where jsonb_typeof(x)<>'object' or public.zamil_capture_identity(x) is null) then
  raise exception using errcode='PT400',message='ZAMIL_CAPTURE_ITEMS_INVALID';
 end if;
 if exists(select 1 from jsonb_array_elements(p_orders) x group by public.zamil_capture_identity(x) having count(*)>1) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_DUPLICATE_IDENTITY';
 end if;
 -- A single-order capture may seal only the identities it leased before reading.
 if capture_kind='single' and exists(select 1 from jsonb_array_elements(p_orders) x where not public.zamil_capture_window_open(p_capture_id,public.zamil_capture_identity(x))) then
  raise exception using errcode='PT409',message='ZAMIL_CAPTURE_EXPIRED';
 end if;
 insert into public.zamil_capture_items(capture_id,identity_key,payload)
 select p_capture_id,public.zamil_capture_identity(x),x-'sourceCaptureId' from jsonb_array_elements(p_orders) x;
 update public.zamil_capture_cycles set state='sealed',sealed_at=clock_timestamp() where id=p_capture_id;
 if capture_kind='single' then
  delete from public.zamil_capture_identity_leases where capture_id=p_capture_id;
 else
  update public.zamil_capture_control set active_capture_id=null where singleton;
 end if;
end
$$;

create or replace function public.abort_zamil_capture(p_capture_id bigint) returns void
language plpgsql security invoker set search_path='' as $$
begin
 perform 1 from public.zamil_capture_control where singleton for update;
 update public.zamil_capture_cycles set state='failed' where id=p_capture_id and state='capturing';
 update public.zamil_capture_control set active_capture_id=null where singleton and active_capture_id=p_capture_id;
 delete from public.zamil_capture_identity_leases where capture_id=p_capture_id;
end
$$;

create or replace function public.guard_zamil_capture_history() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_table_name='zamil_capture_items' then
  if tg_op<>'INSERT' then raise exception using errcode='PT409',message='ZAMIL_CAPTURE_IMMUTABLE';end if;
  if not public.zamil_capture_window_open(new.capture_id,new.identity_key) then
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

create or replace function public.claim_zamil_capture_item(p_capture_id bigint,p_order jsonb) returns text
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
 -- Bulk (runner) and single-order (HTTP) capture windows may now overlap. When the
 -- previous winner's window ended after this capture started, observation order is
 -- ambiguous: keep the stored observation rather than risk replacing newer data.
 if previous_id is not null and exists(select 1 from public.zamil_capture_cycles p join public.zamil_capture_cycles c on c.id=p_capture_id
   where p.id=previous_id and p.sealed_at>c.started_at) then return 'stale';end if;
 nonce:=pg_catalog.gen_random_uuid();
 insert into public.zamil_source_watermarks(identity_key,capture_id,transaction_id,claim_nonce)
 values(identity,p_capture_id,pg_catalog.txid_current(),nonce)
 on conflict(identity_key) do update set capture_id=excluded.capture_id,transaction_id=excluded.transaction_id,claim_nonce=excluded.claim_nonce;
 perform pg_catalog.set_config('rentit.zamil_capture_claim',nonce::text,true);
 return 'apply';
end
$$;

revoke all on function public.zamil_capture_window_open(bigint,text),public.begin_zamil_identity_capture(jsonb,integer) from public,anon,authenticated;
grant execute on function public.zamil_capture_window_open(bigint,text),public.begin_zamil_identity_capture(jsonb,integer) to service_role;
