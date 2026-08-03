create index if not exists idx_technicians_user_id
  on public.technicians(user_id)
  where user_id is not null;

create index if not exists idx_service_orders_technician_id_desc
  on public.service_orders(technician_id, id desc)
  where technician_id is not null;

create index if not exists idx_service_orders_unassigned_return_candidates
  on public.service_orders(id desc)
  where technician_id is null
    and (
      status in ('canceled', 'return_request')
      or return_phase in ('open', 'resolved', 'canceled')
    );
