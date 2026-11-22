-- Owner policy2026-11-15: assigned technician + direct manager + active
-- admin/operations/customer-service users, excluding the sender in every role.
-- Message, audit, inbox rows and durable push intents share one transaction.
create or replace function public.append_order_message(
  p_order_id bigint,p_body text,p_actor_user_id bigint,p_actor_name text,p_actor_role text,p_audit_entry jsonb
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  normalized_body text := btrim(coalesce(p_body,''));
  inserted_message public.order_messages%rowtype;
  order_row public.service_orders%rowtype;
  recipient record;
  delivery jsonb;
  delivery_ids jsonb := '[]'::jsonb;
  reference text;
begin
  if coalesce(p_order_id,0)<=0 or normalized_body='' or length(normalized_body)>2000
    or p_audit_entry is null or jsonb_typeof(p_audit_entry)<>'object' then
    raise exception 'invalid order message' using errcode='22023';
  end if;
  select * into order_row from public.service_orders where id=p_order_id for update;
  if not found then raise exception 'service order not found' using errcode='P0002';end if;
  if p_actor_role not in ('admin','operations_manager','customer_service','technician') or not exists (
    select 1 from public.users u where u.id=p_actor_user_id and u.status='active'
      and (u.role=p_actor_role or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role=p_actor_role))
  ) then raise exception 'order message actor invalid' using errcode='42501';end if;
  if p_actor_role='technician' and not exists (
    select 1 from public.technicians acting
    join public.technicians assigned on assigned.id=order_row.technician_id
    where acting.user_id=p_actor_user_id and coalesce(acting.status,'')<>'inactive'
      and (acting.id=assigned.id or (acting.team_role='manager' and acting.manager_technician_id is null
        and assigned.team_role='member' and assigned.manager_technician_id=acting.id))
  ) then raise exception 'order message access denied' using errcode='42501';end if;

  insert into public.order_messages(order_id,body,kind,visibility,actor_user_id,actor_name,actor_role,metadata_json)
    values(p_order_id,normalized_body,'note','internal',p_actor_user_id,left(btrim(coalesce(p_actor_name,'System')),300),p_actor_role,'{}')
    returning * into inserted_message;
  update public.service_orders set audit_log_json=(case when jsonb_typeof(audit_log_json)='array' then audit_log_json else '[]'::jsonb end)
    || jsonb_build_array(p_audit_entry),updated_at=now() where id=p_order_id;
  reference:=coalesce(nullif(btrim(order_row.external_order_id),''),nullif(btrim(order_row.request_number),''),p_order_id::text);

  for recipient in
    with assigned_targets as (
      select t.user_id,'technician'::text as role,0 as priority from public.technicians t
      where t.id=order_row.technician_id and coalesce(t.status,'')<>'inactive'
      union all
      select manager.user_id,'technician'::text,0 from public.technicians assigned
      join public.technicians manager on manager.id=assigned.manager_technician_id
      where assigned.id=order_row.technician_id and assigned.team_role='member'
        and coalesce(assigned.status,'')<>'inactive' and manager.team_role='manager'
        and manager.manager_technician_id is null and coalesce(manager.status,'')<>'inactive'
    ), management_targets as (
      select u.id as user_id,r.role,case r.role when 'admin' then 1 when 'operations_manager' then 2 else 3 end as priority
      from public.users u cross join lateral (
        select u.role union select w.role from public.user_workspace_roles w where w.user_id=u.id
      ) r where r.role in ('admin','operations_manager','customer_service')
    ), targets as (select * from assigned_targets union all select * from management_targets)
    select distinct on (u.id) u.id,targets.role from targets join public.users u on u.id=targets.user_id
    where u.status='active' and u.id<>p_actor_user_id
      and (u.role=targets.role or exists(select 1 from public.user_workspace_roles w where w.user_id=u.id and w.role=targets.role))
    order by u.id,targets.priority,targets.role
  loop
    delivery:=public.create_operational_notification(recipient.id,'ملاحظة داخلية جديدة',
      'أُضيفت ملاحظة داخلية على الطلب SO ID '||reference||'.','internal_message',p_order_id,recipient.role);
    update public.assignment_push_outbox set payload_json=payload_json||jsonb_build_object('messageId',inserted_message.id)
      where id=(delivery->>'outboxId')::bigint;
    delivery_ids:=delivery_ids||jsonb_build_array((delivery->>'outboxId')::bigint);
  end loop;
  return to_jsonb(inserted_message)||jsonb_build_object('deliveryOutboxIds',delivery_ids);
end;
$$;
revoke all on function public.append_order_message(bigint,text,bigint,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.append_order_message(bigint,text,bigint,text,text,jsonb) to service_role;
