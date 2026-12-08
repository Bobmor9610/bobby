-- supabase/migrations/20261209093500_fin_party_commands.sql
-- Accounting phase 1, PR 2, Task 6: company profile, finance settings, customer accounts and branches,
-- proof file registration. Every command is security invoker, runs with search_path = '', is granted to
-- service_role only, and (except fin_attach_file, idempotent per object key) uses idempotency begin/finish.

set lock_timeout = '5s';

create or replace function public.fin_text(p_payload jsonb, p_key text, p_max integer, p_required boolean default false)
returns text language plpgsql immutable security invoker set search_path = '' as $$
declare v text := btrim(coalesce(p_payload->>p_key, ''));
begin
  if (p_required and v = '') or length(v) > p_max
     or (p_payload ? p_key and jsonb_typeof(p_payload->p_key) not in ('string', 'null')) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001', detail = p_key;
  end if;
  return v;
end;
$$;

create or replace function public.fin_save_supplier_profile(
  p_payload jsonb, p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; next_version integer; created public.finance_supplier_profiles%rowtype;
  allowed constant text[] := array['legalNameAr', 'legalNameEn', 'brandNameAr', 'vatNumber', 'crNumber', 'addressLine',
    'city', 'postalCode', 'phone', 'email'];
begin
  if not public.aw_actor_is_system_owner(p_actor_user_id) then raise exception 'FIN_OWNER_REQUIRED' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_object_keys(p_payload) k where k <> all(allowed)) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_supplier_profile', p_fingerprint);
  if replay is not null then return replay; end if;
  lock table public.finance_supplier_profiles in share row exclusive mode;
  select coalesce(max(version), 0) + 1 into next_version from public.finance_supplier_profiles;
  begin
    insert into public.finance_supplier_profiles (version, legal_name_ar, legal_name_en, brand_name_ar, vat_number, cr_number,
      address_line, city, postal_code, phone, email, created_by_user_id)
    values (next_version, public.fin_text(p_payload, 'legalNameAr', 300, true), public.fin_text(p_payload, 'legalNameEn', 300, true),
      public.fin_text(p_payload, 'brandNameAr', 120), public.fin_text(p_payload, 'vatNumber', 15, true),
      public.fin_text(p_payload, 'crNumber', 10, true), public.fin_text(p_payload, 'addressLine', 300, true),
      public.fin_text(p_payload, 'city', 120, true), public.fin_text(p_payload, 'postalCode', 5),
      public.fin_text(p_payload, 'phone', 40), public.fin_text(p_payload, 'email', 200), p_actor_user_id)
    returning * into created;
  exception when check_violation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('supplier_profile', created.id, null, 'supplier_profile_saved', p_actor_user_id, 'admin',
    jsonb_build_object('version', created.version), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_supplier_profile', p_fingerprint,
    jsonb_build_object('id', created.id, 'version', created.version));
end;
$$;

create or replace function public.fin_read_supplier_profile()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce((select jsonb_build_object('configured', true, 'id', p.id, 'version', p.version,
      'legalNameAr', p.legal_name_ar, 'legalNameEn', p.legal_name_en, 'brandNameAr', p.brand_name_ar,
      'vatNumber', p.vat_number, 'crNumber', p.cr_number, 'addressLine', p.address_line, 'city', p.city,
      'postalCode', p.postal_code, 'phone', p.phone, 'email', p.email, 'createdAt', p.created_at)
    from public.finance_supplier_profiles p order by p.version desc limit 1), jsonb_build_object('configured', false));
$$;

create or replace function public.fin_save_settings(
  p_expected_version integer, p_payout_owner_threshold text, p_late_collection_minutes integer,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; s public.finance_settings%rowtype;
begin
  if not public.aw_actor_is_system_owner(p_actor_user_id) then raise exception 'FIN_OWNER_REQUIRED' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_settings', p_fingerprint);
  if replay is not null then return replay; end if;
  select * into s from public.finance_settings where id for update;
  if s.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if p_late_collection_minutes is null or p_late_collection_minutes not between 1 and 1440 then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  update public.finance_settings set payout_owner_threshold = public.aw_parse_money(p_payout_owner_threshold),
    late_collection_minutes = p_late_collection_minutes, version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
    where id returning * into s;
  perform public.fin_append_event('finance_settings', 1, null, 'settings_saved', p_actor_user_id, 'admin',
    jsonb_build_object('payoutOwnerThreshold', to_char(s.payout_owner_threshold, 'FM9999999990.00'),
      'lateCollectionMinutes', s.late_collection_minutes, 'version', s.version), p_worker_request_id);
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_settings', p_fingerprint,
    jsonb_build_object('version', s.version));
end;
$$;

create or replace function public.fin_read_settings()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('version', version, 'payoutOwnerThreshold', to_char(payout_owner_threshold, 'FM9999999990.00'),
    'lateCollectionMinutes', late_collection_minutes, 'updatedAt', updated_at) from public.finance_settings where id;
$$;

create or replace function public.fin_customer_account_json(p_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'legalName', a.legal_name, 'legalNameEn', a.legal_name_en,
    'vatStatus', a.vat_status, 'vatNumber', a.vat_number, 'crNumber', a.cr_number, 'taxGroupVatNumber', a.tax_group_vat_number,
    'address', a.address, 'phone', a.phone, 'invoiceChannel', a.invoice_channel, 'invoiceRecipient', a.invoice_recipient,
    'paymentTermsDays', a.payment_terms_days, 'status', a.status, 'version', a.version,
    'branches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'address', b.address,
        'status', b.status, 'version', b.version) order by b.name)
      from public.customer_account_branches b where b.customer_account_id = a.id), '[]'::jsonb))
  from public.customer_accounts a where a.id = p_id;
$$;

create or replace function public.fin_save_customer_account(
  p_account_id bigint, p_expected_version integer, p_payload jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; before_state jsonb; acct public.customer_accounts%rowtype; allowed constant text[] := array[
  'kind', 'legalName', 'legalNameEn', 'vatStatus', 'vatNumber', 'crNumber', 'taxGroupVatNumber', 'address', 'phone',
  'invoiceChannel', 'invoiceRecipient', 'paymentTermsDays', 'status'];
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if jsonb_typeof(p_payload) is distinct from 'object' then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if exists (select 1 from jsonb_object_keys(p_payload) k where k <> all(allowed)) then
    raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_customer_account', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    if p_account_id is null then
      insert into public.customer_accounts (kind, legal_name, legal_name_en, vat_status, vat_number, cr_number, tax_group_vat_number,
        address, phone, invoice_channel, invoice_recipient, payment_terms_days, status, created_by_user_id, updated_by_user_id)
      values (p_payload->>'kind', public.fin_text(p_payload, 'legalName', 300, true), public.fin_text(p_payload, 'legalNameEn', 300),
        coalesce(p_payload->>'vatStatus', 'unknown'), nullif(public.fin_text(p_payload, 'vatNumber', 15), ''),
        nullif(public.fin_text(p_payload, 'crNumber', 10), ''), nullif(public.fin_text(p_payload, 'taxGroupVatNumber', 15), ''),
        coalesce(p_payload->'address', '{}'::jsonb), public.fin_text(p_payload, 'phone', 40), nullif(p_payload->>'invoiceChannel', ''),
        public.fin_text(p_payload, 'invoiceRecipient', 300), (p_payload->>'paymentTermsDays')::integer,
        coalesce(p_payload->>'status', 'active'), p_actor_user_id, p_actor_user_id)
      returning * into acct;
    else
      select * into acct from public.customer_accounts where id = p_account_id for update;
      if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
      if acct.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
      if p_payload ? 'kind' and p_payload->>'kind' <> acct.kind then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if (p_payload ? 'legalName' and public.fin_text(p_payload, 'legalName', 300) = '')
         or (p_payload ? 'address' and jsonb_typeof(p_payload->'address') is distinct from 'object') then
        raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      before_state := public.fin_customer_account_json(acct.id);
      update public.customer_accounts set
        legal_name = coalesce(nullif(public.fin_text(p_payload, 'legalName', 300), ''), legal_name),
        legal_name_en = case when p_payload ? 'legalNameEn' then public.fin_text(p_payload, 'legalNameEn', 300) else legal_name_en end,
        vat_status = coalesce(p_payload->>'vatStatus', vat_status),
        vat_number = case when p_payload ? 'vatNumber' then nullif(public.fin_text(p_payload, 'vatNumber', 15), '') else vat_number end,
        cr_number = case when p_payload ? 'crNumber' then nullif(public.fin_text(p_payload, 'crNumber', 10), '') else cr_number end,
        tax_group_vat_number = case when p_payload ? 'taxGroupVatNumber' then nullif(public.fin_text(p_payload, 'taxGroupVatNumber', 15), '') else tax_group_vat_number end,
        address = coalesce(p_payload->'address', address), phone = case when p_payload ? 'phone' then public.fin_text(p_payload, 'phone', 40) else phone end,
        invoice_channel = case when p_payload ? 'invoiceChannel' then nullif(p_payload->>'invoiceChannel', '') else invoice_channel end,
        invoice_recipient = case when p_payload ? 'invoiceRecipient' then public.fin_text(p_payload, 'invoiceRecipient', 300) else invoice_recipient end,
        payment_terms_days = case when p_payload ? 'paymentTermsDays' then (p_payload->>'paymentTermsDays')::integer else payment_terms_days end,
        status = coalesce(p_payload->>'status', status), version = version + 1, updated_by_user_id = p_actor_user_id, updated_at = now()
      where id = acct.id returning * into acct;
    end if;
  exception
    when unique_violation then raise exception 'FIN_CUSTOMER_ACCOUNT_EXISTS' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  insert into public.customer_account_events (customer_account_id, action, before_state, after_state, actor_user_id, actor_role, worker_request_id)
    values (acct.id, case when p_account_id is null then 'created' else 'updated' end, before_state,
      public.fin_customer_account_json(acct.id), p_actor_user_id, 'accountant', left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', 'customer_account', acct.id, acct.legal_name, case when p_account_id is null then 'created' else 'updated' end,
    p_actor_user_id, 'accountant', before_state, public.fin_customer_account_json(acct.id), jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_customer_account', p_fingerprint,
    public.fin_customer_account_json(acct.id));
end;
$$;

create or replace function public.fin_save_customer_branch(
  p_account_id bigint, p_branch_id bigint, p_name text, p_address jsonb, p_status text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; b public.customer_account_branches%rowtype; before_state jsonb; account_kind text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'fin_save_customer_branch', p_fingerprint);
  if replay is not null then return replay; end if;
  select kind into account_kind from public.customer_accounts where id = p_account_id for update;
  if not found then raise exception 'FIN_ACCOUNT_NOT_FOUND' using errcode = 'P0001'; end if;
  if account_kind <> 'company' then raise exception 'FIN_BRANCH_COMPANY_ONLY' using errcode = 'PT409'; end if;
  begin
    if p_branch_id is null then
      insert into public.customer_account_branches (customer_account_id, name, address, status, created_by_user_id)
        values (p_account_id, btrim(p_name), coalesce(p_address, '{}'::jsonb), coalesce(p_status, 'active'), p_actor_user_id) returning * into b;
    else
      select jsonb_build_object('branchId', x.id, 'name', x.name, 'address', x.address, 'status', x.status, 'version', x.version)
        into before_state from public.customer_account_branches x where x.id = p_branch_id and x.customer_account_id = p_account_id for update;
      if before_state is null then raise exception 'FIN_BRANCH_NOT_FOUND' using errcode = 'P0001'; end if;
      update public.customer_account_branches set name = btrim(p_name), address = coalesce(p_address, address),
        status = coalesce(p_status, status), version = version + 1
        where id = p_branch_id and customer_account_id = p_account_id returning * into b;
    end if;
  exception
    when unique_violation then raise exception 'FIN_BRANCH_DUPLICATE' using errcode = 'PT409';
    when check_violation or not_null_violation then raise exception 'FIN_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
  insert into public.customer_account_events (customer_account_id, action, before_state, after_state, actor_user_id, actor_role, worker_request_id)
    values (p_account_id, case when p_branch_id is null then 'branch_created' else 'branch_updated' end, before_state,
      jsonb_build_object('branchId', b.id, 'name', b.name, 'address', b.address, 'status', b.status, 'version', b.version),
      p_actor_user_id, 'accountant', left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', 'customer_branch', b.id, b.name, case when p_branch_id is null then 'created' else 'updated' end,
    p_actor_user_id, 'accountant', before_state,
    jsonb_build_object('accountId', p_account_id, 'name', b.name, 'status', b.status, 'version', b.version),
    jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
  return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'fin_save_customer_branch', p_fingerprint,
    jsonb_build_object('id', b.id, 'accountId', p_account_id, 'name', b.name, 'status', b.status, 'version', b.version));
end;
$$;

-- Idempotent per object_key (no client key): a repeat with the same purpose, hash and uploader returns the
-- existing row and writes nothing; a different payload for the same key is a conflict.
create or replace function public.fin_attach_file(
  p_purpose text, p_object_key text, p_file_name text, p_content_type text, p_size_bytes integer, p_sha256 text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare role_name text; f public.finance_files%rowtype;
begin
  role_name := public.aw_require_actor(p_actor_user_id,
    case when p_purpose = 'refund_proof' then array['technician', 'accountant'] else array['accountant'] end);
  if p_object_key is null or p_sha256 is null or p_content_type is null or p_file_name is null or btrim(p_file_name) = ''
     or split_part(p_object_key, '/', 2) is distinct from p_purpose
     or substring(p_object_key from '/([0-9a-f]{64})\.[a-z]+$') is distinct from p_sha256
     or (case substring(p_object_key from '\.([a-z]+)$')
           when 'pdf' then 'application/pdf' when 'jpg' then 'image/jpeg' when 'jpeg' then 'image/jpeg'
           when 'png' then 'image/png' when 'webp' then 'image/webp' end) is distinct from p_content_type then
    raise exception 'FIN_FILE_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fin_attach_file:' || p_object_key, 0));
  select * into f from public.finance_files where object_key = p_object_key;
  if found then
    if f.purpose <> p_purpose or f.sha256 is distinct from p_sha256 or f.uploaded_by_user_id <> p_actor_user_id then
      raise exception 'FIN_FILE_EXISTS' using errcode = 'PT409'; end if;
    return jsonb_build_object('id', f.id, 'replayed', true);
  end if;
  begin
    insert into public.finance_files (purpose, object_key, file_name, content_type, size_bytes, sha256, uploaded_by_user_id)
      values (p_purpose, p_object_key, left(p_file_name, 200), p_content_type, p_size_bytes, p_sha256, p_actor_user_id) returning * into f;
  exception when check_violation or not_null_violation then raise exception 'FIN_FILE_INVALID' using errcode = 'P0001';
  end;
  perform public.fin_append_event('file', f.id, null, 'file_attached', p_actor_user_id, role_name,
    jsonb_build_object('purpose', f.purpose, 'sha256', f.sha256, 'sizeBytes', f.size_bytes), p_worker_request_id);
  return jsonb_build_object('id', f.id, 'replayed', false);
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_text', 'fin_save_supplier_profile', 'fin_read_supplier_profile', 'fin_save_settings',
      'fin_read_settings', 'fin_customer_account_json', 'fin_save_customer_account', 'fin_save_customer_branch', 'fin_attach_file')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
