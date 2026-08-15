create or replace function public.update_managed_user_profile(
  p_user_id bigint,
  p_name text,
  p_password_hash text,
  p_role text,
  p_status text,
  p_roles jsonb default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  allowed_roles constant text[] := array[
    'admin', 'customer_service', 'operations_manager',
    'excel_uploader', 'technician', 'customer'
  ];
  normalized_name text := btrim(coalesce(p_name, ''));
  normalized_role text := btrim(coalesce(p_role, ''));
  normalized_status text := btrim(coalesce(p_status, ''));
  updated_user public.users%rowtype;
begin
  if coalesce(p_user_id, 0) <= 0 or normalized_name = '' or length(normalized_name) > 300 then
    raise exception 'invalid managed user profile';
  end if;
  if not (normalized_role = any(allowed_roles)) then
    raise exception 'invalid managed user role';
  end if;
  if normalized_status not in ('active', 'inactive') then
    raise exception 'invalid managed user status';
  end if;
  if p_roles is not null then
    if jsonb_typeof(p_roles) <> 'array'
      or jsonb_array_length(p_roles) < 1
      or jsonb_array_length(p_roles) > array_length(allowed_roles, 1)
    then
      raise exception 'invalid managed workspace roles';
    end if;
    if exists (
      select 1
      from jsonb_array_elements_text(p_roles) as item(role)
      where btrim(item.role) = '' or not (btrim(item.role) = any(allowed_roles))
    ) then
      raise exception 'invalid managed workspace role';
    end if;
    if not (p_roles ? normalized_role) then
      raise exception 'primary role must be included in workspace roles';
    end if;
  end if;

  update public.users
  set name = normalized_name,
      password_hash = case
        when nullif(p_password_hash, '') is null then password_hash
        else p_password_hash
      end,
      role = normalized_role,
      status = normalized_status,
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
  returning * into updated_user;

  if not found then
    raise exception 'managed user not found';
  end if;

  if p_roles is not null then
    delete from public.user_workspace_roles where user_id = p_user_id;
    insert into public.user_workspace_roles (user_id, role)
    select p_user_id, role
    from (
      select distinct btrim(item.role) as role
      from jsonb_array_elements_text(p_roles) as item(role)
    ) normalized_roles;
  end if;

  return jsonb_build_object(
    'id', updated_user.id,
    'session_version', updated_user.session_version
  );
end;
$$;

revoke all on function public.update_managed_user_profile(bigint, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.update_managed_user_profile(bigint, text, text, text, text, jsonb)
  to service_role;
