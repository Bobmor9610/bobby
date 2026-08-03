create table if not exists public.kumeeltech_app_control (
  id integer primary key check (id = 1),
  enabled boolean not null default true,
  message text not null default 'تم إيقاف التطبيق مؤقتاً من الإدارة.',
  min_version_name text not null default '',
  min_version_code integer not null default 0,
  weekly_check_interval_days integer not null default 7,
  updated_by_email text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.kumeeltech_app_control (id, enabled, message, weekly_check_interval_days)
values (1, true, 'تم إيقاف التطبيق مؤقتاً من الإدارة.', 7)
on conflict(id) do nothing;

create table if not exists public.kumeeltech_app_devices (
  device_id text primary key,
  allowed boolean not null default true,
  user_label text not null default '',
  app_version_name text not null default '',
  app_version_code integer not null default 0,
  package_name text not null default '',
  platform text not null default 'android',
  manufacturer text not null default '',
  model text not null default '',
  android_sdk integer not null default 0,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  last_ip text not null default '',
  last_user_agent text not null default '',
  updated_by_email text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_kumeeltech_app_devices_last_seen
  on public.kumeeltech_app_devices(last_seen_at desc);

create index if not exists idx_kumeeltech_app_devices_allowed
  on public.kumeeltech_app_devices(allowed, last_seen_at desc);

alter table public.kumeeltech_app_control enable row level security;
alter table public.kumeeltech_app_devices enable row level security;

revoke all on table public.kumeeltech_app_control from anon, authenticated;
revoke all on table public.kumeeltech_app_devices from anon, authenticated;

grant select, insert, update, delete on table public.kumeeltech_app_control to service_role;
grant select, insert, update, delete on table public.kumeeltech_app_devices to service_role;
