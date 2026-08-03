alter table if exists public.order_source_connections
  alter column auto_sync_enabled set default true;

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
on conflict (source_id) do update
set
  auto_sync_enabled = true,
  sync_interval_minutes = 30,
  status = case
    when public.order_source_connections.status = 'syncing' then public.order_source_connections.status
    else 'ready'
  end,
  last_sync_message = case
    when public.order_source_connections.status = 'syncing' then public.order_source_connections.last_sync_message
    else 'Automatic sync is enabled by default.'
  end,
  updated_at = now();
