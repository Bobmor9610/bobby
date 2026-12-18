-- Copper B, ruling C20: the installation settings read also returns the VAT rate, so the copper invoice preview can compute each
-- line's VAT the way inst_create_copper_invoice does. Read-only: inst_save_settings still takes only the four alert keys, and the
-- rate stays a migration decision. Same body as 20261216160000_installation_accountant_reads.sql plus 'vatRate' (numeric(5,4) as
-- text, e.g. '0.1500'). The actor checks stay in the callers (inst_read_settings, inst_save_settings).
set lock_timeout = '5s';

create or replace function public.inst_settings_json(s public.installation_settings)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('startDate', s.start_date, 'alertReservedDays', s.alert_reserved_days,
    'alertBankGapDays', s.alert_bank_gap_days, 'alertExceptionDays', s.alert_exception_days,
    'alertClaimOverdueDays', s.alert_claim_overdue_days, 'vatRate', to_char(s.vat_rate, 'FM0.0000'), 'version', s.version)
$$;

revoke all on function public.inst_settings_json(public.installation_settings) from public, anon, authenticated;
grant execute on function public.inst_settings_json(public.installation_settings) to service_role;
