alter table public.service_orders
  add column if not exists warehouse_received_at timestamptz,
  add column if not exists warehouse_received_by_user_id bigint references public.users(id) on delete set null;

create index if not exists idx_service_orders_warehouse_receipt
  on public.service_orders (technician_id, warehouse_received_at)
  where warehouse_received_at is not null;

comment on column public.service_orders.warehouse_received_at is
  'Time the regional technician manager confirmed that the physical order was received from the warehouse.';

comment on column public.service_orders.warehouse_received_by_user_id is
  'Application user who last confirmed warehouse receipt.';
