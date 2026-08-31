create or replace function public.set_system_owner_authority(
  p_user_id bigint,
  p_active boolean,
  p_actor_user_id bigint,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  normalized_reason text := btrim(coalesce(p_reason, ''));
  target_user public.users%rowtype;
  actor_user public.users%rowtype;
  locked_user public.users%rowtype;
  active_grant public.system_authority_grants%rowtype;
  result_grant public.system_authority_grants%rowtype;
  outcome text;
  before_state jsonb;
  after_state jsonb;
begin
  if coalesce(p_user_id, 0) <= 0
    or (p_actor_user_id is not null and p_actor_user_id <= 0)
    or p_active is null
    or char_length(normalized_reason) not between 10 and 500
  then
    raise exception 'INVALID_SYSTEM_OWNER_AUTHORITY_REQUEST';
  end if;

  perform pg_advisory_xact_lock(hashtext('system_authority:system_owner'));

  for locked_user in
    select *
    from public.users
    where id = p_user_id
      or (p_actor_user_id is not null and id = p_actor_user_id)
    order by id
    for update
  loop
    if locked_user.id = p_user_id then
      target_user := locked_user;
    end if;
    if p_actor_user_id is not null and locked_user.id = p_actor_user_id then
      actor_user := locked_user;
    end if;
  end loop;

  if target_user.id is null then
    raise exception 'SYSTEM_OWNER_TARGET_NOT_FOUND';
  end if;

  if p_actor_user_id is not null and actor_user.id is null then
    raise exception 'SYSTEM_OWNER_ACTOR_NOT_FOUND';
  end if;

  if target_user.status <> 'active' or target_user.auth_user_id is null then
    raise exception 'ACTIVE_AUTH_LINKED_ADMIN_REQUIRED';
  end if;

  if target_user.role <> 'admin'
    and not exists (
      select 1
      from public.user_workspace_roles
      where user_id = target_user.id
        and role = 'admin'
    )
  then
    raise exception 'ADMIN_ROLE_REQUIRED';
  end if;

  select * into active_grant
  from public.system_authority_grants
  where authority = 'system_owner'
    and revoked_at is null
  for update;

  if p_active then
    if found and active_grant.user_id <> target_user.id then
      raise exception 'SYSTEM_OWNER_ALREADY_GRANTED';
    end if;

    if found then
      result_grant := active_grant;
      outcome := 'already_active';
      before_state := jsonb_build_object('authority', result_grant.authority, 'active', true);
      after_state := before_state;
    else
      insert into public.system_authority_grants (
        user_id, authority, granted_by_user_id, grant_reason
      ) values (
        target_user.id, 'system_owner', p_actor_user_id, normalized_reason
      )
      returning * into result_grant;

      outcome := 'granted';
      before_state := jsonb_build_object('authority', result_grant.authority, 'active', false);
      after_state := jsonb_build_object('authority', result_grant.authority, 'active', true);
    end if;
  else
    if not found then
      raise exception 'SYSTEM_OWNER_GRANT_NOT_FOUND';
    end if;

    if active_grant.user_id <> target_user.id then
      raise exception 'SYSTEM_OWNER_TARGET_MISMATCH';
    end if;

    update public.system_authority_grants
    set revoked_at = now(),
        revoked_by_user_id = p_actor_user_id,
        revocation_reason = normalized_reason
    where id = active_grant.id
    returning * into result_grant;

    outcome := 'revoked';
    before_state := jsonb_build_object('authority', result_grant.authority, 'active', true);
    after_state := jsonb_build_object('authority', result_grant.authority, 'active', false);
  end if;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action,
    before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'system_authority', p_actor_user_id,
    coalesce(actor_user.name, ''), coalesce(actor_user.email, ''), coalesce(actor_user.role, ''),
    'user', target_user.id::text, coalesce(target_user.email, ''),
    case when p_active then 'grant' else 'revoke' end,
    before_state, after_state,
    jsonb_build_object(
      'outcome', outcome,
      'authority', result_grant.authority,
      'active', p_active,
      'grantId', result_grant.id,
      'reason', normalized_reason,
      'actorProvenance', case
        when p_actor_user_id is null then 'bootstrap_unattributed'
        else 'identified_user'
      end
    ),
    '', ''
  );

  return jsonb_build_object(
    'outcome', outcome,
    'userId', target_user.id,
    'authority', result_grant.authority,
    'active', p_active,
    'grantId', result_grant.id
  );
end;
$$;

revoke all on function public.set_system_owner_authority(bigint, boolean, bigint, text)
  from public, anon, authenticated;
grant execute on function public.set_system_owner_authority(bigint, boolean, bigint, text)
  to service_role;
