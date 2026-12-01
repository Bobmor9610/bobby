-- Day-close reminder and general-manager summary (owner decision 2026-12-01, gap 8).
-- One row per (kind, operational_date) is the exactly-once claim shared by the Worker's
-- scheduled sender and the on-close sender: the Worker inserts with ON CONFLICT DO NOTHING
-- and only the inserting call sends. A failed send deletes its still-claimed row so a later
-- cron run retries. Worker only (service_role); no browser access and no policies.
create table if not exists public.day_close_notifications (
  kind text not null check (kind in ('day_close_reminder', 'day_close_summary')),
  operational_date date not null,
  status text not null default 'claimed' check (status in ('claimed', 'sent')),
  trigger_source text not null default '' check (length(trigger_source) <= 40),
  recipient_count integer not null default 0 check (recipient_count >= 0),
  delivered_count integer not null default 0 check (delivered_count >= 0),
  claimed_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (kind, operational_date)
);
alter table public.day_close_notifications enable row level security;
revoke all on table public.day_close_notifications from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.day_close_notifications to service_role;
