alter table if exists public.users
  add column if not exists session_version integer not null default 1;

update public.users
set session_version = 1
where session_version is null;

create index if not exists idx_users_status_session_version
  on public.users(status, session_version);
