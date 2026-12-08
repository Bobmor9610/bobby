-- Additional works accounting, phase 1 (docs/superpowers/plans/2026-12-09-accounting-phase1-implementation.md, Task 1).
-- Company profile versions, finance settings, customer accounts, proof files, idempotency log
-- and finance events. No tax documents (owner decision 15). The company identity is entered by
-- the system owner from /admin/finance-settings; nothing is seeded here.

set lock_timeout = '5s';

create or replace function public.guard_aw_finance_append_only()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = 'P0001';
end;
$$;

-- Company (seller) profile: every change is a new version; the latest version is current.
create table public.finance_supplier_profiles (
  id bigint generated always as identity primary key,
  version integer not null unique check (version >= 1),
  legal_name_ar text not null check (length(btrim(legal_name_ar)) between 2 and 300),
  legal_name_en text not null check (length(btrim(legal_name_en)) between 2 and 300),
  brand_name_ar text not null default '' check (length(brand_name_ar) <= 120),
  vat_number text not null check (vat_number ~ '^3[0-9]{13}3$'),
  cr_number text not null check (cr_number ~ '^[0-9]{10}$'),
  address_line text not null check (length(btrim(address_line)) between 3 and 300),
  city text not null check (length(btrim(city)) between 2 and 120),
  postal_code text not null default '' check (postal_code = '' or postal_code ~ '^[0-9]{5}$'),
  phone text not null default '' check (length(phone) <= 40),
  email text not null default '' check (length(email) <= 200),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create table public.finance_settings (
  id boolean primary key default true check (id),
  -- Decision 12: with a single active accountant, payout batches above this amount need the
  -- system owner's confirmation. 0.00 means every batch until the owner raises it.
  payout_owner_threshold numeric(12,2) not null default 0 check (payout_owner_threshold >= 0),
  -- Decision 10: minutes between received_at and recorded_at before a collection is flagged late.
  late_collection_minutes integer not null default 30 check (late_collection_minutes between 1 and 1440),
  version integer not null default 1 check (version >= 1),
  updated_by_user_id bigint references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);
insert into public.finance_settings (id) values (true);

-- One account per legal entity (spec, buyer section). Entities sharing a VAT group keep separate
-- accounts; VAT number + CR distinguish them (decision 6); ambiguity is status needs_review.
create table public.customer_accounts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('individual', 'company')),
  legal_name text not null check (length(btrim(legal_name)) between 2 and 300),
  legal_name_en text not null default '' check (length(legal_name_en) <= 300),
  vat_status text not null check (vat_status in ('registered', 'not_registered', 'unknown')),
  vat_number text check (vat_number ~ '^3[0-9]{13}3$'),
  cr_number text check (cr_number ~ '^[0-9]{10}$'),
  tax_group_vat_number text check (tax_group_vat_number ~ '^3[0-9]{13}3$'),
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address) = 'object'),
  phone text not null default '' check (length(phone) <= 40),
  invoice_channel text check (invoice_channel in ('email', 'whatsapp', 'other')),
  invoice_recipient text not null default '' check (length(invoice_recipient) <= 300),
  payment_terms_days integer check (payment_terms_days between 0 and 365),
  status text not null default 'active' check (status in ('active', 'inactive', 'needs_review')),
  version integer not null default 1 check (version >= 1),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_accounts_company_billing check (kind = 'individual' or address <> '{}'::jsonb),
  constraint customer_accounts_registered_vat check (vat_status <> 'registered' or vat_number is not null)
);
create unique index customer_accounts_entity_once on public.customer_accounts (vat_number, cr_number) nulls not distinct
  where vat_number is not null;
create index customer_accounts_name_idx on public.customer_accounts (lower(legal_name), id);

create table public.customer_account_branches (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address) = 'object'),
  status text not null default 'active' check (status in ('active', 'inactive')),
  version integer not null default 1 check (version >= 1),
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (customer_account_id, name)
);

create table public.customer_account_events (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  action text not null check (action in ('created', 'updated', 'branch_created', 'branch_updated')),
  before_state jsonb,
  after_state jsonb not null,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index customer_account_events_account_idx on public.customer_account_events (customer_account_id, id desc);

-- Proofs: company approval, bank transfer, refund, installation offset. Private R2 objects.
create table public.finance_files (
  id bigint generated always as identity primary key,
  purpose text not null check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof')),
  object_key text not null unique check (object_key ~ '^finance/[a-z_]+/[0-9]+/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp|pdf)$'),
  file_name text not null check (length(file_name) between 1 and 200),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

-- One idempotency record per (actor, key) for every accounting command.
create table public.aw_command_log (
  id bigint generated always as identity primary key,
  actor_user_id bigint not null references public.users(id) on delete restrict,
  idempotency_key uuid not null,
  command text not null check (command ~ '^[a-z_]{3,64}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default now(),
  unique (actor_user_id, idempotency_key)
);

-- Events for money entities that do not belong to one request row (bank, batches, accounts).
create table public.finance_events (
  id bigint generated always as identity primary key,
  entity_type text not null check (entity_type in (
    'supplier_profile', 'finance_settings', 'bank_transaction', 'receipt', 'allocation_group', 'refund',
    'remittance', 'payable', 'payout_batch', 'receivable', 'file')),
  entity_id bigint not null,
  request_id bigint,
  action text not null check (length(action) between 3 and 64),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);
create index finance_events_entity_idx on public.finance_events (entity_type, entity_id, id desc);
create index finance_events_request_idx on public.finance_events (request_id, id desc) where request_id is not null;

create trigger finance_supplier_profiles_append_only before update or delete on public.finance_supplier_profiles
  for each row execute function public.guard_aw_finance_append_only();
create trigger customer_account_events_append_only before update or delete on public.customer_account_events
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_files_append_only before update or delete on public.finance_files
  for each row execute function public.guard_aw_finance_append_only();
create trigger aw_command_log_append_only before update or delete on public.aw_command_log
  for each row execute function public.guard_aw_finance_append_only();
create trigger finance_events_append_only before update or delete on public.finance_events
  for each row execute function public.guard_aw_finance_append_only();

-- Versioned state rows: version advances by exactly one on every update.
create or replace function public.guard_aw_versioned_row()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception '% rows are never deleted', tg_table_name using errcode = 'P0001';
  end if;
  if new.version <> old.version + 1 then
    raise exception '% version must advance by exactly one', tg_table_name using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id then
    raise exception '% id is immutable', tg_table_name using errcode = 'P0001';
  end if;
  -- Identity columns are checked through jsonb so tables without a column skip it cleanly.
  if (to_jsonb(new) -> 'created_by_user_id') is distinct from (to_jsonb(old) -> 'created_by_user_id')
     or (to_jsonb(new) -> 'created_at') is distinct from (to_jsonb(old) -> 'created_at')
     or (to_jsonb(new) -> 'customer_account_id') is distinct from (to_jsonb(old) -> 'customer_account_id') then
    raise exception '% creator, creation time and owning account are immutable', tg_table_name using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger finance_settings_versioned before update or delete on public.finance_settings
  for each row execute function public.guard_aw_versioned_row();
create trigger customer_accounts_versioned before update or delete on public.customer_accounts
  for each row execute function public.guard_aw_versioned_row();
create trigger customer_account_branches_versioned before update or delete on public.customer_account_branches
  for each row execute function public.guard_aw_versioned_row();

alter table public.finance_supplier_profiles enable row level security;
alter table public.finance_settings enable row level security;
alter table public.customer_accounts enable row level security;
alter table public.customer_account_branches enable row level security;
alter table public.customer_account_events enable row level security;
alter table public.finance_files enable row level security;
alter table public.aw_command_log enable row level security;
alter table public.finance_events enable row level security;

revoke all on
  public.finance_supplier_profiles, public.finance_settings, public.customer_accounts,
  public.customer_account_branches, public.customer_account_events, public.finance_files,
  public.aw_command_log, public.finance_events
from public, anon, authenticated, service_role;

grant select, insert on public.finance_supplier_profiles to service_role;
grant select, update on public.finance_settings to service_role;
grant select, insert, update on public.customer_accounts to service_role;
grant select, insert, update on public.customer_account_branches to service_role;
grant select, insert on public.customer_account_events to service_role;
grant select, insert on public.finance_files to service_role;
grant select, insert on public.aw_command_log to service_role;
grant select, insert on public.finance_events to service_role;
revoke all on sequence
  public.finance_supplier_profiles_id_seq, public.customer_accounts_id_seq,
  public.customer_account_branches_id_seq, public.customer_account_events_id_seq,
  public.finance_files_id_seq, public.aw_command_log_id_seq, public.finance_events_id_seq
from public, anon, authenticated, service_role;
grant usage, select on sequence
  public.finance_supplier_profiles_id_seq, public.customer_accounts_id_seq,
  public.customer_account_branches_id_seq, public.customer_account_events_id_seq,
  public.finance_files_id_seq, public.aw_command_log_id_seq, public.finance_events_id_seq
to service_role;

do $$
begin
  revoke all on function public.guard_aw_finance_append_only() from public, anon, authenticated;
  revoke all on function public.guard_aw_versioned_row() from public, anon, authenticated;
end;
$$;
