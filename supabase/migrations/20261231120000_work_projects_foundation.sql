-- Work projects, foundation (design 2026-12-31): projects, areas, equipment types, sites,
-- contacts, lines, readiness storage, install records, history and command receipts.
--
-- The database holds the invariants, so no caller can break them:
--   * planned_qty - cancelled_qty >= installed quantity on every site line;
--   * no install on a cancelled or closed site, or beyond the remaining quantity;
--   * an install record is never edited, only voided once;
--   * a line's or record's site and equipment type belong to one project;
--   * history and command receipts are never changed or deleted;
--   * no application role may delete any work_* row.
--
-- All functions are SECURITY DEFINER with an empty search_path and executable only by
-- service_role after Worker authorization. Errors are stable codes (message = code):
--   WORK_QTY_BELOW_INSTALLED   planned less cancelled would fall below what is installed
--   WORK_SITE_NOT_OPEN         recording on a cancelled or closed site
--   WORK_INPUT_INVALID         editing a record other than voiding it once, or mixing projects

create table public.work_projects (
  id bigint generated always as identity primary key,
  name text not null check (length(btrim(name)) between 1 and 200),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  start_date date,
  target_date date check (target_date >= start_date),
  timezone text not null default 'Asia/Riyadh',
  next_site_code integer not null default 90001,
  version integer not null default 1,
  created_by bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by bigint references public.users(id) on delete restrict,
  cancel_reason text
);

-- The (id, project_id) keys below let children prove they belong to the same project.
create table public.work_areas (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 120),
  sort_order integer not null default 0,
  unique (project_id, name),
  unique (id, project_id)
);

create table public.work_equipment_types (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  code text not null check (code ~ '^[a-z][a-z0-9_]{1,31}$'),
  label_ar text not null check (length(btrim(label_ar)) between 1 and 60),
  default_daily_capacity integer not null check (default_daily_capacity > 0),
  unique (project_id, code),
  unique (id, project_id)
);

create table public.work_sites (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  area_id bigint not null,
  site_type text not null check (site_type in ('school', 'building', 'other')),
  site_code text not null check (length(btrim(site_code)) between 1 and 40),
  name text not null check (length(btrim(name)) between 1 and 200),
  normalized_name text not null,
  address text,
  latitude numeric(9,6),
  longitude numeric(9,6),
  location_precision text not null default 'unknown' check (location_precision in ('exact', 'approximate', 'unknown')),
  work_window text check (length(work_window) <= 120),
  notes text check (length(notes) <= 2000),
  lifecycle text not null default 'open' check (lifecycle in ('open', 'cancelled', 'closed')),
  lifecycle_at timestamptz,
  lifecycle_by bigint references public.users(id) on delete restrict,
  lifecycle_reason text,
  source text not null check (source in ('manual', 'excel', 'local_export')),
  version integer not null default 1,
  created_by bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  check ((latitude is null) = (longitude is null)),
  unique (project_id, site_code),
  unique (id, project_id),
  foreign key (area_id, project_id) references public.work_areas(id, project_id) on delete restrict
);

create table public.work_site_contacts (
  id bigint generated always as identity primary key,
  site_id bigint not null references public.work_sites(id) on delete restrict,
  role_label text not null check (length(btrim(role_label)) between 1 and 60),
  name text check (length(name) <= 120),
  -- A +966 number must be a Saudi mobile (5 + 8 digits) or landline (1 + 8 digits); another
  -- country's number is 8-15 digits and cannot start with 0 (no country code does).
  phone_e164 text check (phone_e164 ~ '^\+966(5\d{8}|1\d{8})$|^\+(?!966)[1-9]\d{7,14}$'),
  phone_display text check (length(phone_display) <= 40),
  sort_order integer not null default 0
);
create index work_site_contacts_site_idx on public.work_site_contacts (site_id);

create table public.work_site_lines (
  id bigint generated always as identity primary key,
  site_id bigint not null references public.work_sites(id) on delete restrict,
  equipment_type_id bigint not null references public.work_equipment_types(id) on delete restrict,
  planned_qty integer not null default 0 check (planned_qty >= 0),
  cancelled_qty integer not null default 0 check (cancelled_qty >= 0 and cancelled_qty <= planned_qty),
  unique (site_id, equipment_type_id)
);

-- Storage only; the readiness rules arrive with planning.
create table public.work_site_readiness (
  site_id bigint not null references public.work_sites(id) on delete restrict,
  condition_key text not null,
  state text not null default 'not_checked' check (state in ('not_checked', 'ok', 'missing', 'n_a')),
  set_by bigint references public.users(id) on delete restrict,
  set_at timestamptz,
  note text,
  primary key (site_id, condition_key)
);

-- A correction is a void plus a new record; quantities are never edited in place.
create table public.work_install_records (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  site_id bigint not null,
  equipment_type_id bigint not null,
  work_date date not null,
  qty integer not null check (qty > 0),
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  client_request_id text not null unique,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by bigint references public.users(id) on delete restrict,
  void_reason text,
  foreign key (site_id, project_id) references public.work_sites(id, project_id) on delete restrict,
  foreign key (equipment_type_id, project_id) references public.work_equipment_types(id, project_id) on delete restrict
);
create index work_install_records_line_idx on public.work_install_records (site_id, equipment_type_id)
  where voided_at is null;

create table public.work_site_events (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  site_id bigint references public.work_sites(id) on delete restrict,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  action text not null,
  before jsonb,
  after jsonb,
  reason text,
  created_at timestamptz not null default now()
);
create index work_site_events_site_idx on public.work_site_events (site_id, created_at);
create index work_site_events_project_idx on public.work_site_events (project_id, created_at);

create table public.work_command_receipts (
  request_id text primary key check (length(request_id) between 8 and 100),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  command text not null,
  body_hash text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create function public.work_actor_is_manager(p_user_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.users u
    where u.id = p_user_id and u.status = 'active'
      and (u.role in ('admin', 'operations_manager') or exists (
        select 1 from public.user_workspace_roles w
        where w.user_id = u.id and w.role in ('admin', 'operations_manager')))
  );
$$;

create function public.work_line_installed_qty(p_site_id bigint, p_equipment_type_id bigint)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(r.qty), 0)::integer from public.work_install_records r
  where r.site_id = p_site_id and r.equipment_type_id = p_equipment_type_id and r.voided_at is null;
$$;

create function public.work_guard_site_line()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.planned_qty - new.cancelled_qty < public.work_line_installed_qty(new.site_id, new.equipment_type_id) then
    raise exception 'WORK_QTY_BELOW_INSTALLED';
  end if;
  return new;
end;
$$;

create trigger work_site_lines_guard
  before update on public.work_site_lines
  for each row execute function public.work_guard_site_line();

create function public.work_guard_line_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.work_sites s join public.work_equipment_types e on e.project_id = s.project_id
    where s.id = new.site_id and e.id = new.equipment_type_id
  ) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  return new;
end;
$$;

create trigger work_site_lines_project_guard
  before insert or update of site_id, equipment_type_id on public.work_site_lines
  for each row execute function public.work_guard_line_project();

-- Sites and equipment types never change project, so lines cannot be mixed afterwards.
create function public.work_guard_project_fixed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.project_id is distinct from old.project_id then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  return new;
end;
$$;

create trigger work_sites_project_fixed
  before update of project_id on public.work_sites
  for each row execute function public.work_guard_project_fixed();

create trigger work_equipment_types_project_fixed
  before update of project_id on public.work_equipment_types
  for each row execute function public.work_guard_project_fixed();

create function public.work_guard_install_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  site_lifecycle text;
  line_remaining integer;
begin
  -- Site first, then line: a concurrent cancel or quantity change waits, or is waited for.
  select lifecycle into site_lifecycle from public.work_sites where id = new.site_id for share;
  if site_lifecycle is distinct from 'open' then
    raise exception 'WORK_SITE_NOT_OPEN';
  end if;
  select planned_qty - cancelled_qty into line_remaining from public.work_site_lines
  where site_id = new.site_id and equipment_type_id = new.equipment_type_id for update;
  -- A separate statement, so it sees records committed while we waited for the lock.
  if new.qty > coalesce(line_remaining, 0) - public.work_line_installed_qty(new.site_id, new.equipment_type_id) then
    raise exception 'WORK_QTY_BELOW_INSTALLED';
  end if;
  return new;
end;
$$;

create trigger work_install_records_guard
  before insert on public.work_install_records
  for each row execute function public.work_guard_install_record();

-- The only change a record allows is being voided, once, with who and why.
create function public.work_guard_install_void()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  void_columns constant text[] := array['voided_at', 'voided_by', 'void_reason'];
begin
  if old.voided_at is not null
    or new.voided_at is null or new.voided_by is null
    or length(btrim(coalesce(new.void_reason, ''))) not between 1 and 500
    or (to_jsonb(new) - void_columns) is distinct from (to_jsonb(old) - void_columns) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  return new;
end;
$$;

create trigger work_install_records_void_guard
  before update on public.work_install_records
  for each row execute function public.work_guard_install_void();

create function public.work_guard_immutable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception '% rows are immutable', tg_table_name using errcode = 'P0001';
end;
$$;

create trigger work_events_immutable
  before update or delete on public.work_site_events
  for each row execute function public.work_guard_immutable();

create trigger work_events_immutable
  before update or delete on public.work_command_receipts
  for each row execute function public.work_guard_immutable();

-- service_role is revoked first: default privileges may already give it delete and truncate.
do $$
declare t text;
begin
  foreach t in array array[
    'work_projects', 'work_areas', 'work_equipment_types', 'work_sites', 'work_site_contacts', 'work_site_lines',
    'work_site_readiness', 'work_install_records', 'work_site_events', 'work_command_receipts'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert on public.%I to service_role', t);
  end loop;
end;
$$;
grant update on public.work_projects, public.work_areas, public.work_equipment_types, public.work_sites,
  public.work_site_contacts, public.work_site_readiness to service_role;
-- Only these columns: moving a line or editing a recorded quantity would bypass the guards.
grant update (planned_qty, cancelled_qty) on public.work_site_lines to service_role;
grant update (voided_at, voided_by, void_reason) on public.work_install_records to service_role;

do $$
declare fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'work_actor_is_manager', 'work_line_installed_qty', 'work_guard_site_line', 'work_guard_install_record',
      'work_guard_install_void', 'work_guard_immutable', 'work_guard_line_project', 'work_guard_project_fixed'
    )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
