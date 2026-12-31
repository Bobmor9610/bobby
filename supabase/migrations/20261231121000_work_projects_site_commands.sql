-- Work projects, write commands (design 2026-12-31 §7.1-7.2): create a project, add areas, add sites.
--
-- Every write RPC re-checks that the actor is an active admin or operations manager, and takes a
-- client request id. A successful command stores a receipt; the same id with the same actor,
-- command and arguments returns the stored result, anything else is refused. A failed command
-- stores nothing, so it can be retried. Errors are stable codes (message = code):
--   WORK_ACTOR_INVALID, WORK_INPUT_INVALID, WORK_NOT_FOUND, WORK_PROJECT_NOT_ACTIVE,
--   WORK_SITE_CODE_TAKEN, WORK_REQUEST_CONFLICT.
--
-- Phone numbers arrive already normalized to E.164 by the Worker.

-- The stored result of an earlier identical command, or null when this one has not run yet.
create function public.work_receipt(p_request_id text, p_actor bigint, p_command text, p_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  receipt public.work_command_receipts;
begin
  if coalesce(p_request_id, '') !~ '^[A-Za-z0-9_-]{8,100}$' then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  -- A double tap waits here for the first call, then reads its receipt.
  perform pg_advisory_xact_lock(hashtextextended('work_receipt:' || p_request_id, 0));
  select * into receipt from public.work_command_receipts where request_id = p_request_id;
  if not found then
    return null;
  end if;
  if receipt.actor_user_id <> p_actor or receipt.command <> p_command or receipt.body_hash <> p_hash then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  return receipt.result;
end;
$$;

-- Used to spot likely duplicate sites: lower case, Arabic letter variants unified, Arabic-Indic
-- digits to 0-9, diacritics and tatweel removed, punctuation and runs of spaces to one space.
create function public.work_normalize_name(p_name text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select btrim(regexp_replace(
    translate(lower(p_name),
      -- Characters past the end of the replacement list (tatweel, diacritics) are deleted.
      'أإآٱةىؤئ٠١٢٣٤٥٦٧٨٩' || E'\u0640\u064B\u064C\u064D\u064E\u064F\u0650\u0651\u0652\u0670',
      'ااااهيوي0123456789'),
    '[\s\.\,\-\_\(\)\/\\&''"،؛:+]+', ' ', 'g'));
$$;

create function public.work_area_names(p_names text[])
returns text[]
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  names text[];
begin
  select array_agg(btrim(n) order by ord) into names from unnest(p_names) with ordinality as t(n, ord);
  if names is null
    or exists (select 1 from unnest(names) n where n is null or length(n) not between 1 and 120)
    or (select count(distinct n) from unnest(names) n) <> cardinality(names) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  return names;
end;
$$;

create function public.work_project_json(p_project_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'customerAccountId', p.customer_account_id, 'status', p.status,
    'startDate', p.start_date, 'targetDate', p.target_date, 'timezone', p.timezone, 'version', p.version,
    'areas', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'sortOrder', a.sort_order)
      order by a.sort_order, a.id) from public.work_areas a where a.project_id = p.id), '[]'::jsonb),
    'equipmentTypes', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'code', e.code, 'labelAr', e.label_ar,
      'defaultDailyCapacity', e.default_daily_capacity) order by e.id)
      from public.work_equipment_types e where e.project_id = p.id), '[]'::jsonb)
  )
  from public.work_projects p where p.id = p_project_id;
$$;

create function public.work_site_json(p_site_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id, 'projectId', s.project_id, 'areaId', s.area_id, 'siteType', s.site_type, 'siteCode', s.site_code,
    'name', s.name, 'address', s.address, 'latitude', s.latitude, 'longitude', s.longitude,
    'locationPrecision', s.location_precision, 'workWindow', s.work_window, 'notes', s.notes,
    'lifecycle', s.lifecycle, 'source', s.source, 'version', s.version
  )
  from public.work_sites s where s.id = p_site_id;
$$;

create function public.create_work_project(
  p_actor_user_id bigint, p_name text, p_customer_account_id bigint, p_start_date date, p_target_date date,
  p_areas text[], p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  area_names text[];
  new_id bigint;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('create_work_project|' || jsonb_build_object('name', p_name, 'customerAccountId', p_customer_account_id,
    'startDate', p_start_date, 'targetDate', p_target_date, 'areas', p_areas)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'create_work_project', hash);
  if result is not null then
    return result;
  end if;

  area_names := public.work_area_names(p_areas);
  if length(btrim(coalesce(p_name, ''))) not between 1 and 200
    or p_target_date < p_start_date
    or (p_customer_account_id is not null
      and not exists (select 1 from public.customer_accounts c where c.id = p_customer_account_id)) then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  insert into public.work_projects (name, customer_account_id, start_date, target_date, created_by)
  values (btrim(p_name), p_customer_account_id, p_start_date, p_target_date, p_actor_user_id)
  returning id into new_id;
  insert into public.work_areas (project_id, name, sort_order)
  select new_id, n, ord from unnest(area_names) with ordinality as t(n, ord);
  insert into public.work_equipment_types (project_id, code, label_ar, default_daily_capacity)
  values (new_id, 'split', 'سبليت', 4), (new_id, 'window', 'شباك', 7);

  result := jsonb_build_object('project', public.work_project_json(new_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'create_work_project', hash, result);
  return result;
end;
$$;

create function public.add_work_areas(p_actor_user_id bigint, p_project_id bigint, p_names text[], p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  area_names text[];
  project_status text;
  last_order integer;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('add_work_areas|' || jsonb_build_object('projectId', p_project_id, 'names', p_names)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'add_work_areas', hash);
  if result is not null then
    return result;
  end if;

  select status into project_status from public.work_projects where id = p_project_id for update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  area_names := public.work_area_names(p_names);
  if exists (select 1 from public.work_areas a where a.project_id = p_project_id and a.name = any(area_names)) then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  select coalesce(max(sort_order), 0) into last_order from public.work_areas where project_id = p_project_id;
  insert into public.work_areas (project_id, name, sort_order)
  select p_project_id, n, last_order + ord from unnest(area_names) with ordinality as t(n, ord);

  result := jsonb_build_object('areas', public.work_project_json(p_project_id)->'areas');
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'add_work_areas', hash, result);
  return result;
end;
$$;

-- All-or-nothing: one bad site and no site, event, system code or receipt is kept.
create function public.add_work_sites(
  p_actor_user_id bigint, p_project_id bigint, p_sites jsonb, p_source text, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  project public.work_projects;
  next_code integer;
  given_codes text[];
  site jsonb;
  contacts jsonb;
  item jsonb;
  code text;
  new_site_id bigint;
  type_id bigint;
  created jsonb := '[]'::jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('add_work_sites|' || jsonb_build_object('projectId', p_project_id, 'sites', p_sites, 'source', p_source)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'add_work_sites', hash);
  if result is not null then
    return result;
  end if;

  -- The project lock serializes additions, so codes cannot be taken between check and insert.
  select * into project from public.work_projects where id = p_project_id for update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project.status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if coalesce(p_source, '') not in ('manual', 'excel', 'local_export')
    or coalesce(jsonb_typeof(p_sites), '') <> 'array' then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if jsonb_array_length(p_sites) not between 1 and 500
    or exists (select 1 from jsonb_array_elements(p_sites) s where jsonb_typeof(s) <> 'object') then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  -- A system code must not take a code that a later site in this call brings with it.
  select coalesce(array_agg(btrim(s->>'siteCode')) filter (where btrim(s->>'siteCode') <> ''), '{}')
  into given_codes from jsonb_array_elements(p_sites) s;
  next_code := project.next_site_code;

  for site in select value from jsonb_array_elements(p_sites) with ordinality order by ordinality loop
    contacts := case when coalesce(jsonb_typeof(site->'contacts'), 'null') = 'null' then '[]'::jsonb else site->'contacts' end;
    if coalesce(jsonb_typeof(site->'lines'), '') <> 'array' or jsonb_typeof(contacts) <> 'array' then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    if exists (
        select 1 from jsonb_array_elements(site->'lines') l
        where coalesce(jsonb_typeof(l->'plannedQty'), '') <> 'number' or l->>'plannedQty' !~ '^\d{1,6}$'
      )
      or not exists (select 1 from jsonb_array_elements(site->'lines') l where (l->>'plannedQty')::numeric > 0)
      or not exists (
        select 1 from public.work_areas a where a.id = (site->>'areaId')::bigint and a.project_id = p_project_id
      ) then
      raise exception 'WORK_INPUT_INVALID';
    end if;

    code := nullif(btrim(site->>'siteCode'), '');
    if code is null then
      loop
        code := next_code::text;
        next_code := next_code + 1;
        exit when code <> all (given_codes)
          and not exists (select 1 from public.work_sites s where s.project_id = p_project_id and s.site_code = code);
      end loop;
    elsif exists (select 1 from public.work_sites s where s.project_id = p_project_id and s.site_code = code) then
      raise exception 'WORK_SITE_CODE_TAKEN';
    end if;

    insert into public.work_sites (
      project_id, area_id, site_type, site_code, name, normalized_name, address, latitude, longitude,
      location_precision, work_window, notes, source, created_by
    ) values (
      p_project_id, (site->>'areaId')::bigint, site->>'siteType', code, btrim(site->>'name'),
      public.work_normalize_name(site->>'name'), nullif(btrim(site->>'address'), ''),
      (site->>'latitude')::numeric, (site->>'longitude')::numeric,
      coalesce(site->>'locationPrecision', 'unknown'), nullif(btrim(site->>'workWindow'), ''),
      nullif(btrim(site->>'notes'), ''), p_source, p_actor_user_id
    ) returning id into new_site_id;

    insert into public.work_site_contacts (site_id, role_label, name, phone_e164, phone_display, sort_order)
    select new_site_id, btrim(c->>'roleLabel'), nullif(btrim(c->>'name'), ''), nullif(c->>'phoneE164', ''),
      nullif(btrim(c->>'phoneDisplay'), ''), ord
    from jsonb_array_elements(contacts) with ordinality as t(c, ord);

    for item in select value from jsonb_array_elements(site->'lines') loop
      select e.id into type_id from public.work_equipment_types e
      where e.project_id = p_project_id and e.code = item->>'equipmentTypeCode';
      if not found then
        raise exception 'WORK_INPUT_INVALID';
      end if;
      insert into public.work_site_lines (site_id, equipment_type_id, planned_qty)
      values (new_site_id, type_id, (item->>'plannedQty')::integer);
    end loop;

    insert into public.work_site_events (project_id, site_id, actor_user_id, action, after)
    values (p_project_id, new_site_id, p_actor_user_id, 'site_added',
      public.work_site_json(new_site_id) || jsonb_build_object(
        'contactCount', jsonb_array_length(contacts), 'lines', site->'lines'));
    created := created || jsonb_build_object('id', new_site_id, 'siteCode', code, 'name', btrim(site->>'name'));
  end loop;

  update public.work_projects set next_site_code = next_code where id = p_project_id;

  result := jsonb_build_object('created', created, 'count', jsonb_array_length(created));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'add_work_sites', hash, result);
  return result;
exception
  -- Values the table rules or casts refuse are bad input, not server faults.
  when check_violation or not_null_violation or unique_violation or invalid_text_representation
    or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- Only the commands are callable by the Worker; the helpers run inside them.
do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'work_receipt', 'work_normalize_name', 'work_area_names', 'work_project_json', 'work_site_json',
      'create_work_project', 'add_work_areas', 'add_work_sites'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('create_work_project', 'add_work_areas', 'add_work_sites')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
