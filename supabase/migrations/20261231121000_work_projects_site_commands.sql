-- Work projects, commands and reads (design 2026-12-31 §7.1-7.4): create a project, add areas and sites,
-- edit, change quantities, cancel/close/restore, cancel or complete a project.
--
-- Every write RPC re-checks that the actor is an active admin or operations manager, and takes a
-- client request id. A successful command stores a receipt; the same id with the same actor,
-- command and arguments returns the stored result, anything else is refused. A failed command
-- stores nothing, so it can be retried. Errors are stable codes (message = code):
--   WORK_ACTOR_INVALID, WORK_INPUT_INVALID, WORK_NOT_FOUND, WORK_PROJECT_NOT_ACTIVE,
--   WORK_SITE_CODE_TAKEN, WORK_SITE_NOT_OPEN, WORK_QTY_BELOW_INSTALLED, WORK_REQUEST_CONFLICT.
--
-- Commands on an existing site lock the project (for share), then the site, then its lines, so they
-- serialize with project commands and with installs. Project rows are locked FOR NO KEY UPDATE:
-- a concurrent install's foreign key check must not wait on a command that waits on that install.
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

  select status into project_status from public.work_projects where id = p_project_id for no key update;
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
  select * into project from public.work_projects where id = p_project_id for no key update;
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

create function public.work_site_status(p_site_id bigint)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when s.lifecycle <> 'open' then s.lifecycle
    when exists (select 1 from public.work_site_lines l where l.site_id = s.id and l.planned_qty > 0)
      and not exists (
        select 1 from public.work_site_lines l where l.site_id = s.id
          and public.work_line_installed_qty(l.site_id, l.equipment_type_id) <> l.planned_qty - l.cancelled_qty
      ) then 'installed'
    when exists (select 1 from public.work_install_records r where r.site_id = s.id and r.voided_at is null)
      then 'in_progress'
    else 'new'
  end
  from public.work_sites s where s.id = p_site_id;
$$;

create function public.work_site_lines_json(p_site_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', e.code, 'plannedQty', l.planned_qty,
    'cancelledQty', l.cancelled_qty, 'installedQty', public.work_line_installed_qty(l.site_id, l.equipment_type_id))
    order by e.id), '[]'::jsonb)
  from public.work_site_lines l join public.work_equipment_types e on e.id = l.equipment_type_id
  where l.site_id = p_site_id;
$$;

create function public.work_site_contacts_json(p_site_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('roleLabel', c.role_label, 'name', c.name,
    'phoneE164', c.phone_e164, 'phoneDisplay', c.phone_display) order by c.sort_order, c.id), '[]'::jsonb)
  from public.work_site_contacts c where c.site_id = p_site_id;
$$;

-- p_changes holds only the keys to change. Contacts replace the whole list; the old list stays in history.
create function public.update_work_site(
  p_actor_user_id bigint, p_site_id bigint, p_expected_version integer, p_changes jsonb, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  site public.work_sites;
  old_values jsonb;
  new_values jsonb;
  before_values jsonb;
  after_values jsonb;
  contacts jsonb := p_changes->'contacts';
  code text := btrim(p_changes->>'siteCode');
  project_status text;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('update_work_site|' || jsonb_build_object('siteId', p_site_id, 'expectedVersion', p_expected_version,
    'changes', p_changes)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'update_work_site', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or coalesce(jsonb_typeof(p_changes), '') <> 'object' then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if p_changes = '{}'::jsonb
    or exists (select 1 from jsonb_object_keys(p_changes) k where k not in ('areaId', 'siteType', 'siteCode', 'name',
      'address', 'latitude', 'longitude', 'locationPrecision', 'workWindow', 'notes', 'contacts')) then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  select p.status into project_status from public.work_projects p
  where p.id = (select s.project_id from public.work_sites s where s.id = p_site_id) for share;
  select * into site from public.work_sites where id = p_site_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if site.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  -- A completed or cancelled project keeps what its sites are; contacts, location, notes and the
  -- work window can still be corrected (design §7.3).
  if project_status <> 'active' and exists (select 1 from jsonb_object_keys(p_changes) k
    where k in ('areaId', 'siteType', 'siteCode', 'name')) then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if site.lifecycle <> 'open' and exists (select 1 from jsonb_object_keys(p_changes) k
    where k in ('areaId', 'siteType', 'siteCode', 'name')) then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  if p_changes ? 'areaId' and not exists (
      select 1 from public.work_areas a where a.id = (p_changes->>'areaId')::bigint and a.project_id = site.project_id
    ) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if p_changes ? 'siteCode' then
    if coalesce(code, '') = '' then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    if exists (select 1 from public.work_sites s
      where s.project_id = site.project_id and s.site_code = code and s.id <> p_site_id) then
      raise exception 'WORK_SITE_CODE_TAKEN';
    end if;
  end if;
  if p_changes ? 'contacts' then
    if jsonb_typeof(contacts) <> 'array' then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    if exists (select 1 from jsonb_array_elements(contacts) c where jsonb_typeof(c) <> 'object') then
      raise exception 'WORK_INPUT_INVALID';
    end if;
  end if;

  old_values := public.work_site_json(p_site_id)
    || jsonb_build_object('contacts', public.work_site_contacts_json(p_site_id));

  update public.work_sites set
    area_id = case when p_changes ? 'areaId' then (p_changes->>'areaId')::bigint else area_id end,
    site_type = case when p_changes ? 'siteType' then p_changes->>'siteType' else site_type end,
    site_code = case when p_changes ? 'siteCode' then code else site_code end,
    name = case when p_changes ? 'name' then btrim(p_changes->>'name') else name end,
    normalized_name = case when p_changes ? 'name' then public.work_normalize_name(p_changes->>'name')
      else normalized_name end,
    address = case when p_changes ? 'address' then nullif(btrim(p_changes->>'address'), '') else address end,
    latitude = case when p_changes ? 'latitude' then (p_changes->>'latitude')::numeric else latitude end,
    longitude = case when p_changes ? 'longitude' then (p_changes->>'longitude')::numeric else longitude end,
    location_precision = case when p_changes ? 'locationPrecision' then p_changes->>'locationPrecision'
      else location_precision end,
    work_window = case when p_changes ? 'workWindow' then nullif(btrim(p_changes->>'workWindow'), '') else work_window end,
    notes = case when p_changes ? 'notes' then nullif(btrim(p_changes->>'notes'), '') else notes end,
    version = version + 1
  where id = p_site_id;

  if p_changes ? 'contacts' then
    delete from public.work_site_contacts where site_id = p_site_id;
    insert into public.work_site_contacts (site_id, role_label, name, phone_e164, phone_display, sort_order)
    select p_site_id, btrim(c->>'roleLabel'), nullif(btrim(c->>'name'), ''), nullif(c->>'phoneE164', ''),
      nullif(btrim(c->>'phoneDisplay'), ''), ord
    from jsonb_array_elements(contacts) with ordinality as t(c, ord);
  end if;

  new_values := public.work_site_json(p_site_id)
    || jsonb_build_object('contacts', public.work_site_contacts_json(p_site_id));
  select jsonb_object_agg(k, old_values->k), jsonb_object_agg(k, new_values->k) into before_values, after_values
  from jsonb_object_keys(p_changes) k
  where (old_values->k) is distinct from (new_values->k);
  if after_values is not null then
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after)
    values (site.project_id, p_site_id, p_actor_user_id, 'site_edited', before_values, after_values);
  end if;

  result := jsonb_build_object('site', public.work_site_json(p_site_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'update_work_site', hash, result);
  return result;
exception
  -- The only unique value an edit can collide on is the site code.
  when unique_violation then
    raise exception 'WORK_SITE_CODE_TAKEN';
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- Locks an open site of an active project for a command, and returns it.
create function public.work_lock_site(p_site_id bigint)
returns public.work_sites
language plpgsql
security definer
set search_path = ''
as $$
declare
  site public.work_sites;
  project_status text;
begin
  select p.status into project_status from public.work_projects p
  where p.id = (select s.project_id from public.work_sites s where s.id = p_site_id) for share;
  select * into site from public.work_sites where id = p_site_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  return site;
end;
$$;

-- p_expected_version is the site version the client saw: a quantity is never saved over a change
-- (an edit, another quantity, a cancel) that the client has not seen.
create function public.set_work_site_line(
  p_actor_user_id bigint, p_site_id bigint, p_expected_version integer, p_equipment_type_code text,
  p_planned_qty integer, p_reason text, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  site public.work_sites;
  type_id bigint;
  old_qty integer;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('set_work_site_line|' || jsonb_build_object('siteId', p_site_id, 'expectedVersion', p_expected_version,
    'equipmentTypeCode', p_equipment_type_code, 'plannedQty', p_planned_qty, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'set_work_site_line', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or length(btrim(coalesce(p_reason, ''))) not between 1 and 500
    or coalesce(p_planned_qty, -1) not between 0 and 999999 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site(p_site_id);
  if site.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  select e.id into type_id from public.work_equipment_types e
  where e.project_id = site.project_id and e.code = p_equipment_type_code;
  if not found then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  select planned_qty into old_qty from public.work_site_lines
  where site_id = p_site_id and equipment_type_id = type_id for update;
  if found then
    -- work_site_lines_guard refuses a quantity below what is installed.
    update public.work_site_lines set planned_qty = p_planned_qty
    where site_id = p_site_id and equipment_type_id = type_id;
  else
    insert into public.work_site_lines (site_id, equipment_type_id, planned_qty)
    values (p_site_id, type_id, p_planned_qty);
  end if;
  update public.work_sites set version = version + 1 where id = p_site_id;

  insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
  values (site.project_id, p_site_id, p_actor_user_id, 'qty_changed',
    case when old_qty is not null then jsonb_build_object('equipmentTypeCode', p_equipment_type_code, 'plannedQty', old_qty) end,
    jsonb_build_object('equipmentTypeCode', p_equipment_type_code, 'plannedQty', p_planned_qty), btrim(p_reason));

  result := jsonb_build_object('line', (select l from jsonb_array_elements(public.work_site_lines_json(p_site_id)) l
    where l->>'code' = p_equipment_type_code),
    'siteVersion', (select s.version from public.work_sites s where s.id = p_site_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'set_work_site_line', hash, result);
  return result;
end;
$$;

-- The site rule of a cancel, for one open site the caller has locked: with no installs it is cancelled,
-- otherwise the remaining quantity is cancelled and it is closed. Plan 3 adds plan items and notices here.
create function public.work_cancel_site(p_site_id bigint, p_actor_user_id bigint, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  project bigint;
  outcome text := 'cancelled';
begin
  -- Locking the lines waits for any install that is still committing.
  perform 1 from public.work_site_lines where site_id = p_site_id for update;
  if exists (select 1 from public.work_install_records r where r.site_id = p_site_id and r.voided_at is null) then
    outcome := 'closed';
    update public.work_site_lines l
    set cancelled_qty = l.planned_qty - public.work_line_installed_qty(l.site_id, l.equipment_type_id)
    where l.site_id = p_site_id;
  end if;
  update public.work_sites
  set lifecycle = outcome, lifecycle_at = now(), lifecycle_by = p_actor_user_id, lifecycle_reason = p_reason,
    version = version + 1
  where id = p_site_id
  returning project_id into project;
  insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
  values (project, p_site_id, p_actor_user_id, 'site_' || outcome, jsonb_build_object('lifecycle', 'open'),
    jsonb_build_object('lifecycle', outcome, 'lines', public.work_site_lines_json(p_site_id)), p_reason);
  return outcome;
end;
$$;

create function public.cancel_work_site(p_actor_user_id bigint, p_site_id bigint, p_reason text, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  site public.work_sites;
  outcome text;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('cancel_work_site|' || jsonb_build_object('siteId', p_site_id, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'cancel_work_site', hash);
  if result is not null then
    return result;
  end if;

  if length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site(p_site_id);
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  outcome := public.work_cancel_site(p_site_id, p_actor_user_id, btrim(p_reason));

  result := jsonb_build_object('site', public.work_site_json(p_site_id), 'outcome', outcome);
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'cancel_work_site', hash, result);
  return result;
end;
$$;

create function public.restore_work_site(p_actor_user_id bigint, p_site_id bigint, p_reason text, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  site public.work_sites;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('restore_work_site|' || jsonb_build_object('siteId', p_site_id, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'restore_work_site', hash);
  if result is not null then
    return result;
  end if;

  if length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site(p_site_id);
  if site.lifecycle = 'closed' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  if site.lifecycle <> 'cancelled' then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  update public.work_sites
  set lifecycle = 'open', lifecycle_at = now(), lifecycle_by = p_actor_user_id, lifecycle_reason = btrim(p_reason),
    version = version + 1
  where id = p_site_id;
  insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
  values (site.project_id, p_site_id, p_actor_user_id, 'site_restored', jsonb_build_object('lifecycle', 'cancelled'),
    jsonb_build_object('lifecycle', 'open'), btrim(p_reason));

  result := jsonb_build_object('site', public.work_site_json(p_site_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'restore_work_site', hash, result);
  return result;
end;
$$;

create function public.cancel_work_project(p_actor_user_id bigint, p_project_id bigint, p_reason text, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  project_status text;
  site_id bigint;
  cancelled_sites integer := 0;
  closed_sites integer := 0;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('cancel_work_project|' || jsonb_build_object('projectId', p_project_id, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'cancel_work_project', hash);
  if result is not null then
    return result;
  end if;

  if length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select status into project_status from public.work_projects where id = p_project_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;

  for site_id in
    select s.id from public.work_sites s where s.project_id = p_project_id and s.lifecycle = 'open'
    order by s.id for no key update
  loop
    if public.work_cancel_site(site_id, p_actor_user_id, btrim(p_reason)) = 'closed' then
      closed_sites := closed_sites + 1;
    else
      cancelled_sites := cancelled_sites + 1;
    end if;
  end loop;

  update public.work_projects
  set status = 'cancelled', cancelled_at = now(), cancelled_by = p_actor_user_id, cancel_reason = btrim(p_reason),
    version = version + 1
  where id = p_project_id;
  insert into public.work_site_events (project_id, actor_user_id, action, before, after, reason)
  values (p_project_id, p_actor_user_id, 'project_cancelled', jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'cancelled', 'cancelledSites', cancelled_sites, 'closedSites', closed_sites),
    btrim(p_reason));

  result := jsonb_build_object('project', public.work_project_json(p_project_id),
    'cancelledSites', cancelled_sites, 'closedSites', closed_sites);
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'cancel_work_project', hash, result);
  return result;
end;
$$;

create function public.complete_work_project(p_actor_user_id bigint, p_project_id bigint, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  project_status text;
  unfinished integer;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('complete_work_project|' || jsonb_build_object('projectId', p_project_id)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'complete_work_project', hash);
  if result is not null then
    return result;
  end if;

  select status into project_status from public.work_projects where id = p_project_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  -- Plan 6 tightens 'installed' to inspected.
  select count(*) into unfinished from public.work_sites s
  where s.project_id = p_project_id and public.work_site_status(s.id) not in ('cancelled', 'closed', 'installed');
  if unfinished > 0 then
    raise exception 'WORK_PROJECT_NOT_ACTIVE' using detail = 'مواقع غير مكتملة: ' || unfinished;
  end if;

  update public.work_projects set status = 'completed', version = version + 1 where id = p_project_id;
  insert into public.work_site_events (project_id, actor_user_id, action, before, after)
  values (p_project_id, p_actor_user_id, 'project_completed', jsonb_build_object('status', 'active'),
    jsonb_build_object('status', 'completed'));

  result := jsonb_build_object('project', public.work_project_json(p_project_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'complete_work_project', hash, result);
  return result;
end;
$$;

-- Reads. Planned units are what is still to be installed or already is: cancelled sites and
-- cancelled quantities do not count. Site counts include every site.
create function public.work_project_totals(p_project_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'sites', (select count(*) from public.work_sites s where s.project_id = p_project_id),
    'openSites', (select count(*) from public.work_sites s where s.project_id = p_project_id and s.lifecycle = 'open'),
    'plannedUnits', (select coalesce(sum(l.planned_qty - l.cancelled_qty), 0)
      from public.work_site_lines l join public.work_sites s on s.id = l.site_id
      where s.project_id = p_project_id and s.lifecycle <> 'cancelled'),
    'installedUnits', (select coalesce(sum(r.qty), 0) from public.work_install_records r
      where r.project_id = p_project_id and r.voided_at is null)
  );
$$;

create function public.read_work_projects(p_actor_user_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  return jsonb_build_object('projects', coalesce((
    select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'status', p.status, 'startDate', p.start_date,
      'targetDate', p.target_date, 'siteCount', t.totals->'sites', 'plannedUnits', t.totals->'plannedUnits',
      'installedUnits', t.totals->'installedUnits') order by p.id desc)
    from public.work_projects p
    cross join lateral (select public.work_project_totals(p.id) as totals) t
  ), '[]'::jsonb));
end;
$$;

create function public.read_work_project(p_actor_user_id bigint, p_project_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  project jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  project := public.work_project_json(p_project_id);
  if project is null then
    raise exception 'WORK_NOT_FOUND';
  end if;
  return jsonb_build_object('project', project - 'areas' - 'equipmentTypes', 'areas', project->'areas',
    'equipmentTypes', project->'equipmentTypes', 'totals', public.work_project_totals(p_project_id));
end;
$$;

create function public.read_work_sites(p_actor_user_id bigint, p_project_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  if not exists (select 1 from public.work_projects p where p.id = p_project_id) then
    raise exception 'WORK_NOT_FOUND';
  end if;
  return jsonb_build_object('sites', coalesce((
    select jsonb_agg(jsonb_build_object('id', s.id, 'siteCode', s.site_code, 'name', s.name, 'siteType', s.site_type,
      'areaId', s.area_id, 'lifecycle', s.lifecycle, 'status', public.work_site_status(s.id),
      'lines', public.work_site_lines_json(s.id), 'latitude', s.latitude, 'longitude', s.longitude,
      'version', s.version) order by s.id)
    from public.work_sites s where s.project_id = p_project_id
  ), '[]'::jsonb));
end;
$$;

create function public.read_work_site(p_actor_user_id bigint, p_site_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  site jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  site := public.work_site_json(p_site_id);
  if site is null then
    raise exception 'WORK_NOT_FOUND';
  end if;
  return jsonb_build_object(
    'site', site || jsonb_build_object('status', public.work_site_status(p_site_id)),
    'contacts', public.work_site_contacts_json(p_site_id),
    'lines', public.work_site_lines_json(p_site_id),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'action', e.action, 'before', e.before, 'after', e.after,
        'reason', e.reason, 'actorUserId', e.actor_user_id, 'actorName', u.name, 'createdAt', e.created_at)
        order by e.created_at desc, e.id desc)
      from (select * from public.work_site_events where site_id = p_site_id
        order by created_at desc, id desc limit 200) e
      join public.users u on u.id = e.actor_user_id
    ), '[]'::jsonb)
  );
end;
$$;

-- Only the commands and reads are callable by the Worker; the helpers run inside them.
do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'work_receipt', 'work_normalize_name', 'work_area_names', 'work_project_json', 'work_site_json',
      'work_site_status', 'work_site_lines_json', 'work_site_contacts_json', 'work_lock_site', 'work_cancel_site',
      'work_project_totals', 'create_work_project', 'add_work_areas', 'add_work_sites', 'update_work_site',
      'set_work_site_line', 'cancel_work_site', 'restore_work_site', 'cancel_work_project', 'complete_work_project',
      'read_work_projects', 'read_work_project', 'read_work_sites', 'read_work_site'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_work_project', 'add_work_areas', 'add_work_sites', 'update_work_site', 'set_work_site_line',
      'cancel_work_site', 'restore_work_site', 'cancel_work_project', 'complete_work_project',
      'read_work_projects', 'read_work_project', 'read_work_sites', 'read_work_site')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
