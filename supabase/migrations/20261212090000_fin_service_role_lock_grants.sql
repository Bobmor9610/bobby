-- 20261212090000_fin_service_role_lock_grants.sql
-- Accounting phase 1: the row-lock privilege the Worker role was missing.
--
-- Staging (gate run 48857248485): rpc/fin_match_contractor_remittance and rpc/fin_allocate failed with
-- "permission denied for table finance_bank_transactions" (SQLSTATE 42501). Every accounting command is
-- SECURITY INVOKER, so it runs as service_role, and PostgreSQL requires UPDATE privilege on at least one column of
-- every table read with FOR UPDATE / FOR NO KEY UPDATE / FOR SHARE / FOR KEY SHARE. The local SQL checks ran as a
-- superuser and never saw it.
--
-- Audit of every locking clause (row locks FOR UPDATE/SHARE and LOCK TABLE) in the functions of the 20261209*
-- migrations against the grants of all migrations. Row locks: only two locked tables lacked UPDATE for service_role
-- (they were granted SELECT, INSERT only):
--   finance_bank_transactions  locked by fin_match_contractor_remittance, fin_verify_direct_transfer, fin_allocate,
--                              fin_approve_credit_refund, fin_execute_company_refund, fin_confirm_payout_transfer
--   aw_external_invoices       locked by aw_record_external_invoice (credit note), fin_allocate,
--                              fin_approve_credit_refund, aw_close_request
-- Every other locked table already grants UPDATE to service_role (see DATABASE.md, accounting grants note).
--
-- The grant is column-level on the identity column id: the smallest privilege that satisfies a row lock. With it,
-- service_role still cannot write any data column of these tables, and still has no DELETE or TRUNCATE. The only
-- statement the column grant admits is UPDATE ... SET id = DEFAULT, which the append-only trigger refuses.
-- Nothing is granted to anon or authenticated.
--
-- Table lock: fin_save_supplier_profile (20261209093500) ran LOCK TABLE public.finance_supplier_profiles IN SHARE ROW
-- EXCLUSIVE MODE. LOCK TABLE checks table-level privilege only: SHARE ROW EXCLUSIVE needs UPDATE, DELETE, TRUNCATE or
-- MAINTAIN on the table, and service_role has SELECT, INSERT (a column grant does not count). It is redefined below with
-- the identical signature, settings, grants and behaviour, serialising concurrent saves with a transaction advisory
-- lock instead (no privilege needed); the unique version column stays the backstop. No privilege is added to
-- finance_supplier_profiles, which stays append-only (finance_supplier_profiles_append_only). It was the only LOCK TABLE.

-- finance_bank_transactions stays append-only: trigger finance_bank_transactions_append_only
-- (BEFORE UPDATE OR DELETE, public.guard_aw_finance_append_only) still raises on every UPDATE and DELETE.
grant update (id) on public.finance_bank_transactions to service_role;

-- aw_external_invoices stays append-only: trigger aw_external_invoices_append_only
-- (BEFORE UPDATE OR DELETE, public.guard_aw_finance_append_only) still raises on every UPDATE and DELETE.
grant update (id) on public.aw_external_invoices to service_role;

-- Refuse to finish unless the append-only guards still apply to service_role: both triggers exist and fire in the
-- normal (origin) replication mode, service_role is not a superuser, and it cannot switch session_replication_role
-- to replica (which would skip origin triggers).
do $$
declare t text;
begin
  foreach t in array array['finance_bank_transactions_append_only', 'aw_external_invoices_append_only'] loop
    if not exists (select 1 from pg_trigger g join pg_proc p on p.oid = g.tgfoid
        where g.tgname = t and not g.tgisinternal and g.tgenabled in ('O', 'A')
          and g.tgrelid in ('public.finance_bank_transactions'::regclass, 'public.aw_external_invoices'::regclass)
          and p.proname = 'guard_aw_finance_append_only' and p.pronamespace = 'public'::regnamespace) then
      raise exception 'append-only trigger % is missing or disabled', t;
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role' and rolsuper) then
    raise exception 'service_role is a superuser: append-only triggers could be bypassed';
  end if;
  if has_parameter_privilege('service_role', 'session_replication_role', 'SET') then
    raise exception 'service_role can set session_replication_role: append-only triggers could be bypassed';
  end if;
  -- has_any_column_privilege is also true for a table-level grant.
  if has_any_column_privilege('anon', 'public.finance_bank_transactions', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.finance_bank_transactions', 'UPDATE')
     or has_any_column_privilege('anon', 'public.aw_external_invoices', 'UPDATE')
     or has_any_column_privilege('authenticated', 'public.aw_external_invoices', 'UPDATE') then
    raise exception 'a browser role holds UPDATE on an append-only accounting table';
  end if;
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
  -- Serialises concurrent saves (was LOCK TABLE, which needs a table-level UPDATE/DELETE/TRUNCATE/MAINTAIN grant).
  perform pg_advisory_xact_lock(hashtextextended('fin_save_supplier_profile', 0));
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

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_save_supplier_profile')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
