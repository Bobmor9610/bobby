-- Provider snapshots are separate from operational audit entries and free-text notes.
alter table public.service_orders add column zamil_history_json jsonb not null default '{}'::jsonb
  check (jsonb_typeof(zamil_history_json)='object' and octet_length(zamil_history_json::text)<=524288);
comment on column public.service_orders.zamil_history_json is 'Bounded Zamil status/chat snapshot, source identifiers, sync time and explicit review metadata. Backend writes only.';
