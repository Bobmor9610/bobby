-- Atomic, optimistic project geography ownership. Browser roles cannot call
-- this command directly; the Worker authenticates and invokes it as service_role.

create or replace function public.save_project_geography(
  p_project_id bigint,
  p_expected_version integer,
  p_scope jsonb,
  p_areas jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_actor jsonb,
  p_idempotency_key text,
  p_command_fingerprint text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p_command_type constant text := 'save_project_geography';
  v_project public.projects%rowtype;
  v_area jsonb;
  v_scope_type text;
  v_country_code text;
  v_scope_region_code text;
  v_before jsonb;
  v_result jsonb;
  v_replayed jsonb;
  v_receipt_fingerprint text;
  v_key text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  v_fingerprint text := lower(btrim(coalesce(p_command_fingerprint, '')));
  v_city_count integer;
begin
  if coalesce(p_project_id, 0) <= 0
     or coalesce(p_actor_user_id, 0) <= 0
     or lower(btrim(coalesce(p_actor_role, ''))) <> 'admin'
     or not exists (
       select 1
       from public.users actor
       where actor.id = p_actor_user_id
         and actor.status = 'active'
         and (
           actor.role = 'admin'
           or exists (
             select 1
             from public.user_workspace_roles actor_role
             where actor_role.user_id = actor.id
               and actor_role.role = 'admin'
           )
         )
     ) then
    raise exception using errcode = '42501', message = 'PROJECT_GEOGRAPHY_ACCESS_DENIED';
  end if;

  if jsonb_typeof(coalesce(p_scope, 'null'::jsonb)) is distinct from 'object'
     or jsonb_typeof(coalesce(p_areas, 'null'::jsonb)) is distinct from 'array'
     or jsonb_array_length(p_areas) > 50
     or v_key is null
     or char_length(v_key) > 200
     or v_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  v_scope_type := lower(btrim(coalesce(p_scope->>'scopeType', '')));
  v_country_code := upper(btrim(coalesce(p_scope->>'countryCode', '')));
  v_scope_region_code := nullif(lower(btrim(coalesce(p_scope->>'scopeRegionCode', ''))), '');

  if jsonb_typeof(p_scope->'scopeType') is distinct from 'string'
     or v_scope_type not in ('national', 'regional')
     or jsonb_typeof(p_scope->'countryCode') is distinct from 'string'
     or v_country_code !~ '^[A-Z]{2}$'
     or (
       p_scope ? 'scopeRegionCode'
       and jsonb_typeof(p_scope->'scopeRegionCode') not in ('string', 'null')
     )
     or (v_scope_type = 'regional' and v_scope_region_code is null)
     or (v_scope_type = 'national' and v_scope_region_code is not null) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_SCOPE_INVALID';
  end if;

  if v_scope_region_code is not null
     and not exists (
       select 1
       from public.operational_regions region
       where region.code = v_scope_region_code
         and region.is_active
     ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_SCOPE_INVALID';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    where jsonb_typeof(item) is distinct from 'object'
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    where jsonb_typeof(item->'projectAreaId') is distinct from 'number'
       or jsonb_typeof(item->'regionCode') is distinct from 'string'
       or char_length(btrim(item->>'regionCode')) not between 1 and 64
       or jsonb_typeof(item->'cityCodes') is distinct from 'array'
       or jsonb_array_length(item->'cityCodes') > 500
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    where (item->>'projectAreaId')::numeric <> trunc((item->>'projectAreaId')::numeric)
       or (item->>'projectAreaId')::numeric not between 1 and 9223372036854775807
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) area(item)
    cross join lateral jsonb_array_elements(area.item->'cityCodes') city(value)
    where jsonb_typeof(city.value) is distinct from 'string'
       or char_length(btrim(city.value #>> '{}')) not between 1 and 64
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  select coalesce(sum(jsonb_array_length(item->'cityCodes')), 0)
  into v_city_count
  from jsonb_array_elements(p_areas) source(item);
  if v_city_count > 500 then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    group by item->>'projectAreaId'
    having count(*) > 1
  ) or exists (
    select 1
    from jsonb_array_elements(p_areas) area(item)
    cross join lateral jsonb_array_elements(area.item->'cityCodes') city(value)
    group by area.item->>'projectAreaId', lower(btrim(city.value #>> '{}'))
    having count(*) > 1
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_PAYLOAD_INVALID';
  end if;

  select *
  into v_project
  from public.projects
  where id = p_project_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'PROJECT_NOT_FOUND';
  end if;

  select receipt.command_fingerprint, receipt.result
  into v_receipt_fingerprint, v_replayed
  from public.project_command_receipts receipt
  where receipt.project_id = p_project_id
    and receipt.actor_user_id = p_actor_user_id
    and receipt.command_type = p_command_type
    and receipt.idempotency_key = v_key;
  if found then
    if v_receipt_fingerprint is distinct from v_fingerprint then
      raise exception using errcode = 'P0001', message = 'PROJECT_IDEMPOTENCY_KEY_REUSED';
    end if;
    return v_replayed;
  end if;

  if p_expected_version is null
     or p_expected_version <> v_project.geography_version then
    raise exception using errcode = '40001', message = 'PROJECT_GEOGRAPHY_VERSION_CONFLICT';
  end if;

  -- Canceled areas remain historical catalog rows, but are deliberately outside
  -- the current project geography. Every current execution area must appear once.
  if (select count(*) from public.project_areas where project_id = p_project_id and status <> 'canceled')
       <> jsonb_array_length(p_areas)
     or exists (
       select 1
       from jsonb_array_elements(p_areas) source(item)
       where not exists (
         select 1
         from public.project_areas area
         where area.project_id = p_project_id
           and area.id = (item->>'projectAreaId')::bigint
           and area.status <> 'canceled'
       )
     ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_AREAS_INCOMPLETE';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    where not exists (
      select 1
      from public.operational_regions region
      where region.code = lower(btrim(item->>'regionCode'))
        and region.is_active
    )
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_REGION_INVALID';
  end if;

  if v_scope_type = 'regional' and exists (
    select 1
    from jsonb_array_elements(p_areas) source(item)
    where lower(btrim(item->>'regionCode')) <> v_scope_region_code
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_AREA_OUTSIDE_SCOPE';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_areas) area(item)
    cross join lateral jsonb_array_elements(area.item->'cityCodes') city(value)
    where not exists (
      select 1
      from public.operational_cities operational_city
      where operational_city.code = lower(btrim(city.value #>> '{}'))
        and operational_city.region_code = lower(btrim(area.item->>'regionCode'))
        and operational_city.is_active
    )
  ) then
    raise exception using errcode = '22023', message = 'PROJECT_GEOGRAPHY_CITY_REGION_MISMATCH';
  end if;

  select jsonb_build_object(
    'projectId', project.id,
    'geographyVersion', project.geography_version,
    'scopeType', project.scope_type,
    'countryCode', project.country_code,
    'scopeRegionCode', project.scope_region_code,
    'areas', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'projectAreaId', area.id,
          'regionCode', area.region_code,
          'cities', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'projectAreaCityId', project_city.id,
                'cityCode', project_city.city_code,
                'status', project_city.status,
                'sortOrder', project_city.sort_order,
                'version', project_city.version
              ) order by project_city.sort_order, project_city.id
            )
            from public.project_area_cities project_city
            where project_city.project_id = project.id
              and project_city.project_area_id = area.id
          ), '[]'::jsonb)
        ) order by area.sort_order, area.id
      )
      from public.project_areas area
      where area.project_id = project.id
    ), '[]'::jsonb)
  )
  into v_before
  from public.projects project
  where project.id = p_project_id;

  update public.projects
  set scope_type = v_scope_type,
      country_code = v_country_code,
      scope_region_code = v_scope_region_code,
      updated_at = now()
  where id = p_project_id;

  for v_area in
    select item
    from jsonb_array_elements(p_areas) source(item)
  loop
    update public.project_areas
    set region_code = lower(btrim(v_area->>'regionCode')),
        updated_at = now()
    where project_id = p_project_id
      and id = (v_area->>'projectAreaId')::bigint;

    insert into public.project_area_cities as existing_city (
      project_id, project_area_id, city_code, status, sort_order
    )
    select
      p_project_id,
      (v_area->>'projectAreaId')::bigint,
      lower(btrim(city.value #>> '{}')),
      'active',
      city.ordinality::integer - 1
    from jsonb_array_elements(v_area->'cityCodes') with ordinality city(value, ordinality)
    on conflict (project_id, project_area_id, city_code) do update
      set status = excluded.status,
          sort_order = excluded.sort_order,
          version = existing_city.version + 1,
          updated_at = now()
    where existing_city.status is distinct from excluded.status
       or existing_city.sort_order is distinct from excluded.sort_order;
  end loop;

  update public.project_area_cities project_city
  set status = 'inactive',
      version = project_city.version + 1,
      updated_at = now()
  where project_city.project_id = p_project_id
    and project_city.status = 'active'
    and not exists (
      select 1
      from jsonb_array_elements(p_areas) area(item)
      cross join lateral jsonb_array_elements(area.item->'cityCodes') city(value)
      where (area.item->>'projectAreaId')::bigint = project_city.project_area_id
        and lower(btrim(city.value #>> '{}')) = project_city.city_code
    );

  update public.projects
  set geography_version = geography_version + 1,
      updated_at = now()
  where id = p_project_id
  returning * into v_project;

  select jsonb_build_object(
    'projectId', project.id,
    'geographyVersion', project.geography_version,
    'scopeType', project.scope_type,
    'countryCode', project.country_code,
    'scopeRegionCode', project.scope_region_code,
    'areas', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'projectAreaId', area.id,
          'regionCode', area.region_code,
          'cities', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'projectAreaCityId', project_city.id,
                'cityCode', project_city.city_code,
                'status', project_city.status,
                'sortOrder', project_city.sort_order,
                'version', project_city.version
              ) order by project_city.sort_order, project_city.id
            )
            from public.project_area_cities project_city
            where project_city.project_id = project.id
              and project_city.project_area_id = area.id
          ), '[]'::jsonb)
        ) order by area.sort_order, area.id
      )
      from public.project_areas area
      where area.project_id = project.id
    ), '[]'::jsonb)
  )
  into v_result
  from public.projects project
  where project.id = p_project_id;

  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role,
    target_type, target_id, target_label, action, before_json, after_json,
    metadata_json, ip_address, user_agent
  ) values (
    'project_geography', p_actor_user_id,
    coalesce(p_actor->>'name', ''), coalesce(p_actor->>'email', ''), 'admin',
    'project', p_project_id::text, v_project.name, 'project_geography_saved',
    v_before, v_result,
    jsonb_build_object(
      'projectId', p_project_id,
      'idempotencyKey', v_key,
      'requestId', left(coalesce(p_actor->>'requestId', ''), 100),
      'commandFingerprint', v_fingerprint
    ),
    coalesce(p_actor->>'ipAddress', ''), coalesce(p_actor->>'userAgent', '')
  );

  insert into public.project_command_receipts (
    project_id, actor_user_id, command_type, idempotency_key,
    command_fingerprint, result
  ) values (
    p_project_id, p_actor_user_id, p_command_type, v_key,
    v_fingerprint, v_result
  );

  return v_result;
end;
$$;

revoke all on function public.save_project_geography(
  bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text
) from public, anon, authenticated;
grant execute on function public.save_project_geography(
  bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text
) to service_role;

comment on function public.save_project_geography(bigint, integer, jsonb, jsonb, bigint, text, jsonb, text, text) is
  'Admin-only complete project geography save with optimistic locking, non-destructive city state, audit, and fingerprint-bound idempotency.';
