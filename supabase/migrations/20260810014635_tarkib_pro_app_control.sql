create table if not exists public.tarkib_pro_app_control (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  message text not null default 'تم إيقاف تطبيق تركيب برو مؤقتاً من الإدارة.',
  min_version_name text not null default '',
  min_version_code integer not null default 0 check (min_version_code >= 0),
  check_interval_minutes integer not null default 360 check (check_interval_minutes between 15 and 10080),
  updated_by_email text not null default '',
  updated_at timestamptz not null default now()
);

insert into public.tarkib_pro_app_control (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.tarkib_pro_app_devices (
  device_id text primary key,
  allowed boolean not null default true,
  user_label text not null default '',
  user_email text not null default '',
  app_version_name text not null default '',
  app_version_code integer not null default 0 check (app_version_code >= 0),
  package_name text not null default 'com.tarkibpro.operations',
  manufacturer text not null default '',
  model text not null default '',
  android_sdk integer not null default 0 check (android_sdk >= 0),
  last_runtime_enabled boolean,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_ip text not null default '',
  last_user_agent text not null default '',
  updated_by_email text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_tarkib_pro_app_devices_last_seen
  on public.tarkib_pro_app_devices (last_seen_at desc);
create index if not exists idx_tarkib_pro_app_devices_user_email
  on public.tarkib_pro_app_devices (user_email);

create table if not exists public.tarkib_pro_app_events (
  id uuid primary key,
  event_type text not null,
  device_id text not null default '',
  user_label text not null default '',
  message text not null default '',
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_tarkib_pro_app_events_created_at
  on public.tarkib_pro_app_events (created_at desc);
create index if not exists idx_tarkib_pro_app_events_device_created
  on public.tarkib_pro_app_events (device_id, created_at desc);

alter table public.tarkib_pro_app_control enable row level security;
alter table public.tarkib_pro_app_devices enable row level security;
alter table public.tarkib_pro_app_events enable row level security;

revoke all on table public.tarkib_pro_app_control from anon, authenticated;
revoke all on table public.tarkib_pro_app_devices from anon, authenticated;
revoke all on table public.tarkib_pro_app_events from anon, authenticated;

grant all on table public.tarkib_pro_app_control to service_role;
grant all on table public.tarkib_pro_app_devices to service_role;
grant all on table public.tarkib_pro_app_events to service_role;
