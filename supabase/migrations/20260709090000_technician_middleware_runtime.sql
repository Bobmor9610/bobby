create table if not exists public.app_runtime_flags (
  flag_key text primary key,
  flag_value text not null default '',
  description text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.technician_app_audit_events (
  id text primary key,
  event_type text not null,
  action text not null,
  work_order_id text not null default '',
  actor_label text not null default 'technician_app',
  before_json jsonb,
  after_json jsonb,
  metadata_json jsonb not null default '{}'::jsonb,
  ip_address text not null default '',
  user_agent text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_technician_app_audit_work_order on public.technician_app_audit_events(work_order_id);
create index if not exists idx_technician_app_audit_created_at on public.technician_app_audit_events(created_at);

create table if not exists public.technician_app_sync_queue (
  id text primary key,
  work_order_id text not null,
  action text not null,
  payload_json jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  attempts integer not null default 0,
  max_attempts integer not null default 12,
  next_attempt_at timestamptz not null default now(),
  last_error text not null default '',
  zamil_response_json jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists idx_technician_app_sync_status_next_attempt on public.technician_app_sync_queue(status, next_attempt_at);
create index if not exists idx_technician_app_sync_work_order on public.technician_app_sync_queue(work_order_id);

alter table public.app_runtime_flags enable row level security;
alter table public.technician_app_audit_events enable row level security;
alter table public.technician_app_sync_queue enable row level security;

revoke all on table public.app_runtime_flags from anon, authenticated;
revoke all on table public.technician_app_audit_events from anon, authenticated;
revoke all on table public.technician_app_sync_queue from anon, authenticated;
