-- Work projects, plan 3 (design 2026-12-31 §6, §7.4, §7.5, §7.7, §8, §12.3): plan commands and reads,
-- the planned site status, plan withdrawal on site cancel and close, and the team guard.
--
-- Rules (the plan's Global Constraints):
--   * Project today = now() in the project's timezone. New or changed drafts are dated today..today+180.
--   * Moves: draft -> approved (approve), draft -> withdrawn (discard: no reason, no notice),
--     approved -> withdrawn (reason 1-500, notice). Withdrawn is final. Anything else is
--     WORK_PLAN_STATUS_INVALID. Only drafts are edited in place; an approved item is moved: a new
--     approved item replacing it, and the old one withdrawn, in one transaction.
--   * Unplanned per (site, type) = greatest(0, planned - cancelled - installed - qty of draft and
--     approved items dated today or later). Past items hold nothing. Going over it is
--     WORK_PLAN_QTY_EXCEEDED. Approval re-checks approved future items plus the ones it approves
--     (other drafts excluded) against planned - cancelled - installed, with the same code.
--   * A past approved item stays for history: moving or withdrawing it is WORK_PLAN_STATUS_INVALID.
--   * Warnings are codes, never blocks: over_capacity (the manager's load that day > 1 team-day,
--     counting approved items of every active project and this project's drafts), not_ready,
--     blocked, over_remaining (approved future items now exceed what is left). They are computed
--     for items dated today or later that are not withdrawn.
--   * Parts of a split site are derived at read: non-withdrawn items of the site ordered by
--     (work_date, team_id, id), {no, count} when there are two or more.
--   * Notices go to the team manager's users row when it is active, through
--     create_operational_notification in the same transaction. A manager without a login gets none;
--     a notice that cannot be created never fails the write (§7.7).
--   * Deactivating a team with draft or approved items dated today or later is WORK_TEAM_HAS_PLAN.
--
-- Locks: the project (for share), then sites in id order, then items in id order (for update), then
-- teams (for share). Every quantity check runs under its site's lock, so it serializes with other
-- plan writes, quantity changes, cancels and installs of that site.
-- Same receipts and error codes as 20261231121000_work_projects_site_commands.sql.

-- A moved item points at an item of its own project.
alter table public.work_plan_items drop constraint work_plan_items_replaces_item_id_fkey;
alter table public.work_plan_items add constraint work_plan_items_replaces_item_fkey
  foreign key (replaces_item_id, project_id) references public.work_plan_items(id, project_id) on delete restrict;

create function public.work_project_today(p_project_id bigint)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (now() at time zone p.timezone)::date from public.work_projects p where p.id = p_project_id;
$$;

-- The team override, else the equipment type's default (Plan 2).
create function public.work_team_capacity(p_team_id bigint, p_equipment_type_id bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(c.daily_capacity, e.default_daily_capacity)
  from public.work_equipment_types e
  left join public.work_team_capacities c on c.team_id = p_team_id and c.equipment_type_id = e.id
  where e.id = p_equipment_type_id;
$$;

-- planned - cancelled - installed - held; negative when approved work exceeds what is left.
create function public.work_plan_open_qty(p_site_id bigint, p_equipment_type_id bigint, p_exclude_item_id bigint)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date;
  remaining integer;
  held integer;
begin
  select public.work_project_today(s.project_id) into today from public.work_sites s where s.id = p_site_id;
  select l.planned_qty - l.cancelled_qty - public.work_line_installed_qty(l.site_id, l.equipment_type_id)
  into remaining
  from public.work_site_lines l where l.site_id = p_site_id and l.equipment_type_id = p_equipment_type_id;
  select coalesce(sum(i.qty), 0)::integer into held from public.work_plan_items i
  where i.site_id = p_site_id and i.equipment_type_id = p_equipment_type_id and i.status <> 'withdrawn'
    and i.work_date >= today and i.id is distinct from p_exclude_item_id;
  return coalesce(remaining, 0) - held;
end;
$$;

create function public.work_plan_unplanned_qty(p_site_id bigint, p_equipment_type_id bigint, p_exclude_item_id bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, public.work_plan_open_qty(p_site_id, p_equipment_type_id, p_exclude_item_id));
$$;

-- Team-days of one manager on one date: approved items of every active project, plus the drafts of
-- p_project_id (the board being planned).
create function public.work_manager_load(p_manager_technician_id bigint, p_work_date date, p_project_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(i.qty::numeric / public.work_team_capacity(i.team_id, i.equipment_type_id)), 0)
  from public.work_project_teams t
  join public.work_plan_items i on i.team_id = t.id and i.work_date = p_work_date and i.status <> 'withdrawn'
  join public.work_projects p on p.id = i.project_id
  where t.manager_technician_id = p_manager_technician_id
    and ((i.status = 'approved' and p.status = 'active') or (i.status = 'draft' and i.project_id = p_project_id));
$$;

-- The part of that load from approved items of other active projects.
create function public.work_manager_other_load(p_manager_technician_id bigint, p_work_date date, p_project_id bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(i.qty::numeric / public.work_team_capacity(i.team_id, i.equipment_type_id)), 0)
  from public.work_project_teams t
  join public.work_plan_items i on i.team_id = t.id and i.work_date = p_work_date and i.status = 'approved'
  join public.work_projects p on p.id = i.project_id
  where t.manager_technician_id = p_manager_technician_id and p.status = 'active' and i.project_id <> p_project_id;
$$;

-- p_readiness is the site's work_site_readiness_json when the caller has it, else null.
create function public.work_plan_item_json_with(p_item_id bigint, p_readiness jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  item public.work_plan_items;
  today date;
  readiness jsonb := p_readiness;
  part jsonb;
  part_no integer;
  part_count integer;
  warnings jsonb := '[]'::jsonb;
  manager bigint;
begin
  select * into item from public.work_plan_items where id = p_item_id;
  if not found then
    return null;
  end if;
  today := public.work_project_today(item.project_id);
  if item.status <> 'withdrawn' then
    select x.no, x.cnt into part_no, part_count
    from (select o.id, row_number() over (order by o.work_date, o.team_id, o.id) as no, count(*) over () as cnt
      from public.work_plan_items o where o.site_id = item.site_id and o.status <> 'withdrawn') x
    where x.id = item.id;
    if part_count >= 2 then
      part := jsonb_build_object('no', part_no, 'count', part_count);
    end if;
  end if;
  if item.status <> 'withdrawn' and item.work_date >= today then
    select t.manager_technician_id into manager from public.work_project_teams t where t.id = item.team_id;
    if public.work_manager_load(manager, item.work_date, item.project_id) > 1 then
      warnings := warnings || '["over_capacity"]'::jsonb;
    end if;
    readiness := coalesce(readiness, public.work_site_readiness_json(item.site_id));
    if not coalesce((readiness->>'ready')::boolean, false) then
      warnings := warnings || '["not_ready"]'::jsonb;
    end if;
    if coalesce((readiness->>'blocked')::boolean, false) then
      warnings := warnings || '["blocked"]'::jsonb;
    end if;
    -- Drafts are held too, so approved work alone is compared with what is left.
    if item.status = 'approved' and (
      select coalesce(sum(o.qty), 0) from public.work_plan_items o
      where o.site_id = item.site_id and o.equipment_type_id = item.equipment_type_id and o.status = 'approved'
        and o.work_date >= today
    ) > coalesce((
      select l.planned_qty - l.cancelled_qty - public.work_line_installed_qty(l.site_id, l.equipment_type_id)
      from public.work_site_lines l where l.site_id = item.site_id and l.equipment_type_id = item.equipment_type_id
    ), 0) then
      warnings := warnings || '["over_remaining"]'::jsonb;
    end if;
  end if;
  return (
    select jsonb_build_object(
      'id', item.id, 'siteId', item.site_id, 'siteCode', s.site_code, 'siteName', s.name, 'teamId', item.team_id,
      'managerName', m.name, 'code', e.code, 'labelAr', e.label_ar, 'workDate', item.work_date, 'qty', item.qty,
      'status', item.status, 'source', item.source, 'version', item.version, 'part', part, 'warnings', warnings,
      'replacesItemId', item.replaces_item_id, 'withdrawReason', item.withdraw_reason)
    from public.work_sites s, public.work_equipment_types e, public.work_project_teams t
    join public.technicians m on m.id = t.manager_technician_id
    where s.id = item.site_id and e.id = item.equipment_type_id and t.id = item.team_id
  );
end;
$$;

create function public.work_plan_item_json(p_item_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.work_plan_item_json_with(p_item_id, null);
$$;

-- One notice to the team's manager, when his users row is active. True when a notice was created.
create function public.work_plan_notify(p_team_id bigint, p_title text, p_body text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient bigint;
begin
  select u.id into recipient
  from public.work_project_teams w
  join public.technicians t on t.id = w.manager_technician_id
  join public.users u on u.id = t.user_id
  where w.id = p_team_id and u.status = 'active';
  if recipient is null then
    return false;
  end if;
  begin
    perform public.create_operational_notification(recipient, p_title, p_body, 'work_plan', null, 'technician');
  exception when others then
    -- A notification failure never blocks the write (design §7.7).
    raise warning 'work_plan notice for team % not created: %', p_team_id, sqlerrm;
    return false;
  end;
  return true;
end;
$$;

-- «<project>: <site> يوم <date> — <reason>»
create function public.work_plan_withdraw_body(p_item_id bigint, p_dates text, p_reason text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.name || ': ' || s.name || ' يوم ' || p_dates || ' — ' || p_reason
  from public.work_plan_items i
  join public.work_projects p on p.id = i.project_id
  join public.work_sites s on s.id = i.site_id
  where i.id = p_item_id;
$$;

-- Withdraws one draft or approved item and returns the status it had. An approved item needs a
-- reason; with p_notify its manager gets «سحب مهمة». Callers lock the site first.
create function public.work_plan_withdraw(p_item_id bigint, p_actor bigint, p_reason text, p_notify boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.work_plan_items;
  clean_reason text := nullif(btrim(p_reason), '');
begin
  select * into item from public.work_plan_items where id = p_item_id for update;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if item.status = 'withdrawn' then
    raise exception 'WORK_PLAN_STATUS_INVALID';
  end if;
  if length(clean_reason) > 500 or (item.status = 'approved' and clean_reason is null) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  update public.work_plan_items
  set status = 'withdrawn', withdrawn_by = p_actor, withdrawn_at = now(), withdraw_reason = clean_reason,
    version = version + 1, updated_by = p_actor, updated_at = now()
  where id = p_item_id;
  if item.status = 'approved' and p_notify then
    perform public.work_plan_notify(item.team_id, 'سحب مهمة',
      public.work_plan_withdraw_body(p_item_id, to_char(item.work_date, 'YYYY-MM-DD'), clean_reason));
  end if;
  return item.status;
end;
$$;

-- The JSON shape of an item (p_keys allowed; all of them when p_required). Ranges and ownership are
-- checked by the caller. A malformed date still fails its cast, which the commands map to
-- WORK_INPUT_INVALID.
create function public.work_plan_check_values(p_values jsonb, p_keys text[], p_required boolean)
returns void
language plpgsql
immutable
security definer
set search_path = ''
as $$
begin
  if coalesce(jsonb_typeof(p_values), '') <> 'object' or p_values = '{}'::jsonb
    or exists (select 1 from jsonb_object_keys(p_values) k where k <> all (p_keys))
    or (p_required and exists (select 1 from unnest(p_keys) k where not p_values ? k))
    or exists (select 1 from jsonb_each(p_values) e where case e.key
      when 'siteId' then jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[1-9]\d{0,17}$'
      when 'teamId' then jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[1-9]\d{0,17}$'
      when 'qty' then jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^\d{1,5}$'
      when 'equipmentTypeCode' then jsonb_typeof(e.value) <> 'string'
      when 'workDate' then jsonb_typeof(e.value) <> 'string' or (e.value #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$'
      else true end) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
end;
$$;

-- The checks every new or changed draft or moved item passes. Locks the team (for share), so a
-- concurrent deactivation waits for it, or it sees the deactivation.
create function public.work_plan_check_item(
  p_project_id bigint, p_team_id bigint, p_work_date date, p_qty integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := public.work_project_today(p_project_id);
begin
  perform 1 from public.work_project_teams w
  where w.id = p_team_id and w.project_id = p_project_id and w.active for share;
  if not found or p_work_date is null or p_work_date not between today and today + 180
    or coalesce(p_qty, 0) not between 1 and 10000 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
end;
$$;

-- Inserts one draft after the shape, site, team, date and quantity checks. Returns its id.
create function public.work_plan_insert(p_project_id bigint, p_item jsonb, p_source text, p_actor bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  site public.work_sites;
  type_id bigint;
  work_day date;
  amount integer;
  new_id bigint;
begin
  perform public.work_plan_check_values(p_item,
    array['siteId', 'teamId', 'equipmentTypeCode', 'workDate', 'qty'], true);
  work_day := (p_item->>'workDate')::date;
  amount := (p_item->>'qty')::integer;
  site := public.work_lock_site((p_item->>'siteId')::bigint);
  if site.project_id <> p_project_id then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if site.lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  select e.id into type_id from public.work_equipment_types e
  where e.project_id = p_project_id and e.code = p_item->>'equipmentTypeCode';
  if not found then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  perform public.work_plan_check_item(p_project_id, (p_item->>'teamId')::bigint, work_day, amount);
  if amount > public.work_plan_unplanned_qty(site.id, type_id, null) then
    raise exception 'WORK_PLAN_QTY_EXCEEDED';
  end if;
  insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty, source, created_by)
  values (p_project_id, site.id, (p_item->>'teamId')::bigint, type_id, work_day, amount, p_source, p_actor)
  returning id into new_id;
  return new_id;
end;
$$;

-- Locks an active project for a plan command and returns it.
create function public.work_plan_lock_project(p_project_id bigint)
returns public.work_projects
language plpgsql
security definer
set search_path = ''
as $$
declare
  project public.work_projects;
begin
  select * into project from public.work_projects where id = p_project_id for share;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if project.status <> 'active' then
    raise exception 'WORK_PROJECT_NOT_ACTIVE';
  end if;
  return project;
end;
$$;

-- p_item: siteId, teamId, equipmentTypeCode, workDate, qty.
create function public.create_work_plan_item(p_actor_user_id bigint, p_project_id bigint, p_item jsonb, p_request_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  new_id bigint;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('create_work_plan_item|' || jsonb_build_object('projectId', p_project_id, 'item', p_item)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'create_work_plan_item', hash);
  if result is not null then
    return result;
  end if;

  perform public.work_plan_lock_project(p_project_id);
  new_id := public.work_plan_insert(p_project_id, p_item, 'manual', p_actor_user_id);

  result := jsonb_build_object('item', public.work_plan_item_json(new_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'create_work_plan_item', hash, result);
  return result;
exception
  when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- The suggestion's drafts: the earlier suggested drafts dated p_from..p_to are withdrawn, then up to
-- 500 items dated in that range are inserted as suggested. Manual drafts and approved items stay.
-- The receipt hash leaves the items out: a retry of the same request returns the first result, even
-- when the suggestion would now come out differently.
create function public.create_work_plan_drafts(
  p_actor_user_id bigint, p_project_id bigint, p_from date, p_to date, p_items jsonb, p_include_friday boolean,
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
  today date;
  site_ids bigint[];
  item_id bigint;
  withdrawn integer := 0;
  entry jsonb;
  created bigint[] := '{}';
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('create_work_plan_drafts|' || jsonb_build_object('projectId', p_project_id, 'from', p_from, 'to', p_to,
    'includeFriday', p_include_friday)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'create_work_plan_drafts', hash);
  if result is not null then
    return result;
  end if;

  perform public.work_plan_lock_project(p_project_id);
  today := public.work_project_today(p_project_id);
  if p_include_friday is null or p_from is null or p_to is null or p_from < today or p_to < p_from or p_to > today + 180
    or coalesce(jsonb_typeof(p_items), '') <> 'array' then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if jsonb_array_length(p_items) > 500
    or exists (select 1 from jsonb_array_elements(p_items) x where jsonb_typeof(x) <> 'object'
      or jsonb_typeof(x->'siteId') is distinct from 'number' or (x->>'siteId') !~ '^[1-9]\d{0,17}$'
      or jsonb_typeof(x->'workDate') is distinct from 'string' or (x->>'workDate') !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) x where (x->>'workDate')::date not between p_from and p_to) then
    raise exception 'WORK_INPUT_INVALID';
  end if;

  -- Only this project's sites are locked: a site of another project is refused before any lock on it.
  if exists (select 1 from jsonb_array_elements(p_items) x where not exists (select 1 from public.work_sites s
    where s.id = (x->>'siteId')::bigint and s.project_id = p_project_id)) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  -- Sites in id order, then items in id order: no deadlock with another plan command.
  select array_agg(distinct v order by v) into site_ids from (
    select (x->>'siteId')::bigint as v from jsonb_array_elements(p_items) x
    union
    select i.site_id from public.work_plan_items i
    where i.project_id = p_project_id and i.source = 'suggested' and i.status = 'draft'
      and i.work_date between p_from and p_to
  ) ids;
  perform 1 from public.work_sites s where s.id = any (coalesce(site_ids, '{}')) and s.project_id = p_project_id
  order by s.id for no key update;
  for item_id in
    select i.id from public.work_plan_items i
    where i.project_id = p_project_id and i.source = 'suggested' and i.status = 'draft'
      and i.work_date between p_from and p_to
    order by i.id for update
  loop
    perform public.work_plan_withdraw(item_id, p_actor_user_id, null, false);
    withdrawn := withdrawn + 1;
  end loop;

  for entry in select value from jsonb_array_elements(p_items) with ordinality order by ordinality loop
    created := created || public.work_plan_insert(p_project_id, entry, 'suggested', p_actor_user_id);
  end loop;

  result := jsonb_build_object('items', coalesce((select jsonb_agg(public.work_plan_item_json(c) order by o)
    from unnest(created) with ordinality as t(c, o)), '[]'::jsonb), 'withdrawnCount', withdrawn);
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'create_work_plan_drafts', hash, result);
  return result;
exception
  when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- The stored result of create_work_plan_drafts for this request, or null. The Worker asks before it
-- suggests again, so a retry returns the first result, also after the project's day has changed.
-- Not stable: work_receipt takes an advisory lock.
create function public.read_work_plan_drafts_receipt(
  p_actor_user_id bigint, p_project_id bigint, p_from date, p_to date, p_include_friday boolean, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('create_work_plan_drafts|' || jsonb_build_object('projectId', p_project_id, 'from', p_from, 'to', p_to,
    'includeFriday', p_include_friday)::text);
  return public.work_receipt(p_request_id, p_actor_user_id, 'create_work_plan_drafts', hash);
end;
$$;

-- Locks the site of an item, then the item, and returns the item.
create function public.work_plan_lock_item(p_item_id bigint, out site public.work_sites, out item public.work_plan_items)
language plpgsql
security definer
set search_path = ''
as $$
declare
  site_of bigint;
begin
  select i.site_id into site_of from public.work_plan_items i where i.id = p_item_id;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  site := public.work_lock_site(site_of);
  select * into item from public.work_plan_items where id = p_item_id for update;
end;
$$;

-- p_changes: teamId, workDate, qty (one or more). Drafts only.
create function public.update_work_plan_item(
  p_actor_user_id bigint, p_item_id bigint, p_expected_version integer, p_changes jsonb, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  locked record;
  new_team bigint;
  new_date date;
  new_qty integer;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('update_work_plan_item|' || jsonb_build_object('itemId', p_item_id, 'expectedVersion', p_expected_version,
    'changes', p_changes)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'update_work_plan_item', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  perform public.work_plan_check_values(p_changes, array['teamId', 'workDate', 'qty'], false);
  select * into locked from public.work_plan_lock_item(p_item_id);
  if (locked.item).version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  if (locked.item).status <> 'draft' then
    raise exception 'WORK_PLAN_STATUS_INVALID';
  end if;
  if (locked.site).lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  new_team := coalesce((p_changes->>'teamId')::bigint, (locked.item).team_id);
  new_date := coalesce((p_changes->>'workDate')::date, (locked.item).work_date);
  new_qty := coalesce((p_changes->>'qty')::integer, (locked.item).qty);
  perform public.work_plan_check_item((locked.item).project_id, new_team, new_date, new_qty);
  if new_qty > public.work_plan_unplanned_qty((locked.item).site_id, (locked.item).equipment_type_id, p_item_id) then
    raise exception 'WORK_PLAN_QTY_EXCEEDED';
  end if;

  update public.work_plan_items
  set team_id = new_team, work_date = new_date, qty = new_qty, version = version + 1,
    updated_by = p_actor_user_id, updated_at = now()
  where id = p_item_id;

  result := jsonb_build_object('item', public.work_plan_item_json(p_item_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'update_work_plan_item', hash, result);
  return result;
exception
  when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- p_item_ids null: every draft of the project dated from max(today, p_from) to p_to (no p_to: no end).
-- Given ids must all be drafts of this project dated today or later. All or nothing.
create function public.approve_work_plan(
  p_actor_user_id bigint, p_project_id bigint, p_item_ids bigint[], p_from date, p_to date, p_request_id text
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
  today date;
  low date;
  site_ids bigint[];
  ids bigint[];
  team record;
  notified integer := 0;
  items jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('approve_work_plan|' || jsonb_build_object('projectId', p_project_id, 'itemIds',
    (select array_agg(x order by x) from unnest(p_item_ids) x), 'from', p_from, 'to', p_to)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'approve_work_plan', hash);
  if result is not null then
    return result;
  end if;

  if p_from > p_to or (p_item_ids is not null and (cardinality(p_item_ids) not between 1 and 2000
    or array_position(p_item_ids, null) is not null
    or (select count(distinct x) from unnest(p_item_ids) x) <> cardinality(p_item_ids))) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  project := public.work_plan_lock_project(p_project_id);
  today := public.work_project_today(p_project_id);
  low := greatest(today, coalesce(p_from, today));

  if p_item_ids is not null then
    if (select count(*) from public.work_plan_items i where i.id = any (p_item_ids) and i.project_id = p_project_id)
      <> cardinality(p_item_ids) then
      raise exception 'WORK_INPUT_INVALID';
    end if;
    select array_agg(distinct i.site_id order by i.site_id) into site_ids
    from public.work_plan_items i where i.id = any (p_item_ids);
  else
    select array_agg(distinct i.site_id order by i.site_id) into site_ids
    from public.work_plan_items i
    where i.project_id = p_project_id and i.status = 'draft' and i.work_date >= low
      and (p_to is null or i.work_date <= p_to);
  end if;
  site_ids := coalesce(site_ids, '{}');
  perform 1 from public.work_sites s where s.id = any (site_ids) order by s.id for no key update;

  if p_item_ids is not null then
    select array_agg(x.id order by x.id) into ids
    from (select i.id from public.work_plan_items i where i.id = any (p_item_ids) order by i.id for update) x;
    if exists (select 1 from public.work_plan_items i where i.id = any (ids) and i.status <> 'draft') then
      raise exception 'WORK_PLAN_STATUS_INVALID';
    end if;
    if exists (select 1 from public.work_plan_items i where i.id = any (ids) and i.work_date < today) then
      raise exception 'WORK_INPUT_INVALID';
    end if;
  else
    -- Re-checked after each lock: a draft approved meanwhile by another call is not taken. Drafts on
    -- sites added after the site lock are left for the next call.
    select coalesce(array_agg(x.id order by x.id), '{}') into ids
    from (select i.id from public.work_plan_items i
      where i.project_id = p_project_id and i.status = 'draft' and i.site_id = any (site_ids)
        and i.work_date >= low and (p_to is null or i.work_date <= p_to)
      order by i.id for update) x;
  end if;

  if exists (select 1 from public.work_plan_items i join public.work_sites s on s.id = i.site_id
    where i.id = any (ids) and s.lifecycle <> 'open') then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  if exists (select 1 from public.work_plan_items i join public.work_project_teams w on w.id = i.team_id
    where i.id = any (ids) and not w.active) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  -- Under the site locks, per site and type: approved items dated today or later plus the items
  -- approved here fit what is left (planned - cancelled - installed; no line leaves 0). Other drafts
  -- do not count: they are re-checked when they are approved.
  if exists (select 1 from (select distinct i.site_id, i.equipment_type_id from public.work_plan_items i
      where i.id = any (ids)) x
    where (select coalesce(sum(o.qty), 0) from public.work_plan_items o
        where o.site_id = x.site_id and o.equipment_type_id = x.equipment_type_id and o.work_date >= today
          and (o.status = 'approved' or o.id = any (ids)))
      > coalesce((select l.planned_qty - l.cancelled_qty - public.work_line_installed_qty(l.site_id, l.equipment_type_id)
        from public.work_site_lines l where l.site_id = x.site_id and l.equipment_type_id = x.equipment_type_id), 0)) then
    raise exception 'WORK_PLAN_QTY_EXCEEDED';
  end if;

  update public.work_plan_items
  set status = 'approved', approved_by = p_actor_user_id, approved_at = now(), version = version + 1,
    updated_by = p_actor_user_id, updated_at = now()
  where id = any (ids);

  insert into public.work_site_events (project_id, site_id, actor_user_id, action, after)
  select p_project_id, i.site_id, p_actor_user_id, 'plan_approved',
    jsonb_build_object('items', jsonb_agg(public.work_plan_item_json(i.id) order by i.work_date, i.id))
  from public.work_plan_items i where i.id = any (ids)
  group by i.site_id order by i.site_id;

  for team in
    select i.team_id, count(*) as n, min(i.work_date) as first_day, max(i.work_date) as last_day
    from public.work_plan_items i where i.id = any (ids) group by i.team_id order by i.team_id
  loop
    if public.work_plan_notify(team.team_id, 'خطة عمل جديدة', project.name || ': ' || team.n || ' مهمة من '
      || to_char(team.first_day, 'YYYY-MM-DD') || ' إلى ' || to_char(team.last_day, 'YYYY-MM-DD')) then
      notified := notified + 1;
    end if;
  end loop;

  select coalesce(jsonb_agg(public.work_plan_item_json(x) order by x), '[]'::jsonb) into items from unnest(ids) x;
  result := jsonb_build_object('items', items,
    'warnings', coalesce((select jsonb_object_agg(e->>'id', e->'warnings') from jsonb_array_elements(items) e
      where e->'warnings' <> '[]'::jsonb), '{}'::jsonb),
    'notified', notified);
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'approve_work_plan', hash, result);
  return result;
end;
$$;

-- p_changes: teamId, workDate, qty (one or more). Approved items only; p_reason 1-500.
create function public.move_work_plan_item(
  p_actor_user_id bigint, p_item_id bigint, p_expected_version integer, p_changes jsonb, p_reason text,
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
  locked record;
  old_item public.work_plan_items;
  clean_reason text := btrim(p_reason);
  new_team bigint;
  new_date date;
  new_qty integer;
  new_id bigint;
  project_name text;
  before_json jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('move_work_plan_item|' || jsonb_build_object('itemId', p_item_id, 'expectedVersion', p_expected_version,
    'changes', p_changes, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'move_work_plan_item', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null or length(coalesce(clean_reason, '')) not between 1 and 500 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  perform public.work_plan_check_values(p_changes, array['teamId', 'workDate', 'qty'], false);
  select * into locked from public.work_plan_lock_item(p_item_id);
  old_item := locked.item;
  if old_item.version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  -- A past approved item stays for history.
  if old_item.status <> 'approved' or old_item.work_date < public.work_project_today(old_item.project_id) then
    raise exception 'WORK_PLAN_STATUS_INVALID';
  end if;
  if (locked.site).lifecycle <> 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  new_team := coalesce((p_changes->>'teamId')::bigint, old_item.team_id);
  new_date := coalesce((p_changes->>'workDate')::date, old_item.work_date);
  new_qty := coalesce((p_changes->>'qty')::integer, old_item.qty);
  if (new_team, new_date, new_qty) = (old_item.team_id, old_item.work_date, old_item.qty) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  perform public.work_plan_check_item(old_item.project_id, new_team, new_date, new_qty);
  if new_qty > public.work_plan_unplanned_qty(old_item.site_id, old_item.equipment_type_id, p_item_id) then
    raise exception 'WORK_PLAN_QTY_EXCEEDED';
  end if;

  before_json := public.work_plan_item_json(p_item_id);
  perform public.work_plan_withdraw(p_item_id, p_actor_user_id, clean_reason, false);
  insert into public.work_plan_items (project_id, site_id, team_id, equipment_type_id, work_date, qty, status, source,
    replaces_item_id, created_by, approved_by, approved_at)
  values (old_item.project_id, old_item.site_id, new_team, old_item.equipment_type_id, new_date, new_qty, 'approved',
    old_item.source, p_item_id, p_actor_user_id, p_actor_user_id, now())
  returning id into new_id;

  insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
  values (old_item.project_id, old_item.site_id, p_actor_user_id, 'plan_moved', before_json,
    public.work_plan_item_json(new_id), clean_reason);

  if new_team = old_item.team_id then
    -- A new date shows both; a quantity change keeps the one day.
    perform public.work_plan_notify(new_team, 'تعديل مهمة', (
      select p.name || ': ' || s.name
        || case when new_date = old_item.work_date then ' يوم ' || to_char(new_date, 'YYYY-MM-DD')
          else ' من ' || to_char(old_item.work_date, 'YYYY-MM-DD') || ' إلى ' || to_char(new_date, 'YYYY-MM-DD') end
        || ' — ' || clean_reason
      from public.work_projects p join public.work_sites s on s.project_id = p.id
      where s.id = old_item.site_id));
  else
    perform public.work_plan_notify(old_item.team_id, 'سحب مهمة',
      public.work_plan_withdraw_body(p_item_id, to_char(old_item.work_date, 'YYYY-MM-DD'), clean_reason));
    select p.name into project_name from public.work_projects p where p.id = old_item.project_id;
    perform public.work_plan_notify(new_team, 'خطة عمل جديدة', project_name || ': 1 مهمة من '
      || to_char(new_date, 'YYYY-MM-DD') || ' إلى ' || to_char(new_date, 'YYYY-MM-DD'));
  end if;

  result := jsonb_build_object('item', public.work_plan_item_json(new_id),
    'withdrawn', public.work_plan_item_json(p_item_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'move_work_plan_item', hash, result);
  return result;
exception
  when invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'WORK_INPUT_INVALID';
end;
$$;

-- A draft is discarded (no reason needed, no history, no notice); an approved item needs a reason,
-- writes plan_withdrawn and notifies its manager.
create function public.withdraw_work_plan_item(
  p_actor_user_id bigint, p_item_id bigint, p_expected_version integer, p_reason text, p_request_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  hash text;
  result jsonb;
  locked record;
  before_json jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  hash := md5('withdraw_work_plan_item|' || jsonb_build_object('itemId', p_item_id,
    'expectedVersion', p_expected_version, 'reason', p_reason)::text);
  result := public.work_receipt(p_request_id, p_actor_user_id, 'withdraw_work_plan_item', hash);
  if result is not null then
    return result;
  end if;

  if p_expected_version is null then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  select * into locked from public.work_plan_lock_item(p_item_id);
  if (locked.item).version <> p_expected_version then
    raise exception 'WORK_REQUEST_CONFLICT';
  end if;
  -- A past approved item stays for history.
  if (locked.item).status = 'approved'
    and (locked.item).work_date < public.work_project_today((locked.item).project_id) then
    raise exception 'WORK_PLAN_STATUS_INVALID';
  end if;
  before_json := public.work_plan_item_json(p_item_id);
  if public.work_plan_withdraw(p_item_id, p_actor_user_id, p_reason, true) = 'approved' then
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, before, after, reason)
    values ((locked.item).project_id, (locked.item).site_id, p_actor_user_id, 'plan_withdrawn', before_json,
      public.work_plan_item_json(p_item_id), btrim(p_reason));
  end if;

  result := jsonb_build_object('item', public.work_plan_item_json(p_item_id));
  insert into public.work_command_receipts (request_id, actor_user_id, command, body_hash, result)
  values (p_request_id, p_actor_user_id, 'withdraw_work_plan_item', hash, result);
  return result;
end;
$$;

-- The board: p_days (1-14) days from p_from (null: project today).
create function public.read_work_plan(p_actor_user_id bigint, p_project_id bigint, p_from date, p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date;
  first_day date;
  days date[];
  readiness jsonb;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  if not exists (select 1 from public.work_projects p where p.id = p_project_id) then
    raise exception 'WORK_NOT_FOUND';
  end if;
  if coalesce(p_days, 0) not between 1 and 14 then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  today := public.work_project_today(p_project_id);
  first_day := coalesce(p_from, today);
  days := array(select (first_day + g)::date from generate_series(0, p_days - 1) g);
  -- Each site's readiness once, for the items on the board.
  select coalesce(jsonb_object_agg(x.site_id::text, public.work_site_readiness_json(x.site_id)), '{}'::jsonb)
  into readiness
  from (select distinct i.site_id from public.work_plan_items i
    where i.project_id = p_project_id and i.status <> 'withdrawn' and i.work_date = any (days)) x;

  return jsonb_build_object(
    'today', today,
    'days', to_jsonb(days),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'managerName', m.name, 'active', w.active,
        'capacities', coalesce((
          select jsonb_agg(jsonb_build_object('code', e.code, 'labelAr', e.label_ar,
            'dailyCapacity', public.work_team_capacity(w.id, e.id)) order by e.id)
          from public.work_equipment_types e where e.project_id = p_project_id), '[]'::jsonb),
        'days', (select jsonb_object_agg(to_char(dd, 'YYYY-MM-DD'), jsonb_build_object(
            'load', round(public.work_manager_load(w.manager_technician_id, dd, p_project_id), 2),
            'otherProjectsLoad', round(public.work_manager_other_load(w.manager_technician_id, dd, p_project_id), 2),
            'items', coalesce((
              select jsonb_agg(public.work_plan_item_json_with(i.id, readiness->(i.site_id::text))
                order by i.site_id, i.id)
              from public.work_plan_items i
              where i.team_id = w.id and i.work_date = dd and i.status <> 'withdrawn'), '[]'::jsonb)))
          from unnest(days) dd)) order by m.name, w.id)
      from public.work_project_teams w join public.technicians m on m.id = w.manager_technician_id
      where w.project_id = p_project_id), '[]'::jsonb),
    'unplanned', coalesce((
      select jsonb_agg(jsonb_build_object('siteId', x.id, 'siteCode', x.site_code, 'siteName', x.name,
        'areaId', x.area_id, 'areaName', x.area_name, 'latitude', x.latitude, 'longitude', x.longitude,
        'workWindow', x.work_window,
        'readiness', jsonb_build_object('ready', r.readiness->'ready', 'blocked', r.readiness->'blocked',
          'missing', r.readiness->'missing', 'override', jsonb_typeof(r.readiness->'override') = 'object'),
        'lines', x.lines)
        order by (r.readiness->>'ready')::boolean desc, x.area_order, x.area_id, x.site_code, x.id)
      from (
        select s.id, s.site_code, s.name, s.area_id, a.name as area_name, a.sort_order as area_order, s.latitude,
          s.longitude, s.work_window, l.lines
        from public.work_sites s
        join public.work_areas a on a.id = s.area_id
        cross join lateral (
          select jsonb_agg(jsonb_build_object('code', e.code, 'labelAr', e.label_ar, 'unplanned', u.qty)
            order by e.id) as lines
          from public.work_site_lines sl
          join public.work_equipment_types e on e.id = sl.equipment_type_id
          cross join lateral (select public.work_plan_unplanned_qty(sl.site_id, sl.equipment_type_id, null) as qty) u
          where sl.site_id = s.id and u.qty > 0
        ) l
        where s.project_id = p_project_id and s.lifecycle = 'open' and l.lines is not null
        offset 0
      ) x
      cross join lateral (select public.work_site_readiness_json(x.id) as readiness offset 0) r
    ), '[]'::jsonb),
    'counts', jsonb_build_object(
      'draft', (select count(*) from public.work_plan_items i
        where i.project_id = p_project_id and i.status = 'draft' and i.work_date >= today),
      'approved', (select count(*) from public.work_plan_items i
        where i.project_id = p_project_id and i.status = 'approved' and i.work_date >= today))
  );
end;
$$;

-- The suggestion's view (R8): like work_plan_unplanned_qty and work_manager_load, but the
-- suggested drafts of the project dated p_skip_from..p_skip_to hold nothing, because
-- create_work_plan_drafts withdraws exactly those before it inserts the new suggestion.
create function public.work_plan_suggest_unplanned_qty(
  p_site_id bigint, p_equipment_type_id bigint, p_skip_from date, p_skip_to date
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(0, public.work_plan_open_qty(p_site_id, p_equipment_type_id, null) + coalesce((
    select sum(i.qty)::integer from public.work_plan_items i
    where i.site_id = p_site_id and i.equipment_type_id = p_equipment_type_id and i.status = 'draft'
      and i.source = 'suggested' and i.work_date between p_skip_from and p_skip_to
      and i.work_date >= public.work_project_today(i.project_id)), 0));
$$;

create function public.work_manager_suggest_load(
  p_manager_technician_id bigint, p_work_date date, p_project_id bigint, p_skip_from date, p_skip_to date
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select public.work_manager_load(p_manager_technician_id, p_work_date, p_project_id) - coalesce((
    select sum(i.qty::numeric / public.work_team_capacity(i.team_id, i.equipment_type_id))
    from public.work_project_teams t
    join public.work_plan_items i on i.team_id = t.id and i.work_date = p_work_date
    where t.manager_technician_id = p_manager_technician_id and i.project_id = p_project_id
      and i.status = 'draft' and i.source = 'suggested' and i.work_date between p_skip_from and p_skip_to), 0);
$$;

-- What the suggestion needs: open sites that are not blocked and have something unplanned, and the
-- active teams with their capacities and existing load per day.
-- Suggested drafts dated in the range are left out of both (R8): the next suggestion replaces them.
create function public.read_work_plan_inputs(p_actor_user_id bigint, p_project_id bigint, p_from date, p_days integer)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date;
  first_day date;
  days date[];
  target date;
begin
  if not public.work_actor_is_manager(p_actor_user_id) then
    raise exception 'WORK_ACTOR_INVALID';
  end if;
  select p.target_date into target from public.work_projects p where p.id = p_project_id;
  if not found then
    raise exception 'WORK_NOT_FOUND';
  end if;
  today := public.work_project_today(p_project_id);
  first_day := coalesce(p_from, today);
  if coalesce(p_days, 0) not between 1 and 14 or first_day < today then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  days := array(select (first_day + g)::date from generate_series(0, p_days - 1) g);

  return jsonb_build_object(
    'today', today,
    'targetDate', target,
    'sites', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'areaId', x.area_id, 'latitude', x.latitude,
        'longitude', x.longitude, 'workWindow', x.work_window, 'ready', r.readiness->'ready',
        'blocked', r.readiness->'blocked', 'lines', x.lines) order by x.id)
      from (
        select s.id, s.area_id, s.latitude, s.longitude, s.work_window, l.lines
        from public.work_sites s
        cross join lateral (
          select jsonb_agg(jsonb_build_object('code', e.code, 'unplanned', u.qty) order by e.id) as lines
          from public.work_site_lines sl
          join public.work_equipment_types e on e.id = sl.equipment_type_id
          cross join lateral (select public.work_plan_suggest_unplanned_qty(sl.site_id, sl.equipment_type_id, first_day,
            first_day + p_days - 1) as qty) u
          where sl.site_id = s.id and u.qty > 0
        ) l
        where s.project_id = p_project_id and s.lifecycle = 'open' and l.lines is not null
        offset 0
      ) x
      cross join lateral (select public.work_site_readiness_json(x.id) as readiness offset 0) r
      where not (r.readiness->>'blocked')::boolean
    ), '[]'::jsonb),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'managerTechnicianId', w.manager_technician_id,
        'capacities', (select coalesce(jsonb_object_agg(e.code, public.work_team_capacity(w.id, e.id)), '{}'::jsonb)
          from public.work_equipment_types e where e.project_id = p_project_id),
        'load', (select jsonb_object_agg(to_char(dd, 'YYYY-MM-DD'),
            public.work_manager_suggest_load(w.manager_technician_id, dd, p_project_id, first_day,
              first_day + p_days - 1))
          from unnest(days) dd)) order by w.id)
      from public.work_project_teams w
      where w.project_id = p_project_id and w.active
    ), '[]'::jsonb)
  );
end;
$$;

-- Plan 2's status with `planned`: lifecycle, installed, in progress, planned (an approved item dated
-- project today or later), ready, new.
create or replace function public.work_site_status_with(p_site_id bigint, p_ready boolean)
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
    when exists (select 1 from public.work_plan_items i where i.site_id = s.id and i.status = 'approved'
      and i.work_date >= public.work_project_today(s.project_id)) then 'planned'
    when p_ready then 'ready'
    else 'new'
  end
  from public.work_sites s where s.id = p_site_id;
$$;

-- Plan 1's site rule of a cancel or close, plus (§7.4): every draft and every approved item dated
-- project today or later is withdrawn with «إلغاء الموقع: <reason>»; each affected manager gets one
-- «سحب مهمة». Past approved items stay for history. Restore brings nothing back.
create or replace function public.work_cancel_site(p_site_id bigint, p_actor_user_id bigint, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  project bigint;
  outcome text := 'cancelled';
  today date;
  plan_reason text := left('إلغاء الموقع: ' || p_reason, 500);
  item public.work_plan_items;
  approved_ids bigint[] := '{}';
  team record;
begin
  -- Locking the lines waits for any install that is still committing.
  perform 1 from public.work_site_lines where site_id = p_site_id for update;
  select public.work_project_today(s.project_id) into today from public.work_sites s where s.id = p_site_id;
  for item in
    select * from public.work_plan_items i
    where i.site_id = p_site_id and (i.status = 'draft' or (i.status = 'approved' and i.work_date >= today))
    order by i.id for update
  loop
    perform public.work_plan_withdraw(item.id, p_actor_user_id, plan_reason, false);
    if item.status = 'approved' then
      approved_ids := approved_ids || item.id;
    end if;
  end loop;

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

  if approved_ids <> '{}' then
    insert into public.work_site_events (project_id, site_id, actor_user_id, action, after, reason)
    values (project, p_site_id, p_actor_user_id, 'plan_withdrawn', jsonb_build_object('items',
      (select jsonb_agg(public.work_plan_item_json(x) order by x) from unnest(approved_ids) x)), plan_reason);
    for team in
      select i.team_id, min(i.id) as any_item,
        string_agg(distinct to_char(i.work_date, 'YYYY-MM-DD'), '، ' order by to_char(i.work_date, 'YYYY-MM-DD'))
          as dates
      from public.work_plan_items i where i.id = any (approved_ids) group by i.team_id order by i.team_id
    loop
      perform public.work_plan_notify(team.team_id, 'سحب مهمة',
        public.work_plan_withdraw_body(team.any_item, team.dates, plan_reason));
    end loop;
  end if;
  return outcome;
end;
$$;

-- Plan 2's command, plus WORK_TEAM_HAS_PLAN on deactivate.
create or replace function public.set_work_team_active(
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
  -- Plan writes lock the team for share, so none is in flight past this check.
  if not p_active and exists (select 1 from public.work_plan_items i where i.team_id = p_team_id
    and i.status <> 'withdrawn' and i.work_date >= public.work_project_today(team.project_id)) then
    raise exception 'WORK_TEAM_HAS_PLAN';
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

-- {approvedFuture: approved items dated project today or later, nextDate: the first of them}.
create function public.work_site_plan_json(p_site_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('approvedFuture', count(i.id), 'nextDate', min(i.work_date))
  from public.work_sites s
  left join public.work_plan_items i on i.site_id = s.id and i.status = 'approved'
    and i.work_date >= public.work_project_today(s.project_id)
  where s.id = p_site_id;
$$;

-- Reads: Plan 2's output, plus plan per site and the site's plan items.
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
        'override', s.readiness_override_reason),
      'plan', public.work_site_plan_json(s.id)) order by s.id)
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
  -- Computed once: the status and the plan items reuse it.
  readiness := public.work_site_readiness_json(p_site_id);
  return jsonb_build_object(
    'site', site || jsonb_build_object('status',
      public.work_site_status_with(p_site_id, (readiness->>'ready')::boolean),
      'plan', public.work_site_plan_json(p_site_id)),
    'contacts', public.work_site_contacts_json(p_site_id),
    'lines', public.work_site_lines_json(p_site_id),
    'readiness', readiness,
    'deliveries', public.work_deliveries_json(null, p_site_id, null, null),
    'planItems', coalesce((
      select jsonb_agg(public.work_plan_item_json_with(i.id, readiness) order by i.id desc)
      from public.work_plan_items i where i.site_id = p_site_id and i.status <> 'withdrawn'
    ), '[]'::jsonb),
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
      'work_project_today', 'work_team_capacity', 'work_plan_open_qty', 'work_plan_unplanned_qty',
      'work_manager_load', 'work_manager_other_load', 'work_plan_item_json_with', 'work_plan_item_json',
      'work_plan_notify', 'work_plan_withdraw_body', 'work_plan_withdraw', 'work_plan_check_values',
      'work_plan_check_item', 'work_plan_insert', 'work_plan_lock_project', 'work_plan_lock_item',
      'create_work_plan_item', 'create_work_plan_drafts', 'read_work_plan_drafts_receipt',
      'update_work_plan_item', 'approve_work_plan',
      'move_work_plan_item', 'withdraw_work_plan_item', 'read_work_plan', 'read_work_plan_inputs',
      'work_plan_suggest_unplanned_qty', 'work_manager_suggest_load',
      'work_site_status_with', 'work_cancel_site', 'set_work_team_active', 'work_site_plan_json',
      'read_work_sites', 'read_work_site'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', fn);
  end loop;
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'create_work_plan_item', 'create_work_plan_drafts', 'read_work_plan_drafts_receipt',
      'update_work_plan_item', 'approve_work_plan',
      'move_work_plan_item', 'withdraw_work_plan_item', 'read_work_plan', 'read_work_plan_inputs',
      'set_work_team_active', 'read_work_sites', 'read_work_site')
  loop
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
