create table if not exists public.order_source_connections (
  source_id text primary key,
  display_name text not null default '',
  auto_sync_enabled boolean not null default true,
  sync_interval_minutes integer not null default 30,
  status text not null default 'ready',
  last_sync_at timestamptz,
  last_sync_message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_order_source_connections_status
  on public.order_source_connections(status);

insert into public.order_source_connections (
  source_id,
  display_name,
  auto_sync_enabled,
  sync_interval_minutes,
  status,
  last_sync_message
)
values (
  'zamil',
  'Zamil',
  true,
  30,
  'ready',
  'Automatic sync is enabled by default.'
)
on conflict (source_id) do nothing;

grant select, insert, update, delete on public.order_source_connections to service_role;
