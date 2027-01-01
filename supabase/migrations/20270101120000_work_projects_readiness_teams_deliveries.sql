-- Work projects, plan 2 (design 2026-12-31 §6, §8): readiness settings and overrides,
-- technician-manager teams with their daily capacity, and AC deliveries.
--
-- The database holds the invariants, so no caller can break them:
--   * only known conditions are mandatory, each once; derived conditions are never stored;
--   * an override always says why, who and when;
--   * one team per project and technician manager, and it never changes project;
--   * a team capacity or a delivery never mixes two projects;
--   * a delivery's received quantity, date and reason match its status;
--   * no application role may delete these rows.
-- Same error codes and access rules as 20261231120000_work_projects_foundation.sql.

-- The mandatory set defaults to Tarkeeb Pro's, for new and existing projects.
alter table public.work_projects
  add column readiness_mandatory text[] not null
    default '{access_confirmed,install_date_agreed,ac_delivered,qty_available,no_blocking_issue}'
    constraint work_projects_readiness_mandatory_check check (
      readiness_mandatory <@ array['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available',
        'location_understood', 'removal_permitted', 'materials_available', 'no_blocking_issue']
      and cardinality(array_positions(readiness_mandatory, 'access_confirmed')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'install_date_agreed')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'ac_delivered')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'qty_available')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'location_understood')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'removal_permitted')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'materials_available')) <= 1
      and cardinality(array_positions(readiness_mandatory, 'no_blocking_issue')) <= 1
    );

alter table public.work_sites
  add column readiness_override_reason text check (length(btrim(readiness_override_reason)) between 1 and 500),
  add column readiness_override_by bigint references public.users(id) on delete restrict,
  add column readiness_override_at timestamptz,
  add constraint work_sites_readiness_override_check check (
    num_nonnulls(readiness_override_reason, readiness_override_by, readiness_override_at) in (0, 3)
  );

-- ac_delivered and no_blocking_issue are derived when read.
alter table public.work_site_readiness
  add constraint work_site_readiness_condition_key_check check (condition_key in (
    'access_confirmed', 'install_date_agreed', 'qty_available', 'location_understood', 'removal_permitted',
    'materials_available'));

-- Members are read live from public.technicians, never copied here.
create table public.work_project_teams (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  manager_technician_id bigint not null references public.technicians(id) on delete restrict,
  active boolean not null default true,
  version integer not null default 1,
  created_by bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz,
  deactivated_by bigint references public.users(id) on delete restrict,
  deactivate_reason text check (length(btrim(deactivate_reason)) between 1 and 500),
  unique (project_id, manager_technician_id),
  unique (id, project_id)
);
create index work_project_teams_manager_idx on public.work_project_teams (manager_technician_id);

create trigger work_project_teams_project_fixed
  before update of project_id on public.work_project_teams
  for each row execute function public.work_guard_project_fixed();

-- Overrides only; without a row the equipment type's default_daily_capacity applies.
create table public.work_team_capacities (
  team_id bigint not null references public.work_project_teams(id) on delete restrict,
  equipment_type_id bigint not null references public.work_equipment_types(id) on delete restrict,
  daily_capacity integer not null check (daily_capacity between 1 and 100),
  primary key (team_id, equipment_type_id)
);

create function public.work_guard_capacity_project()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.work_project_teams t join public.work_equipment_types e on e.project_id = t.project_id
    where t.id = new.team_id and e.id = new.equipment_type_id
  ) then
    raise exception 'WORK_INPUT_INVALID';
  end if;
  return new;
end;
$$;
revoke all on function public.work_guard_capacity_project() from public, anon, authenticated;
grant execute on function public.work_guard_capacity_project() to service_role;

create trigger work_team_capacities_project_guard
  before insert or update of team_id, equipment_type_id on public.work_team_capacities
  for each row execute function public.work_guard_capacity_project();

create table public.work_deliveries (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  site_id bigint not null,
  equipment_type_id bigint not null,
  qty integer not null check (qty between 1 and 10000),
  received_qty integer,
  planned_date date,
  delivered_at timestamptz,
  status text not null default 'scheduled'
    check (status in ('scheduled', 'in_transit', 'delivered', 'partial', 'problem', 'cancelled')),
  vehicle text check (length(vehicle) <= 60),
  driver text check (length(driver) <= 120),
  reference_number text check (length(reference_number) <= 60),
  receiving_person text check (length(receiving_person) <= 120),
  note text check (length(note) <= 1000),
  status_reason text check (length(btrim(status_reason)) between 1 and 500),
  version integer not null default 1,
  created_by bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_by bigint references public.users(id) on delete restrict,
  updated_at timestamptz,
  foreign key (site_id, project_id) references public.work_sites(id, project_id) on delete restrict,
  foreign key (equipment_type_id, project_id) references public.work_equipment_types(id, project_id) on delete restrict,
  -- The null tests matter: a check that evaluates to null would pass.
  constraint work_deliveries_received_check check (
    case status
      when 'delivered' then received_qty is not null and received_qty = qty and delivered_at is not null
      when 'partial' then received_qty is not null and received_qty >= 1 and received_qty < qty
        and delivered_at is not null
      else received_qty is null and delivered_at is null
    end
  ),
  constraint work_deliveries_reason_check check (status not in ('problem', 'cancelled') or status_reason is not null)
);
create index work_deliveries_site_idx on public.work_deliveries (site_id);
create index work_deliveries_project_status_idx on public.work_deliveries (project_id, status);
-- The project's delivery list: newest planned date first, no date first.
create index work_deliveries_project_planned_idx
  on public.work_deliveries (project_id, planned_date desc nulls first, id desc);

-- service_role is revoked first: default privileges may already give it delete and truncate.
do $$
declare t text;
begin
  foreach t in array array['work_project_teams', 'work_team_capacities', 'work_deliveries'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update on public.%I to service_role', t);
  end loop;
end;
$$;
