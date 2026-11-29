-- Idempotent internal order messages for the technician app (2026-11-19).
--
-- The Android app keeps unsent messages in an outbox and resends them after a lost answer,
-- a killed process or a reconnect. Each message carries a client UUID sent as the
-- Idempotency-Key header. The same actor and key return the first stored message instead of
-- a second one; the same key with another order or text is refused. Callers that send no
-- key (the operations web panel) keep the previous behaviour.
--
-- Additive: one nullable column, one partial unique index, and append_order_message gains
-- a trailing parameter with a default, so the deployed Worker's six named arguments still
-- resolve to the new function.

alter table public.order_messages
  add column if not exists client_message_id uuid;

create unique index if not exists uq_order_messages_actor_client_message
  on public.order_messages (actor_user_id, client_message_id)
  where client_message_id is not null;

drop function if exists public.append_order_message(bigint, text, bigint, text, text, jsonb);

create function public.append_order_message(
  p_order_id bigint,
  p_body text,
  p_actor_user_id bigint,
  p_actor_name text,
  p_actor_role text,
  p_audit_entry jsonb,
  p_client_message_id uuid default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  normalized_body text := btrim(coalesce(p_body, ''));
  actor_id bigint := case when coalesce(p_actor_user_id, 0) > 0 then p_actor_user_id else null end;
  existing_message public.order_messages%rowtype;
  inserted_message public.order_messages%rowtype;
begin
  if coalesce(p_order_id, 0) <= 0
    or normalized_body = ''
    or length(normalized_body) > 2000
    or jsonb_typeof(p_audit_entry) <> 'object'
  then
    raise exception 'invalid order message';
  end if;

  if p_client_message_id is not null then
    -- A key belongs to one signed-in user; anonymous system lines never carry one.
    if actor_id is null then
      raise exception 'ORDER_MESSAGE_ACTOR_REQUIRED';
    end if;
    -- Serialize concurrent resends of the same key so exactly one insert happens.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(actor_id::text || ':' || p_client_message_id::text, 0)
    );
    select * into existing_message
    from public.order_messages
    where actor_user_id = actor_id and client_message_id = p_client_message_id;
    if found then
      if existing_message.order_id = p_order_id and existing_message.body = normalized_body then
        return to_jsonb(existing_message) || jsonb_build_object('replayed', true);
      end if;
      raise exception 'ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED';
    end if;
  end if;

  if not exists (select 1 from public.service_orders where id = p_order_id) then
    raise exception 'service order not found';
  end if;

  insert into public.order_messages (
    order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, metadata_json, client_message_id
  )
  values (
    p_order_id,
    normalized_body,
    'note',
    'internal',
    actor_id,
    left(btrim(coalesce(p_actor_name, 'System')), 300),
    left(btrim(coalesce(p_actor_role, '')), 80),
    '{}'::jsonb,
    p_client_message_id
  )
  returning * into inserted_message;

  update public.service_orders
  set audit_log_json = case
        when jsonb_typeof(audit_log_json) = 'array' then audit_log_json
        else '[]'::jsonb
      end || jsonb_build_array(p_audit_entry),
      updated_at = now()
  where id = p_order_id;

  return to_jsonb(inserted_message) || jsonb_build_object('replayed', false);
end;
$$;

revoke all on function public.append_order_message(
  bigint, text, bigint, text, text, jsonb, uuid
) from public, anon, authenticated;
grant execute on function public.append_order_message(
  bigint, text, bigint, text, text, jsonb, uuid
) to service_role;
