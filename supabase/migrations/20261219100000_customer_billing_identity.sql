-- supabase/migrations/20261219100000_customer_billing_identity.sql
-- Approved billing identity for company customers (docs/superpowers/specs/2026-12-19-billing-identity-design.md,
-- docs/superpowers/plans/2026-12-19-billing-identity.md). The accountant approves one identity per company with
-- evidence and a reason; each approval is an immutable version, is copied into the account, maps order source keys,
-- marks duplicate Daftra links and queues one Daftra client update. Issued claim statements keep the version they were
-- issued with. Service-role only; nothing here calls Daftra.

set lock_timeout = '5s';

-- A. Rules ----------------------------------------------------------------------------------------------------

create or replace function public.cust_national_address_valid(a jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(a) = 'object'
    and not exists (select 1 from jsonb_object_keys(a) k where k <> all(array['buildingNumber', 'street', 'district', 'city',
      'postalCode', 'additionalNumber', 'shortAddress']))
    and coalesce(a->>'buildingNumber', '') ~ '^[0-9]{4}$'
    and length(btrim(coalesce(a->>'street', ''))) between 1 and 120
    and length(btrim(coalesce(a->>'district', ''))) between 1 and 120
    and length(btrim(coalesce(a->>'city', ''))) between 1 and 80
    and coalesce(a->>'postalCode', '') ~ '^[0-9]{5}$'
    and coalesce(a->>'additionalNumber', '') ~ '^[0-9]{4}$'
    and (coalesce(a->>'shortAddress', '') = '' or a->>'shortAddress' ~ '^[A-Z]{4}[0-9]{4}$'), false)
$$;

-- B. Tables ---------------------------------------------------------------------------------------------------

create table public.customer_identity_versions (
  id bigint generated always as identity primary key,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  version_no integer not null check (version_no >= 1),
  legal_name text not null check (length(btrim(legal_name)) between 2 and 300),
  legal_name_en text not null default '' check (length(legal_name_en) <= 300),
  trade_name text not null default '' check (length(trade_name) <= 200),
  vat_number text not null check (vat_number ~ '^3[0-9]{13}3$'),
  tax_group_vat_number text check (tax_group_vat_number ~ '^3[0-9]{13}3$'),
  cr_number text not null check (cr_number ~ '^[0-9]{10}$'),
  national_address jsonb not null check (public.cust_national_address_valid(national_address)),
  invoice_branch_id bigint references public.customer_account_branches(id) on delete restrict,
  daftra_client_id bigint references public.daftra_clients(daftra_client_id) on delete restrict,
  source_keys text[] not null default '{}',
  evidence_file_id bigint not null references public.finance_files(id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  approved_by_user_id bigint not null references public.users(id) on delete restrict,
  approved_at timestamptz not null default now(),
  previous_version_id bigint references public.customer_identity_versions(id) on delete restrict,
  unique (customer_account_id, version_no)
);
create trigger customer_identity_versions_append_only before update or delete on public.customer_identity_versions
  for each row execute function public.guard_aw_finance_append_only();

alter table public.customer_accounts
  add column trade_name text not null default '' check (length(trade_name) <= 200),
  add column national_address jsonb check (national_address is null or public.cust_national_address_valid(national_address)),
  add column identity_version_id bigint references public.customer_identity_versions(id) on delete restrict;

alter table public.daftra_client_links
  add column role text not null default 'primary' check (role in ('primary', 'duplicate'));

create table public.daftra_outbox (
  id bigint generated always as identity primary key,
  kind text not null default 'client_update' check (kind = 'client_update'),
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  identity_version_id bigint not null unique references public.customer_identity_versions(id) on delete restrict,
  daftra_client_id bigint not null references public.daftra_clients(daftra_client_id) on delete restrict,
  link_id bigint not null references public.daftra_client_links(id) on delete restrict,
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and payload <> '{}'::jsonb),
  status text not null default 'queued' check (status in ('queued', 'sending', 'done', 'retry', 'needs_attention', 'superseded')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  last_error text not null default '' check (last_error ~ '^[A-Z0-9_]{0,64}$'),
  last_error_detail text not null default '' check (length(last_error_detail) <= 300),
  daftra_after jsonb check (daftra_after is null or jsonb_typeof(daftra_after) = 'object'),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'sending') = (claimed_at is not null))
);
create index daftra_outbox_due_idx on public.daftra_outbox (next_attempt_at, id) where status in ('queued', 'retry');
-- At most one write is in flight, whatever the concurrency of the callers.
create unique index daftra_outbox_one_sending on public.daftra_outbox ((true)) where status = 'sending';
create index daftra_outbox_account_idx on public.daftra_outbox (customer_account_id, id desc);

-- Events of approvals and writes go to the D1 link history.
alter table public.daftra_sync_events drop constraint daftra_sync_events_action_check;
alter table public.daftra_sync_events add constraint daftra_sync_events_action_check check (action in ('auto_linked', 'suggested',
  'needs_review', 'confirmed', 'rejected', 'unlinked', 'superseded', 'conflict', 'conflict_cleared', 'conflict_accepted', 'created',
  'identity_approved', 'marked_duplicate', 'write_queued', 'write_sent', 'write_done', 'write_retry', 'write_needs_attention',
  'write_superseded', 'write_requeued'));

alter table public.customer_account_events drop constraint customer_account_events_action_check;
alter table public.customer_account_events add constraint customer_account_events_action_check
  check (action in ('created', 'updated', 'branch_created', 'branch_updated', 'identity_approved'));

alter table public.finance_files drop constraint finance_files_purpose_check;
alter table public.finance_files add constraint finance_files_purpose_check
  check (purpose in ('company_approval', 'bank_proof', 'refund_proof', 'offset_proof', 'copper_receipt', 'identity_evidence'));

-- Claim statements keep the identity they were issued with.
alter table public.installation_claim_statements
  add column identity_version_id bigint references public.customer_identity_versions(id) on delete restrict;

create or replace function public.installation_claim_statement_identity_snapshot()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.identity_version_id := null; return new; end if;
  if old.status = 'draft' and new.status = 'issued' then
    select a.identity_version_id into new.identity_version_id from public.customer_accounts a where a.id = new.customer_account_id;
  elsif new.identity_version_id is distinct from old.identity_version_id then
    raise exception 'INST_FIELDS_IMMUTABLE' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
-- Named after ..._guard so it fires after the guard (triggers fire in name order).
create trigger installation_claim_statements_identity_snapshot before insert or update on public.installation_claim_statements
  for each row execute function public.installation_claim_statement_identity_snapshot();

alter table public.customer_identity_versions enable row level security;
alter table public.daftra_outbox enable row level security;
revoke all on public.customer_identity_versions, public.daftra_outbox from public, anon, authenticated;
grant select, insert on public.customer_identity_versions to service_role;
grant select, insert, update on public.daftra_outbox to service_role;
grant update (trade_name, national_address, identity_version_id) on public.customer_accounts to service_role;
grant update (role) on public.daftra_client_links to service_role;
grant update (identity_version_id) on public.installation_claim_statements to service_role;

-- C. Reads ----------------------------------------------------------------------------------------------------

-- needs_decision: a primary link still open for a decision (suggested, needs_review or conflict); approved: a version
-- exists; otherwise incomplete. Duplicate links never ask for a decision.
create or replace function public.cust_identity_state(p_account_id bigint)
returns text language sql stable security invoker set search_path = '' as $$
  select case
    when exists (select 1 from public.daftra_client_links l where l.customer_account_id = p_account_id and l.role = 'primary'
                 and l.status in ('suggested', 'needs_review', 'conflict')) then 'needs_decision'
    when (select a.identity_version_id from public.customer_accounts a where a.id = p_account_id) is not null then 'approved'
    else 'incomplete' end
$$;

create or replace function public.cust_identity_version_json(v public.customer_identity_versions)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', v.id, 'versionNo', v.version_no, 'legalName', v.legal_name, 'legalNameEn', v.legal_name_en,
    'tradeName', v.trade_name, 'vatNumber', v.vat_number, 'taxGroupVatNumber', v.tax_group_vat_number, 'crNumber', v.cr_number,
    'nationalAddress', v.national_address, 'invoiceBranchId', v.invoice_branch_id, 'daftraClientId', v.daftra_client_id,
    'sourceKeys', to_jsonb(v.source_keys), 'evidenceFileId', v.evidence_file_id,
    'evidenceFileName', (select f.file_name from public.finance_files f where f.id = v.evidence_file_id),
    'reason', v.reason, 'approvedByUserId', v.approved_by_user_id,
    'approvedByName', (select u.name from public.users u where u.id = v.approved_by_user_id),
    'approvedAt', v.approved_at, 'previousVersionId', v.previous_version_id)
$$;

create or replace function public.daftra_outbox_json(o public.daftra_outbox)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'customerAccountId', o.customer_account_id, 'identityVersionId', o.identity_version_id,
    'daftraClientId', o.daftra_client_id, 'linkId', o.link_id, 'before', o.before, 'payload', o.payload, 'status', o.status,
    'attempts', o.attempts, 'nextAttemptAt', o.next_attempt_at, 'lastError', o.last_error, 'lastErrorDetail', o.last_error_detail,
    'daftraAfter', o.daftra_after, 'version', o.version, 'createdAt', o.created_at, 'updatedAt', o.updated_at)
$$;

create or replace function public.cust_read_identity(p_account_id bigint, p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare a public.customer_accounts%rowtype;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  select * into a from public.customer_accounts where id = p_account_id;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  return jsonb_build_object(
    'account', public.fin_customer_account_json(a.id),
    'current', (select public.cust_identity_version_json(v) from public.customer_identity_versions v where v.id = a.identity_version_id),
    'history', coalesce((select jsonb_agg(public.cust_identity_version_json(v) order by v.version_no desc)
      from (select * from public.customer_identity_versions x where x.customer_account_id = a.id order by x.version_no desc limit 50) v), '[]'::jsonb),
    'sources', coalesce((select jsonb_agg(jsonb_build_object('linkId', l.id, 'linkStatus', l.status, 'role', l.role,
        'linkVersion', l.version, 'client', public.daftra_client_json(c)) order by l.id)
      from public.daftra_client_links l join public.daftra_clients c on c.daftra_client_id = l.daftra_client_id
      where l.customer_account_id = a.id and l.status in ('linked', 'conflict', 'suggested', 'needs_review')), '[]'::jsonb),
    'sourceKeys', coalesce((select jsonb_agg(s.source_key order by s.source_key) from public.installation_entity_sources s
      where s.customer_account_id = a.id), '[]'::jsonb),
    'outbox', coalesce((select jsonb_agg(public.daftra_outbox_json(o) order by o.id desc)
      from (select * from public.daftra_outbox x where x.customer_account_id = a.id order by x.id desc limit 10) o), '[]'::jsonb),
    'state', public.cust_identity_state(a.id));
end;
$$;

-- The buyer printed on a claim statement: the identity version it was issued with, else the live account.
create or replace function public.cust_statement_buyer(p_statement_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(
    (select public.cust_identity_version_json(v) || jsonb_build_object('snapshot', true)
       from public.installation_claim_statements s join public.customer_identity_versions v on v.id = s.identity_version_id
      where s.id = p_statement_id),
    (select jsonb_build_object('legalName', a.legal_name, 'legalNameEn', a.legal_name_en, 'vatNumber', a.vat_number,
        'taxGroupVatNumber', a.tax_group_vat_number, 'crNumber', a.cr_number, 'nationalAddress', a.national_address, 'snapshot', false)
       from public.installation_claim_statements s join public.customer_accounts a on a.id = s.customer_account_id
      where s.id = p_statement_id))
$$;

-- The account JSON and the claim statement read gain the new keys. Each is redefined from its own current definition
-- with one exact insertion (same method as 20261216160000_installation_accountant_reads.sql).
do $$
declare fid oid; def text; n integer; old_text text; new_text text;
begin
  select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'fin_customer_account_json';
  def := pg_get_functiondef(fid);
  old_text := '''version'', a.version,';
  new_text := '''version'', a.version, ''tradeName'', a.trade_name, ''nationalAddress'', a.national_address, '
    || '''identityVersionId'', a.identity_version_id, ''identityState'', public.cust_identity_state(a.id),';
  n := (length(def) - length(replace(def, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception 'expected one version key in fin_customer_account_json, found %', n; end if;
  execute replace(def, old_text, new_text);

  select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'inst_read_claim_statement';
  def := pg_get_functiondef(fid);
  old_text := '''version'', s.version, ''totals'', totals,';
  new_text := '''version'', s.version, ''buyer'', public.cust_statement_buyer(s.id), ''totals'', totals,';
  n := (length(def) - length(replace(def, old_text, ''))) / length(old_text);
  if n <> 1 then raise exception 'expected one version key in inst_read_claim_statement, found %', n; end if;
  execute replace(def, old_text, new_text);
end;
$$;

-- D. Approval -------------------------------------------------------------------------------------------------

create or replace function public.cust_approve_identity(p_account_id bigint, p_expected_version integer, p_payload jsonb,
  p_daftra_before jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; acct public.customer_accounts%rowtype; v public.customer_identity_versions%rowtype; before_state jsonb;
  idn jsonb; addr jsonb; keys text[]; dup_ids bigint[]; daftra_id bigint; branch_id bigint; file_id bigint; why text;
  primary_link public.daftra_client_links%rowtype; k text; d bigint; l record; o record; next_no integer;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if jsonb_typeof(p_payload) is distinct from 'object' or jsonb_typeof(p_payload->'identity') is distinct from 'object'
     or exists (select 1 from jsonb_object_keys(p_payload) x where x <> all(array['identity', 'invoiceBranchId', 'daftraClientId',
       'duplicateDaftraClientIds', 'sourceKeys', 'evidenceFileId', 'reason', 'daftraPayload'])) then
    raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'cust_approve_identity', p_fingerprint);
  if replay is not null then return replay || jsonb_build_object('replayed', true); end if;

  select * into acct from public.customer_accounts where id = p_account_id for update;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if acct.kind <> 'company' then raise exception 'FIN_NOT_COMPANY' using errcode = 'PT409'; end if;
  if acct.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;

  idn := p_payload->'identity';
  addr := idn->'nationalAddress';
  if jsonb_typeof(addr) is distinct from 'object' then raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001'; end if;
  why := btrim(coalesce(p_payload->>'reason', ''));
  if length(why) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
  begin
    file_id := (p_payload->>'evidenceFileId')::bigint;
    branch_id := (p_payload->>'invoiceBranchId')::bigint;
    daftra_id := (p_payload->>'daftraClientId')::bigint;
    select coalesce(array_agg(x::bigint), '{}') into dup_ids from jsonb_array_elements_text(coalesce(p_payload->'duplicateDaftraClientIds', '[]')) x;
    select coalesce(array_agg(distinct lower(btrim(x))), '{}') into keys from jsonb_array_elements_text(coalesce(p_payload->'sourceKeys', '[]')) x;
  exception when others then raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001';
  end;
  if cardinality(keys) > 20 or exists (select 1 from unnest(keys) x where x !~ '^[a-z0-9_]{2,40}$') then
    raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.finance_files f where f.id = file_id and f.purpose = 'identity_evidence') then
    raise exception 'FIN_EVIDENCE_INVALID' using errcode = 'P0001'; end if;
  if branch_id is not null and not exists (select 1 from public.customer_account_branches b
      where b.id = branch_id and b.customer_account_id = acct.id and b.status = 'active') then
    raise exception 'FIN_BRANCH_INVALID' using errcode = 'P0001'; end if;

  if daftra_id is not null then
    select * into primary_link from public.daftra_client_links
      where daftra_client_id = daftra_id and customer_account_id = acct.id and status = 'linked' for update;
    if not found then raise exception 'DAFTRA_NOT_LINKED' using errcode = 'PT409'; end if;
    if jsonb_typeof(p_daftra_before) is distinct from 'object' or jsonb_typeof(p_payload->'daftraPayload') is distinct from 'object'
       or p_payload->'daftraPayload' = '{}'::jsonb then
      raise exception 'DAFTRA_BEFORE_REQUIRED' using errcode = 'P0001'; end if;
  end if;
  -- Any approval supersedes queued writes; one already being sent would finish with a superseded identity.
  if exists (select 1 from public.daftra_outbox x where x.customer_account_id = acct.id and x.status = 'sending') then
    raise exception 'DAFTRA_WRITE_IN_PROGRESS' using errcode = 'PT409'; end if;
  foreach d in array dup_ids loop
    if d = daftra_id or not exists (select 1 from public.daftra_client_links x where x.daftra_client_id = d
        and x.customer_account_id = acct.id and x.status in ('suggested', 'needs_review', 'conflict', 'rejected')) then
      raise exception 'DAFTRA_DUPLICATE_INVALID' using errcode = 'P0001'; end if;
  end loop;
  foreach k in array keys loop
    if exists (select 1 from public.installation_entity_sources s where s.source_key = k and s.customer_account_id <> acct.id) then
      raise exception 'FIN_SOURCE_KEY_TAKEN' using errcode = 'PT409'; end if;
  end loop;

  select coalesce(max(version_no), 0) + 1 into next_no from public.customer_identity_versions where customer_account_id = acct.id;
  before_state := public.fin_customer_account_json(acct.id);
  begin
    insert into public.customer_identity_versions (customer_account_id, version_no, legal_name, legal_name_en, trade_name, vat_number,
        tax_group_vat_number, cr_number, national_address, invoice_branch_id, daftra_client_id, source_keys, evidence_file_id, reason,
        approved_by_user_id, previous_version_id)
      values (acct.id, next_no, btrim(coalesce(idn->>'legalName', '')), btrim(coalesce(idn->>'legalNameEn', '')),
        btrim(coalesce(idn->>'tradeName', '')), idn->>'vatNumber', nullif(btrim(coalesce(idn->>'taxGroupVatNumber', '')), ''),
        idn->>'crNumber', addr - 'shortAddress' || case when coalesce(addr->>'shortAddress', '') = '' then '{}'::jsonb
          else jsonb_build_object('shortAddress', addr->>'shortAddress') end,
        branch_id, daftra_id, keys, file_id, why, p_actor_user_id, acct.identity_version_id)
      returning * into v;
    update public.customer_accounts set legal_name = v.legal_name, legal_name_en = v.legal_name_en, trade_name = v.trade_name,
        vat_status = 'registered', vat_number = v.vat_number, cr_number = v.cr_number, tax_group_vat_number = v.tax_group_vat_number,
        national_address = v.national_address,
        address = jsonb_build_object('line', concat_ws(' ', v.national_address->>'buildingNumber', v.national_address->>'street')
          || '، ' || (v.national_address->>'district'), 'city', v.national_address->>'city', 'postalCode', v.national_address->>'postalCode'),
        identity_version_id = v.id, version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
      where id = acct.id returning * into acct;
  exception
    when check_violation or not_null_violation or invalid_text_representation or null_value_not_allowed then
      raise exception 'FIN_IDENTITY_INVALID' using errcode = 'P0001';
    when unique_violation then raise exception 'FIN_CUSTOMER_ACCOUNT_EXISTS' using errcode = 'PT409';
  end;

  if daftra_id is not null then
    update public.daftra_client_links set role = 'primary', updated_at = now() where id = primary_link.id and role <> 'primary';
    perform public.daftra_log(primary_link.id, 'identity_approved', primary_link.status, primary_link.status, 'version ' || v.version_no, p_actor_user_id);
  end if;
  for l in select x.id, x.status from public.daftra_client_links x
           where x.customer_account_id = acct.id and x.daftra_client_id = any(dup_ids) and x.role <> 'duplicate' for update loop
    update public.daftra_client_links set role = 'duplicate', version = version + 1, updated_at = now() where id = l.id;
    perform public.daftra_log(l.id, 'marked_duplicate', l.status, l.status, 'version ' || v.version_no, p_actor_user_id);
  end loop;
  foreach k in array keys loop perform public.inst_save_entity_source(k, acct.id, p_actor_user_id); end loop;

  for o in select x.id, x.link_id from public.daftra_outbox x
           where x.customer_account_id = acct.id and x.status in ('queued', 'retry', 'needs_attention') for update loop
    update public.daftra_outbox set status = 'superseded', version = version + 1, updated_at = now() where id = o.id;
    perform public.daftra_log(o.link_id, 'write_superseded', null, 'superseded', 'outbox ' || o.id, p_actor_user_id);
  end loop;
  if daftra_id is not null then
    insert into public.daftra_outbox (customer_account_id, identity_version_id, daftra_client_id, link_id, before, payload)
      values (acct.id, v.id, daftra_id, primary_link.id, p_daftra_before, p_payload->'daftraPayload');
    perform public.daftra_log(primary_link.id, 'write_queued', null, 'queued', 'version ' || v.version_no, p_actor_user_id);
  end if;

  insert into public.customer_account_events (customer_account_id, action, before_state, after_state, actor_user_id, actor_role, worker_request_id)
    values (acct.id, 'identity_approved', before_state, public.fin_customer_account_json(acct.id), p_actor_user_id, 'accountant',
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', 'customer_account', acct.id, acct.legal_name, 'identity_approved', p_actor_user_id, 'accountant',
    before_state, public.fin_customer_account_json(acct.id),
    jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200), 'identityVersionId', v.id));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'cust_approve_identity', p_fingerprint,
    public.cust_read_identity(acct.id, p_actor_user_id)) || jsonb_build_object('replayed', false);
end;
$$;

-- E. Outbox (system runner and accountant retry) -------------------------------------------------------------

-- One job for the runner, oldest due first. Rows whose link stopped being a linked primary are parked; a row left in
-- sending for 15 minutes (a crashed run) returns to retry: the runner re-reads Daftra before any write.
create or replace function public.daftra_outbox_claim()
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare o public.daftra_outbox%rowtype; x record;
begin
  perform pg_advisory_xact_lock(hashtextextended('daftra_outbox_claim', 0));
  for x in select b.id, b.link_id, b.attempts from public.daftra_outbox b
           where b.status = 'sending' and b.claimed_at < now() - interval '15 minutes' for update skip locked loop
    -- A stale row past the attempt limit is parked, never retried (the attempts check would stop every claim).
    update public.daftra_outbox set status = case when x.attempts >= 6 then 'needs_attention' else 'retry' end, claimed_at = null,
      next_attempt_at = now(), last_error = 'DAFTRA_SENDING_STALE', version = version + 1, updated_at = now() where id = x.id;
    perform public.daftra_log(x.link_id, case when x.attempts >= 6 then 'write_needs_attention' else 'write_retry' end, 'sending',
      case when x.attempts >= 6 then 'needs_attention' else 'retry' end, 'DAFTRA_SENDING_STALE', null);
  end loop;
  for x in select b.id, b.link_id from public.daftra_outbox b join public.daftra_client_links l on l.id = b.link_id
           where b.status in ('queued', 'retry') and not (l.status = 'linked' and l.role = 'primary' and l.daftra_client_id = b.daftra_client_id)
           for update of b skip locked loop
    update public.daftra_outbox set status = 'needs_attention', last_error = 'DAFTRA_LINK_NOT_PRIMARY', version = version + 1,
      updated_at = now() where id = x.id;
    perform public.daftra_log(x.link_id, 'write_needs_attention', null, 'needs_attention', 'DAFTRA_LINK_NOT_PRIMARY', null);
  end loop;
  if exists (select 1 from public.daftra_outbox where status = 'sending') then return null; end if;
  select b.* into o from public.daftra_outbox b
    where b.status in ('queued', 'retry') and b.next_attempt_at <= now()
    order by b.next_attempt_at, b.id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.daftra_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), version = version + 1,
    updated_at = now() where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_sent', null, 'sending', 'attempt ' || o.attempts, null);
  return public.daftra_outbox_json(o);
end;
$$;

create or replace function public.daftra_outbox_record(p_outbox_id bigint, p_expected_version integer, p_outcome text, p_error_code text, p_error_detail text,
  p_daftra_after jsonb)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare o public.daftra_outbox%rowtype; outcome text := p_outcome;
  delays constant interval[] := array['5 minutes', '15 minutes', '1 hour', '6 hours', '6 hours']::interval[];
begin
  if coalesce(outcome, '') not in ('done', 'retry', 'needs_attention') or coalesce(p_error_code, '') !~ '^[A-Z0-9_]{0,64}$'
     or (p_daftra_after is not null and jsonb_typeof(p_daftra_after) <> 'object') then
    raise exception 'DAFTRA_OUTCOME_INVALID' using errcode = 'P0001'; end if;
  select * into o from public.daftra_outbox where id = p_outbox_id for update;
  if not found then raise exception 'DAFTRA_OUTBOX_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status <> 'sending' or o.version is distinct from p_expected_version then raise exception 'DAFTRA_OUTBOX_NOT_SENDING' using errcode = 'PT409'; end if;
  if outcome = 'retry' and o.attempts >= 6 then outcome := 'needs_attention'; end if;
  update public.daftra_outbox set status = outcome, claimed_at = null,
      next_attempt_at = case when outcome = 'retry' then now() + delays[least(o.attempts, 5)] else next_attempt_at end,
      last_error = coalesce(p_error_code, ''), last_error_detail = left(coalesce(p_error_detail, ''), 300),
      daftra_after = coalesce(p_daftra_after, daftra_after), version = version + 1, updated_at = now()
    where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_' || outcome, 'sending', outcome, coalesce(p_error_code, ''), null);
  return public.daftra_outbox_json(o);
end;
$$;

-- The accountant requeues a job from needs_attention or retry. p_new_before (the Daftra record read just now) replaces
-- the stored one only when the accountant accepted the record as it is in Daftra.
create or replace function public.daftra_outbox_retry(p_outbox_id bigint, p_expected_version integer, p_new_before jsonb,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; o public.daftra_outbox%rowtype; before_state jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'daftra_outbox_retry', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into o from public.daftra_outbox where id = p_outbox_id for update;
  if not found then raise exception 'DAFTRA_OUTBOX_NOT_FOUND' using errcode = 'P0001'; end if;
  if o.status not in ('needs_attention', 'retry') then raise exception 'DAFTRA_OUTBOX_NOT_RETRYABLE' using errcode = 'PT409'; end if;
  if o.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if p_new_before is not null and jsonb_typeof(p_new_before) <> 'object' then raise exception 'DAFTRA_BEFORE_REQUIRED' using errcode = 'P0001'; end if;
  before_state := public.daftra_outbox_json(o);
  update public.daftra_outbox set status = 'queued', attempts = 0, next_attempt_at = now(), last_error = '', last_error_detail = '',
      before = coalesce(p_new_before, before), version = version + 1, updated_at = now()
    where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_requeued', null, 'queued', '', p_actor_user_id);
  perform public.aw_audit('finance', 'daftra_outbox', o.id, 'outbox ' || o.id, 'write_requeued', p_actor_user_id, 'accountant',
    before_state, public.daftra_outbox_json(o), jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'daftra_outbox_retry', p_fingerprint, public.daftra_outbox_json(o));
end;
$$;

-- Z. Grants: service_role only (Task 3 appends its functions to this list). ----------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.cust_national_address_valid(jsonb)', 'public.cust_identity_state(bigint)',
    'public.cust_identity_version_json(public.customer_identity_versions)', 'public.daftra_outbox_json(public.daftra_outbox)',
    'public.cust_read_identity(bigint, bigint)', 'public.cust_statement_buyer(bigint)',
    'public.cust_approve_identity(bigint, integer, jsonb, jsonb, uuid, text, bigint, text)',
    'public.installation_claim_statement_identity_snapshot()', 'public.daftra_outbox_claim()',
    'public.daftra_outbox_record(bigint, integer, text, text, text, jsonb)',
    'public.daftra_outbox_retry(bigint, integer, jsonb, uuid, text, bigint, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
