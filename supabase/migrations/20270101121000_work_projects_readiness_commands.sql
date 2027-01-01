-- Work projects, plan 2 (design 2026-12-31 §8, §12.2): readiness per site, its override, and the
-- project's readiness settings and default capacities.
--
-- Eight conditions, always in this order: access_confirmed, install_date_agreed, ac_delivered,
-- qty_available, location_understood, removal_permitted, materials_available, no_blocking_issue.
-- Six are set by people and stored in work_site_readiness; ac_delivered (from deliveries) and
-- no_blocking_issue (always ok until blockers arrive) are derived on read and never stored.
-- A site is ready when every mandatory condition is ok or n_a, or an override exists; it is blocked
-- when a mandatory condition is missing and there is no override. not_checked never blocks.
--
-- Same receipts, locks and error codes as 20261231121000_work_projects_site_commands.sql. Readiness
-- writes are per condition, last writer wins: they do not bump or check the site version.
-- Technician managers with an active team in the project may set readiness; nothing else here.

-- The technician id when the user is an active technician manager with an active team in the project.
create function public.work_actor_team_manager(p_user_id bigint, p_project_id bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select t.id from public.technicians t
  join public.users u on u.id = t.user_id
  join public.work_project_teams w on w.manager_technician_id = t.id
  where t.user_id = p_user_id and u.status = 'active'
    and t.team_role = 'manager' and t.manager_technician_id is null and t.status <> 'inactive'
    and w.project_id = p_project_id and w.active;
$$;

-- Units received on the site for one type: deliveries that arrived in full or in part.
create function public.work_line_delivered_qty(p_site_id bigint, p_equipment_type_id bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(d.received_qty), 0)::integer from public.work_deliveries d
  where d.site_id = p_site_id and d.equipment_type_id = p_equipment_type_id and d.status in ('delivered', 'partial');
$$;

-- plpgsql, not sql: a security definer sql function is never inlined and would be planned again
-- on every call; plpgsql keeps its plans for the session. A few indexed lookups, then the eight
-- conditions are assembled here (this runs once per site in the sites list).
create function public.work_site_readiness_json(p_site_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  keys constant text[] := array['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available',
    'location_understood', 'removal_permitted', 'materials_available', 'no_blocking_issue'];
  site public.work_sites;
  mandatory_keys text[];
  stored jsonb;
  delivered_state text;
  key text;
  row_json jsonb;
  state text;
  is_mandatory boolean;
  conditions jsonb := '[]'::jsonb;
  missing jsonb := '[]'::jsonb;
  unchecked jsonb := '[]'::jsonb;
  override jsonb;
begin
  select * into site from public.work_sites s where s.id = p_site_id;
  if not found then
    return null;
  end if;
  select p.readiness_mandatory into mandatory_keys from public.work_projects p where p.id = site.project_id;
  select jsonb_object_agg(r.condition_key, jsonb_build_object('state', r.state, 'note', r.note, 'setAt', r.set_at,
    'setByName', u.name))
  into stored
  from public.work_site_readiness r left join public.users u on u.id = r.set_by
  where r.site_id = p_site_id;

  if not exists (select 1 from public.work_deliveries d where d.site_id = p_site_id and d.status <> 'cancelled') then
    delivered_state := 'not_checked';
  elsif exists (select 1 from public.work_site_lines l where l.site_id = p_site_id
      and public.work_line_delivered_qty(l.site_id, l.equipment_type_id) < l.planned_qty - l.cancelled_qty) then
    delivered_state := 'missing';
  else
    delivered_state := 'ok';
  end if;

  foreach key in array keys loop
    row_json := stored->key;
    state := case key when 'ac_delivered' then delivered_state when 'no_blocking_issue' then 'ok'
      else coalesce(row_json->>'state', 'not_checked') end;
    is_mandatory := key = any (mandatory_keys);
    conditions := conditions || jsonb_build_object('key', key, 'state', state,
      'source', case when key in ('ac_delivered', 'no_blocking_issue') then 'derived' else 'manual' end,
      'mandatory', is_mandatory, 'note', row_json->'note', 'setAt', row_json->'setAt',
      'setByName', row_json->'setByName');
    if is_mandatory and state = 'missing' then
      missing := missing || to_jsonb(key);
    elsif is_mandatory and state = 'not_checked' then
      unchecked := unchecked || to_jsonb(key);
    end if;
  end loop;

  if site.readiness_override_reason is not null then
    override := jsonb_build_object('reason', site.readiness_override_reason,
      'byName', (select u.name from public.users u where u.id = site.readiness_override_by),
      'at', site.readiness_override_at);
  end if;
  return jsonb_build_object('conditions', conditions,
    'ready', override is not null or (missing = '[]'::jsonb and unchecked = '[]'::jsonb),
    'blocked', override is null and missing <> '[]'::jsonb,
    'missing', missing, 'unchecked', unchecked, 'override', override);
end;
$$;

-- Lifecycle, then installed, in progress, ready, new. p_ready is the site's readiness 'ready', so a
-- caller that already has the readiness does not compute it twice.
create function public.work_site_status_with(p_site_id bigint, p_ready boolean)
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
    when p_ready then 'ready'
    else 'new'
  end
  from public.work_sites s where s.id = p_site_id;
$$;

create or replace function public.work_site_status(p_site_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return public.work_site_status_with(p_site_id, (public.work_site_readiness_json(p_site_id)->>'ready')::boolean);
end;
$$;

create or replace function public.work_site_lines_json(p_site_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('code', e.code, 'plannedQty', l.planned_qty,
    'cancelledQty', l.cancelled_qty, 'installedQty', public.work_line_installed_qty(l.site_id, l.equipment_type_id),
    'deliveredQty', public.work_line_delivered_qty(l.site_id, l.equipment_type_id))
    order by e.id), '[]'::jsonb)
  from public.work_site_lines l join public.work_equipment_types e on e.id = l.equipment_type_id
  where l.site_id = p_site_id;
$$;

-- p_conditions is {key: state} with 1-6 manual keys; p_note goes on every changed condition.
-- All-or-nothing: every site must be an open site of the project.
create function public.set_work_site_readiness(
  p_actor_user_id bigint, p_project_id bigint, p_site_ids bigint[], p_conditions jsonb, p_note text, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  project_status text;
  clean_note text := nullif(btrim(p_note), '');
  current_site bigint;
  before_values jsonb;
  after_values jsonb;
  -- An array, not a jsonb: appending to a jsonb copies it each time, quadratic over 500 sites.
  sites jsonb[] := '{}';
  readiness jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id)
    and public.work_actor_team_manager(p_actor_user_id, p_project_id) is null then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('set_work_site_readiness|' || jsonb_build_object('projectId', p_project_id, 'siteIds', p_site_ids,
    'conditions', p_conditions, 'note', p_note)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'set_work_site_readiness', hash);
  if result is not null then
    return result;
  end if;

  if coalesce(cardinality(p_site_ids), 0) not between 1 and 500
    or exists (select 1 from unnest(p_site_ids) i where i is null)
    or (select count(distinct i) from unnest(p_site_ids) i) <> cardinality(p_site_ids)
    or coalesce(jsonb_typeof(p_conditions), '') <> 'object'
    or length(clean_note) > 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if (select count(*) from jsonb_object_keys(p_conditions)) not between 1 and 6
    or exists (select 1 from jsonb_each(p_conditions) c
      where c.key not in ('access_confirmed', 'install_date_agreed', 'qty_available', 'location_understood',
          'removal_permitted', 'materials_available')
        or jsonb_typeof(c.value) <> 'string'
        or c.value #>> '{}' not in ('not_checked', 'ok', 'missing', 'n_a')) then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  select status into project_status from public.work_projects where id = p_project_id for share;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  perform 1 from public.work_sites s where s.id = any(p_site_ids) and s.project_id = p_project_id
  order by s.id for no key update;
  if (select count(*) from public.work_sites s where s.id = any(p_site_ids) and s.project_id = p_project_id)
    <> cardinality(p_site_ids) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if exists (select 1 from public.work_sites s where s.id = any(p_site_ids) and s.lifecycle <> 'open') then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;

  for current_site in select s.id from public.work_sites s where s.id = any(p_site_ids) order by s.id loop
    select jsonb_object_agg(c.key, coalesce(r.state, 'not_checked')), jsonb_object_agg(c.key, c.value)
    into before_values, after_values
    from jsonb_each_text(p_conditions) c
    left join public.work_site_readiness r on r.site_id = current_site and r.condition_key = c.key
    where coalesce(r.state, 'not_checked') <> c.value;
    if after_values is not null then
      insert into public.work_site_readiness as r (site_id, condition_key, state, set_by, set_at, note)
      select current_site, c.key, c.value, p_actor_user_id, now(), clean_note
      from jsonb_each_text(after_values) c
      on conflict (site_id, condition_key) do update
        set state = excluded.state, set_by = excluded.set_by, set_at = excluded.set_at, note = excluded.note;
      insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
      values (p_project_id, current_site, p_actor_user_id, 'readiness_set', before_values,
        after_values, clean_note);
    end if;
    readiness := public.work_site_readiness_json(current_site);
    sites := array_append(sites, jsonb_build_object('id', current_site, 'readiness', readiness,
      'status', public.work_site_status_with(current_site, (readiness->>'ready')::boolean)));
  end loop;

  result := jsonb_build_object('sites', to_jsonb(sites));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'set_work_site_readiness', hash, result);
  return result;
end;
$$;

-- A reason sets the override (or replaces it), null clears it.
create function public.set_work_site_readiness_override(
  p_actor_user_id bigint, p_site_id bigint, p_reason text, p_request_id text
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
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('set_work_site_readiness_override|' || jsonb_build_object('siteId', p_site_id, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'set_work_site_readiness_override', hash);
  if result is not null then
    return result;
  end if;

  if p_reason is not null and length(btrim(p_reason)) not between 1 and 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site(p_site_id);
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;

  if p_reason is null then
    if site.readiness_override_reason is null then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    update public.work_sites
    set readiness_override_reason = null, readiness_override_by = null, readiness_override_at = null
    where id = p_site_id;
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, before)
    values (site.project_id, p_site_id, p_actor_user_id, 'readiness_override_cleared',
      jsonb_build_object('reason', site.readiness_override_reason));
  else
    update public.work_sites
    set readiness_override_reason = btrim(p_reason), readiness_override_by = p_actor_user_id, readiness_override_at = now()
    where id = p_site_id;
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
    values (site.project_id, p_site_id, p_actor_user_id, 'readiness_override_set',
      case when site.readiness_override_reason is not null
        then jsonb_build_object('reason', site.readiness_override_reason) end,
      jsonb_build_object('reason', btrim(p_reason)), btrim(p_reason));
  end if;

  result := jsonb_build_object(
    'site', public.work_site_json(p_site_id) || jsonb_build_object('status', public.work_site_status(p_site_id)),
    'readiness', public.work_site_readiness_json(p_site_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'set_work_site_readiness_override', hash, result);
  return result;
end;
$$;

-- null leaves a setting unchanged. p_capacities is {code: 1-100} for this project's equipment types.
-- The mandatory set is stored in condition order. Only changed values go into the history.
create function public.update_work_project_settings(
  p_actor_user_id bigint, p_project_id bigint, p_expected_version integer, p_mandatory text[], p_capacities jsonb,
  p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  all_keys constant text[] := array['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available',
    'location_understood', 'removal_permitted', 'materials_available', 'no_blocking_issue'];
  hash text;
  result jsonb;
  project public.work_projects;
  mandatory text[];
  old_capacities jsonb;
  new_capacities jsonb;
  before_values jsonb := '{}'::jsonb;
  after_values jsonb := '{}'::jsonb;
  project_json jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('update_work_project_settings|' || jsonb_build_object('projectId', p_project_id,
    'expectedVersion', p_expected_version, 'mandatory', p_mandatory, 'capacities', p_capacities)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'update_work_project_settings', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or (p_mandatory is null and p_capacities is null) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select * into project from public.work_projects where id = p_project_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project.status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if project.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;

  if p_mandatory is not null then
    if exists (select 1 from unnest(p_mandatory) k where k is null or k <> all (all_keys))
      or (select count(distinct k) from unnest(p_mandatory) k) <> cardinality(p_mandatory) then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    select coalesce(array_agg(k order by ord), '{}') into mandatory
    from unnest(all_keys) with ordinality as t(k, ord) where k = any (p_mandatory);
    if not (mandatory @> project.readiness_mandatory and mandatory <@ project.readiness_mandatory) then
      update public.work_projects set readiness_mandatory = mandatory where id = p_project_id;
      before_values := before_values || jsonb_build_object('readinessMandatory', project.readiness_mandatory);
      after_values := after_values || jsonb_build_object('readinessMandatory', mandatory);
    end if;
  end if;

  if p_capacities is not null then
    if jsonb_typeof(p_capacities) <> 'object' or p_capacities = '{}'::jsonb then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    if exists (select 1 from jsonb_each(p_capacities) c
      where jsonb_typeof(c.value) <> 'number'
        or case when c.value::text ~ '^\d{1,3}$' then (c.value::text)::integer else 0 end not between 1 and 100
        or not exists (select 1 from public.work_equipment_types e where e.project_id = p_project_id and e.code = c.key)) then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    select jsonb_object_agg(e.code, e.default_daily_capacity), jsonb_object_agg(e.code, (c.value::text)::integer)
    into old_capacities, new_capacities
    from public.work_equipment_types e join jsonb_each(p_capacities) c on c.key = e.code
    where e.project_id = p_project_id and e.default_daily_capacity <> (c.value::text)::integer;
    if new_capacities is not null then
      update public.work_equipment_types e set default_daily_capacity = (c.value::text)::integer
      from jsonb_each(p_capacities) c
      where e.project_id = p_project_id and e.code = c.key;
      before_values := before_values || jsonb_build_object('capacities', old_capacities);
      after_values := after_values || jsonb_build_object('capacities', new_capacities);
    end if;
  end if;

  update public.work_projects set version = version + 1 where id = p_project_id;
  if after_values <> '{}'::jsonb then
    insert into public.work_site_events (project_id, actor_user_id, action, before, after)
    values (p_project_id, p_actor_user_id, 'settings_changed', before_values, after_values);
  end if;

  project_json := public.work_project_json(p_project_id);
  result := jsonb_build_object(
    'project', project_json - 'areas' - 'equipmentTypes'
      || jsonb_build_object('readinessMandatory', (select p.readiness_mandatory from public.work_projects p
        where p.id = p_project_id)),
    'equipmentTypes', project_json->'equipmentTypes');
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'update_work_project_settings', hash, result);
  return result;
end;
$$;

-- Reads: Plan 1's output, plus the readiness fields.
create or replace function public.read_work_project(p_actor_user_id bigint, p_project_id bigint)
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
  return jsonb_build_object(
    'project', project - 'areas' - 'equipmentTypes' || jsonb_build_object('readinessMandatory',
      (select p.readiness_mandatory from public.work_projects p where p.id = p_project_id)),
    'areas', project->'areas', 'equipmentTypes', project->'equipmentTypes',
    'totals', public.work_project_totals(p_project_id));
end;
$$;

create or replace function public.read_work_sites(p_actor_user_id bigint, p_project_id bigint)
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
      'areaId', s.area_id, 'lifecycle', s.lifecycle,
      'status', public.work_site_status_with(s.id, (r.readiness->>'ready')::boolean),
      'lines', public.work_site_lines_json(s.id), 'latitude', s.latitude, 'longitude', s.longitude,
      'version', s.version,
      -- The list shows an override as «تجاوز: <reason>».
      'readiness', jsonb_build_object('ready', r.readiness->'ready', 'blocked', r.readiness->'blocked',
        'missing', r.readiness->'missing', 'unchecked', r.readiness->'unchecked',
        'override', s.readiness_override_reason)) order by s.id)
    from public.work_sites s
    -- offset 0 keeps the subquery whole: flattened, the function would run once per reference.
    cross join lateral (select public.work_site_readiness_json(s.id) as readiness offset 0) r
    where s.project_id = p_project_id
  ), '[]'::jsonb));
end;
$$;

create or replace function public.read_work_site(p_actor_user_id bigint, p_site_id bigint)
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
    'readiness', public.work_site_readiness_json(p_site_id),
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
-- create or replace keeps earlier grants, so every name of this file is revoked and granted again.
do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'work_actor_team_manager', 'work_line_delivered_qty', 'work_site_readiness_json', 'work_site_status_with',
      'work_site_status',
      'work_site_lines_json', 'set_work_site_readiness', 'set_work_site_readiness_override',
      'update_work_project_settings', 'read_work_project', 'read_work_sites', 'read_work_site'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'set_work_site_readiness', 'set_work_site_readiness_override', 'update_work_project_settings',
      'read_work_project', 'read_work_sites', 'read_work_site')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
