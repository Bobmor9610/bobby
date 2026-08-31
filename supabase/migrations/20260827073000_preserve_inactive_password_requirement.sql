create or replace function public.require_user_password_change(
  p_user_id bigint,
  p_auth_user_id uuid
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.users
  set must_change_password = true,
      password_changed_at = null,
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
    and auth_user_id = p_auth_user_id;

  if not found then
    raise exception 'Managed user not found' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function public.require_user_password_change(bigint, uuid)
  from public, anon, authenticated;
grant execute on function public.require_user_password_change(bigint, uuid)
  to service_role;

comment on function public.require_user_password_change(bigint, uuid) is
  'Persists a required password rotation for a managed identity even while the account is inactive.';
