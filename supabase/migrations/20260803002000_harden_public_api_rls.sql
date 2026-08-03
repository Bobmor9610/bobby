-- Deny direct PostgREST table access by default. The application reaches
-- these tables through the Cloudflare Worker using the service_role key,
-- which bypasses RLS. Add narrowly scoped policies in a later migration if
-- a direct authenticated-client data flow is introduced.

alter table if exists public.bookings enable row level security;
alter table if exists public.zamil_orders enable row level security;
alter table if exists public.users enable row level security;
alter table if exists public.user_workspace_roles enable row level security;
alter table if exists public.products enable row level security;
alter table if exists public.fcm_device_tokens enable row level security;
alter table if exists public.service_time_standards enable row level security;
alter table if exists public.technicians enable row level security;
alter table if exists public.service_order_archives enable row level security;
alter table if exists public.service_orders enable row level security;
alter table if exists public.service_order_photos enable row level security;
alter table if exists public.notifications enable row level security;
alter table if exists public.push_subscriptions enable row level security;
alter table if exists public.desktop_license_apps enable row level security;
alter table if exists public.desktop_license_devices enable row level security;
alter table if exists public.import_job_chunks enable row level security;
alter table if exists public.footer_settings enable row level security;
alter table if exists public.home_settings enable row level security;
alter table if exists public.internal_area_clusters enable row level security;
alter table if exists public.audit_logs enable row level security;
alter table if exists public.import_jobs enable row level security;
alter table if exists public.import_previews enable row level security;
alter table if exists public.whatsapp_messages enable row level security;
alter table if exists public.order_source_connections enable row level security;

alter function public.set_updated_at() set search_path = pg_catalog, public;
