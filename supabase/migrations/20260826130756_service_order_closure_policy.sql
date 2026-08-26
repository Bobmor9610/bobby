alter table public.service_orders
  add column if not exists closure_policy text;

update public.service_orders
set closure_policy = case
  when lower(btrim(coalesce(source, ''))) in ('manual', 'customer_service', 'phone', 'whatsapp', 'showroom', 'complaint')
    and btrim(coalesce(provider_id, '')) = ''
    and lower(btrim(coalesce(import_source, ''))) not like '%zamil%'
    and lower(btrim(coalesce(import_source, ''))) not like '%provider%'
    then 'internal_direct'
  when lower(btrim(coalesce(source, ''))) like '%zamil%'
    or lower(btrim(coalesce(source, ''))) like '%provider%'
    or lower(btrim(coalesce(import_source, ''))) like '%zamil%'
    or lower(btrim(coalesce(import_source, ''))) like '%provider%'
    or btrim(coalesce(provider_id, '')) <> ''
    then 'provider_otp'
  else 'provider_otp'
end
where closure_policy is null
   or closure_policy not in ('provider_otp', 'internal_direct');

alter table public.service_orders
  alter column closure_policy set default 'provider_otp',
  alter column closure_policy set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'service_orders_closure_policy_check'
      and conrelid = 'public.service_orders'::regclass
  ) then
    alter table public.service_orders
      add constraint service_orders_closure_policy_check
      check (closure_policy in ('provider_otp', 'internal_direct'));
  end if;
end
$$;

alter table public.service_order_archives
  add column if not exists closure_policy text;

update public.service_order_archives
set closure_policy = case
  when lower(btrim(coalesce(source, ''))) in ('manual', 'customer_service', 'phone', 'whatsapp', 'showroom', 'complaint')
    and btrim(coalesce(provider_id, '')) = ''
    and lower(btrim(coalesce(import_source, ''))) not like '%zamil%'
    and lower(btrim(coalesce(import_source, ''))) not like '%provider%'
    then 'internal_direct'
  else 'provider_otp'
end
where closure_policy is null
   or closure_policy not in ('provider_otp', 'internal_direct');

alter table public.service_order_archives
  alter column closure_policy set default 'provider_otp',
  alter column closure_policy set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'service_order_archives_closure_policy_check'
      and conrelid = 'public.service_order_archives'::regclass
  ) then
    alter table public.service_order_archives
      add constraint service_order_archives_closure_policy_check
      check (closure_policy in ('provider_otp', 'internal_direct'));
  end if;
end
$$;

create or replace function public.preserve_archived_service_order_closure_policy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.closure_policy := coalesce(
    (select source_order.closure_policy
       from public.service_orders source_order
      where source_order.id = new.original_order_id),
    nullif(new.closure_policy, ''),
    'provider_otp'
  );
  return new;
end;
$$;

drop trigger if exists trg_preserve_archived_service_order_closure_policy
  on public.service_order_archives;
create trigger trg_preserve_archived_service_order_closure_policy
before insert on public.service_order_archives
for each row execute function public.preserve_archived_service_order_closure_policy();

create or replace function public.restore_service_order_closure_policy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.closure_policy := coalesce(
    (select archived.closure_policy
       from public.service_order_archives archived
      where archived.original_order_id = new.id
      order by archived.id desc
      limit 1),
    nullif(new.closure_policy, ''),
    'provider_otp'
  );
  return new;
end;
$$;

drop trigger if exists trg_restore_service_order_closure_policy
  on public.service_orders;
create trigger trg_restore_service_order_closure_policy
before insert on public.service_orders
for each row execute function public.restore_service_order_closure_policy();

create or replace function public.complete_internal_service_order(
  p_order_id bigint,
  p_actor_user_id bigint,
  p_actor_technician_id bigint,
  p_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_order public.service_orders%rowtype;
  updated_order public.service_orders%rowtype;
  actor_user public.users%rowtype;
  v_completed_at timestamptz := now();
  audit_entry jsonb;
begin
  if coalesce(p_order_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or coalesce(p_actor_technician_id, 0) <= 0 then
    raise exception using errcode = '22023', message = 'order, user, and technician ids are required';
  end if;

  select service_order.* into current_order
  from public.service_orders service_order
  where service_order.id = p_order_id
  for update;

  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if current_order.closure_policy <> 'internal_direct' then
    return jsonb_build_object('outcome', 'wrong_policy');
  end if;
  if current_order.status in ('completed', 'canceled', 'cancelled', 'suspended') then
    return jsonb_build_object('outcome', 'inactive');
  end if;
  if current_order.technician_id is distinct from p_actor_technician_id
     or not exists (
       select 1
       from public.technicians technician
       where technician.id = p_actor_technician_id
         and technician.user_id = p_actor_user_id
         and technician.status in ('available', 'busy')
     ) then
    return jsonb_build_object('outcome', 'not_assigned');
  end if;

  select application_user.* into actor_user
  from public.users application_user
  where application_user.id = p_actor_user_id;

  audit_entry := jsonb_build_object(
    'type', 'internal_direct_completion',
    'actor', 'technician',
    'message', 'تم إغلاق الطلب الداخلي مباشرة دون رمز مزود.',
    'requestId', left(coalesce(p_request_id, ''), 100),
    'createdAt', v_completed_at
  );

  update public.service_orders
  set status = 'completed',
      completed_at = v_completed_at,
      approval_status = 'approved',
      proof_status = 'approved',
      approved_at = v_completed_at,
      exception_status = 'none',
      zamil_closure_status = 'idle',
      zamil_otp_code = '',
      audit_log_json = coalesce(audit_log_json, '[]'::jsonb) || jsonb_build_array(audit_entry),
      updated_at = v_completed_at
  where id = p_order_id
    and closure_policy = 'internal_direct'
    and technician_id = p_actor_technician_id
    and status not in ('completed', 'canceled', 'cancelled', 'suspended')
  returning * into updated_order;

  if not found then
    return jsonb_build_object('outcome', 'state_changed');
  end if;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'service_order_completion', p_actor_user_id,
    coalesce(actor_user.name, ''), coalesce(actor_user.email, ''), 'technician',
    'service_order', updated_order.id::text,
    coalesce(nullif(updated_order.request_number, ''), updated_order.id::text),
    'completed_internal_order',
    jsonb_build_object('status', current_order.status, 'closurePolicy', current_order.closure_policy),
    jsonb_build_object('status', updated_order.status, 'closurePolicy', updated_order.closure_policy),
    jsonb_build_object('requestId', left(coalesce(p_request_id, ''), 100)),
    '', ''
  );

  return jsonb_build_object('outcome', 'completed', 'order', to_jsonb(updated_order));
end;
$$;

revoke all on function public.complete_internal_service_order(bigint, bigint, bigint, text)
  from public, anon, authenticated;
grant execute on function public.complete_internal_service_order(bigint, bigint, bigint, text)
  to service_role;

revoke all on function public.preserve_archived_service_order_closure_policy()
  from public, anon, authenticated;
grant execute on function public.preserve_archived_service_order_closure_policy()
  to service_role;

revoke all on function public.restore_service_order_closure_policy()
  from public, anon, authenticated;
grant execute on function public.restore_service_order_closure_policy()
  to service_role;
