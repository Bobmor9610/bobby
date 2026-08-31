create index if not exists idx_service_orders_manual_scheduled_task
  on public.service_orders (scheduled_date, id)
  where import_method_code = 'manual' and scheduled_date is not null;

create index if not exists idx_service_orders_manual_preferred_task
  on public.service_orders (preferred_date, id)
  where import_method_code = 'manual' and scheduled_date is null and preferred_date is not null;

create index if not exists idx_service_orders_manual_created_task
  on public.service_orders (created_at, id)
  where import_method_code = 'manual' and scheduled_date is null and preferred_date is null;
