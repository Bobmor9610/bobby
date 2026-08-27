create or replace function public.create_managed_technician_account(
  p_name text,
  p_email text,
  p_password_hash text,
  p_role text,
  p_user_status text,
  p_auth_user_id uuid,
  p_roles jsonb,
  p_phone text,
  p_zone text,
  p_coverage jsonb,
  p_technician_status text,
  p_notes text,
  p_excel_code text,
  p_manager_id bigint,
  p_team_role text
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
  normalized_email text := lower(btrim(coalesce(p_email, '')));
  normalized_role text := btrim(coalesce(p_role, ''));
  normalized_user_status text := btrim(coalesce(p_user_status, ''));
  normalized_team_role text := btrim(coalesce(p_team_role, ''));
  created_user_id bigint;
  created_technician_id bigint;
begin
  if normalized_name = '' or length(normalized_name) > 300
    or normalized_email = '' or length(normalized_email) > 320
    or nullif(p_password_hash, '') is null
  then
    raise exception 'invalid managed technician account';
  end if;
  if not (normalized_role = any(allowed_roles))
    or normalized_user_status not in ('active', 'inactive')
  then
    raise exception 'invalid managed technician identity';
  end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) not between 1 and 6
    or exists (
      select 1 from jsonb_array_elements_text(p_roles) as item(role)
      where not (btrim(item.role) = any(allowed_roles))
    )
    or not (p_roles ? normalized_role)
    or not (p_roles ? 'technician')
  then
    raise exception 'invalid managed technician roles';
  end if;
  if btrim(coalesce(p_phone, '')) = '' or btrim(coalesce(p_zone, '')) = ''
    or jsonb_typeof(p_coverage) <> 'array' or jsonb_array_length(p_coverage) < 1
    or normalized_team_role not in ('manager', 'member')
    or (normalized_team_role = 'manager' and p_manager_id is not null)
    or (normalized_team_role = 'member' and p_manager_id is null)
  then
    raise exception 'invalid managed technician profile';
  end if;

  insert into public.users (name, email, password_hash, role, status, auth_user_id)
  values (
    normalized_name, normalized_email, p_password_hash,
    normalized_role, normalized_user_status, p_auth_user_id
  )
  returning id into created_user_id;

  insert into public.user_workspace_roles (user_id, role)
  select created_user_id, role
  from (
    select distinct btrim(item.role) as role
    from jsonb_array_elements_text(p_roles) as item(role)
  ) normalized_roles;

  insert into public.technicians (
    user_id, name, phone, zone, coverage_json, status, notes,
    excel_technician_code, manager_technician_id, team_role
  )
  values (
    created_user_id, normalized_name, btrim(p_phone), btrim(p_zone), p_coverage,
    btrim(coalesce(p_technician_status, 'available')), coalesce(p_notes, ''),
    btrim(coalesce(p_excel_code, '')), p_manager_id, normalized_team_role
  )
  returning id into created_technician_id;

  return jsonb_build_object(
    'user_id', created_user_id,
    'technician_id', created_technician_id
  );
end;
$$;

create or replace function public.update_managed_technician_account(
  p_user_id bigint,
  p_technician_id bigint,
  p_name text,
  p_email text,
  p_password_hash text,
  p_role text,
  p_user_status text,
  p_roles jsonb,
  p_phone text,
  p_zone text,
  p_coverage jsonb,
  p_technician_status text,
  p_notes text,
  p_excel_code text,
  p_manager_id bigint,
  p_team_role text,
  p_remove_technician boolean default false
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
  normalized_email text := lower(btrim(coalesce(p_email, '')));
  normalized_role text := btrim(coalesce(p_role, ''));
  normalized_user_status text := btrim(coalesce(p_user_status, ''));
  normalized_team_role text := btrim(coalesce(p_team_role, ''));
  updated_session_version bigint;
  updated_technician_id bigint;
begin
  if coalesce(p_user_id, 0) <= 0 or normalized_name = '' or normalized_email = ''
    or not (normalized_role = any(allowed_roles))
    or normalized_user_status not in ('active', 'inactive')
  then
    raise exception 'invalid managed technician identity';
  end if;
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) not between 1 and 6
    or exists (
      select 1 from jsonb_array_elements_text(p_roles) as item(role)
      where not (btrim(item.role) = any(allowed_roles))
    )
    or not (p_roles ? normalized_role)
  then
    raise exception 'invalid managed technician roles';
  end if;
  if not coalesce(p_remove_technician, false) and (
    not (p_roles ? 'technician')
    or btrim(coalesce(p_phone, '')) = '' or btrim(coalesce(p_zone, '')) = ''
    or jsonb_typeof(p_coverage) <> 'array' or jsonb_array_length(p_coverage) < 1
    or normalized_team_role not in ('manager', 'member')
    or (normalized_team_role = 'manager' and p_manager_id is not null)
    or (normalized_team_role = 'member' and p_manager_id is null)
  ) then
    raise exception 'invalid managed technician profile';
  end if;

  update public.users
  set name = normalized_name,
      email = normalized_email,
      password_hash = case
        when nullif(p_password_hash, '') is null then password_hash
        else p_password_hash
      end,
      role = normalized_role,
      status = normalized_user_status,
      session_version = greatest(1, coalesce(session_version, 1)) + 1
  where id = p_user_id
  returning session_version into updated_session_version;
  if not found then
    raise exception 'managed technician user not found';
  end if;

  delete from public.user_workspace_roles where user_id = p_user_id;
  insert into public.user_workspace_roles (user_id, role)
  select p_user_id, role
  from (
    select distinct btrim(item.role) as role
    from jsonb_array_elements_text(p_roles) as item(role)
  ) normalized_roles;

  if coalesce(p_remove_technician, false) then
    delete from public.technicians
    where user_id = p_user_id
      and (p_technician_id is null or id = p_technician_id);
    updated_technician_id := null;
  else
    if p_technician_id is not null and not exists (
      select 1 from public.technicians
      where id = p_technician_id and user_id = p_user_id
    ) then
      raise exception 'managed technician profile mismatch';
    end if;
    insert into public.technicians (
      user_id, name, phone, zone, coverage_json, status, notes,
      excel_technician_code, manager_technician_id, team_role
    )
    values (
      p_user_id, normalized_name, btrim(p_phone), btrim(p_zone), p_coverage,
      btrim(coalesce(p_technician_status, 'available')), coalesce(p_notes, ''),
      btrim(coalesce(p_excel_code, '')), p_manager_id, normalized_team_role
    )
    on conflict (user_id) do update set
      name = excluded.name,
      phone = excluded.phone,
      zone = excluded.zone,
      coverage_json = excluded.coverage_json,
      status = excluded.status,
      notes = excluded.notes,
      excel_technician_code = excluded.excel_technician_code,
      manager_technician_id = excluded.manager_technician_id,
      team_role = excluded.team_role
    returning id into updated_technician_id;
  end if;

  return jsonb_build_object(
    'user_id', p_user_id,
    'technician_id', updated_technician_id,
    'session_version', updated_session_version
  );
end;
$$;

revoke all on function public.create_managed_technician_account(
  text, text, text, text, text, uuid, jsonb, text, text, jsonb,
  text, text, text, bigint, text
) from public, anon, authenticated;
grant execute on function public.create_managed_technician_account(
  text, text, text, text, text, uuid, jsonb, text, text, jsonb,
  text, text, text, bigint, text
) to service_role;

revoke all on function public.update_managed_technician_account(
  bigint, bigint, text, text, text, text, text, jsonb, text, text,
  jsonb, text, text, text, bigint, text, boolean
) from public, anon, authenticated;
grant execute on function public.update_managed_technician_account(
  bigint, bigint, text, text, text, text, text, jsonb, text, text,
  jsonb, text, text, text, bigint, text, boolean
) to service_role;
