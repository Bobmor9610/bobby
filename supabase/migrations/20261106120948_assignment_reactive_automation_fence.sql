-- Version-fenced internal queue wake. The original VPS RPC remains compatible.
-- A changed delegation between queue validation and claim rolls back the claim,
-- without taking identity locks before coordinator/run locks.
create function public.claim_assignment_automation_wake(p_trigger text,p_expected_identity_version integer)
returns jsonb language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare claimed jsonb;
begin
 if p_expected_identity_version is null or p_expected_identity_version<=0 then
  raise exception 'Invalid wake identity version' using errcode='22023';
 end if;
 claimed:=public.claim_assignment_automation_run(p_trigger);
 if claimed->>'outcome'='claimed' and (claimed->>'identityVersion')::integer is distinct from p_expected_identity_version then
  raise exception 'AUTOMATION_IDENTITY_STALE' using errcode='P0002';
 end if;
 return claimed;
end $$;
revoke all on function public.claim_assignment_automation_wake(text,integer) from public,anon,authenticated;
grant execute on function public.claim_assignment_automation_wake(text,integer) to service_role;

-- Revoking immediate intake also fences pages that were already prepared.
create or replace function public.assert_assignment_automation_run(p_run_id uuid,p_token uuid,p_preview_id uuid default null)
returns void language plpgsql security invoker set search_path='' as $$
declare r public.assignment_automation_runs;
begin
 -- Identity is locked by the caller before the run, preserving existing order.
 select * into r from public.assignment_automation_runs where id=p_run_id for update;
 if not found or r.status<>'active' or p_token is null or r.lease_token is distinct from p_token
 or r.lease_expires_at is null or r.lease_expires_at<=clock_timestamp() then raise exception 'RUN_LEASE_STALE' using errcode='P0002'; end if;
 if not public.assignment_automation_settings_ready() then raise exception 'AUTOMATION_DISABLED' using errcode='P0002'; end if;
 if r.trigger_kind='new_orders' and not exists(select 1 from public.assignment_settings where id=1
  and settings_json::jsonb->>'runOnNewOrders'='true') then raise exception 'NEW_ORDERS_DISABLED' using errcode='P0002'; end if;
 if p_preview_id is not null and not exists(select 1 from public.assignment_automation_run_pages
 where id=r.current_page_id and run_id=r.id and preview_id=p_preview_id and status='prepared') then
 raise exception 'RUN_PAGE_STALE' using errcode='P0002'; end if;
end $$;
revoke all on function public.assert_assignment_automation_run(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.assert_assignment_automation_run(uuid,uuid,uuid) to service_role;
