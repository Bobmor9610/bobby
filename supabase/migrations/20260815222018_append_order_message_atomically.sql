create or replace function public.append_order_message(
  p_order_id bigint,
  p_body text,
  p_actor_user_id bigint,
  p_actor_name text,
  p_actor_role text,
  p_audit_entry jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  normalized_body text := btrim(coalesce(p_body, ''));
  inserted_message public.order_messages%rowtype;
begin
  if coalesce(p_order_id, 0) <= 0
    or normalized_body = ''
    or length(normalized_body) > 2000
    or jsonb_typeof(p_audit_entry) <> 'object'
  then
    raise exception 'invalid order message';
  end if;

  if not exists (select 1 from public.service_orders where id = p_order_id) then
    raise exception 'service order not found';
  end if;

  insert into public.order_messages (
    order_id, body, kind, visibility, actor_user_id, actor_name, actor_role, metadata_json
  )
  values (
    p_order_id,
    normalized_body,
    'note',
    'internal',
    case when coalesce(p_actor_user_id, 0) > 0 then p_actor_user_id else null end,
    left(btrim(coalesce(p_actor_name, 'System')), 300),
    left(btrim(coalesce(p_actor_role, '')), 80),
    '{}'::jsonb
  )
  returning * into inserted_message;

  update public.service_orders
  set audit_log_json = case
        when jsonb_typeof(audit_log_json) = 'array' then audit_log_json
        else '[]'::jsonb
      end || jsonb_build_array(p_audit_entry),
      updated_at = now()
  where id = p_order_id;

  return to_jsonb(inserted_message);
end;
$$;

revoke all on function public.append_order_message(
  bigint, text, bigint, text, text, jsonb
) from public, anon, authenticated;
grant execute on function public.append_order_message(
  bigint, text, bigint, text, text, jsonb
) to service_role;
