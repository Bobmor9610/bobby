create table if not exists public.sync_runs (
  id text primary key,
  source_id text not null references public.order_source_connections(source_id) on delete cascade,
  trigger text not null default 'automatic',
  status text not null default 'running',
  import_job_id text not null default '',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  fetched_count integer not null default 0,
  valid_count integer not null default 0,
  invalid_count integer not null default 0,
  inserted_count integer not null default 0,
  updated_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  message text not null default '',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'sync_runs_status_check'
      and conrelid = 'public.sync_runs'::regclass
  ) then
    alter table public.sync_runs
      add constraint sync_runs_status_check
      check (status in ('running', 'queued', 'completed', 'failed', 'skipped'));
  end if;
end $$;

create index if not exists idx_sync_runs_source_started
  on public.sync_runs(source_id, started_at desc);

create index if not exists idx_sync_runs_status_started
  on public.sync_runs(status, started_at desc);

create table if not exists public.sync_run_items (
  id bigserial primary key,
  run_id text not null references public.sync_runs(id) on delete cascade,
  source_id text not null,
  external_order_id text not null default '',
  external_work_order_id text not null default '',
  source_status text not null default '',
  resolved_task_date date,
  action text not null default 'observed',
  result text not null default 'pending',
  reason text not null default '',
  payload_hash text not null default '',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_sync_run_items_run_result
  on public.sync_run_items(run_id, result);

create index if not exists idx_sync_run_items_source_task_date
  on public.sync_run_items(source_id, resolved_task_date, result);

create index if not exists idx_sync_run_items_work_order
  on public.sync_run_items(source_id, external_work_order_id)
  where external_work_order_id <> '';

create index if not exists idx_sync_run_items_order
  on public.sync_run_items(source_id, external_order_id)
  where external_order_id <> '';

create table if not exists public.source_raw_orders (
  source_id text not null,
  external_order_id text not null default '',
  external_work_order_id text not null default '',
  source_status text not null default '',
  resolved_task_date date,
  payload_hash text not null,
  payload_json jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_run_id text not null default '',
  primary key (source_id, payload_hash)
);

create index if not exists idx_source_raw_orders_source_task_date
  on public.source_raw_orders(source_id, resolved_task_date, last_seen_at desc);

create index if not exists idx_source_raw_orders_work_order
  on public.source_raw_orders(source_id, external_work_order_id)
  where external_work_order_id <> '';

create index if not exists idx_source_raw_orders_order
  on public.source_raw_orders(source_id, external_order_id)
  where external_order_id <> '';

alter table public.sync_runs enable row level security;
alter table public.sync_run_items enable row level security;
alter table public.source_raw_orders enable row level security;

revoke all on table public.sync_runs from anon, authenticated;
revoke all on table public.sync_run_items from anon, authenticated;
revoke all on table public.source_raw_orders from anon, authenticated;

grant select, insert, update, delete on public.sync_runs to service_role;
grant select, insert, update, delete on public.sync_run_items to service_role;
grant usage, select on sequence public.sync_run_items_id_seq to service_role;
grant select, insert, update, delete on public.source_raw_orders to service_role;
