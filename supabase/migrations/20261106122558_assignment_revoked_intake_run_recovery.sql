-- Forward-only cleanup of revoked intake cycles; no policy/settings activation.
create or replace function public.claim_assignment_automation_run(p_trigger text) returns jsonb
language plpgsql security invoker set search_path='' set lock_timeout='3s' as $$
declare r public.assignment_automation_runs; a public.assignment_automation_identity; s jsonb; cadence integer:=15; d date; page jsonb;
begin
 if p_trigger is null or p_trigger not in ('interval','new_orders') then raise exception 'Invalid automation trigger' using errcode='22023'; end if;
 perform 1 from public.assignment_automation_run_state where id=1 for update;
 select * into r from public.assignment_automation_runs where id=(select run_id from public.assignment_automation_run_state where id=1) for update;
 select * into a from public.assignment_automation_identity where id=1;
 -- Claim never waits for identity/policy/order locks after coordinator/run.
 if r.status='active' and (a.version is distinct from r.identity_version or a.user_id is distinct from r.actor_user_id
 or a.enabled is not true or a.expires_at is null or a.expires_at<=clock_timestamp() or not exists(select 1 from public.users where id=a.user_id and status='active' and role in ('admin','operations_manager'))) then
 update public.assignment_automation_runs set status='failed',last_error='AUTOMATION_IDENTITY_STALE',lease_token=null,lease_expires_at=null,completed_at=clock_timestamp() where id=r.id;
 return jsonb_build_object('outcome','conflict','reason','AUTOMATION_IDENTITY_STALE','runId',r.id); end if;
 if not public.assignment_automation_settings_ready() then return jsonb_build_object('outcome','skipped','reason','AUTOMATION_DISABLED'); end if;
 select settings_json::jsonb into s from public.assignment_settings where id=1;
 -- An intake cycle revoked after preparation must not block periodic recovery.
 -- Keep the coordinator/run lock order and abandon its lease before retrying.
 if r.status='active' and r.trigger_kind='new_orders' and s->>'runOnNewOrders' is distinct from 'true' then
 update public.assignment_automation_runs set status='failed',last_error='NEW_ORDERS_DISABLED',
 lease_token=null,lease_expires_at=null,completed_at=clock_timestamp() where id=r.id;
 return jsonb_build_object('outcome','conflict','reason','NEW_ORDERS_DISABLED','runId',r.id);
 end if;
 if p_trigger='new_orders' and s->>'runOnNewOrders' is distinct from 'true' then return jsonb_build_object('outcome','skipped','reason','NEW_ORDERS_DISABLED'); end if;
 if r.status='active' then
 if r.lease_expires_at>clock_timestamp() and r.lease_token is not null then return jsonb_build_object('outcome','skipped','reason','RUN_BUSY','runId',r.id); end if;
 else
 if a.enabled is not true or a.user_id is null or a.expires_at is null or a.expires_at<=clock_timestamp()
 or not exists(select 1 from public.users where id=a.user_id and status='active' and role in ('admin','operations_manager')) then
 return jsonb_build_object('outcome','skipped','reason','AUTOMATION_IDENTITY_UNAVAILABLE'); end if;
 if coalesce(s->>'dateRange','') not in ('today','today_tomorrow') then return jsonb_build_object('outcome','skipped','reason','UNSUPPORTED_DATE_SCOPE'); end if;
 if coalesce(s->>'automationIntervalMinutes','') ~ '^[0-9]{1,9}$' then cadence:=greatest(1,least(1440,(s->>'automationIntervalMinutes')::integer)); end if;
 if r.completed_at is not null and clock_timestamp()<r.completed_at+(case when p_trigger='new_orders' then interval '60 seconds' else cadence*interval '1 minute' end) then
 return jsonb_build_object('outcome','skipped','reason','CADENCE_NOT_DUE'); end if;
 d:=(clock_timestamp() at time zone 'Asia/Riyadh')::date;
 insert into public.assignment_automation_runs(identity_version,actor_user_id,date_from,date_to,trigger_kind)
 values(a.version,a.user_id,d,d+case when s->>'dateRange'='today_tomorrow' then 1 else 0 end,p_trigger) returning * into r;
 update public.assignment_automation_run_state set run_id=r.id where id=1;
 end if;
 update public.assignment_automation_runs set lease_token=gen_random_uuid(),lease_expires_at=clock_timestamp()+interval '120 seconds',attempt_count=attempt_count+1 where id=r.id returning * into r;
 if r.current_page_id is not null then select jsonb_build_object('pageId',id,'previewId',preview_id) into page from public.assignment_automation_run_pages where id=r.current_page_id; end if;
 return jsonb_build_object('outcome','claimed','runId',r.id,'leaseToken',r.lease_token,'identityVersion',r.identity_version,'actorUserId',r.actor_user_id,'dateFrom',r.date_from,'dateTo',r.date_to,'afterOrderId',r.after_order_id,'page',page);
end $$;

revoke all on function public.claim_assignment_automation_run(text) from public,anon,authenticated;
grant execute on function public.claim_assignment_automation_run(text) to service_role;
