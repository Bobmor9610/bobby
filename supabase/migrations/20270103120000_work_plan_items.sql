-- Work projects, plan 3 (design 2026-12-31 §6, §7.4): plan items, the planning board's rows.
--
-- The database holds the invariants, so no caller can break them:
--   * an item's site, team and equipment type belong to its project;
--   * a draft is not approved, an approved item says who approved it, and a withdrawn item says
--     who withdrew it (and why, if it had been approved);
--   * an item has at most one successor;
--   * no application role may delete these rows.
-- Same access rules as 20261231120000_work_projects_foundation.sql.

create table public.work_plan_items (
  id bigint generated always as identity primary key,
  project_id bigint not null references public.work_projects(id) on delete restrict,
  site_id bigint not null,
  team_id bigint not null,
  equipment_type_id bigint not null,
  work_date date not null,
  qty integer not null check (qty between 1 and 10000),
  status text not null default 'draft' check (status in ('draft', 'approved', 'withdrawn')),
  source text not null default 'manual' check (source in ('manual', 'suggested')),
  -- A move creates a new item that points at the one it replaces.
  replaces_item_id bigint references public.work_plan_items(id) on delete restrict,
  version integer not null default 1,
  created_by bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  approved_by bigint references public.users(id) on delete restrict,
  approved_at timestamptz,
  withdrawn_by bigint references public.users(id) on delete restrict,
  withdrawn_at timestamptz,
  withdraw_reason text check (length(btrim(withdraw_reason)) between 1 and 500),
  updated_by bigint references public.users(id) on delete restrict,
  updated_at timestamptz,
  unique (id, project_id),
  foreign key (site_id, project_id) references public.work_sites(id, project_id) on delete restrict,
  foreign key (team_id, project_id) references public.work_project_teams(id, project_id) on delete restrict,
  foreign key (equipment_type_id, project_id) references public.work_equipment_types(id, project_id) on delete restrict,
  -- A withdrawn item keeps its approval, if it had one.
  constraint work_plan_items_approved_check check (
    num_nonnulls(approved_by, approved_at) in (0, 2)
    and (status <> 'draft' or approved_at is null)
    and (status <> 'approved' or approved_at is not null)
  ),
  constraint work_plan_items_withdrawn_check check (
    case when status = 'withdrawn' then num_nonnulls(withdrawn_by, withdrawn_at) = 2
      else num_nonnulls(withdrawn_by, withdrawn_at, withdraw_reason) = 0
    end
  ),
  constraint work_plan_items_reason_check check (
    status <> 'withdrawn' or approved_at is null or withdraw_reason is not null
  )
);
create unique index work_plan_items_replaces_idx on public.work_plan_items (replaces_item_id)
  where replaces_item_id is not null;
create index work_plan_items_project_date_idx on public.work_plan_items (project_id, work_date)
  where status <> 'withdrawn';
create index work_plan_items_team_date_idx on public.work_plan_items (team_id, work_date)
  where status <> 'withdrawn';
create index work_plan_items_site_idx on public.work_plan_items (site_id) where status <> 'withdrawn';

-- service_role is revoked first: default privileges may already give it delete and truncate.
alter table public.work_plan_items enable row level security;
revoke all on public.work_plan_items from public, anon, authenticated, service_role;
grant select, insert, update on public.work_plan_items to service_role;
