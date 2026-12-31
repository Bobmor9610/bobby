-- A trusted issuer attests the beneficiary and provisions an opaque link.
-- Only the SHA-256 digest of a random link token is persisted.
create table public.customer_order_access (
  order_id bigint primary key references public.service_orders(id) on delete cascade,
  link_digest text not null unique check (link_digest ~ '^[0-9a-f]{64}$'),
  recipient text not null check (recipient ~ '^[+][1-9][0-9]{7,14}$'),
  verified_by bigint not null references public.users(id),
  verified_at timestamptz not null default now(),
  valid_until timestamptz not null check (valid_until > verified_at),
  challenge_id uuid unique,
  code_digest text,
  code_until timestamptz,
  attempts integer not null default 0,
  session_digest text unique,
  session_until timestamptz
);
create table public.customer_access_send_limits (
  recipient text primary key,
  last_sent timestamptz not null,
  window_start timestamptz not null,
  sends integer not null
);
alter table public.customer_order_access enable row level security;
alter table public.customer_access_send_limits enable row level security;
-- service_role is revoked too: default privileges in public would otherwise give it TRUNCATE, REFERENCES and TRIGGER.
revoke all on public.customer_order_access, public.customer_access_send_limits from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.customer_order_access, public.customer_access_send_limits to service_role;

create function public.start_customer_order_challenge(p_link text, p_id uuid, p_digest text)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  dest text;
begin
  select recipient into dest from public.customer_order_access
    where link_digest=p_link and valid_until > now() for update;
  if not found then return null; end if;
  -- Keep the budget table small: a row whose window ended a day ago carries no limit.
  delete from public.customer_access_send_limits where window_start < now() - interval '1 day' and recipient <> dest;
  insert into public.customer_access_send_limits as l values (dest, now(), now(), 1)
    on conflict (recipient) do update set last_sent=now(),
    window_start=case when l.window_start <= now()-interval '1 hour' then now() else l.window_start end,
    sends=case when l.window_start <= now()-interval '1 hour' then 1 else l.sends+1 end
    where l.last_sent <= now()-interval '1 minute' and (l.window_start <= now()-interval '1 hour' or l.sends < 5);
  if not found then return null; end if;
  update public.customer_order_access set challenge_id=p_id, code_digest=p_digest,
    code_until=now()+interval '5 minutes', attempts=0 where link_digest=p_link;
  return dest;
end $$;

create function public.verify_customer_order_challenge(p_id uuid, p_digest text, p_session text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  g public.customer_order_access;
begin
  select * into g from public.customer_order_access where challenge_id=p_id
    and valid_until > now() and code_until > now() and attempts < 5 for update;
  if not found then return false; end if;
  if g.code_digest is distinct from p_digest or p_digest is null then
    update public.customer_order_access set attempts=attempts+1 where order_id=g.order_id;
    return false;
  end if;
  update public.customer_order_access set challenge_id=null, code_digest=null, code_until=null,
    session_digest=p_session, session_until=now()+interval '15 minutes' where order_id=g.order_id;
  return true;
end $$;

create function public.read_customer_order_session(p_session text)
returns text language sql stable security invoker set search_path = '' as $$
  select coalesce(nullif(o.request_number,''),o.id::text) from public.customer_order_access g
    join public.service_orders o on o.id=g.order_id where g.session_digest=p_session
    and g.session_until > now() and g.valid_until > now()
$$;

-- Cancel stale authority if the recorded contact changes.
create function public.revoke_changed_order_contact() returns trigger language plpgsql
security definer set search_path = '' as $$
begin
  delete from public.customer_order_access where order_id=new.id;
  return new;
end $$;
create trigger revoke_changed_order_contact after update of phone, secondary_phone, whatsapp_phone, customer_name on public.service_orders
for each row when ((old.phone,old.secondary_phone,old.whatsapp_phone,old.customer_name) is distinct from
  (new.phone,new.secondary_phone,new.whatsapp_phone,new.customer_name))
execute function public.revoke_changed_order_contact();

revoke all on function public.start_customer_order_challenge(text,uuid,text), public.verify_customer_order_challenge(uuid,text,text),
 public.read_customer_order_session(text), public.revoke_changed_order_contact() from public, anon, authenticated;
grant execute on function public.start_customer_order_challenge(text,uuid,text), public.verify_customer_order_challenge(uuid,text,text),
 public.read_customer_order_session(text) to service_role;

-- Rotation is delete + insert; never transfer an outstanding code or session.
create function public.prevent_customer_access_reassignment() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Reissue customer access to change its beneficiary or link';
end $$;
create trigger prevent_customer_access_reassignment before update on public.customer_order_access
for each row when ((old.order_id,old.link_digest,old.recipient,old.verified_by,old.verified_at,old.valid_until)
  is distinct from (new.order_id,new.link_digest,new.recipient,new.verified_by,new.verified_at,new.valid_until))
execute function public.prevent_customer_access_reassignment();
revoke all on function public.prevent_customer_access_reassignment() from public, anon, authenticated;
