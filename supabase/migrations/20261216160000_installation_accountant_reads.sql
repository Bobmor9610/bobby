-- supabase/migrations/20261216160000_installation_accountant_reads.sql
-- Installation accounting phase 6 (docs/superpowers/specs/2026-12-16-installation-accounting-phase6-design.md):
-- admin read access, alert settings, the reads behind the accountant screens, and a price rule preview.
-- No table holding money changes and no claim, collection or payout rule changes.

-- A. The admin reads installation data (read-only screens). Each read is redefined from its own current definition with
--    its single actor check widened; the bodies are otherwise unchanged and grants survive CREATE OR REPLACE.
--    Commands keep accountant only.
do $$
declare fname text; fid oid; def text; n integer;
  old_check constant text := 'array[''accountant'']'; new_check constant text := 'array[''accountant'', ''admin'']';
begin
  foreach fname in array array['inst_read_exception_groups', 'inst_read_claim_overview', 'inst_read_claim_statement',
    'inst_read_statement_collection', 'inst_read_open_receipts', 'inst_read_bank_imports', 'inst_suggest_collection_matches',
    'inst_read_settlement', 'inst_read_contractor_pay', 'inst_read_settlement_overview'] loop
    select p.oid into strict fid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = fname;
    def := pg_get_functiondef(fid);
    n := (length(def) - length(replace(def, old_check, ''))) / length(old_check);
    if n <> 1 then raise exception 'expected one accountant check in %, found %', fname, n; end if;
    execute replace(def, old_check, new_check);
  end loop;
end;
$$;

-- B. Alert thresholds in days, editable by the accountant (used by the exception box and the phase 6c alerts).
alter table public.installation_settings
  add column alert_reserved_days integer not null default 3 check (alert_reserved_days between 1 and 60),
  add column alert_bank_gap_days integer not null default 7 check (alert_bank_gap_days between 1 and 60),
  add column alert_exception_days integer not null default 7 check (alert_exception_days between 1 and 60),
  add column alert_claim_overdue_days integer not null default 2 check (alert_claim_overdue_days between 1 and 60);
grant update (alert_reserved_days, alert_bank_gap_days, alert_exception_days, alert_claim_overdue_days, version, updated_at)
  on public.installation_settings to service_role;

create or replace function public.inst_settings_json(s public.installation_settings)
returns jsonb language sql immutable security invoker set search_path = '' as $$
  select jsonb_build_object('startDate', s.start_date, 'alertReservedDays', s.alert_reserved_days,
    'alertBankGapDays', s.alert_bank_gap_days, 'alertExceptionDays', s.alert_exception_days,
    'alertClaimOverdueDays', s.alert_claim_overdue_days, 'version', s.version)
$$;

create or replace function public.inst_read_settings(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return (select public.inst_settings_json(s) from public.installation_settings s where s.id);
end;
$$;

-- Only the four alert keys, whole numbers 1-60; the start date and VAT rate stay migration decisions.
create or replace function public.inst_save_settings(p_expected_version integer, p_settings jsonb, p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare s public.installation_settings%rowtype; k text; v numeric;
  keys constant text[] := array['alertReservedDays', 'alertBankGapDays', 'alertExceptionDays', 'alertClaimOverdueDays'];
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_settings is null or jsonb_typeof(p_settings) <> 'object' or p_settings = '{}'::jsonb then
    raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  for k in select jsonb_object_keys(p_settings) loop
    if not k = any(keys) or jsonb_typeof(p_settings->k) <> 'number' then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    v := (p_settings->>k)::numeric;
    if v <> trunc(v) or v not between 1 and 60 then raise exception 'INST_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  end loop;
  select * into s from public.installation_settings where id for update;
  if p_expected_version is distinct from s.version then raise exception 'INST_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  update public.installation_settings set
    alert_reserved_days = coalesce((p_settings->>'alertReservedDays')::int, alert_reserved_days),
    alert_bank_gap_days = coalesce((p_settings->>'alertBankGapDays')::int, alert_bank_gap_days),
    alert_exception_days = coalesce((p_settings->>'alertExceptionDays')::int, alert_exception_days),
    alert_claim_overdue_days = coalesce((p_settings->>'alertClaimOverdueDays')::int, alert_claim_overdue_days),
    version = version + 1, updated_at = now()
    where id returning * into s;
  return public.inst_settings_json(s);
end;
$$;

-- Z. Grants: service_role only.
do $$
declare f text;
begin
  foreach f in array array['public.inst_settings_json(public.installation_settings)', 'public.inst_read_settings(bigint)',
    'public.inst_save_settings(integer, jsonb, bigint)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
