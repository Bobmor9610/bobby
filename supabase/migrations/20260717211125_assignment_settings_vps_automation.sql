create table if not exists public.assignment_settings (
  id bigint primary key,
  settings_json text not null default '{}',
  updated_at timestamptz not null default now(),
  constraint assignment_settings_singleton check (id = 1)
);

alter table public.assignment_settings enable row level security;

revoke all on table public.assignment_settings from anon, authenticated;
grant select, insert, update on table public.assignment_settings to service_role;

insert into public.assignment_settings (id, settings_json)
values (
  1,
  '{"enabled":false,"executionMode":"manual","automationIntervalMinutes":15,"runOnNewOrders":true,"mode":"excel_code","dateRange":"today_tomorrow","respectAreaAvailability":true,"respectDailyCapacity":true,"allowOverCapacityFallback":false,"reviewUncertainMatches":true,"strictness":"balanced","priorityOrder":["exact_district","nearby_cluster","city_coverage","remaining_capacity","lowest_load"],"lastAutomaticRunAt":"","lastAutomaticRunStatus":"never","lastAutomaticRunError":"","lastAutomaticRunSummary":null,"updatedAt":""}'
)
on conflict (id) do nothing;

comment on table public.assignment_settings is
  'Singleton configuration and runtime status for manual and VPS smart assignment.';
