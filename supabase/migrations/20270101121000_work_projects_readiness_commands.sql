-- Work projects, plan 2 (design 2026-12-31 §6, §8, §12.2, §12.3): readiness per site, its override,
-- the project's readiness settings and default capacities, technician-manager teams with their
-- capacity overrides, and AC deliveries.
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
-- New codes: WORK_TEAM_EXISTS (a team of that manager is already in the project) and
-- WORK_DELIVERY_STATUS_INVALID (a delivery status move that is not allowed).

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
    -- A summary only: up to 500 sites, and callers read the conditions from the site.
    sites := array_append(sites, jsonb_build_object('id', current_site,
      'status', public.work_site_status_with(current_site, (readiness->>'ready')::boolean),
      'ready', readiness->'ready', 'blocked', readiness->'blocked'));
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

-- Teams (design §6, §12.3). A team is one technician manager in one project; its members are read
-- live from public.technicians. A capacity row is an override; without one the equipment type's
-- default_daily_capacity applies. Teams carry their own version; team history is project-level.

-- A deactivated team always says why, who and when; reactivating clears all three.
alter table public.work_project_teams
  add constraint work_project_teams_deactivated_check check (
    active or num_nonnulls(deactivated_at, deactivated_by, deactivate_reason) = 3
  );

create function public.work_team_json(p_team_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', t.id, 'projectId', t.project_id, 'managerTechnicianId', t.manager_technician_id, 'managerName', m.name,
    'managerPhone', m.phone, 'active', t.active, 'version', t.version, 'deactivateReason', t.deactivate_reason,
    'capacities', coalesce((
      select jsonb_agg(jsonb_build_object('code', e.code, 'labelAr', e.label_ar,
        'dailyCapacity', coalesce(c.daily_capacity, e.default_daily_capacity), 'isOverride', c.team_id is not null)
        order by e.id)
      from public.work_equipment_types e
      left join public.work_team_capacities c on c.team_id = t.id and c.equipment_type_id = e.id
      where e.project_id = t.project_id), '[]'::jsonb),
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name, x.id)
      from public.technicians x where x.manager_technician_id = t.manager_technician_id and x.status <> 'inactive'),
      '[]'::jsonb),
    -- Other active projects where this manager has an active team.
    'otherProjects', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name, p.id)
      from public.work_project_teams o join public.work_projects p on p.id = o.project_id
      where o.manager_technician_id = t.manager_technician_id and o.active and o.project_id <> t.project_id
        and p.status = 'active'), '[]'::jsonb)
  )
  from public.work_project_teams t join public.technicians m on m.id = t.manager_technician_id
  where t.id = p_team_id;
$$;

-- p_capacities is {code: 1-100 | null} for the project's equipment types; null removes the override.
-- Returns only the changed codes, old and new (null = no override).
create function public.work_set_team_capacities(
  p_team_id bigint, p_project_id bigint, p_capacities jsonb, out before_values jsonb, out after_values jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p_capacities), '') <> 'object'
    or exists (select 1 from jsonb_each(p_capacities) c
      where not exists (select 1 from public.work_equipment_types e where e.project_id = p_project_id and e.code = c.key)
        or (jsonb_typeof(c.value) <> 'null' and (jsonb_typeof(c.value) <> 'number'
          or case when c.value::text ~ '^\d{1,3}$' then (c.value::text)::integer else 0 end not between 1 and 100))) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select jsonb_object_agg(e.code, o.daily_capacity), jsonb_object_agg(e.code, c.value)
  into before_values, after_values
  from jsonb_each(p_capacities) c
  join public.work_equipment_types e on e.project_id = p_project_id and e.code = c.key
  left join public.work_team_capacities o on o.team_id = p_team_id and o.equipment_type_id = e.id
  where to_jsonb(o.daily_capacity) is distinct from nullif(c.value, 'null'::jsonb);
  -- The Worker has no delete grant: removing an override happens here, as the function owner.
  delete from public.work_team_capacities o
  using jsonb_each(p_capacities) c, public.work_equipment_types e
  where jsonb_typeof(c.value) = 'null' and e.project_id = p_project_id and e.code = c.key
    and o.team_id = p_team_id and o.equipment_type_id = e.id;
  insert into public.work_team_capacities as o (team_id, equipment_type_id, daily_capacity)
  select p_team_id, e.id, (c.value::text)::integer
  from jsonb_each(p_capacities) c join public.work_equipment_types e on e.project_id = p_project_id and e.code = c.key
  where jsonb_typeof(c.value) = 'number'
  on conflict (team_id, equipment_type_id) do update set daily_capacity = excluded.daily_capacity
  where o.daily_capacity <> excluded.daily_capacity;
end;
$$;

-- The team of a valid technician manager: team_role manager, not under another manager, not
-- inactive, with an active users row. An existing pair, active or not, is WORK_TEAM_EXISTS.
create function public.add_work_team(
  p_actor_user_id bigint, p_project_id bigint, p_manager_technician_id bigint, p_capacities jsonb, p_request_id text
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
  team bigint;
  capacity_before jsonb;
  capacity_after jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('add_work_team|' || jsonb_build_object('projectId', p_project_id,
    'managerTechnicianId', p_manager_technician_id, 'capacities', p_capacities)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'add_work_team', hash);
  if result is not null then
    return result;
  end if;

  if p_manager_technician_id is null
    or (p_capacities is not null and jsonb_typeof(p_capacities) <> 'object') then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select status into project_status from public.work_projects where id = p_project_id for share;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if not exists (
    select 1 from public.technicians t join public.users u on u.id = t.user_id
    where t.id = p_manager_technician_id and t.team_role = 'manager' and t.manager_technician_id is null
      and t.status <> 'inactive' and u.status = 'active'
  ) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if exists (select 1 from public.work_project_teams w
    where w.project_id = p_project_id and w.manager_technician_id = p_manager_technician_id) then
    raise exception 'WORK_TEAM_EXISTS';
  end if;
  begin
    insert into public.work_project_teams (project_id, manager_technician_id, created_by)
    values (p_project_id, p_manager_technician_id, p_actor_user_id)
    returning id into team;
  exception when unique_violation then
    -- A concurrent add of the same pair committed first.
    raise exception 'WORK_TEAM_EXISTS';
  end;
  if p_capacities is not null then
    select s.before_values, s.after_values into capacity_before, capacity_after
    from public.work_set_team_capacities(team, p_project_id, p_capacities) s;
  end if;

  insert into public.work_site_events (project_id, actor_user_id, action, after)
  values (p_project_id, p_actor_user_id, 'team_added', jsonb_build_object('teamId', team,
    'managerTechnicianId', p_manager_technician_id, 'capacities', coalesce(capacity_after, '{}'::jsonb)));

  result := jsonb_build_object('team', public.work_team_json(team));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'add_work_team', hash, result);
  return result;
end;
$$;

create function public.update_work_team(
  p_actor_user_id bigint, p_team_id bigint, p_expected_version integer, p_capacities jsonb, p_request_id text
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
  team public.work_project_teams;
  capacity_before jsonb;
  capacity_after jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('update_work_team|' || jsonb_build_object('teamId', p_team_id, 'expectedVersion', p_expected_version,
    'capacities', p_capacities)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'update_work_team', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or coalesce(jsonb_typeof(p_capacities), '') <> 'object'
    or p_capacities = '{}'::jsonb then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select p.status into project_status from public.work_projects p
  where p.id = (select w.project_id from public.work_project_teams w where w.id = p_team_id) for share;
  select * into team from public.work_project_teams where id = p_team_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if team.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;

  select s.before_values, s.after_values into capacity_before, capacity_after
  from public.work_set_team_capacities(p_team_id, team.project_id, p_capacities) s;
  update public.work_project_teams set version = version + 1 where id = p_team_id;
  if capacity_after is not null then
    insert into public.work_site_events (project_id, actor_user_id, action, before, after)
    values (team.project_id, p_actor_user_id, 'team_updated',
      jsonb_build_object('teamId', p_team_id, 'capacities', capacity_before),
      jsonb_build_object('teamId', p_team_id, 'capacities', capacity_after));
  end if;

  result := jsonb_build_object('team', public.work_team_json(p_team_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'update_work_team', hash, result);
  return result;
end;
$$;

-- Deactivating needs a reason (1-500); reactivating does not, and clears the deactivation.
create function public.set_work_team_active(
  p_actor_user_id bigint, p_team_id bigint, p_expected_version integer, p_active boolean, p_reason text,
  p_request_id text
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
  team public.work_project_teams;
  clean_reason text := nullif(btrim(p_reason), '');
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('set_work_team_active|' || jsonb_build_object('teamId', p_team_id, 'expectedVersion', p_expected_version,
    'active', p_active, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'set_work_team_active', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or p_active is null or length(clean_reason) > 500
    or (not p_active and clean_reason is null) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select p.status into project_status from public.work_projects p
  where p.id = (select w.project_id from public.work_project_teams w where w.id = p_team_id) for share;
  select * into team from public.work_project_teams where id = p_team_id for no key update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project_status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  if team.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  if team.active = p_active then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  update public.work_project_teams set active = p_active,
    deactivated_at = case when p_active then null else now() end,
    deactivated_by = case when p_active then null else p_actor_user_id end,
    deactivate_reason = case when p_active then null else clean_reason end,
    version = version + 1
  where id = p_team_id;
  insert into public.work_site_events (project_id, actor_user_id, action, before, after, reason)
  values (team.project_id, p_actor_user_id, case when p_active then 'team_reactivated' else 'team_deactivated' end,
    jsonb_build_object('teamId', p_team_id, 'active', team.active),
    jsonb_build_object('teamId', p_team_id, 'active', p_active), clean_reason);

  result := jsonb_build_object('team', public.work_team_json(p_team_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'set_work_team_active', hash, result);
  return result;
end;
$$;

create function public.read_work_teams(p_actor_user_id bigint, p_project_id bigint)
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
  return jsonb_build_object('teams', coalesce((
    select jsonb_agg(public.work_team_json(w.id) order by m.name, w.id)
    from public.work_project_teams w join public.technicians m on m.id = w.manager_technician_id
    where w.project_id = p_project_id
  ), '[]'::jsonb));
end;
$$;

-- Every valid technician manager, with whether the project already has a team of theirs.
create function public.read_work_team_candidates(p_actor_user_id bigint, p_project_id bigint)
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
  return jsonb_build_object('managers', coalesce((
    select jsonb_agg(jsonb_build_object('technicianId', t.id, 'name', t.name, 'zone', t.zone,
      'memberCount', (select count(*) from public.technicians x
        where x.manager_technician_id = t.id and x.status <> 'inactive'),
      'inProject', exists (select 1 from public.work_project_teams w
        where w.project_id = p_project_id and w.manager_technician_id = t.id)) order by t.name, t.id)
    from public.technicians t join public.users u on u.id = t.user_id
    where t.team_role = 'manager' and t.manager_technician_id is null and t.status <> 'inactive'
      and u.status = 'active'
  ), '[]'::jsonb));
end;
$$;

-- Deliveries (design §12.3). Moves: from scheduled, in_transit or problem to any other status; from
-- delivered or partial only to cancelled; cancelled is final (WORK_DELIVERY_STATUS_INVALID). The
-- table checks hold the received quantity, date and reason of each status. A delivery over the
-- still-undelivered need is saved with warnings ["over_need"].

-- Newest planned date first (no date first), at most 2000. One filter per call: one delivery, a site,
-- or a project (with an optional status). plpgsql with a query per filter: a security definer sql
-- function is never inlined, and an "x is null or col = x" filter would be planned without its
-- values and scan every delivery. The ids are sorted and cut first; the JSON is built for those only.
create function public.work_deliveries_json(
  p_project_id bigint, p_site_id bigint, p_delivery_id bigint, p_status text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ids bigint[];
begin
  if p_delivery_id is not null then
    ids := array[p_delivery_id];
  elsif p_site_id is not null then
    select array_agg(x.id order by x.planned_date desc nulls first, x.id desc) into ids
    from (select d.id, d.planned_date from public.work_deliveries d where d.site_id = p_site_id
      order by d.planned_date desc nulls first, d.id desc limit 2000) x;
  elsif p_status is not null then
    select array_agg(x.id order by x.planned_date desc nulls first, x.id desc) into ids
    from (select d.id, d.planned_date from public.work_deliveries d
      where d.project_id = p_project_id and d.status = p_status
      order by d.planned_date desc nulls first, d.id desc limit 2000) x;
  else
    select array_agg(x.id order by x.planned_date desc nulls first, x.id desc) into ids
    from (select d.id, d.planned_date from public.work_deliveries d where d.project_id = p_project_id
      order by d.planned_date desc nulls first, d.id desc limit 2000) x;
  end if;
  if ids is null then
    return '[]'::jsonb;
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'siteId', d.site_id, 'siteCode', s.site_code,
      'siteName', s.name, 'code', e.code, 'labelAr', e.label_ar, 'qty', d.qty, 'receivedQty', d.received_qty,
      'plannedDate', d.planned_date, 'deliveredAt', d.delivered_at, 'status', d.status, 'vehicle', d.vehicle,
      'driver', d.driver, 'referenceNumber', d.reference_number, 'receivingPerson', d.receiving_person,
      'note', d.note, 'statusReason', d.status_reason, 'version', d.version,
      'updatedAt', coalesce(d.updated_at, d.created_at)) order by u.ord), '[]'::jsonb)
    from unnest(ids) with ordinality as u(id, ord)
    join public.work_deliveries d on d.id = u.id
    join public.work_sites s on s.id = d.site_id
    join public.work_equipment_types e on e.id = d.equipment_type_id
  );
end;
$$;

-- The JSON types of a delivery body; ranges, lengths and status rules are the table's checks.
create function public.work_delivery_check(p_values jsonb, p_keys text[])
returns void
language plpgsql
immutable
security definer
set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p_values), '') <> 'object' or p_values = '{}'::jsonb
    or exists (select 1 from jsonb_each(p_values) c where c.key <> all (p_keys)
      or (c.key in ('qty', 'receivedQty') and jsonb_typeof(c.value) <> 'null'
        and (jsonb_typeof(c.value) <> 'number' or c.value::text !~ '^\d{1,5}$'))
      or (c.key = 'qty' and jsonb_typeof(c.value) = 'null')
      or (c.key in ('equipmentTypeCode', 'status') and jsonb_typeof(c.value) <> 'string')
      or (c.key = 'status' and c.value #>> '{}' not in
        ('scheduled', 'in_transit', 'delivered', 'partial', 'problem', 'cancelled'))
      or (c.key in ('plannedDate', 'deliveredAt', 'vehicle', 'driver', 'referenceNumber', 'receivingPerson', 'note',
        'reason') and jsonb_typeof(c.value) not in ('string', 'null'))) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
end;
$$;

-- ["over_need"] when the delivery's qty is more than the line's need (planned - cancelled) less
-- what the other deliveries of the site and type have already brought. A cancelled one warns nothing.
create function public.work_delivery_warnings(p_delivery_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when d.status <> 'cancelled' and d.qty > coalesce((
      select l.planned_qty - l.cancelled_qty from public.work_site_lines l
      where l.site_id = d.site_id and l.equipment_type_id = d.equipment_type_id), 0)
    - (select coalesce(sum(o.received_qty), 0) from public.work_deliveries o
      where o.site_id = d.site_id and o.equipment_type_id = d.equipment_type_id and o.id <> d.id
        and o.status in ('delivered', 'partial'))
    then '["over_need"]'::jsonb else '[]'::jsonb end
  from public.work_deliveries d where d.id = p_delivery_id;
$$;

-- p_delivery: equipmentTypeCode and qty, the rest optional; status defaults to scheduled and cannot
-- start as cancelled. reason is kept only for problem and cancelled.
create function public.add_work_delivery(p_actor_user_id bigint, p_site_id bigint, p_delivery jsonb, p_request_id text)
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
  new_status text := coalesce(p_delivery->>'status', 'scheduled');
  delivery bigint;
  delivery_json jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('add_work_delivery|' || jsonb_build_object('siteId', p_site_id, 'delivery', p_delivery)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'add_work_delivery', hash);
  if result is not null then
    return result;
  end if;

  perform public.work_delivery_check(p_delivery, array['equipmentTypeCode', 'qty', 'plannedDate', 'status',
    'receivedQty', 'deliveredAt', 'vehicle', 'driver', 'referenceNumber', 'receivingPerson', 'note', 'reason']);
  if not (p_delivery ? 'equipmentTypeCode' and p_delivery ? 'qty') or new_status = 'cancelled' then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site(p_site_id);
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  select e.id into type_id from public.work_equipment_types e
  where e.project_id = site.project_id and e.code = p_delivery->>'equipmentTypeCode';
  if not found then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  insert into public.work_deliveries (project_id, site_id, equipment_type_id, qty, received_qty, planned_date,
    delivered_at, status, vehicle, driver, reference_number, receiving_person, note, status_reason, created_by)
  values (site.project_id, p_site_id, type_id, (p_delivery->>'qty')::integer, (p_delivery->>'receivedQty')::integer,
    (p_delivery->>'plannedDate')::date, (p_delivery->>'deliveredAt')::timestamptz, new_status,
    nullif(btrim(p_delivery->>'vehicle'), ''), nullif(btrim(p_delivery->>'driver'), ''),
    nullif(btrim(p_delivery->>'referenceNumber'), ''), nullif(btrim(p_delivery->>'receivingPerson'), ''),
    nullif(btrim(p_delivery->>'note'), ''),
    case when new_status in ('problem', 'cancelled') then nullif(btrim(p_delivery->>'reason'), '') end,
    p_actor_user_id)
  returning id into delivery;

  delivery_json := public.work_deliveries_json(null, null, delivery, null)->0;
  insert into public.work_site_events (project_id, site_id, actor_user_id, action, after, reason)
  values (site.project_id, p_site_id, p_actor_user_id, 'delivery_added',
    delivery_json - 'siteId' - 'siteCode' - 'siteName' - 'labelAr' - 'version' - 'updatedAt',
    delivery_json->>'statusReason');

  result := jsonb_build_object('delivery', delivery_json, 'warnings', public.work_delivery_warnings(delivery));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'add_work_delivery', hash, result);
  return result;
exception
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range
    or invalid_datetime_format or datetime_field_overflow then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- p_changes: the add keys except equipmentTypeCode. qty only while not delivered or partial. Leaving
-- delivered/partial clears the received quantity and date; a move to problem or cancelled needs a
-- new reason. The event holds the changed keys only.
create function public.update_work_delivery(
  p_actor_user_id bigint, p_delivery_id bigint, p_expected_version integer, p_changes jsonb, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  keys constant text[] := array['qty', 'receivedQty', 'plannedDate', 'deliveredAt', 'status', 'vehicle', 'driver',
    'referenceNumber', 'receivingPerson', 'note', 'statusReason'];
  hash text;
  result jsonb;
  site public.work_sites;
  cur public.work_deliveries;
  new_status text;
  arrived boolean;
  old_values jsonb;
  new_values jsonb;
  before_values jsonb;
  after_values jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('update_work_delivery|' || jsonb_build_object('deliveryId', p_delivery_id,
    'expectedVersion', p_expected_version, 'changes', p_changes)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'update_work_delivery', hash);
  if result is not null then
    return result;
  end if;

  perform public.work_delivery_check(p_changes, array['qty', 'plannedDate', 'status', 'receivedQty', 'deliveredAt',
    'vehicle', 'driver', 'referenceNumber', 'receivingPerson', 'note', 'reason']);
  if p_expected_version is null then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  site := public.work_lock_site((select d.site_id from public.work_deliveries d where d.id = p_delivery_id));
  select * into cur from public.work_deliveries where id = p_delivery_id for update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if cur.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  new_status := coalesce(p_changes->>'status', cur.status);
  if new_status <> cur.status and (cur.status = 'cancelled'
    or (cur.status in ('delivered', 'partial') and new_status <> 'cancelled')) then
    raise exception 'WORK_DELIVERY_STATUS_INVALID';
  end if;
  if p_changes ? 'qty' and cur.status in ('delivered', 'partial') then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  arrived := new_status in ('delivered', 'partial');
  if not arrived and (jsonb_typeof(p_changes->'receivedQty') = 'number'
    or jsonb_typeof(p_changes->'deliveredAt') = 'string') then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  old_values := public.work_deliveries_json(null, null, p_delivery_id, null)->0;
  update public.work_deliveries set
    qty = case when p_changes ? 'qty' then (p_changes->>'qty')::integer else qty end,
    status = new_status,
    received_qty = case when not arrived then null
      when p_changes ? 'receivedQty' then (p_changes->>'receivedQty')::integer else received_qty end,
    delivered_at = case when not arrived then null
      when p_changes ? 'deliveredAt' then (p_changes->>'deliveredAt')::timestamptz else delivered_at end,
    planned_date = case when p_changes ? 'plannedDate' then (p_changes->>'plannedDate')::date else planned_date end,
    vehicle = case when p_changes ? 'vehicle' then nullif(btrim(p_changes->>'vehicle'), '') else vehicle end,
    driver = case when p_changes ? 'driver' then nullif(btrim(p_changes->>'driver'), '') else driver end,
    reference_number = case when p_changes ? 'referenceNumber' then nullif(btrim(p_changes->>'referenceNumber'), '')
      else reference_number end,
    receiving_person = case when p_changes ? 'receivingPerson' then nullif(btrim(p_changes->>'receivingPerson'), '')
      else receiving_person end,
    note = case when p_changes ? 'note' then nullif(btrim(p_changes->>'note'), '') else note end,
    status_reason = case when new_status not in ('problem', 'cancelled') then null
      when p_changes ? 'reason' then nullif(btrim(p_changes->>'reason'), '')
      when new_status = cur.status then status_reason end,
    version = version + 1, updated_by = p_actor_user_id, updated_at = now()
  where id = p_delivery_id;

  new_values := public.work_deliveries_json(null, null, p_delivery_id, null)->0;
  select jsonb_object_agg(k, old_values->k), jsonb_object_agg(k, new_values->k) into before_values, after_values
  from unnest(keys) k where (old_values->k) is distinct from (new_values->k);
  if after_values is not null then
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
    values (cur.project_id, cur.site_id, p_actor_user_id, 'delivery_updated', before_values, after_values,
      case when new_status <> cur.status then new_values->>'statusReason' end);
  end if;

  result := jsonb_build_object('delivery', new_values, 'warnings', public.work_delivery_warnings(p_delivery_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'update_work_delivery', hash, result);
  return result;
exception
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range
    or invalid_datetime_format or datetime_field_overflow then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- p_status null: every delivery; counts are always over the whole project.
create function public.read_work_deliveries(p_actor_user_id bigint, p_project_id bigint, p_status text)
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
  if p_status is not null
    and p_status not in ('scheduled', 'in_transit', 'delivered', 'partial', 'problem', 'cancelled') then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if not exists (select 1 from public.work_projects p where p.id = p_project_id) then
    raise exception 'WORK_NOT_FOUND';
  end if;
  return jsonb_build_object(
    'deliveries', public.work_deliveries_json(p_project_id, null, null, p_status),
    'counts', (select jsonb_object_agg(k, (select count(*) from public.work_deliveries d
        where d.project_id = p_project_id and d.status = k) order by ord)
      from unnest(array['scheduled', 'in_transit', 'delivered', 'partial', 'problem', 'cancelled'])
        with ordinality as t(k, ord)));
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
  readiness jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  site := public.work_site_json(p_site_id);
  if site is null then
    raise exception 'WORK_NOT_FOUND';
  end if;
  -- Computed once: the status reuses it.
  readiness := public.work_site_readiness_json(p_site_id);
  return jsonb_build_object(
    'site', site || jsonb_build_object('status',
      public.work_site_status_with(p_site_id, (readiness->>'ready')::boolean)),
    'contacts', public.work_site_contacts_json(p_site_id),
    'lines', public.work_site_lines_json(p_site_id),
    'readiness', readiness,
    'deliveries', public.work_deliveries_json(null, p_site_id, null, null),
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
      'update_work_project_settings', 'read_work_project', 'read_work_sites', 'read_work_site',
      'work_team_json', 'work_set_team_capacities', 'add_work_team', 'update_work_team', 'set_work_team_active',
      'read_work_teams', 'read_work_team_candidates', 'work_deliveries_json', 'work_delivery_check',
      'work_delivery_warnings', 'add_work_delivery', 'update_work_delivery', 'read_work_deliveries'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'set_work_site_readiness', 'set_work_site_readiness_override', 'update_work_project_settings',
      'read_work_project', 'read_work_sites', 'read_work_site', 'add_work_team', 'update_work_team',
      'set_work_team_active', 'read_work_teams', 'read_work_team_candidates', 'add_work_delivery',
      'update_work_delivery', 'read_work_deliveries')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
