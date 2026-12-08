-- supabase/migrations/20261209091000_aw_requests.sql
-- Additional works v2 requests (owner spec 2026-12-03). November tables stay as they are and
-- become read-only after cut-over (technical plan 12أ, decision 1).

set lock_timeout = '5s';

create sequence public.aw_request_number_seq;

create table public.aw_requests (
  id bigint generated always as identity primary key,
  request_number text not null unique check (request_number ~ '^AWR-[0-9]{4}-[0-9]{6,}$'),
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  technician_id bigint not null references public.technicians(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  submitted_by_user_id bigint not null references public.users(id) on delete restrict,
  parent_request_id bigint references public.aw_requests(id) on delete restrict,
  buyer_kind text not null check (buyer_kind in ('individual', 'company')),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  branch_id bigint references public.customer_account_branches(id) on delete restrict,
  execution_site jsonb not null check (jsonb_typeof(execution_site) = 'object'),
  status text not null check (status in (
    'pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval',
    'ready_to_execute', 'execution_reported', 'execution_approved', 'closed',
    'canceled_before_payment', 'cancellation_pending_refund', 'canceled_refunded')),
  version integer not null default 1 check (version >= 1),
  catalog_version integer not null check (catalog_version >= 1),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  -- Ordered basis after approved discounts and custom prices (what the customer pays up front).
  net_total numeric(12,2) not null check (net_total >= 0),
  vat_total numeric(12,2) not null check (vat_total >= 0),
  gross_total numeric(12,2) not null check (gross_total >= 0),
  -- Final basis after execution review, refunds and corrections (what the external invoices must equal).
  final_net_total numeric(12,2) check (final_net_total >= 0),
  final_vat_total numeric(12,2) check (final_vat_total >= 0),
  final_gross_total numeric(12,2) check (final_gross_total >= 0),
  customer_confirmed_at timestamptz,
  price_locked_at timestamptz,
  cancellation_requested_at timestamptz,
  cancellation_request_reason text not null default '' check (length(cancellation_request_reason) <= 1000),
  cancel_reason text not null default '' check (length(cancel_reason) <= 1000),
  supply_date date,
  invoice_due_date date,
  closed_at timestamptz,
  closed_by_user_id bigint references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint aw_requests_gross check (gross_total = net_total + vat_total),
  constraint aw_requests_final_gross check (
    final_gross_total is null or (final_net_total is not null and final_vat_total is not null
      and final_gross_total = final_net_total + final_vat_total)),
  constraint aw_requests_company_account check (
    buyer_kind = 'individual' or customer_account_id is not null
    or status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_company_approval', 'canceled_before_payment')),
  constraint aw_requests_branch_needs_account check (branch_id is null or customer_account_id is not null),
  constraint aw_requests_locked_when_paid check (
    status in ('pricing_pending', 'awaiting_customer_confirmation', 'awaiting_payment', 'awaiting_company_approval', 'canceled_before_payment')
    or price_locked_at is not null),
  constraint aw_requests_closed_fields check ((status = 'closed') = (closed_at is not null and closed_by_user_id is not null))
);
create unique index aw_requests_one_open_root_per_order on public.aw_requests (service_order_id)
  where parent_request_id is null and status not in ('closed', 'canceled_before_payment', 'canceled_refunded');
create index aw_requests_order_idx on public.aw_requests (service_order_id, id);
create index aw_requests_status_idx on public.aw_requests (status, id desc);
create index aw_requests_contractor_idx on public.aw_requests (contractor_technician_id, id desc);
create index aw_requests_technician_idx on public.aw_requests (technician_id, id desc);
create index aw_requests_account_idx on public.aw_requests (customer_account_id, id desc) where customer_account_id is not null;
create index aw_requests_parent_idx on public.aw_requests (parent_request_id) where parent_request_id is not null;

create table public.aw_request_lines (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  line_no smallint not null check (line_no between 1 and 20),
  catalog_item_id bigint references public.additional_work_catalog_items(id) on delete restrict,
  label_ar text not null check (length(btrim(label_ar)) between 1 and 300),
  label_en text not null default '' check (length(label_en) <= 300),
  unit_ar text not null check (length(btrim(unit_ar)) between 1 and 60),
  unit_en text not null default '' check (length(unit_en) <= 60),
  pricing_kind text not null check (pricing_kind in ('list', 'custom')),
  list_unit_price numeric(12,2) check (list_unit_price >= 0),     -- snapshot of the catalog price (VAT-exclusive)
  custom_unit_price numeric(12,2) check (custom_unit_price >= 0), -- set by the accountant only
  ordered_quantity numeric(10,2) not null check (ordered_quantity > 0),
  executed_quantity numeric(10,2) check (executed_quantity >= 0),
  canceled_quantity numeric(10,2) not null default 0 check (canceled_quantity >= 0),
  corrected_quantity numeric(10,2) not null default 0 check (corrected_quantity >= 0),
  shortfall_reason text not null default '' check (length(shortfall_reason) <= 500),
  discount_requested numeric(12,2) not null default 0 check (discount_requested >= 0),
  discount_reason text not null default '' check (length(discount_reason) <= 500),
  discount_status text not null default 'none' check (discount_status in ('none', 'pending', 'approved', 'rejected')),
  discount_approved numeric(12,2) not null default 0 check (discount_approved >= 0),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  line_net numeric(12,2) not null check (line_net >= 0),
  line_vat numeric(12,2) not null check (line_vat >= 0),
  line_gross numeric(12,2) not null check (line_gross >= 0),
  unique (request_id, line_no),
  constraint aw_request_lines_pricing check (
    (pricing_kind = 'list' and catalog_item_id is not null and list_unit_price is not null and custom_unit_price is null)
    or (pricing_kind = 'custom' and catalog_item_id is null and list_unit_price is null)),
  constraint aw_request_lines_discount_requested check (
    (discount_status = 'none') = (discount_requested = 0) and (discount_requested = 0 or length(btrim(discount_reason)) > 0)),
  constraint aw_request_lines_discount_approved check (
    (discount_status = 'approved' and discount_approved = discount_requested) or (discount_status <> 'approved' and discount_approved = 0)),
  constraint aw_request_lines_discount_cap check (
    discount_requested <= round(ordered_quantity * coalesce(list_unit_price, custom_unit_price, 0), 2)),
  constraint aw_request_lines_gross check (line_gross = line_net + line_vat),
  constraint aw_request_lines_quantities check (
    executed_quantity is null or executed_quantity + canceled_quantity = ordered_quantity),
  constraint aw_request_lines_correction check (corrected_quantity <= coalesce(executed_quantity, 0)),
  constraint aw_request_lines_shortfall check (canceled_quantity = 0 or length(btrim(shortfall_reason)) > 0)
);
create index aw_request_lines_catalog_idx on public.aw_request_lines (catalog_item_id) where catalog_item_id is not null;

create table public.aw_pricing_decisions (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  line_id bigint not null references public.aw_request_lines(id) on delete restrict,
  decision text not null check (decision in ('discount_approved', 'discount_rejected', 'custom_priced')),
  amount numeric(12,2) not null check (amount >= 0),
  note text not null default '' check (length(note) <= 1000),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index aw_pricing_decisions_request_idx on public.aw_pricing_decisions (request_id, id);

create table public.aw_company_approvals (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  representative_name text not null check (length(btrim(representative_name)) between 2 and 200),
  approved_gross numeric(12,2) not null check (approved_gross > 0),
  reference text not null check (length(btrim(reference)) between 2 and 200),
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  confirmed_at timestamptz not null default now()
);

create table public.aw_execution_reports (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  report_no smallint not null check (report_no >= 1),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  reported_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (request_id, report_no)
);

create table public.aw_quantity_corrections (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  lines jsonb not null check (jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 20),
  net_amount numeric(12,2) not null check (net_amount >= 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  gross_amount numeric(12,2) not null check (gross_amount > 0 and gross_amount = net_amount + vat_amount),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index aw_quantity_corrections_request_idx on public.aw_quantity_corrections (request_id, id);

-- External invoice references (decision 15). RentIT records, never issues.
create table public.aw_external_invoices (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  kind text not null check (kind in ('invoice', 'credit_note')),
  number text not null check (length(btrim(number)) between 1 and 60),
  issue_date date not null,
  gross_amount numeric(12,2) not null check (gross_amount > 0),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  receipt_id bigint,                -- FK added in 20261209092000 (receipts table)
  refund_id bigint,                 -- FK added in 20261209092000 (refunds table)
  correction_id bigint unique references public.aw_quantity_corrections(id) on delete restrict,
  original_invoice_id bigint references public.aw_external_invoices(id) on delete restrict,
  delivered_to text not null default '' check (length(delivered_to) <= 300),
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  recorded_at timestamptz not null default now(),
  unique (kind, number),
  constraint aw_external_invoices_credit_links check (
    (kind = 'invoice' and original_invoice_id is null and correction_id is null and refund_id is null)
    or (kind = 'credit_note' and original_invoice_id is not null and ((correction_id is null) <> (refund_id is null))))
);
create unique index aw_external_invoices_one_invoice_per_request on public.aw_external_invoices (request_id)
  where kind = 'invoice';
create unique index aw_external_invoices_one_note_per_refund on public.aw_external_invoices (refund_id)
  where refund_id is not null;
create index aw_external_invoices_original_idx on public.aw_external_invoices (original_invoice_id) where original_invoice_id is not null;
create index aw_external_invoices_receipt_idx on public.aw_external_invoices (receipt_id) where receipt_id is not null;
create index aw_external_invoices_account_idx on public.aw_external_invoices (customer_account_id, id)
  where customer_account_id is not null;

create table public.aw_request_events (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  action text not null check (length(action) between 3 and 64),
  from_status text,
  to_status text,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  note text not null default '' check (length(note) <= 1000),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index aw_request_events_request_idx on public.aw_request_events (request_id, id);

-- Guards ---------------------------------------------------------------------

create or replace function public.guard_aw_request_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  allowed constant text[] := array[
    'pricing_pending>awaiting_customer_confirmation', 'pricing_pending>awaiting_payment',
    'pricing_pending>awaiting_company_approval', 'pricing_pending>canceled_before_payment',
    'awaiting_customer_confirmation>awaiting_payment', 'awaiting_customer_confirmation>awaiting_company_approval',
    'awaiting_customer_confirmation>canceled_before_payment',
    'awaiting_payment>ready_to_execute', 'awaiting_payment>canceled_before_payment',
    'awaiting_company_approval>ready_to_execute', 'awaiting_company_approval>canceled_before_payment',
    'ready_to_execute>execution_reported', 'ready_to_execute>cancellation_pending_refund',
    'ready_to_execute>canceled_before_payment',
    'execution_reported>execution_approved', 'execution_reported>ready_to_execute', 'execution_approved>closed',
    'cancellation_pending_refund>canceled_refunded'];
begin
  if tg_op = 'DELETE' then
    raise exception 'aw_requests rows are never deleted' using errcode = 'P0001';
  end if;
  if new.version <> old.version + 1 then
    raise exception 'aw_requests version must advance by exactly one' using errcode = 'P0001';
  end if;
  if (new.id, new.request_number, new.service_order_id, new.technician_id, new.contractor_technician_id,
      new.submitted_by_user_id, new.parent_request_id, new.buyer_kind, new.catalog_version, new.vat_rate, new.created_at)
     is distinct from
     (old.id, old.request_number, old.service_order_id, old.technician_id, old.contractor_technician_id,
      old.submitted_by_user_id, old.parent_request_id, old.buyer_kind, old.catalog_version, old.vat_rate, old.created_at) then
    raise exception 'aw_requests identity columns are immutable' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not ((old.status || '>' || new.status) = any(allowed)) then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  if old.price_locked_at is not null
     and (new.net_total, new.vat_total, new.gross_total, new.price_locked_at, new.customer_account_id, new.branch_id)
     is distinct from (old.net_total, old.vat_total, old.gross_total, old.price_locked_at, old.customer_account_id, old.branch_id) then
    raise exception 'AW_PRICE_LOCKED' using errcode = 'PT409';
  end if;
  if old.status in ('closed', 'canceled_before_payment', 'canceled_refunded') then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger aw_requests_guard before update or delete on public.aw_requests
  for each row execute function public.guard_aw_request_transition();

-- Price and discount columns of a line freeze once the request is paid/approved (price_locked_at).
create or replace function public.guard_aw_request_line()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare locked timestamptz; req_status text;
begin
  if tg_op = 'DELETE' then
    raise exception 'aw_request_lines rows are never deleted' using errcode = 'P0001';
  end if;
  if (new.id, new.request_id, new.line_no, new.catalog_item_id, new.pricing_kind, new.list_unit_price,
      new.ordered_quantity, new.discount_requested, new.discount_reason, new.vat_rate)
     is distinct from
     (old.id, old.request_id, old.line_no, old.catalog_item_id, old.pricing_kind, old.list_unit_price,
      old.ordered_quantity, old.discount_requested, old.discount_reason, old.vat_rate) then
    raise exception 'aw_request_lines identity, list price, quantity and requested discount are immutable' using errcode = 'P0001';
  end if;
  select price_locked_at, status into locked, req_status from public.aw_requests where id = new.request_id;
  if req_status in ('closed', 'canceled_before_payment', 'canceled_refunded') then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  if locked is not null and (new.custom_unit_price, new.discount_status, new.discount_approved, new.line_net, new.line_vat, new.line_gross)
     is distinct from (old.custom_unit_price, old.discount_status, old.discount_approved, old.line_net, old.line_vat, old.line_gross) then
    raise exception 'AW_PRICE_LOCKED' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger aw_request_lines_guard before update or delete on public.aw_request_lines
  for each row execute function public.guard_aw_request_line();

create or replace function public.guard_aw_request_line_insert()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare locked timestamptz; req_status text;
begin
  select price_locked_at, status into locked, req_status from public.aw_requests where id = new.request_id;
  if locked is not null or req_status in ('closed', 'canceled_before_payment', 'canceled_refunded') then
    raise exception 'AW_PRICE_LOCKED' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger aw_request_lines_guard_insert before insert on public.aw_request_lines
  for each row execute function public.guard_aw_request_line_insert();

create or replace function public.guard_aw_external_invoice_account()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare req_account bigint;
begin
  select customer_account_id into req_account from public.aw_requests where id = new.request_id;
  if new.customer_account_id is distinct from req_account then
    raise exception 'AW_INVOICE_ACCOUNT_MISMATCH' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger aw_external_invoices_account_guard before insert on public.aw_external_invoices
  for each row execute function public.guard_aw_external_invoice_account();

create trigger aw_pricing_decisions_append_only before update or delete on public.aw_pricing_decisions
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_company_approvals_append_only before update or delete on public.aw_company_approvals
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_execution_reports_append_only before update or delete on public.aw_execution_reports
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_quantity_corrections_append_only before update or delete on public.aw_quantity_corrections
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_external_invoices_append_only before update or delete on public.aw_external_invoices
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_request_events_append_only before update or delete on public.aw_request_events
  for each row execute function public.guard_aw_finance_append_only();

-- Access ---------------------------------------------------------------------
alter table public.aw_requests enable row level security;
alter table public.aw_request_lines enable row level security;
alter table public.aw_pricing_decisions enable row level security;
alter table public.aw_company_approvals enable row level security;
alter table public.aw_execution_reports enable row level security;
alter table public.aw_quantity_corrections enable row level security;
alter table public.aw_external_invoices enable row level security;
alter table public.aw_request_events enable row level security;

revoke all on
  public.aw_requests, public.aw_request_lines, public.aw_pricing_decisions, public.aw_company_approvals,
  public.aw_execution_reports, public.aw_quantity_corrections, public.aw_external_invoices, public.aw_request_events
from public, anon, authenticated, service_role;
revoke all on sequence
  public.aw_request_number_seq, public.aw_requests_id_seq, public.aw_request_lines_id_seq,
  public.aw_pricing_decisions_id_seq, public.aw_company_approvals_id_seq, public.aw_execution_reports_id_seq,
  public.aw_quantity_corrections_id_seq, public.aw_external_invoices_id_seq, public.aw_request_events_id_seq
from public, anon, authenticated, service_role;

grant select, insert, update on public.aw_requests to service_role;
grant select, insert, update on public.aw_request_lines to service_role;
grant select, insert on public.aw_pricing_decisions, public.aw_company_approvals, public.aw_execution_reports,
  public.aw_quantity_corrections, public.aw_external_invoices, public.aw_request_events to service_role;
grant usage, select on sequence
  public.aw_request_number_seq, public.aw_requests_id_seq, public.aw_request_lines_id_seq,
  public.aw_pricing_decisions_id_seq, public.aw_company_approvals_id_seq, public.aw_execution_reports_id_seq,
  public.aw_quantity_corrections_id_seq, public.aw_external_invoices_id_seq, public.aw_request_events_id_seq
to service_role;

do $$
begin
  revoke all on function public.guard_aw_request_transition() from public, anon, authenticated;
  revoke all on function public.guard_aw_request_line() from public, anon, authenticated;
  revoke all on function public.guard_aw_request_line_insert() from public, anon, authenticated;
  revoke all on function public.guard_aw_external_invoice_account() from public, anon, authenticated;
end;
$$;
