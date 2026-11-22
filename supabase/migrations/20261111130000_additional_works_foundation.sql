-- Additional works foundation: catalog, requests, lines, files, and events.
--
-- Plan: docs/superpowers/plans/2026-11-11-additional-works-accounting-plan.md
--
-- Pricing model (owner decision 2026-11-11):
--   * The accountant owns a reference price catalog. All prices EXCLUDE VAT.
--   * The technician (or technician manager) defines the work and proposes a
--     price per line: the catalog reference price, an override with a reason,
--     or a custom line that is not in the catalog.
--   * The accountant sets the final approved price per line, with a reason
--     whenever it differs from the proposed price.
--   * VAT is added on top of the subtotal using the rate snapshotted on the
--     request, so a future rate change never rewrites historical requests.
--
-- This migration creates storage, constraints, and integrity guards only.
-- Commands (submit / resubmit / decide / void / catalog save) are separate
-- service-role RPCs. Drafts live only in the client form and are never stored.
--
-- Line-write ordering contract for the commands:
--   * create:   insert request (status submitted), then insert its lines.
--   * resubmit: while status is returned_for_correction, rewrite lines, then
--               update the request to submitted.
--   * approve:  while status is submitted, set approved line prices, then
--               update the request to approved.
-- Deferred constraint triggers verify totals at commit time.

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------

create table public.additional_work_catalog_state (
  id boolean primary key default true check (id),
  catalog_version integer not null default 1 check (catalog_version >= 1),
  -- VAT rate applied on top of VAT-exclusive prices when a request is created.
  vat_rate numeric(5,4) not null default 0.15 check (vat_rate >= 0 and vat_rate < 1),
  updated_by_user_id bigint references public.users(id) on delete restrict,
  updated_at timestamptz not null default now()
);

insert into public.additional_work_catalog_state (id) values (true);

create table public.additional_work_catalog_items (
  id bigint generated always as identity primary key,
  code text not null unique check (code ~ '^[a-z][a-z0-9_]{1,63}$'),
  label_ar text not null check (length(btrim(label_ar)) between 1 and 300),
  label_en text not null check (length(btrim(label_en)) between 1 and 300),
  unit_ar text not null check (length(btrim(unit_ar)) between 1 and 60),
  unit_en text not null check (length(btrim(unit_en)) between 1 and 60),
  -- Excludes VAT.
  reference_unit_price numeric(12,2) not null check (reference_unit_price >= 0),
  quantity_kind text not null check (quantity_kind in ('integer', 'decimal')),
  max_quantity numeric(10,2) not null check (max_quantity > 0),
  requires_photo boolean not null default false,
  status text not null default 'active' check (status in ('active', 'inactive')),
  sort_order integer not null default 0,
  created_by_user_id bigint not null references public.users(id) on delete restrict,
  updated_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.additional_work_catalog_events (
  id bigint generated always as identity primary key,
  catalog_item_id bigint not null references public.additional_work_catalog_items(id) on delete restrict,
  action text not null check (action in ('created', 'updated', 'activated', 'deactivated')),
  catalog_version integer not null check (catalog_version >= 1),
  before_state jsonb check (before_state is null or jsonb_typeof(before_state) = 'object'),
  after_state jsonb not null check (jsonb_typeof(after_state) = 'object'),
  reason text not null default '' check (length(reason) <= 1000),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null check (actor_role in ('accountant', 'admin')),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  created_at timestamptz not null default now()
);

create index additional_work_catalog_events_item_idx
  on public.additional_work_catalog_events (catalog_item_id, created_at desc, id desc);

-- ---------------------------------------------------------------------------
-- Requests
-- ---------------------------------------------------------------------------

create sequence public.additional_work_request_number_seq as bigint start with 1 no cycle;

create table public.additional_work_requests (
  id bigint generated always as identity primary key,
  request_number text not null unique check (request_number ~ '^AW-[0-9]{4}-[0-9]{6,}$'),
  service_order_id bigint not null references public.service_orders(id) on delete restrict,
  technician_id bigint not null references public.technicians(id) on delete restrict,
  submitted_by_user_id bigint not null references public.users(id) on delete restrict,
  last_submitted_by_user_id bigint not null references public.users(id) on delete restrict,
  status text not null default 'submitted' check (status in (
    'submitted', 'returned_for_correction', 'approved', 'rejected', 'voided'
  )),
  version integer not null default 1 check (version >= 1),
  catalog_version integer not null check (catalog_version >= 1),
  currency text not null default 'SAR' check (currency = 'SAR'),
  vat_rate numeric(5,4) not null check (vat_rate >= 0 and vat_rate < 1),
  -- Proposed amounts: technician prices. Subtotals exclude VAT.
  proposed_subtotal numeric(12,2) not null check (proposed_subtotal >= 0),
  proposed_vat_amount numeric(12,2) not null,
  proposed_total numeric(12,2) not null,
  -- Approved amounts: accountant prices; present only once approved.
  approved_subtotal numeric(12,2) check (approved_subtotal >= 0),
  approved_vat_amount numeric(12,2),
  approved_total numeric(12,2),
  -- Amount the technician states was collected from the customer (incl. VAT).
  collected_amount numeric(12,2) not null check (collected_amount >= 0),
  technician_note text not null default '' check (length(technician_note) <= 1000),
  decision_note text not null default '' check (length(decision_note) <= 1000),
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by_user_id bigint references public.users(id) on delete restrict,
  decided_by_role text check (decided_by_role in ('accountant', 'admin')),
  voided_at timestamptz,
  voided_by_user_id bigint references public.users(id) on delete restrict,
  void_reason text not null default '' check (length(void_reason) <= 1000),
  idempotency_key uuid not null,
  command_fingerprint text not null check (command_fingerprint ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint additional_work_requests_idempotency_key
    unique (submitted_by_user_id, idempotency_key),
  constraint additional_work_requests_proposed_totals check (
    proposed_vat_amount = round(proposed_subtotal * vat_rate, 2)
    and proposed_total = proposed_subtotal + proposed_vat_amount
  ),
  constraint additional_work_requests_approved_presence check (
    (status in ('approved', 'voided')
      and approved_subtotal is not null
      and approved_vat_amount is not null
      and approved_total is not null)
    or (status not in ('approved', 'voided')
      and approved_subtotal is null
      and approved_vat_amount is null
      and approved_total is null)
  ),
  constraint additional_work_requests_approved_totals check (
    approved_subtotal is null
    or (approved_vat_amount = round(approved_subtotal * vat_rate, 2)
      and approved_total = approved_subtotal + approved_vat_amount)
  ),
  constraint additional_work_requests_decision_presence check (
    (status = 'submitted'
      and decided_at is null and decided_by_user_id is null and decided_by_role is null)
    or (status <> 'submitted'
      and decided_at is not null and decided_by_user_id is not null and decided_by_role is not null)
  ),
  constraint additional_work_requests_decision_reason check (
    status not in ('rejected', 'returned_for_correction') or length(btrim(decision_note)) > 0
  ),
  constraint additional_work_requests_void_presence check (
    (status = 'voided') = (
      voided_at is not null and voided_by_user_id is not null and length(btrim(void_reason)) > 0
    )
  ),
  -- Separation of duties: nobody decides or voids their own request.
  constraint additional_work_requests_decider_not_submitter check (
    decided_by_user_id is null or decided_by_user_id <> submitted_by_user_id
  ),
  constraint additional_work_requests_revision_decider check (
    decided_by_user_id is null or decided_by_user_id <> last_submitted_by_user_id
  ),
  constraint additional_work_requests_revision_voider check (
    voided_by_user_id is null or voided_by_user_id <> last_submitted_by_user_id
  ),
  constraint additional_work_requests_voider_not_submitter check (
    voided_by_user_id is null or voided_by_user_id <> submitted_by_user_id
  )
);

-- At most one open request per service order.
create unique index additional_work_requests_one_open_per_order
  on public.additional_work_requests (service_order_id)
  where status in ('submitted', 'returned_for_correction');

-- Accounting queue: by state, newest first, stable keyset pagination.
create index additional_work_requests_queue_idx
  on public.additional_work_requests (status, submitted_at desc, id desc);

-- Technician / technician-manager list.
create index additional_work_requests_technician_idx
  on public.additional_work_requests (technician_id, created_at desc, id desc);

-- Lookup from an order page (all states).
create index additional_work_requests_service_order_idx
  on public.additional_work_requests (service_order_id);

-- ---------------------------------------------------------------------------
-- Lines
-- ---------------------------------------------------------------------------

create table public.additional_work_request_lines (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.additional_work_requests(id) on delete restrict,
  line_no smallint not null check (line_no between 1 and 20),
  catalog_item_id bigint references public.additional_work_catalog_items(id) on delete restrict,
  price_source text not null check (price_source in ('catalog', 'override', 'custom')),
  label_ar text not null check (length(btrim(label_ar)) between 1 and 300),
  label_en text not null default '' check (length(label_en) <= 300),
  unit_ar text not null check (length(btrim(unit_ar)) between 1 and 60),
  unit_en text not null default '' check (length(unit_en) <= 60),
  quantity numeric(10,2) not null check (quantity > 0),
  -- All unit prices exclude VAT.
  requires_photo boolean not null default false,
  reference_unit_price numeric(12,2) check (reference_unit_price >= 0),
  proposed_unit_price numeric(12,2) not null check (proposed_unit_price >= 0),
  override_reason text not null default '' check (length(override_reason) <= 500),
  approved_unit_price numeric(12,2) check (approved_unit_price >= 0),
  price_adjustment_reason text not null default '' check (length(price_adjustment_reason) <= 500),
  proposed_line_total numeric(12,2) generated always as (round(quantity * proposed_unit_price, 2)) stored,
  approved_line_total numeric(12,2) generated always as (round(quantity * approved_unit_price, 2)) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint additional_work_request_lines_line_no unique (request_id, line_no),
  constraint additional_work_request_lines_price_source check (
    (price_source = 'catalog'
      and catalog_item_id is not null
      and reference_unit_price is not null
      and proposed_unit_price = reference_unit_price)
    or (price_source = 'override'
      and catalog_item_id is not null
      and reference_unit_price is not null
      and proposed_unit_price <> reference_unit_price
      and length(btrim(override_reason)) > 0)
    or (price_source = 'custom'
      and catalog_item_id is null
      and reference_unit_price is null)
  ),
  constraint additional_work_request_lines_adjustment_reason check (
    approved_unit_price is null
    or approved_unit_price = proposed_unit_price
    or length(btrim(price_adjustment_reason)) > 0
  )
);

-- A catalog item appears at most once per request.
create unique index additional_work_request_lines_catalog_item_once
  on public.additional_work_request_lines (request_id, catalog_item_id)
  where catalog_item_id is not null;

create index additional_work_request_lines_catalog_item_idx
  on public.additional_work_request_lines (catalog_item_id)
  where catalog_item_id is not null;

-- ---------------------------------------------------------------------------
-- Files (private R2 object metadata only)
-- ---------------------------------------------------------------------------

create table public.additional_work_request_files (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.additional_work_requests(id) on delete restrict,
  object_key text not null unique check (length(object_key) between 1 and 512),
  file_name text not null check (length(btrim(file_name)) between 1 and 255),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes between 1 and 5242880),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  kind text not null check (kind in ('before', 'after', 'other')),
  uploaded_by_user_id bigint not null references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

create index additional_work_request_files_request_idx
  on public.additional_work_request_files (request_id, created_at, id);

-- ---------------------------------------------------------------------------
-- Events (append-only history)
-- ---------------------------------------------------------------------------

create table public.additional_work_request_events (
  id bigint generated always as identity primary key,
  request_id bigint not null references public.additional_work_requests(id) on delete restrict,
  action text not null check (action in (
    'submitted', 'resubmitted', 'approved', 'rejected', 'returned', 'voided', 'file_added'
  )),
  from_status text check (from_status in (
    'submitted', 'returned_for_correction', 'approved', 'rejected', 'voided'
  )),
  to_status text not null check (to_status in (
    'submitted', 'returned_for_correction', 'approved', 'rejected', 'voided'
  )),
  actor_user_id bigint not null references public.users(id) on delete restrict,
  actor_role text not null check (actor_role in ('technician', 'accountant', 'admin')),
  note text not null default '' check (length(note) <= 1000),
  worker_request_id text not null default '' check (length(worker_request_id) <= 200),
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index additional_work_request_events_request_idx
  on public.additional_work_request_events (request_id, created_at, id);

-- ---------------------------------------------------------------------------
-- Integrity guards
-- ---------------------------------------------------------------------------

create or replace function public.guard_additional_work_append_only()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name
    using errcode = 'P0001';
end;
$$;

create trigger additional_work_catalog_events_append_only
  before update or delete on public.additional_work_catalog_events
  for each row execute function public.guard_additional_work_append_only();

create trigger additional_work_request_events_append_only
  before update or delete on public.additional_work_request_events
  for each row execute function public.guard_additional_work_append_only();

create trigger additional_work_request_files_append_only
  before update or delete on public.additional_work_request_files
  for each row execute function public.guard_additional_work_append_only();

create or replace function public.guard_additional_work_catalog_item()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'additional work catalog items are never deleted; set status to inactive'
      using errcode = 'P0001';
  end if;
  if new.id is distinct from old.id
    or new.code is distinct from old.code
    or new.created_by_user_id is distinct from old.created_by_user_id
    or new.created_at is distinct from old.created_at
  then
    raise exception 'additional work catalog item identity is immutable'
      using errcode = 'P0001';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger additional_work_catalog_items_guard
  before update or delete on public.additional_work_catalog_items
  for each row execute function public.guard_additional_work_catalog_item();

create or replace function public.guard_additional_work_request()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  mutable_on_void constant text[] := array[
    'status', 'version', 'updated_at', 'voided_at', 'voided_by_user_id', 'void_reason'
  ];
begin
  if tg_op = 'DELETE' then
    raise exception 'additional work requests are never deleted'
      using errcode = 'P0001';
  end if;

  if new.id is distinct from old.id
    or new.request_number is distinct from old.request_number
    or new.service_order_id is distinct from old.service_order_id
    or new.technician_id is distinct from old.technician_id
    or new.submitted_by_user_id is distinct from old.submitted_by_user_id
    or new.idempotency_key is distinct from old.idempotency_key
    or new.command_fingerprint is distinct from old.command_fingerprint
    or new.currency is distinct from old.currency
    or new.created_at is distinct from old.created_at
  then
    raise exception 'additional work request identity is immutable'
      using errcode = 'P0001';
  end if;

  if new.version <> old.version + 1 then
    raise exception 'additional work request version must advance by exactly one'
      using errcode = 'P0001';
  end if;

  if old.status = new.status and old.status in ('submitted', 'returned_for_correction')
    and nullif(current_setting('rentit.additional_work_file_request', true), '') = old.id::text
    and (to_jsonb(new) - array['version', 'updated_at']) = (to_jsonb(old) - array['version', 'updated_at'])
  then
    new.updated_at := now();
    return new;
  end if;
  if new.last_submitted_by_user_id is distinct from old.last_submitted_by_user_id
    and not (old.status = 'returned_for_correction' and new.status = 'submitted')
  then
    raise exception 'additional work revision author is immutable outside resubmission' using errcode = 'P0001';
  end if;
  if not (
    (old.status = 'submitted' and new.status in ('approved', 'rejected', 'returned_for_correction'))
    or (old.status = 'returned_for_correction' and new.status = 'submitted')
    or (old.status = 'approved' and new.status = 'voided')
  ) then
    raise exception 'invalid additional work request transition % -> %', old.status, new.status
      using errcode = 'P0001';
  end if;

  if old.status = 'approved'
    and (to_jsonb(new) - mutable_on_void) is distinct from (to_jsonb(old) - mutable_on_void)
  then
    raise exception 'an approved additional work request may only be voided'
      using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger additional_work_requests_guard
  before update or delete on public.additional_work_requests
  for each row execute function public.guard_additional_work_request();

create or replace function public.guard_additional_work_request_line()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  parent public.additional_work_requests%rowtype;
begin
  select * into parent
  from public.additional_work_requests
  where id = case when tg_op = 'DELETE' then old.request_id else new.request_id end;

  if not found then
    raise exception 'additional work request not found'
      using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    -- Creation is marked explicitly by the submit command for exactly one
    -- request in this transaction; wall-clock timestamps are not authority.
    if not (
      (parent.status = 'submitted'
        and coalesce(nullif(current_setting('rentit.additional_work_line_request', true), '') = parent.id::text, false))
      or parent.status = 'returned_for_correction'
    ) then
      raise exception 'lines can only be added while creating or correcting a request'
        using errcode = 'P0001';
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if parent.status <> 'returned_for_correction' then
      raise exception 'lines can only be removed while correcting a request'
        using errcode = 'P0001';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or new.request_id is distinct from old.request_id then
    raise exception 'additional work line identity is immutable'
      using errcode = 'P0001';
  end if;

  if parent.status = 'submitted' then
    -- Only the accountant's final price may change during review. Generated
    -- totals are excluded: they are not yet computed in a BEFORE trigger.
    if (to_jsonb(new) - array['approved_unit_price', 'price_adjustment_reason', 'proposed_line_total', 'approved_line_total', 'updated_at'])
      is distinct from
      (to_jsonb(old) - array['approved_unit_price', 'price_adjustment_reason', 'proposed_line_total', 'approved_line_total', 'updated_at'])
    then
      raise exception 'only the approved price may change during review'
        using errcode = 'P0001';
    end if;
  elsif parent.status <> 'returned_for_correction' then
    raise exception 'lines of a % additional work request are immutable', parent.status
      using errcode = 'P0001';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger additional_work_request_lines_guard
  before insert or update or delete on public.additional_work_request_lines
  for each row execute function public.guard_additional_work_request_line();

create or replace function public.guard_additional_work_request_file()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.additional_work_requests
    where id = new.request_id
      and status in ('submitted', 'returned_for_correction')
  ) then
    raise exception 'files can only be attached to an open additional work request'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger additional_work_request_files_open_only
  before insert on public.additional_work_request_files
  for each row execute function public.guard_additional_work_request_file();

-- Totals are verified at commit so commands can write the request and its
-- lines in any order inside one transaction.
create or replace function public.check_additional_work_request_totals()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target_request_id bigint;
  parent public.additional_work_requests%rowtype;
  line_count integer;
  approved_count integer;
  proposed_sum numeric(12,2);
  approved_sum numeric(12,2);
begin
  if tg_table_name = 'additional_work_requests' then
    target_request_id := new.id;
  elsif tg_op = 'DELETE' then
    target_request_id := old.request_id;
  else
    target_request_id := new.request_id;
  end if;

  select * into parent from public.additional_work_requests where id = target_request_id;
  if not found then
    return null;
  end if;

  select
    count(*),
    count(approved_unit_price),
    coalesce(sum(proposed_line_total), 0),
    coalesce(sum(approved_line_total), 0)
  into line_count, approved_count, proposed_sum, approved_sum
  from public.additional_work_request_lines
  where request_id = target_request_id;

  if line_count < 1 or line_count > 20 then
    raise exception 'additional work request % must have between 1 and 20 lines', parent.request_number
      using errcode = '23514';
  end if;

  if proposed_sum <> parent.proposed_subtotal then
    raise exception 'additional work request % proposed subtotal does not match its lines', parent.request_number
      using errcode = '23514';
  end if;

  if parent.status in ('approved', 'voided') then
    if approved_count <> line_count or approved_sum <> parent.approved_subtotal then
      raise exception 'additional work request % approved subtotal does not match its lines', parent.request_number
        using errcode = '23514';
    end if;
  elsif approved_count > 0 then
    raise exception 'additional work request % has approved line prices before approval', parent.request_number
      using errcode = '23514';
  end if;

  return null;
end;
$$;

create constraint trigger additional_work_requests_totals
  after insert or update on public.additional_work_requests
  deferrable initially deferred
  for each row execute function public.check_additional_work_request_totals();

create constraint trigger additional_work_request_lines_totals
  after insert or update or delete on public.additional_work_request_lines
  deferrable initially deferred
  for each row execute function public.check_additional_work_request_totals();

revoke all on function public.guard_additional_work_append_only() from public, anon, authenticated;
revoke all on function public.guard_additional_work_catalog_item() from public, anon, authenticated;
revoke all on function public.guard_additional_work_request() from public, anon, authenticated;
revoke all on function public.guard_additional_work_request_line() from public, anon, authenticated;
revoke all on function public.guard_additional_work_request_file() from public, anon, authenticated;
revoke all on function public.check_additional_work_request_totals() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Access: RLS on, no browser roles, narrow backend privileges.
-- ---------------------------------------------------------------------------

alter table public.additional_work_catalog_state enable row level security;
alter table public.additional_work_catalog_items enable row level security;
alter table public.additional_work_catalog_events enable row level security;
alter table public.additional_work_requests enable row level security;
alter table public.additional_work_request_lines enable row level security;
alter table public.additional_work_request_files enable row level security;
alter table public.additional_work_request_events enable row level security;

revoke all on
  public.additional_work_catalog_state,
  public.additional_work_catalog_items,
  public.additional_work_catalog_events,
  public.additional_work_requests,
  public.additional_work_request_lines,
  public.additional_work_request_files,
  public.additional_work_request_events
from public, anon, authenticated, service_role;

revoke all on sequence public.additional_work_request_number_seq
  from public, anon, authenticated, service_role;

grant select, update on public.additional_work_catalog_state to service_role;
grant select, insert, update on public.additional_work_catalog_items to service_role;
grant select, insert on public.additional_work_catalog_events to service_role;
grant select, insert, update on public.additional_work_requests to service_role;
grant select, insert, update, delete on public.additional_work_request_lines to service_role;
grant select, insert on public.additional_work_request_files to service_role;
grant select, insert on public.additional_work_request_events to service_role;

grant usage, select on sequence
  public.additional_work_catalog_items_id_seq,
  public.additional_work_catalog_events_id_seq,
  public.additional_work_requests_id_seq,
  public.additional_work_request_lines_id_seq,
  public.additional_work_request_files_id_seq,
  public.additional_work_request_events_id_seq,
  public.additional_work_request_number_seq
to service_role;
