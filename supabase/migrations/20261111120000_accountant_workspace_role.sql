-- Adds the managed `accountant` workspace role.
--
-- The accountant owns the Accounting workspace (additional-works review and
-- final approval). This migration only widens the managed-profile role
-- allow-list; it grants no table privileges and changes no other function.
-- Technician lifecycle RPCs intentionally keep their existing allow-list, so a
-- technician account cannot also hold the accountant role (separation of duties
-- between the person who submits additional works and the person who approves).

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
    'excel_uploader', 'accountant', 'technician', 'customer'
  ];
  normalized_name text := btrim(coalesce(p_name, ''));
  normalized_role text := btrim(coalesce(p_role, ''));
  normalized_status text := btrim(coalesce(p_status, ''));
  updated_user public.users%rowtype;
  existing_role text;
  effective_roles text[];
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
  select role into existing_role from public.users where id = p_user_id for update;
  if not found then raise exception 'managed user not found'; end if;
  if p_roles is not null then
    if jsonb_typeof(p_roles) <> 'array'
      or jsonb_array_length(p_roles) < 1
      or jsonb_array_length(p_roles) > array_length(allowed_roles, 1)
    then
      raise exception 'invalid managed workspace roles';
    end if;
    if exists (
      select 1 from jsonb_array_elements(p_roles) item(value)
      where jsonb_typeof(item.value) <> 'string'
        or btrim(item.value #>> '{}') = ''
        or not (btrim(item.value #>> '{}') = any(allowed_roles))
    ) then
      raise exception 'invalid managed workspace role';
    end if;
    select array_agg(distinct btrim(item.role)) into effective_roles
    from jsonb_array_elements_text(p_roles) as item(role);
    if not (normalized_role = any(effective_roles)) then
      raise exception 'primary role must be included in workspace roles';
    end if;
  else
    -- Null means preserve workspace roles, including the old primary-role fallback.
    select array_agg(distinct value) into effective_roles from (
      select btrim(role) as value from public.user_workspace_roles where user_id = p_user_id
      union select existing_role union select normalized_role
    ) current_roles;
  end if;
  if 'accountant' = any(effective_roles) and 'technician' = any(effective_roles) then
    raise exception 'accountant and technician roles are mutually exclusive';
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
