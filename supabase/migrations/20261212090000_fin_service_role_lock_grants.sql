-- 20261212090000_fin_service_role_lock_grants.sql
-- Accounting phase 1: the row-lock privilege the Worker role was missing.
--
-- Staging (gate run 48857248485): rpc/fin_match_contractor_remittance and rpc/fin_allocate failed with
-- "permission denied for table finance_bank_transactions" (SQLSTATE 42501). Every accounting command is
-- SECURITY INVOKER, so it runs as service_role, and PostgreSQL requires UPDATE privilege on at least one column of
-- every table read with FOR UPDATE / FOR NO KEY UPDATE / FOR SHARE / FOR KEY SHARE. The local SQL checks ran as a
-- superuser and never saw it.
--
-- Audit of every locking clause in the functions of the 20261209* migrations against the grants of all migrations:
-- only two locked tables lacked UPDATE for service_role (they were granted SELECT, INSERT only):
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
