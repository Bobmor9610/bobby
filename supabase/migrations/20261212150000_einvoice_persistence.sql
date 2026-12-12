-- 20261212150000_einvoice_persistence.sql
-- E-invoice persistence, step 1 (docs/einvoice/persistence-design.md, approved by the owner 2026-12-12).
-- Signing units with an unbroken ICV/PIH chain, insert-only signed documents, issue jobs and insert-only
-- submission attempts. Nothing is issued here and nothing is seeded: a unit is opened at activation.
--
-- Chain rule (ZATCA): per unit, ICV = 1, 2, 3 ... with no gap or repeat, and each document's PIH is the previous
-- document's invoice hash. The first PIH is base64(hex(sha256("0"))), the value of the SDK's Data/PIH/pih.txt.
-- The rule is enforced twice: by einv_commit_document (expected head) and by triggers on both tables, so a direct
-- insert or update cannot break it either.
--
-- Errors: P0001 invalid input; PT409 state or concurrency conflict.
--   EINV_UNIT_INVALID, EINV_UNIT_ALREADY_ACTIVE, EINV_UNIT_NOT_ACTIVE, EINV_ENVIRONMENT_MISMATCH,
--   EINV_CHAIN_HEAD_MOVED, EINV_CHAIN_BROKEN, EINV_JOB_NOT_FOUND, EINV_JOB_NOT_PENDING, EINV_JOB_MISMATCH,
--   EINV_JOB_TRANSITION_INVALID, EINV_ALREADY_ISSUED, EINV_DOCUMENT_INVALID, EINV_REFERENCE_INVALID,
--   EINV_XML_DIGEST_MISMATCH, EINV_UNIT_FIELDS_IMMUTABLE, EINV_JOB_FIELDS_IMMUTABLE.

set lock_timeout = '5s';

create table public.einvoice_units (
  id bigint generated always as identity primary key,
  environment text not null check (environment in ('sandbox', 'simulation', 'production')),
  label text not null check (length(btrim(label)) between 2 and 100),
  active boolean not null default true,
  last_icv bigint not null default 0 check (last_icv >= 0),
  last_hash text not null default 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ=='
    check (last_hash ~ '^[A-Za-z0-9+/]+={0,2}$' and length(last_hash) between 44 and 88),
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  constraint einvoice_units_retired check (active = (retired_at is null))
);
create unique index einvoice_units_one_active_per_environment on public.einvoice_units (environment) where active;

create table public.einvoice_issue_jobs (
  id bigint generated always as identity primary key,
  document_key text not null unique check (length(document_key) between 5 and 200),
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  type_code text not null check (type_code in ('386', '381', '388')),
  reason text not null check (length(btrim(reason)) between 2 and 60),
  status text not null default 'pending' check (status in ('pending', 'issued', 'failed', 'blocked')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error_code text not null default '' check (length(last_error_code) <= 100),
  document_id bigint unique,
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint einvoice_issue_jobs_issued check ((status = 'issued') = (document_id is not null))
);
create index einvoice_issue_jobs_open_idx on public.einvoice_issue_jobs (status, id) where status <> 'issued';
create index einvoice_issue_jobs_request_idx on public.einvoice_issue_jobs (request_id);

create table public.einvoice_documents (
  id bigint generated always as identity primary key,
  unit_id bigint not null references public.einvoice_units(id) on delete restrict,
  icv bigint not null check (icv >= 1),
  pih text not null check (pih ~ '^[A-Za-z0-9+/]+={0,2}$' and length(pih) between 44 and 88),
  invoice_hash text not null check (invoice_hash ~ '^[A-Za-z0-9+/]{43}=$'),
  document_key text not null unique references public.einvoice_issue_jobs(document_key) on delete restrict,
  invoice_number text not null unique check (invoice_number ~ '^[A-Za-z0-9-]{3,127}$'),
  document_uuid uuid not null unique,
  type_code text not null check (type_code in ('386', '381', '388')),
  subtype text not null check (subtype in ('0100000', '0200000')),
  request_id bigint not null references public.aw_requests(id) on delete restrict,
  references_document_id bigint references public.einvoice_documents(id) on delete restrict,
  issue_date date not null,
  issue_time time(0) not null,
  net_amount numeric(12,2) not null check (net_amount >= 0),
  vat_amount numeric(12,2) not null check (vat_amount >= 0),
  gross_amount numeric(12,2) not null check (gross_amount >= 0),
  signed_xml text not null check (length(signed_xml) between 100 and 1000000),
  xml_sha256 text not null check (xml_sha256 ~ '^[0-9a-f]{64}$'),
  qr text check (qr is null or (qr ~ '^[A-Za-z0-9+/]+={0,2}$' and length(qr) <= 4000)),
  certificate_serial text not null check (length(certificate_serial) between 1 and 100),
  created_at timestamptz not null default now(),
  unique (unit_id, icv),
  constraint einvoice_documents_gross check (gross_amount = net_amount + vat_amount),
  constraint einvoice_documents_references check (
    (type_code = '386' and references_document_id is null)
    or (type_code = '381' and references_document_id is not null)
    or type_code = '388'),
  constraint einvoice_documents_simplified_qr check (subtype <> '0200000' or qr is not null)
);
create index einvoice_documents_request_idx on public.einvoice_documents (request_id, id);
create index einvoice_documents_references_idx on public.einvoice_documents (references_document_id)
  where references_document_id is not null;

alter table public.einvoice_issue_jobs add constraint einvoice_issue_jobs_document_fk
  foreign key (document_id) references public.einvoice_documents(id) on delete restrict;

create table public.einvoice_submissions (
  id bigint generated always as identity primary key,
  document_id bigint not null references public.einvoice_documents(id) on delete restrict,
  attempt integer not null check (attempt >= 1),
  kind text not null check (kind in ('reporting', 'clearance')),
  sent_at timestamptz not null,
  http_status integer check (http_status between 100 and 599),
  result text not null check (result in ('REPORTED', 'REPORTED_WITH_WARNINGS', 'NOT_REPORTED',
    'CLEARED', 'CLEARED_WITH_WARNINGS', 'NOT_CLEARED', 'TRANSPORT_ERROR')),
  warning_codes text[] not null default '{}',
  error_codes text[] not null default '{}',
  response_sha256 text check (response_sha256 is null or response_sha256 ~ '^[0-9a-f]{64}$'),
  cleared_xml text check (cleared_xml is null or length(cleared_xml) between 100 and 1000000),
  created_at timestamptz not null default now(),
  unique (document_id, attempt),
  constraint einvoice_submissions_kind_result check (
    (kind = 'reporting' and result in ('REPORTED', 'REPORTED_WITH_WARNINGS', 'NOT_REPORTED', 'TRANSPORT_ERROR'))
    or (kind = 'clearance' and result in ('CLEARED', 'CLEARED_WITH_WARNINGS', 'NOT_CLEARED', 'TRANSPORT_ERROR'))),
  constraint einvoice_submissions_cleared_xml check ((cleared_xml is not null) = (result in ('CLEARED', 'CLEARED_WITH_WARNINGS')))
);
create index einvoice_submissions_document_idx on public.einvoice_submissions (document_id, attempt desc);

-- A document may only extend its unit's chain by one step, for a pending job, with a matching XML digest.
create or replace function public.guard_einvoice_document_insert()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare u public.einvoice_units%rowtype; j public.einvoice_issue_jobs%rowtype; ref public.einvoice_documents%rowtype;
begin
  select * into u from public.einvoice_units where id = new.unit_id for update;
  if not found or not u.active then raise exception 'EINV_UNIT_NOT_ACTIVE' using errcode = 'PT409'; end if;
  if new.icv <> u.last_icv + 1 or new.pih <> u.last_hash then raise exception 'EINV_CHAIN_BROKEN' using errcode = 'PT409'; end if;
  select * into j from public.einvoice_issue_jobs where document_key = new.document_key;
  if not found or j.status <> 'pending' then raise exception 'EINV_JOB_NOT_PENDING' using errcode = 'PT409'; end if;
  if j.request_id <> new.request_id or j.type_code <> new.type_code then raise exception 'EINV_JOB_MISMATCH' using errcode = 'P0001'; end if;
  if new.xml_sha256 <> encode(sha256(convert_to(new.signed_xml, 'UTF8')), 'hex') then
    raise exception 'EINV_XML_DIGEST_MISMATCH' using errcode = 'P0001'; end if;
  if new.references_document_id is not null then
    select * into ref from public.einvoice_documents where id = new.references_document_id;
    if not found or ref.request_id <> new.request_id or ref.type_code = '381'
       or (new.type_code = '388' and ref.type_code <> '386') then
      raise exception 'EINV_REFERENCE_INVALID' using errcode = 'P0001'; end if;
  end if;
  new.created_at := now();
  return new;
end;
$$;

-- A unit's head moves only one step, onto a document that exists; its identity never changes; retiring is final.
create or replace function public.guard_einvoice_unit()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'einvoice_units rows are never deleted' using errcode = 'P0001'; end if;
  if new.id <> old.id or new.environment <> old.environment or new.label <> old.label or new.created_at <> old.created_at then
    raise exception 'EINV_UNIT_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if not old.active and (new.active or new.retired_at is distinct from old.retired_at) then
    raise exception 'EINV_UNIT_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.last_icv = old.last_icv then
    if new.last_hash <> old.last_hash then raise exception 'EINV_CHAIN_BROKEN' using errcode = 'PT409'; end if;
  else
    if not old.active or new.last_icv <> old.last_icv + 1 or not exists (
      select 1 from public.einvoice_documents d
      where d.unit_id = new.id and d.icv = new.last_icv and d.invoice_hash = new.last_hash and d.pih = old.last_hash) then
      raise exception 'EINV_CHAIN_BROKEN' using errcode = 'PT409'; end if;
  end if;
  return new;
end;
$$;

-- Jobs: key, request and type are fixed; status moves pending -> issued|failed|blocked, failed|blocked -> pending.
create or replace function public.guard_einvoice_issue_job()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'einvoice_issue_jobs rows are never deleted' using errcode = 'P0001'; end if;
  if new.id <> old.id or new.document_key <> old.document_key or new.request_id <> old.request_id
     or new.type_code <> old.type_code or new.reason <> old.reason or new.created_at <> old.created_at then
    raise exception 'EINV_JOB_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if new.version <> old.version + 1 then raise exception 'einvoice_issue_jobs version must advance by one' using errcode = 'P0001'; end if;
  if new.attempts < old.attempts then raise exception 'EINV_JOB_FIELDS_IMMUTABLE' using errcode = 'P0001'; end if;
  if old.status = 'issued' then raise exception 'EINV_ALREADY_ISSUED' using errcode = 'PT409'; end if;
  if new.status <> old.status and (old.status, new.status) not in (
      ('pending', 'issued'), ('pending', 'failed'), ('pending', 'blocked'), ('failed', 'pending'), ('blocked', 'pending')) then
    raise exception 'EINV_JOB_TRANSITION_INVALID' using errcode = 'PT409'; end if;
  if new.status = 'issued' and not exists (
      select 1 from public.einvoice_documents d where d.id = new.document_id and d.document_key = new.document_key) then
    raise exception 'EINV_JOB_MISMATCH' using errcode = 'P0001'; end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger einvoice_documents_insert_guard before insert on public.einvoice_documents
  for each row execute function public.guard_einvoice_document_insert();
create trigger einvoice_documents_append_only before update or delete on public.einvoice_documents
  for each row execute function public.guard_aw_finance_append_only();
create trigger einvoice_submissions_append_only before update or delete on public.einvoice_submissions
  for each row execute function public.guard_aw_finance_append_only();
create trigger einvoice_units_guard before update or delete on public.einvoice_units
  for each row execute function public.guard_einvoice_unit();
create trigger einvoice_issue_jobs_guard before update or delete on public.einvoice_issue_jobs
  for each row execute function public.guard_einvoice_issue_job();
-- TRUNCATE bypasses row triggers; refuse it on every table here.
create trigger einvoice_documents_no_truncate before truncate on public.einvoice_documents
  for each statement execute function public.guard_aw_finance_append_only();
create trigger einvoice_submissions_no_truncate before truncate on public.einvoice_submissions
  for each statement execute function public.guard_aw_finance_append_only();
create trigger einvoice_units_no_truncate before truncate on public.einvoice_units
  for each statement execute function public.guard_aw_finance_append_only();
create trigger einvoice_issue_jobs_no_truncate before truncate on public.einvoice_issue_jobs
  for each statement execute function public.guard_aw_finance_append_only();

-- Open a signing unit (activation). At most one active unit per environment; the chain starts at ICV 0.
create or replace function public.einv_open_unit(p_environment text, p_label text)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare u public.einvoice_units%rowtype;
begin
  if p_environment is null or p_environment not in ('sandbox', 'simulation', 'production')
     or p_label is null or length(btrim(p_label)) not between 2 and 100 then
    raise exception 'EINV_UNIT_INVALID' using errcode = 'P0001'; end if;
  begin
    insert into public.einvoice_units (environment, label) values (p_environment, btrim(p_label)) returning * into u;
  exception when unique_violation then raise exception 'EINV_UNIT_ALREADY_ACTIVE' using errcode = 'PT409';
  end;
  return jsonb_build_object('unitId', u.id, 'environment', u.environment, 'lastIcv', u.last_icv, 'lastHash', u.last_hash);
end;
$$;

-- Read the head the next document must extend.
create or replace function public.einv_read_chain_head(p_environment text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('unitId', u.id, 'environment', u.environment, 'lastIcv', u.last_icv, 'lastHash', u.last_hash)
  from public.einvoice_units u where u.environment = p_environment and u.active;
$$;

-- Queue a document to issue. A repeated trigger for the same key returns the existing job.
create or replace function public.einv_enqueue_issue_job(p_document_key text, p_request_id bigint, p_type_code text, p_reason text)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare j public.einvoice_issue_jobs%rowtype; created boolean := false;
begin
  insert into public.einvoice_issue_jobs (document_key, request_id, type_code, reason)
    values (p_document_key, p_request_id, p_type_code, p_reason)
    on conflict (document_key) do nothing returning * into j;
  if found then created := true;
  else
    select * into j from public.einvoice_issue_jobs where document_key = p_document_key;
    if j.request_id <> p_request_id or j.type_code <> p_type_code or j.reason <> p_reason then
      raise exception 'EINV_JOB_MISMATCH' using errcode = 'P0001'; end if;
  end if;
  return jsonb_build_object('jobId', j.id, 'documentKey', j.document_key, 'status', j.status, 'created', created);
end;
$$;

-- Store one signed document and move the chain head, in one transaction. Lock order: unit, then job.
-- p_icv / p_pih are the head the Worker signed against; if the head moved, nothing is stored (EINV_CHAIN_HEAD_MOVED)
-- and the Worker re-signs on the new head. A retry for an already issued key with the same hash is a replay.
create or replace function public.einv_commit_document(
  p_environment text, p_unit_id bigint, p_icv bigint, p_pih text, p_invoice_hash text,
  p_document_key text, p_invoice_number text, p_document_uuid uuid, p_type_code text, p_subtype text,
  p_request_id bigint, p_references_document_id bigint, p_issue_date date, p_issue_time time,
  p_net numeric, p_vat numeric, p_gross numeric, p_signed_xml text, p_xml_sha256 text, p_qr text, p_certificate_serial text)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare u public.einvoice_units%rowtype; j public.einvoice_issue_jobs%rowtype; d public.einvoice_documents%rowtype;
begin
  select * into u from public.einvoice_units where id = p_unit_id for update;
  if not found or not u.active then raise exception 'EINV_UNIT_NOT_ACTIVE' using errcode = 'PT409'; end if;
  if u.environment is distinct from p_environment then raise exception 'EINV_ENVIRONMENT_MISMATCH' using errcode = 'P0001'; end if;
  select * into j from public.einvoice_issue_jobs where document_key = p_document_key for update;
  if not found then raise exception 'EINV_JOB_NOT_FOUND' using errcode = 'P0001'; end if;
  if j.status = 'issued' then
    select * into d from public.einvoice_documents where id = j.document_id;
    if d.invoice_hash = p_invoice_hash then
      return jsonb_build_object('documentId', d.id, 'unitId', d.unit_id, 'icv', d.icv, 'invoiceHash', d.invoice_hash, 'replayed', true);
    end if;
    raise exception 'EINV_ALREADY_ISSUED' using errcode = 'PT409';
  end if;
  if j.status <> 'pending' then raise exception 'EINV_JOB_NOT_PENDING' using errcode = 'PT409'; end if;
  if j.request_id is distinct from p_request_id or j.type_code is distinct from p_type_code then
    raise exception 'EINV_JOB_MISMATCH' using errcode = 'P0001'; end if;
  if p_icv is distinct from u.last_icv + 1 or p_pih is distinct from u.last_hash then
    raise exception 'EINV_CHAIN_HEAD_MOVED' using errcode = 'PT409'; end if;
  begin
    insert into public.einvoice_documents (unit_id, icv, pih, invoice_hash, document_key, invoice_number, document_uuid,
      type_code, subtype, request_id, references_document_id, issue_date, issue_time, net_amount, vat_amount, gross_amount,
      signed_xml, xml_sha256, qr, certificate_serial)
    values (u.id, p_icv, p_pih, p_invoice_hash, p_document_key, p_invoice_number, p_document_uuid,
      p_type_code, p_subtype, p_request_id, p_references_document_id, p_issue_date, p_issue_time, p_net, p_vat, p_gross,
      p_signed_xml, p_xml_sha256, p_qr, p_certificate_serial)
    returning * into d;
  exception
    when unique_violation then raise exception 'EINV_DOCUMENT_INVALID' using errcode = 'P0001', detail = sqlerrm;
    when check_violation or not_null_violation or foreign_key_violation then
      raise exception 'EINV_DOCUMENT_INVALID' using errcode = 'P0001', detail = sqlerrm;
  end;
  update public.einvoice_units set last_icv = d.icv, last_hash = d.invoice_hash where id = u.id;
  update public.einvoice_issue_jobs set status = 'issued', document_id = d.id, attempts = attempts + 1,
    last_error_code = '', version = version + 1 where id = j.id;
  return jsonb_build_object('documentId', d.id, 'unitId', d.unit_id, 'icv', d.icv, 'invoiceHash', d.invoice_hash, 'replayed', false);
end;
$$;

alter table public.einvoice_units enable row level security;
alter table public.einvoice_issue_jobs enable row level security;
alter table public.einvoice_documents enable row level security;
alter table public.einvoice_submissions enable row level security;

revoke all on public.einvoice_units, public.einvoice_issue_jobs, public.einvoice_documents, public.einvoice_submissions
  from public, anon, authenticated, service_role;
grant select, insert on public.einvoice_documents, public.einvoice_submissions to service_role;
grant select, insert, update on public.einvoice_units, public.einvoice_issue_jobs to service_role;
revoke all on sequence public.einvoice_units_id_seq, public.einvoice_issue_jobs_id_seq,
  public.einvoice_documents_id_seq, public.einvoice_submissions_id_seq from public, anon, authenticated, service_role;
grant usage, select on sequence public.einvoice_units_id_seq, public.einvoice_issue_jobs_id_seq,
  public.einvoice_documents_id_seq, public.einvoice_submissions_id_seq to service_role;

do $grants$
begin
  revoke all on function public.guard_einvoice_document_insert() from public, anon, authenticated;
  revoke all on function public.guard_einvoice_unit() from public, anon, authenticated;
  revoke all on function public.guard_einvoice_issue_job() from public, anon, authenticated;
  revoke all on function public.einv_open_unit(text, text) from public, anon, authenticated;
  revoke all on function public.einv_read_chain_head(text) from public, anon, authenticated;
  revoke all on function public.einv_enqueue_issue_job(text, bigint, text, text) from public, anon, authenticated;
  revoke all on function public.einv_commit_document(text, bigint, bigint, text, text, text, text, uuid, text, text,
    bigint, bigint, date, time, numeric, numeric, numeric, text, text, text, text) from public, anon, authenticated;
  grant execute on function public.einv_open_unit(text, text) to service_role;
  grant execute on function public.einv_read_chain_head(text) to service_role;
  grant execute on function public.einv_enqueue_issue_job(text, bigint, text, text) to service_role;
  grant execute on function public.einv_commit_document(text, bigint, bigint, text, text, text, text, uuid, text, text,
    bigint, bigint, date, time, numeric, numeric, numeric, text, text, text, text) to service_role;
end
$grants$;
