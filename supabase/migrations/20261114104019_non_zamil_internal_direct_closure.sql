-- Owner decision 2026-11-14: orders that do not belong to Zamil use their own
-- (internal_direct) closure path, never the Zamil provider OTP path.
-- Live Excel imports stored provider_otp for every row without an explicit policy,
-- including customer-service, other-company and project sources. The source rule
-- is the one already used by the capture guard (zamil_capture_guard_applies): an
-- explicit non-Zamil order_sources code/alias or other_company:<name> is non-Zamil;
-- literal zamil, blank legacy sources and unrecognised labels stay provider_otp.

create or replace function public.restore_service_order_closure_policy()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.closure_policy := coalesce(
    (select archived.closure_policy
       from public.service_order_archives archived
      where archived.original_order_id = new.id
      order by archived.id desc
      limit 1),
    nullif(new.closure_policy, ''),
    'provider_otp'
  );
  if new.closure_policy = 'provider_otp'
     and not public.zamil_capture_guard_applies(new.provider_id, new.source, new.import_source, 'provider_otp') then
    new.closure_policy := 'internal_direct';
  end if;
  return new;
end;
$$;

-- Existing open orders only. Terminal orders keep their historical policy, and an
-- order with a provider closure already in progress is left for manual review.
update public.service_orders s
   set closure_policy = 'internal_direct',
       audit_log_json = coalesce(s.audit_log_json, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
         'type', 'closure_policy_corrected', 'actor', 'system', 'source', 'migration',
         'previousPolicy', 'provider_otp', 'closurePolicy', 'internal_direct',
         'message', 'Non-Zamil order moved to the internal closure path.', 'createdAt', clock_timestamp()))
 where s.closure_policy = 'provider_otp'
   and lower(btrim(coalesce(s.status, ''))) not in ('completed', 'canceled', 'cancelled')
   and coalesce(nullif(btrim(s.zamil_closure_status), ''), 'idle') = 'idle'
   and not public.zamil_capture_guard_applies(s.provider_id, s.source, s.import_source, 'provider_otp');
