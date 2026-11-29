-- Forward reconciliation of the verified Production contract, prepared locally.
-- No row is changed at migration time. The listing RPC expires old attempts
-- when invoked; an active processing lease remains untouched.
-- Existing outbox RLS and table/sequence grants are preserved.

CREATE OR REPLACE FUNCTION public.list_pending_assignment_push_outbox(p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  -- The inbox remains the durable history; expired push attempts are never
  -- replayed as a burst of obsolete task alerts when a consumer recovers.
  update public.assignment_push_outbox
    set status = 'failed_permanent', last_error = 'Notification expired before delivery (24h)',
        lease_token = null, lease_expires_at = null, updated_at = now()
    where created_at < now() - interval '24 hours'
      and (status = 'pending' or (status = 'processing' and lease_expires_at <= now()));
  return (select coalesce(jsonb_agg(jsonb_build_object('outboxId', candidate.id) order by candidate.id), '[]'::jsonb)
  from (
    select id from public.assignment_push_outbox
    where attempt_count < 8 and (
      (status = 'pending' and available_at <= now()
        and (last_enqueued_at is null or last_enqueued_at <= now() - interval '5 minutes'))
      or (status = 'processing' and lease_expires_at <= now())
    )
    order by id asc limit least(500, greatest(1, coalesce(p_limit, 500)))
  ) candidate);
end;
$function$;


CREATE OR REPLACE FUNCTION public.claim_assignment_push_outbox(p_outbox_id bigint, p_lease_token uuid, p_lease_seconds integer DEFAULT 120)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare claimed public.assignment_push_outbox%rowtype;
declare current_row public.assignment_push_outbox%rowtype;
begin
  if p_lease_token is null then
    raise exception 'assignment push lease token is required';
  end if;

  update public.assignment_push_outbox
     set status = 'failed_permanent', lease_token = null, lease_expires_at = null,
         last_error = case when last_error = '' then 'attempt limit exhausted' else last_error end,
         updated_at = now()
   where id = p_outbox_id and status = 'processing' and lease_expires_at <= now() and attempt_count >= 8
   returning * into current_row;
  if found then return jsonb_build_object('claimed', false, 'reason', 'exhausted'); end if;

  update public.assignment_push_outbox
     set status = 'processing', attempt_count = attempt_count + 1,
         lease_token = p_lease_token,
         lease_expires_at = now() + make_interval(secs => least(300, greatest(30, coalesce(p_lease_seconds, 120)))),
         updated_at = now()
   where id = p_outbox_id and attempt_count < 8 and (
     (status = 'pending' and available_at <= now()) or
     (status = 'processing' and lease_expires_at <= now())
   )
   returning * into claimed;
  if found then
    return jsonb_build_object(
      'claimed', true, 'outboxId', claimed.id, 'notificationId', claimed.notification_id,
      'createdAt', claimed.created_at, 'userId', claimed.user_id, 'payload', claimed.payload_json, 'attemptCount', claimed.attempt_count,
      'leaseToken', claimed.lease_token
    );
  end if;

  select * into current_row from public.assignment_push_outbox where id = p_outbox_id;
  if not found or current_row.status in ('delivered', 'no_recipients', 'failed_permanent') then
    return jsonb_build_object('claimed', false, 'reason', 'terminal');
  end if;
  if current_row.attempt_count >= 8 then
    return jsonb_build_object('claimed', false, 'reason', 'exhausted');
  end if;
  return jsonb_build_object('claimed', false, 'reason', 'leased');
end;
$function$;

revoke all on function public.list_pending_assignment_push_outbox(integer) from public, anon, authenticated;
revoke all on function public.claim_assignment_push_outbox(bigint, uuid, integer) from public, anon, authenticated;
grant execute on function public.list_pending_assignment_push_outbox(integer) to service_role;
grant execute on function public.claim_assignment_push_outbox(bigint, uuid, integer) to service_role;
