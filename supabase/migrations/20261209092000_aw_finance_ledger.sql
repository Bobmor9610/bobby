-- supabase/migrations/20261209092000_aw_finance_ledger.sql
-- Three independent records per request (spec, contractor section): customer collection,
-- contractor remittance, company payout to the contractor. Balances are never stored where they
-- could drift: available = movement amount - allocations - refunds, computed under row locks.

set lock_timeout = '5s';

create table public.finance_bank_transactions (
  id bigint generated always as identity primary key,
  direction text not null check (direction in ('in', 'out')),
  value_date date not null,
  amount numeric(12,2) not null check (amount > 0),
  bank_reference text not null check (length(btrim(bank_reference)) between 2 and 120),
  counterparty text not null default '' check (length(counterparty) <= 300),
  purpose text not null check (purpose in ('customer_receipt', 'contractor_remittance', 'contractor_payout', 'customer_refund', 'unknown')),
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  contractor_technician_id bigint references public.technicians(id) on delete restrict,
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  recorded_at timestamptz not null default now(),
  unique (bank_reference, value_date, amount, direction),
  constraint finance_bank_transactions_purpose_direction check (
    (purpose in ('customer_receipt', 'contractor_remittance') and direction = 'in')
    or (purpose in ('contractor_payout', 'customer_refund') and direction = 'out')
    or purpose = 'unknown'),
  constraint finance_bank_transactions_contractor check (
    purpose not in ('contractor_remittance', 'contractor_payout') or contractor_technician_id is not null)
);
create index finance_bank_transactions_value_idx on public.finance_bank_transactions (value_date desc, id desc);
create index finance_bank_transactions_account_idx on public.finance_bank_transactions (customer_account_id, id)
  where customer_account_id is not null;

create table public.finance_customer_receipts (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  method text not null check (method in ('contractor_collected', 'direct_transfer')),
  amount numeric(12,2) not null check (amount > 0),
  received_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  late_recording boolean not null,
  received_by_technician_id bigint references public.technicians(id) on delete restrict,
  recorded_by_user_id bigint not null references public.users(id) on delete restrict,
  status text not null check (status in ('recorded', 'verified')),
  verified_at timestamptz,
  verified_by_user_id bigint references public.users(id) on delete restrict,
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  version integer not null default 1 check (version >= 1),
  constraint finance_customer_receipts_method_fields check (
    (method = 'contractor_collected' and received_by_technician_id is not null)
    or (method = 'direct_transfer' and bank_transaction_id is not null and status = 'verified')),
  constraint finance_customer_receipts_verified_fields check (
    (status = 'verified') = (verified_at is not null and verified_by_user_id is not null))
);
create index finance_customer_receipts_request_idx on public.finance_customer_receipts (request_id);
create unique index finance_customer_receipts_one_per_request on public.finance_customer_receipts (request_id)
  where status in ('recorded', 'verified');

alter table public.aw_external_invoices
  add constraint aw_external_invoices_receipt_fk foreign key (receipt_id)
  references public.finance_customer_receipts(id) on delete restrict;

create table public.finance_allocations (
  id bigint generated always as identity primary key,
  allocation_group uuid not null,
  source_kind text not null check (source_kind in ('bank_transaction', 'credit_note')),
  source_id bigint not null,
  external_invoice_id bigint not null references public.aw_external_invoices(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  allocated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index finance_allocations_invoice_idx on public.finance_allocations (external_invoice_id);
create index finance_allocations_source_idx on public.finance_allocations (source_kind, source_id);
create index finance_allocations_group_idx on public.finance_allocations (allocation_group);

create table public.finance_refunds (
  id bigint generated always as identity primary key,
  request_id bigint references public.aw_requests(id) on delete restrict,
  receipt_id bigint references public.finance_customer_receipts(id) on delete restrict,
  source_kind text check (source_kind in ('bank_transaction', 'credit_note')),
  source_id bigint,
  customer_account_id bigint references public.customer_accounts(id) on delete restrict,
  scope text not null check (scope in ('full', 'partial', 'credit_balance')),
  scope_detail jsonb not null default '{}'::jsonb check (jsonb_typeof(scope_detail) = 'object'),
  amount numeric(12,2) not null check (amount > 0),
  net_amount numeric(12,2) not null check (net_amount >= 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  payer text not null check (payer in ('contractor', 'company')),
  status text not null check (status in ('approved', 'executed_pending_verification', 'executed')),
  version integer not null default 1 check (version >= 1),
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  approved_by_user_id bigint not null references public.users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  proof_file_id bigint references public.finance_files(id) on delete restrict,
  proof_recorded_by_user_id bigint references public.users(id) on delete restrict,
  proof_recorded_at timestamptz,
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  executed_by_user_id bigint references public.users(id) on delete restrict,
  executed_at timestamptz,
  constraint finance_refunds_amount check (amount = net_amount + vat_amount),
  constraint finance_refunds_origin check (
    (scope in ('full', 'partial') and request_id is not null and receipt_id is not null and source_kind is null and source_id is null)
    or (scope = 'credit_balance' and receipt_id is null and source_kind is not null and source_id is not null and customer_account_id is not null)),
  constraint finance_refunds_executed_fields check (
    (status = 'executed') = (executed_at is not null and executed_by_user_id is not null)),
  constraint finance_refunds_company_bank check (payer = 'contractor' or status <> 'executed' or bank_transaction_id is not null),
  constraint finance_refunds_contractor_proof check (
    payer = 'company' or status = 'approved' or proof_file_id is not null)
);
create index finance_refunds_receipt_idx on public.finance_refunds (receipt_id) where receipt_id is not null;
create index finance_refunds_request_idx on public.finance_refunds (request_id, id) where request_id is not null;
create index finance_refunds_status_idx on public.finance_refunds (status, id) where status <> 'executed';

alter table public.aw_external_invoices
  add constraint aw_external_invoices_refund_fk foreign key (refund_id)
  references public.finance_refunds(id) on delete restrict;

-- Contractor custody: individual-customer cash held by the contractor until remitted.
create table public.contractor_custody_entries (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  kind text not null check (kind in ('collected', 'remitted', 'refunded_to_customer')),
  amount numeric(12,2) not null check (amount > 0),
  source_kind text not null check (source_kind in ('receipt', 'remittance', 'refund')),
  source_id bigint not null,
  created_at timestamptz not null default now(),
  unique (kind, source_kind, source_id)
);
create index contractor_custody_entries_contractor_idx on public.contractor_custody_entries (contractor_technician_id, request_id);

-- One bank transfer <-> one request (spec: a combined remittance does not mark requests remitted).
create table public.contractor_remittances (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  receipt_id bigint not null unique references public.finance_customer_receipts(id) on delete restrict,
  bank_transaction_id bigint not null unique references public.finance_bank_transactions(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  matched_by_user_id bigint not null references public.users(id) on delete restrict,
  matched_at timestamptz not null default now()
);

create table public.contractor_payables (
  id bigint generated always as identity primary key,
  request_id bigint not null unique references public.aw_requests(id) on delete restrict,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  rule text not null default 'net_of_vat_v1' check (rule = 'net_of_vat_v1'),
  basis_gross numeric(12,2) not null check (basis_gross >= 0),
  basis_vat numeric(12,2) not null check (basis_vat >= 0),
  original_amount numeric(12,2) not null check (original_amount >= 0),
  amount numeric(12,2) not null check (amount >= 0),
  status text not null check (status in ('awaiting_funds', 'ready', 'in_batch', 'paid', 'canceled')),
  version integer not null default 1 check (version >= 1),
  ready_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint contractor_payables_rule_amount check (original_amount = basis_gross - basis_vat),
  constraint contractor_payables_amount_cap check (amount <= original_amount),
  constraint contractor_payables_zero_canceled check (amount > 0 or status in ('canceled', 'paid'))
);
create index contractor_payables_contractor_status_idx on public.contractor_payables (contractor_technician_id, status, id);

create table public.contractor_payable_adjustments (
  id bigint generated always as identity primary key,
  payable_id bigint not null references public.contractor_payables(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason_kind text not null check (reason_kind in ('line_cancel', 'full_cancel', 'quantity_correction')),
  source_id bigint,
  created_at timestamptz not null default now()
);
create index contractor_payable_adjustments_payable_idx on public.contractor_payable_adjustments (payable_id);

create table public.contractor_payout_batches (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  -- Installation payouts are a separate transfer outside RentIT (spec); this table is AW only.
  kind text not null default 'additional_works' check (kind = 'additional_works'),
  items_total numeric(12,2) not null check (items_total > 0),
  offsets_total numeric(12,2) not null default 0 check (offsets_total >= 0),
  transfer_amount numeric(12,2) not null check (transfer_amount > 0),
  status text not null check (status in ('draft', 'transferred', 'canceled')),
  version integer not null default 1 check (version >= 1),
  bank_transaction_id bigint unique references public.finance_bank_transactions(id) on delete restrict,
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  confirmed_by_user_id bigint references public.users(id) on delete restrict,
  cancel_reason text not null default '' check (length(cancel_reason) <= 1000),
  created_at timestamptz not null default now(),
  transferred_at timestamptz,
  constraint contractor_payout_batches_total check (transfer_amount = items_total - offsets_total),
  constraint contractor_payout_batches_transferred check (
    (status = 'transferred') = (bank_transaction_id is not null and confirmed_by_user_id is not null and transferred_at is not null))
);

create index contractor_payout_batches_contractor_idx on public.contractor_payout_batches (contractor_technician_id);

create table public.contractor_payout_batch_items (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.contractor_payout_batches(id) on delete restrict,
  payable_id bigint not null references public.contractor_payables(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  active boolean not null default true
);
create unique index contractor_payout_batch_items_one_active on public.contractor_payout_batch_items (payable_id) where active;
create index contractor_payout_batch_items_payable_idx on public.contractor_payout_batch_items (payable_id);
create index contractor_payout_batch_items_batch_idx on public.contractor_payout_batch_items (batch_id);

create table public.contractor_receivables (
  id bigint generated always as identity primary key,
  contractor_technician_id bigint not null references public.technicians(id) on delete restrict,
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  payout_batch_item_id bigint not null references public.contractor_payout_batch_items(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  reason_kind text not null check (reason_kind in ('line_cancel', 'full_cancel', 'quantity_correction')),
  status text not null default 'open' check (status in ('open', 'partially_offset', 'settled')),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now()
);
create index contractor_receivables_request_idx on public.contractor_receivables (request_id);
create index contractor_receivables_contractor_idx on public.contractor_receivables (contractor_technician_id, status, id);

create table public.contractor_receivable_offsets (
  id bigint generated always as identity primary key,
  receivable_id bigint not null references public.contractor_receivables(id) on delete restrict,
  kind text not null check (kind in ('payout_batch', 'installation_manual')),
  batch_id bigint references public.contractor_payout_batches(id) on delete restrict,
  external_reference text not null default '' check (length(external_reference) <= 200),
  evidence_file_id bigint references public.finance_files(id) on delete restrict,
  amount numeric(12,2) not null check (amount > 0),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint contractor_receivable_offsets_kind check (
    (kind = 'payout_batch' and batch_id is not null)
    or (kind = 'installation_manual' and batch_id is null and length(btrim(external_reference)) >= 2))
);
create index contractor_receivable_offsets_batch_idx on public.contractor_receivable_offsets (batch_id) where batch_id is not null;
create index contractor_receivable_offsets_receivable_idx on public.contractor_receivable_offsets (receivable_id);

-- Batch item activity may only go true -> false (batch canceled); amount and links are immutable.
create or replace function public.guard_aw_batch_item()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'contractor_payout_batch_items rows are never deleted' using errcode = 'P0001'; end if;
  if (new.id, new.batch_id, new.payable_id, new.amount) is distinct from (old.id, old.batch_id, old.payable_id, old.amount)
     or (old.active = false and new.active = true) then
    raise exception 'contractor_payout_batch_items may only be deactivated' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger contractor_payout_batch_items_guard before update or delete on public.contractor_payout_batch_items
  for each row execute function public.guard_aw_batch_item();

create trigger finance_customer_receipts_versioned before update or delete on public.finance_customer_receipts
  for each row execute function public.guard_aw_versioned_row();
create trigger finance_refunds_versioned before update or delete on public.finance_refunds
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_payables_versioned before update or delete on public.contractor_payables
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_payout_batches_versioned before update or delete on public.contractor_payout_batches
  for each row execute function public.guard_aw_versioned_row();
create trigger contractor_receivables_versioned before update or delete on public.contractor_receivables
  for each row execute function public.guard_aw_versioned_row();

create trigger finance_bank_transactions_append_only before update or delete on public.finance_bank_transactions
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_allocations_append_only before update or delete on public.finance_allocations
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_custody_entries_append_only before update or delete on public.contractor_custody_entries
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_remittances_append_only before update or delete on public.contractor_remittances
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_payable_adjustments_append_only before update or delete on public.contractor_payable_adjustments
  for each row execute function public.guard_aw_finance_append_only();
create trigger contractor_receivable_offsets_append_only before update or delete on public.contractor_receivable_offsets
  for each row execute function public.guard_aw_finance_append_only();

alter table public.finance_bank_transactions enable row level security;
alter table public.finance_customer_receipts enable row level security;
alter table public.finance_allocations enable row level security;
alter table public.finance_refunds enable row level security;
alter table public.contractor_custody_entries enable row level security;
alter table public.contractor_remittances enable row level security;
alter table public.contractor_payables enable row level security;
alter table public.contractor_payable_adjustments enable row level security;
alter table public.contractor_payout_batches enable row level security;
alter table public.contractor_payout_batch_items enable row level security;
alter table public.contractor_receivables enable row level security;
alter table public.contractor_receivable_offsets enable row level security;

revoke all on
  public.finance_bank_transactions, public.finance_customer_receipts, public.finance_allocations, public.finance_refunds,
  public.contractor_custody_entries, public.contractor_remittances, public.contractor_payables,
  public.contractor_payable_adjustments, public.contractor_payout_batches, public.contractor_payout_batch_items,
  public.contractor_receivables, public.contractor_receivable_offsets
from public, anon, authenticated, service_role;

grant select, insert on public.finance_bank_transactions, public.finance_allocations, public.contractor_custody_entries,
  public.contractor_remittances, public.contractor_payable_adjustments, public.contractor_receivable_offsets to service_role;
grant select, insert, update on public.finance_customer_receipts, public.finance_refunds, public.contractor_payables,
  public.contractor_payout_batches, public.contractor_payout_batch_items, public.contractor_receivables to service_role;
revoke all on sequence
  public.finance_bank_transactions_id_seq, public.finance_customer_receipts_id_seq, public.finance_allocations_id_seq,
  public.finance_refunds_id_seq, public.contractor_custody_entries_id_seq, public.contractor_remittances_id_seq,
  public.contractor_payables_id_seq, public.contractor_payable_adjustments_id_seq, public.contractor_payout_batches_id_seq,
  public.contractor_payout_batch_items_id_seq, public.contractor_receivables_id_seq, public.contractor_receivable_offsets_id_seq
from public, anon, authenticated, service_role;
grant usage, select on sequence
  public.finance_bank_transactions_id_seq, public.finance_customer_receipts_id_seq, public.finance_allocations_id_seq,
  public.finance_refunds_id_seq, public.contractor_custody_entries_id_seq, public.contractor_remittances_id_seq,
  public.contractor_payables_id_seq, public.contractor_payable_adjustments_id_seq, public.contractor_payout_batches_id_seq,
  public.contractor_payout_batch_items_id_seq, public.contractor_receivables_id_seq, public.contractor_receivable_offsets_id_seq
to service_role;


-- Status vocabularies move only along defined edges (same-status updates stay allowed).
create or replace function public.guard_aw_ledger_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  allowed constant text[] := array[
    'finance_customer_receipts:recorded>verified',
    'finance_refunds:approved>executed_pending_verification', 'finance_refunds:approved>executed',
    'finance_refunds:executed_pending_verification>executed',
    'contractor_payables:awaiting_funds>ready', 'contractor_payables:awaiting_funds>canceled',
    'contractor_payables:ready>in_batch', 'contractor_payables:ready>canceled',
    'contractor_payables:in_batch>paid', 'contractor_payables:in_batch>ready',
    'contractor_payout_batches:draft>transferred', 'contractor_payout_batches:draft>canceled',
    'contractor_receivables:open>partially_offset', 'contractor_receivables:open>settled',
    'contractor_receivables:partially_offset>settled'];
begin
  if new.status is distinct from old.status
     and not ((tg_table_name || ':' || old.status || '>' || new.status) = any(allowed)) then
    raise exception 'AW_INVALID_STATE' using errcode = 'PT409';
  end if;
  return new;
end;
$$;
create trigger finance_customer_receipts_transition before update on public.finance_customer_receipts
  for each row execute function public.guard_aw_ledger_transition();
create trigger finance_refunds_transition before update on public.finance_refunds
  for each row execute function public.guard_aw_ledger_transition();
create trigger contractor_payables_transition before update on public.contractor_payables
  for each row execute function public.guard_aw_ledger_transition();
create trigger contractor_payout_batches_transition before update on public.contractor_payout_batches
  for each row execute function public.guard_aw_ledger_transition();
create trigger contractor_receivables_transition before update on public.contractor_receivables
  for each row execute function public.guard_aw_ledger_transition();

do $$
begin
  revoke all on function public.guard_aw_batch_item() from public, anon, authenticated;
  revoke all on function public.guard_aw_ledger_transition() from public, anon, authenticated;
end;
$$;
