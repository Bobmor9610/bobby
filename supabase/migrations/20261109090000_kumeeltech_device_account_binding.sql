-- Binds a KumeelTech installation to the account whose session last checked its status.
-- Written only by the Worker from a server-validated session, never from the request body.
alter table public.kumeeltech_app_devices
  add column if not exists last_user_id bigint references public.users(id) on delete set null,
  add column if not exists last_bound_at timestamptz;

create index if not exists idx_kumeeltech_app_devices_last_user
  on public.kumeeltech_app_devices(last_user_id)
  where last_user_id is not null;
