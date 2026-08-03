-- Repair preview branches whose migration history includes
-- 20260704040610 but whose cloned schema is missing those idempotent changes.
-- This version is intentionally ordered before 20260715023907, which creates
-- a unique index on external_work_order_id.

alter table if exists public.service_orders
  add column if not exists provider_id text not null default '',
  add column if not exists import_source text not null default '',
  add column if not exists external_order_id text not null default '',
  add column if not exists external_work_order_id text not null default '',
  add column if not exists zamil_status text not null default '',
  add column if not exists return_phase text not null default 'none',
  add column if not exists return_started_at text not null default '',
  add column if not exists return_deadline text not null default '',
  add column if not exists return_source text not null default '';

create index if not exists idx_service_orders_provider_id
  on public.service_orders(provider_id);

create index if not exists idx_service_orders_external_order_id
  on public.service_orders(external_order_id);

create index if not exists idx_service_orders_external_work_order_id
  on public.service_orders(external_work_order_id);

create index if not exists idx_service_orders_import_source
  on public.service_orders(import_source);

create index if not exists idx_service_orders_return_phase
  on public.service_orders(return_phase);

create index if not exists idx_service_orders_open_return_deadline
  on public.service_orders(return_deadline)
  where return_phase = 'open' and status <> 'canceled';

update public.service_orders
set
  import_source = case
    when coalesce(import_source, '') = '' then coalesce(nullif(source, ''), 'manual')
    else import_source
  end,
  external_order_id = case
    when coalesce(external_order_id, '') = '' then coalesce(nullif(request_number, ''), '')
    else external_order_id
  end,
  return_phase = case
    when coalesce(return_phase, '') = '' then 'none'
    else return_phase
  end;

alter table if exists public.import_job_chunks
  add column if not exists processing_at timestamptz,
  add column if not exists last_error text not null default '';

create index if not exists idx_import_job_chunks_unprocessed
  on public.import_job_chunks(job_id, chunk_index)
  where processed_at is null;

alter table if exists public.import_jobs
  add column if not exists source text not null default 'excel',
  add column if not exists provider_id text not null default '',
  add column if not exists import_source text not null default 'excel';

insert into public.user_workspace_roles (user_id, role)
select u.id, 'customer_service'
from public.users u
where lower(u.email) in ('customerservice@trkeebpro.com', 'customer-service@demo.local')
  and not exists (
    select 1
    from public.user_workspace_roles existing
    where existing.user_id = u.id
      and existing.role = 'customer_service'
  );

grant select, insert, update, delete on public.service_orders to service_role;
grant select, insert, update, delete on public.import_jobs to service_role;
grant select, insert, update, delete on public.import_job_chunks to service_role;
grant select, insert, update, delete on public.import_previews to service_role;

do $$
begin
  if to_regclass('public.customer_cases') is not null then
    grant select, insert, update, delete on public.customer_cases to service_role;
  end if;
end
$$;
