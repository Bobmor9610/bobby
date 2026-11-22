-- Field guide for technicians (owner decision 2026-11-13).
--
-- One published document, in numbered versions, that tells technicians how to work:
-- the cases that lead to deductions (for example unexplained delay, mistreating a
-- customer, lying to the technician manager, not using the app, not recording
-- additional works in the app), how to use the app, and how to deal with customers.
--
-- Every version is immutable once published. A technician acknowledges the current
-- version from the mobile app; the acknowledgement names the exact version and is never
-- changed or deleted, so management can show which text a technician agreed to and when.
--
-- All functions are SECURITY INVOKER with an empty search_path and executable only by
-- service_role after Worker authorization; each re-checks the actor itself.
-- Errors are stable codes (message = code):
--   FIELD_GUIDE_ACTOR_INVALID      inactive actor or wrong role
--   FIELD_GUIDE_CONTENT_INVALID    sections or title fail validation
--   FIELD_GUIDE_VERSION_CONFLICT   a newer version was published since the editor loaded
--   FIELD_GUIDE_NOT_FOUND          no such version, or nothing published yet
--   FIELD_GUIDE_VERSION_STALE      acknowledging a version that is no longer current

-- Section shape (validated here and, with clearer messages, in the Worker):
--   { "id": "deductions", "category": "deductions"|"app_guide"|"customer_conduct"|"general",
--     "title": { "ar": "...", "en": "...", "ur": "..." }, "body": { "ar": "...", "en": "...", "ur": "..." } }
-- Arabic is required; English and Urdu are optional and fall back to Arabic in clients.
create or replace function public.field_guide_sections_valid(p_sections jsonb)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select jsonb_typeof(p_sections) = 'array'
    and jsonb_array_length(p_sections) between 1 and 40
    and octet_length(p_sections::text) <= 262144
    and (select count(distinct s->>'id') = count(*) from jsonb_array_elements(p_sections) s)
    and not exists (
      select 1 from jsonb_array_elements(p_sections) s
      where jsonb_typeof(s) <> 'object'
        or coalesce(s->>'id', '') !~ '^[a-z0-9][a-z0-9_-]{0,63}$'
        or coalesce(s->>'category', '') not in ('deductions', 'app_guide', 'customer_conduct', 'general')
        or jsonb_typeof(s->'title') <> 'object' or jsonb_typeof(s->'body') <> 'object'
        or length(btrim(coalesce(s->'title'->>'ar', ''))) not between 1 and 200
        or length(btrim(coalesce(s->'body'->>'ar', ''))) not between 1 and 20000
        or length(coalesce(s->'title'->>'en', '')) > 200 or length(coalesce(s->'title'->>'ur', '')) > 200
        or length(coalesce(s->'body'->>'en', '')) > 20000 or length(coalesce(s->'body'->>'ur', '')) > 20000
    );
$$;

create table public.field_guide_versions (
  id bigint generated always as identity primary key,
  version integer not null unique check (version > 0),
  title text not null check (length(btrim(title)) between 1 and 200),
  sections jsonb not null check (public.field_guide_sections_valid(sections)),
  requires_acknowledgement boolean not null default true,
  change_note text not null default '' check (length(change_note) <= 1000),
  published_by_user_id bigint not null references public.users(id) on delete restrict,
  published_at timestamptz not null default now()
);

create table public.field_guide_acknowledgements (
  id bigint generated always as identity primary key,
  version_id bigint not null references public.field_guide_versions(id) on delete restrict,
  user_id bigint not null references public.users(id) on delete restrict,
  technician_id bigint references public.technicians(id) on delete set null,
  acknowledged_at timestamptz not null default now(),
  constraint field_guide_acknowledgements_once unique (version_id, user_id)
);

-- "Who has not acknowledged version N" and "what did this user acknowledge".
create index field_guide_acknowledgements_user_idx on public.field_guide_acknowledgements (user_id, version_id);

create or replace function public.guard_field_guide_immutable()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- technician_id may only be cleared by the foreign key when a technician row is removed.
  -- Read through jsonb: PL/pgSQL does not short-circuit, and the versions table has no such column.
  if tg_op = 'UPDATE' and tg_table_name = 'field_guide_acknowledgements' then
    if to_jsonb(new)->'technician_id' = 'null'::jsonb
      and (to_jsonb(new) - 'technician_id') is not distinct from (to_jsonb(old) - 'technician_id') then
      return new;
    end if;
  end if;
  raise exception '% rows are immutable', tg_table_name using errcode = 'P0001';
end;
$$;

create trigger field_guide_versions_immutable
  before update or delete on public.field_guide_versions
  for each row execute function public.guard_field_guide_immutable();

create trigger field_guide_acknowledgements_immutable
  before update or delete on public.field_guide_acknowledgements
  for each row execute function public.guard_field_guide_immutable();

alter table public.field_guide_versions enable row level security;
alter table public.field_guide_acknowledgements enable row level security;
revoke all on public.field_guide_versions, public.field_guide_acknowledgements from public, anon, authenticated;
grant select, insert on public.field_guide_versions, public.field_guide_acknowledgements to service_role;

create or replace function public.field_guide_actor_has_role(p_user_id bigint, p_roles text[])
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1 from public.users u
    where u.id = p_user_id and u.status = 'active'
      and (u.role = any(p_roles) or exists (
        select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = any(p_roles)))
  );
$$;

create or replace function public.field_guide_version_json(p_version public.field_guide_versions)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'version', p_version.version,
    'title', p_version.title,
    'sections', p_version.sections,
    'requiresAcknowledgement', p_version.requires_acknowledgement,
    'changeNote', p_version.change_note,
    'publishedAt', p_version.published_at,
    'publishedByName', (select u.name from public.users u where u.id = p_version.published_by_user_id)
  );
$$;

-- The current guide for a technician, with when they acknowledged it (null if not yet).
-- Returns {"guide": null} when nothing has been published.
create or replace function public.read_current_field_guide(p_actor_user_id bigint)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  current_version public.field_guide_versions;
begin
  if not public.field_guide_actor_has_role(p_actor_user_id, array['technician']) then
    raise exception 'FIELD_GUIDE_ACTOR_INVALID';
  end if;
  select * into current_version from public.field_guide_versions order by version desc limit 1;
  if not found then
    return jsonb_build_object('guide', null, 'acknowledgedAt', null);
  end if;
  return jsonb_build_object(
    'guide', public.field_guide_version_json(current_version),
    'acknowledgedAt', (
      select a.acknowledged_at from public.field_guide_acknowledgements a
      where a.version_id = current_version.id and a.user_id = p_actor_user_id
    )
  );
end;
$$;

-- Acknowledges the current version. Repeating it is harmless and returns the first time.
create or replace function public.acknowledge_field_guide(
  p_actor_user_id bigint,
  p_version integer,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.field_guide_versions;
  latest integer;
  actor public.users;
  technician_row_id bigint;
  saved public.field_guide_acknowledgements;
  created boolean := false;
begin
  if not public.field_guide_actor_has_role(p_actor_user_id, array['technician']) then
    raise exception 'FIELD_GUIDE_ACTOR_INVALID';
  end if;
  select * into target from public.field_guide_versions where version = p_version;
  if not found then
    raise exception 'FIELD_GUIDE_NOT_FOUND';
  end if;
  select max(version) into latest from public.field_guide_versions;
  if target.version <> latest then
    raise exception 'FIELD_GUIDE_VERSION_STALE';
  end if;
  select id into technician_row_id from public.technicians where user_id = p_actor_user_id;

  insert into public.field_guide_acknowledgements (version_id, user_id, technician_id)
  values (target.id, p_actor_user_id, technician_row_id)
  on conflict on constraint field_guide_acknowledgements_once do nothing
  returning * into saved;
  created := found;
  if not created then
    select * into saved from public.field_guide_acknowledgements where version_id = target.id and user_id = p_actor_user_id;
  else
    select * into actor from public.users where id = p_actor_user_id;
    insert into public.audit_logs (
      event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
      target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
    ) values (
      'field_guide', p_actor_user_id, coalesce(actor.name, ''), coalesce(actor.email, ''), 'technician',
      'field_guide_version', target.version::text, 'field-guide-v' || target.version, 'acknowledge',
      '{}'::jsonb, jsonb_build_object('version', target.version, 'acknowledgedAt', saved.acknowledged_at),
      jsonb_build_object('workerRequestId', left(btrim(coalesce(p_worker_request_id, '')), 200)), '', ''
    );
  end if;
  return jsonb_build_object('version', target.version, 'acknowledgedAt', saved.acknowledged_at, 'created', created);
end;
$$;

-- Publishes the next version. p_expected_version is the version the editor started from
-- (0 when nothing was published), so two editors cannot silently overwrite each other.
create or replace function public.publish_field_guide(
  p_actor_user_id bigint,
  p_actor_role text,
  p_expected_version integer,
  p_title text,
  p_sections jsonb,
  p_requires_acknowledgement boolean,
  p_change_note text,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  latest integer;
  saved public.field_guide_versions;
  actor public.users;
begin
  if p_actor_role not in ('admin', 'operations_manager')
    or not public.field_guide_actor_has_role(p_actor_user_id, array[p_actor_role]) then
    raise exception 'FIELD_GUIDE_ACTOR_INVALID';
  end if;
  if length(btrim(coalesce(p_title, ''))) not between 1 and 200
    or length(coalesce(p_change_note, '')) > 1000
    or not coalesce(public.field_guide_sections_valid(p_sections), false) then
    raise exception 'FIELD_GUIDE_CONTENT_INVALID';
  end if;
  -- One publisher at a time; the unique version constraint is the backstop.
  perform pg_advisory_xact_lock(hashtext('public.publish_field_guide'));
  select coalesce(max(version), 0) into latest from public.field_guide_versions;
  if latest <> coalesce(p_expected_version, -1) then
    raise exception 'FIELD_GUIDE_VERSION_CONFLICT';
  end if;

  insert into public.field_guide_versions (version, title, sections, requires_acknowledgement, change_note, published_by_user_id)
  values (latest + 1, btrim(p_title), p_sections, coalesce(p_requires_acknowledgement, true), coalesce(p_change_note, ''), p_actor_user_id)
  returning * into saved;

  select * into actor from public.users where id = p_actor_user_id;
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
  ) values (
    'field_guide', p_actor_user_id, coalesce(actor.name, ''), coalesce(actor.email, ''), p_actor_role,
    'field_guide_version', saved.version::text, 'field-guide-v' || saved.version, 'publish',
    jsonb_build_object('version', latest), jsonb_build_object('version', saved.version, 'title', saved.title, 'sectionCount', jsonb_array_length(saved.sections)),
    jsonb_build_object('workerRequestId', left(btrim(coalesce(p_worker_request_id, '')), 200)), '', ''
  );
  return public.field_guide_version_json(saved);
end;
$$;

-- Management view: the current version in full and the history with acknowledgement counts.
create or replace function public.read_field_guide_admin(p_actor_user_id bigint, p_actor_role text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_actor_role not in ('admin', 'operations_manager')
    or not public.field_guide_actor_has_role(p_actor_user_id, array[p_actor_role]) then
    raise exception 'FIELD_GUIDE_ACTOR_INVALID';
  end if;
  return jsonb_build_object(
    'current', (select public.field_guide_version_json(v) from public.field_guide_versions v order by v.version desc limit 1),
    'versions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', v.version, 'title', v.title, 'changeNote', v.change_note, 'publishedAt', v.published_at,
        'publishedByName', (select u.name from public.users u where u.id = v.published_by_user_id),
        'acknowledgementCount', (select count(*) from public.field_guide_acknowledgements a where a.version_id = v.id)
      ) order by v.version desc)
      from public.field_guide_versions v
    ), '[]'::jsonb)
  );
end;
$$;

-- Every active technician account and whether it acknowledged the given version.
create or replace function public.read_field_guide_acknowledgements(p_actor_user_id bigint, p_actor_role text, p_version integer)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  target public.field_guide_versions;
begin
  if p_actor_role not in ('admin', 'operations_manager')
    or not public.field_guide_actor_has_role(p_actor_user_id, array[p_actor_role]) then
    raise exception 'FIELD_GUIDE_ACTOR_INVALID';
  end if;
  select * into target from public.field_guide_versions where version = p_version;
  if not found then
    raise exception 'FIELD_GUIDE_NOT_FOUND';
  end if;
  return jsonb_build_object(
    'version', target.version,
    'technicians', coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId', u.id, 'technicianId', t.id, 'name', coalesce(nullif(btrim(t.name), ''), u.name),
        'acknowledgedAt', a.acknowledged_at
      ) order by a.acknowledged_at nulls first, coalesce(nullif(btrim(t.name), ''), u.name), u.id)
      from public.users u
      left join public.technicians t on t.user_id = u.id
      left join public.field_guide_acknowledgements a on a.version_id = target.id and a.user_id = u.id
      where u.status = 'active'
        and (u.role = 'technician' or exists (
          select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'technician'))
    ), '[]'::jsonb)
  );
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'field_guide_sections_valid', 'guard_field_guide_immutable', 'field_guide_actor_has_role', 'field_guide_version_json',
      'read_current_field_guide', 'acknowledge_field_guide', 'publish_field_guide', 'read_field_guide_admin',
      'read_field_guide_acknowledgements'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    -- The check constraint and trigger run as the writing role (service_role), which needs them.
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
