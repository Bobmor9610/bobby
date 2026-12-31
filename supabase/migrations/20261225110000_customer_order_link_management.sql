-- Public version identifier for optimistic concurrency; separate from the access credential.
alter table public.customer_order_access add column grant_version uuid not null default gen_random_uuid();

-- Keep optimistic concurrency independent of audit retention and order restoration.
create table public.customer_order_link_revisions (
  order_id bigint primary key references public.service_orders(id) on delete cascade,
  revision uuid not null default gen_random_uuid()
);
alter table public.customer_order_link_revisions enable row level security;
revoke all on public.customer_order_link_revisions from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.customer_order_link_revisions to service_role;

-- A contact change (for example a Zamil sync that restores the source phone) revokes the grant.
-- The revocation is audited so that customer service can see why a link stopped working.
create or replace function public.revoke_changed_order_contact() returns trigger language plpgsql
security definer set search_path = '' as $$
declare
  revoked uuid;
begin
  delete from public.customer_order_access where order_id=new.id returning grant_version into revoked;
  delete from public.customer_order_link_revisions where order_id=new.id;
  if revoked is not null then
    insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,metadata_json)
      values('customer_order_access',null,'system','service_order',new.id::text,'revoke_contact_changed',
        jsonb_build_object('grantVersion',revoked));
  end if;
  return new;
end $$;

-- The backend may validate this one authority without direct access to identity tables.
create function public.can_manage_customer_order_link(p_actor bigint, p_role text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_role in ('admin','customer_service') and exists (
    select 1 from public.users u where u.id=p_actor and u.status='active'
    and (u.role=p_role or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role=p_role))
  )
$$;
revoke all on function public.can_manage_customer_order_link(bigint,text) from public, anon, authenticated;
grant execute on function public.can_manage_customer_order_link(bigint,text) to service_role;

create function public.manage_customer_order_link(
  p_actor bigint, p_role text, p_order bigint, p_action text,
  p_version uuid, p_revision text, p_recipient text, p_name text, p_digest text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  ord public.service_orders;
  g public.customer_order_access;
  contacts text[];
  observed_revision uuid;
begin
  if public.can_manage_customer_order_link(p_actor,p_role) is not true then raise exception using errcode='42501',message='Access denied'; end if;
  select * into ord from public.service_orders where id=p_order for update;
  if not found then raise exception using errcode='PT404',message='Order not found'; end if;
  select * into g from public.customer_order_access where order_id=p_order;
  select r.revision into observed_revision from public.customer_order_link_revisions r where r.order_id=p_order;
  if not found and p_action='read' then
    insert into public.customer_order_link_revisions(order_id) values(p_order) returning revision into observed_revision;
  end if;
  -- Remove formatting only, without truncating numbers or extracting digits from free text.
  select coalesce(array_agg(distinct n order by n) filter(where n is not null),'{}') into contacts
  from (
    select case
      when s ~ '^05[0-9]{8}$' then '+966'||substr(s,2)
      when s ~ '^5[0-9]{8}$' then '+966'||s
      when s ~ '^(\+|00)?9665[0-9]{8}$' then '+966'||right(s,9)
      when s ~ '^(\+|00)[1-9][0-9]{7,14}$' and s !~ '^(\+|00)966' then '+'||regexp_replace(s,'^(\+|00)','')
    end n from (
      select regexp_replace(translate(v,'٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹','01234567890123456789'),'[ ()-]','','g') s
      from unnest(array[ord.phone,ord.secondary_phone,ord.whatsapp_phone]) v
    ) normalized
  ) destinations;
  if p_action='read' then
    return jsonb_build_object('customerName',ord.customer_name,'contacts',contacts,'version',g.grant_version,
      'validUntil',g.valid_until,'recipient',g.recipient,'revision',observed_revision);
  end if;
  if observed_revision is null or p_revision is distinct from observed_revision::text or p_version is distinct from g.grant_version then
    raise exception using errcode='PT409',message='Reload order access';
  end if;
  if p_action='issue' then
    if g.order_id is not null or ord.customer_name is distinct from p_name or
       p_recipient is null or not (p_recipient=any(contacts)) then
      raise exception using errcode='PT409',message='Reload order access';
    end if;
    insert into public.customer_order_access(order_id,recipient,link_digest,verified_by,valid_until)
    values(p_order,p_recipient,p_digest,p_actor,now()+interval '30 days') returning * into g;
  elsif p_action='revoke' and g.order_id is not null then
    delete from public.customer_order_access where order_id=p_order;
  else
    raise exception using errcode='PT409',message='No matching grant';
  end if;
  insert into public.audit_logs(event_type,actor_user_id,actor_role,target_type,target_id,action,metadata_json)
    values('customer_order_access',p_actor,p_role,'service_order',p_order::text,p_action,
      jsonb_build_object('grantVersion',g.grant_version));
  update public.customer_order_link_revisions set revision=gen_random_uuid() where order_id=p_order
    returning revision into observed_revision;
  return jsonb_build_object('version',g.grant_version,'validUntil',g.valid_until,'revision',observed_revision);
end $$;
revoke all on function public.manage_customer_order_link(bigint,text,bigint,text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.manage_customer_order_link(bigint,text,bigint,text,uuid,text,text,text,text) to service_role;
