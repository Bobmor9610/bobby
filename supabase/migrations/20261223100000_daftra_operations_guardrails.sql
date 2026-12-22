-- supabase/migrations/20261223100000_daftra_operations_guardrails.sql
-- Billing identity operations (docs/superpowers/plans/2026-12-23-daftra-operations-guardrails.md):
--   A. Per-account write allowlist: the runner claims only jobs of the accounts it is told (null = every account).
--      The old zero-argument claim is dropped, so a Worker that predates the allowlist claims nothing.
--   B. Daily read-only identity check state: one row per account written through the outbox, compared with Daftra.
--   C. Accountant alerts for a Daftra update that needs attention and for identity drift.
-- Nothing here writes to Daftra; the Worker reads Daftra and records the result.

set lock_timeout = '5s';

-- A. Allowlist ------------------------------------------------------------------------------------------------

-- Same body as daftra_outbox_claim (20261219100000), plus the account filter on the job that is handed out. The
-- stale-sending and non-primary-link sweeps still cover every account: they only park rows, they never write.
create or replace function public.daftra_outbox_claim_accounts(p_account_ids bigint[])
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
      and (p_account_ids is null or b.customer_account_id = any(p_account_ids))
    order by b.next_attempt_at, b.id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.daftra_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), version = version + 1,
    updated_at = now() where id = o.id returning * into o;
  perform public.daftra_log(o.link_id, 'write_sent', null, 'sending', 'attempt ' || o.attempts, null);
  return public.daftra_outbox_json(o);
end;
$$;

drop function public.daftra_outbox_claim();

-- B. Identity check state ----------------------------------------------------------------------------------------

alter table public.daftra_sync_events drop constraint daftra_sync_events_action_check;
alter table public.daftra_sync_events add constraint daftra_sync_events_action_check check (action in ('auto_linked', 'suggested',
  'needs_review', 'confirmed', 'rejected', 'unlinked', 'superseded', 'conflict', 'conflict_cleared', 'conflict_accepted', 'created',
  'identity_approved', 'marked_duplicate', 'write_queued', 'write_sent', 'write_done', 'write_retry', 'write_needs_attention',
  'write_superseded', 'write_requeued',
  'identity_drift', 'identity_drift_cleared'));

-- The last check of each account. drift_event_id is the identity_drift event that opened the current episode.
create table public.daftra_identity_checks (
  customer_account_id bigint primary key references public.customer_accounts(id) on delete restrict,
  identity_version_id bigint not null references public.customer_identity_versions(id) on delete restrict,
  daftra_client_id bigint not null references public.daftra_clients(daftra_client_id) on delete restrict,
  result text not null check (result in ('match', 'drift')),
  fields text[] not null default '{}' check (cardinality(fields) <= 20),
  drift_event_id bigint references public.daftra_sync_events(id) on delete restrict,
  checked_at timestamptz not null default now(),
  check ((result = 'drift') = (drift_event_id is not null)),
  check ((result = 'drift') = (cardinality(fields) > 0))
);
alter table public.daftra_identity_checks enable row level security;
revoke all on public.daftra_identity_checks from public, anon, authenticated;
grant select, insert, update on public.daftra_identity_checks to service_role;

-- Accounts whose current approved identity was written to Daftra (its job is done) through a linked primary link,
-- not checked in the last 20 hours; least recently checked first. payload is what was written.
create or replace function public.daftra_identity_check_targets(p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(t.item order by t.checked_at nulls first, t.account_id), '[]'::jsonb) from (
    select a.id as account_id, c.checked_at,
      jsonb_build_object('customerAccountId', a.id, 'identityVersionId', o.identity_version_id,
        'daftraClientId', o.daftra_client_id, 'payload', o.payload) as item
      from public.customer_accounts a
      join public.daftra_outbox o on o.identity_version_id = a.identity_version_id and o.status = 'done'
      join public.daftra_client_links l on l.id = o.link_id
      left join public.daftra_identity_checks c on c.customer_account_id = a.id
     where l.status = 'linked' and l.role = 'primary' and l.daftra_client_id = o.daftra_client_id
       and not (c.identity_version_id is not distinct from o.identity_version_id and c.checked_at > now() - interval '20 hours')
     order by c.checked_at nulls first, a.id
     limit least(greatest(coalesce(p_limit, 20), 1), 50)
  ) t
$$;

-- Records one check. A drift opens an episode (identity_drift event) unless the account is already drifting on the
-- same version; a match after a drift closes it (identity_drift_cleared). A target that changed since it was handed
-- out (new identity approved, link no longer primary) is ignored and reported as stale.
create or replace function public.daftra_identity_check_record(p_customer_account_id bigint, p_identity_version_id bigint,
  p_daftra_client_id bigint, p_result text, p_fields text[])
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare link_id bigint; prev public.daftra_identity_checks%rowtype; event_id bigint; episode text := 'none';
  fields text[] := coalesce(p_fields, '{}');
begin
  if coalesce(p_result, '') not in ('match', 'drift') or cardinality(fields) > 20
     or exists (select 1 from unnest(fields) f where f !~ '^[a-z0-9_]{1,40}$')
     or ((p_result = 'drift') <> (cardinality(fields) > 0)) then
    raise exception 'DAFTRA_CHECK_INVALID' using errcode = 'P0001';
  end if;
  select l.id into link_id from public.customer_accounts a
    join public.daftra_outbox o on o.identity_version_id = a.identity_version_id and o.status = 'done'
    join public.daftra_client_links l on l.id = o.link_id
   where a.id = p_customer_account_id and a.identity_version_id = p_identity_version_id
     and o.daftra_client_id = p_daftra_client_id
     and l.status = 'linked' and l.role = 'primary' and l.daftra_client_id = p_daftra_client_id;
  if link_id is null then return jsonb_build_object('result', 'stale'); end if;
  select * into prev from public.daftra_identity_checks where customer_account_id = p_customer_account_id for update;
  if p_result = 'drift' then
    if prev.result = 'drift' and prev.identity_version_id = p_identity_version_id then
      event_id := prev.drift_event_id; episode := 'same';
    else
      insert into public.daftra_sync_events (link_id, action, before_status, after_status, reason, actor_user_id)
        values (link_id, 'identity_drift', null, 'drift', left(array_to_string(fields, ','), 500), null) returning id into event_id;
      episode := 'new';
    end if;
  elsif prev.result = 'drift' then
    perform public.daftra_log(link_id, 'identity_drift_cleared', 'drift', 'match', '', null);
    episode := 'cleared';
  end if;
  insert into public.daftra_identity_checks as c (customer_account_id, identity_version_id, daftra_client_id, result, fields,
      drift_event_id, checked_at)
    values (p_customer_account_id, p_identity_version_id, p_daftra_client_id, p_result,
      case when p_result = 'drift' then fields else '{}'::text[] end, event_id, now())
    on conflict (customer_account_id) do update set identity_version_id = excluded.identity_version_id,
      daftra_client_id = excluded.daftra_client_id, result = excluded.result, fields = excluded.fields,
      drift_event_id = excluded.drift_event_id, checked_at = excluded.checked_at;
  return jsonb_build_object('result', p_result, 'episode', episode);
end;
$$;

-- C. Accountant alerts -------------------------------------------------------------------------------------------

alter table public.finance_alert_claims drop constraint finance_alert_claims_kind_check;
alter table public.finance_alert_claims add constraint finance_alert_claims_kind_check check (kind in ('pricing_pending',
  'execution_review', 'cancellation_requested', 'late_collection', 'refund_pending_verification', 'awaiting_external_invoice',
  'awaiting_credit_note_refund', 'awaiting_credit_note_correction', 'unremitted_custody_24h',
  'daftra_update_needs_attention', 'daftra_identity_drift'));

-- Same body as 20261209110000, plus the two Daftra kinds (titles and the two union branches).
create or replace function public.fin_claim_accountant_alerts(p_limit integer default 50)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c record; claimed integer := 0; notified integer := 0; recipient bigint; recipients bigint[];
  titles constant jsonb := '{"pricing_pending":"طلب أعمال إضافية بانتظار قرار التسعير","execution_review":"تنفيذ أعمال إضافية بانتظار المراجعة",
    "cancellation_requested":"طلب إلغاء أعمال إضافية","late_collection":"تحصيل سُجّل متأخرًا","refund_pending_verification":"إثبات رد بانتظار التحقق",
    "awaiting_external_invoice":"طلب بانتظار مرجع الفاتورة الخارجية","awaiting_credit_note_refund":"رد بانتظار مرجع الإشعار الدائن الخارجي",
    "awaiting_credit_note_correction":"تصحيح كمية بانتظار مرجع الإشعار الدائن الخارجي",
    "unremitted_custody_24h":"مبلغ لدى المقاول لم يُورَّد خلال 24 ساعة",
    "daftra_update_needs_attention":"تحديث بيانات عميل في دفترة يحتاج مراجعة",
    "daftra_identity_drift":"بيانات عميل في دفترة تختلف عن الهوية المعتمدة"}';
begin
  -- Same rule as every accounting command: an active user whose primary or workspace role is accountant.
  recipients := array(select u.id from public.users u where public.additional_work_actor_has_role(u.id, 'accountant') order by u.id);
  -- No active accountant: claim nothing, so every pending item alerts once an accountant exists. The Worker logs a warning.
  if cardinality(recipients) = 0 then
    return jsonb_build_object('claimed', 0, 'notified', 0, 'recipients', 0);
  end if;
  -- The batch is chosen oldest first; its claims are inserted in (kind, subject_id) order, so two concurrent sweeps
  -- take the unique-index locks in the same order and wait on each other instead of deadlocking.
  for c in
    select b.kind, b.subject_id, b.label from (
    select p.kind, p.subject_id, p.label from (
      select 'pricing_pending' as kind, e.id as subject_id, r.request_number as label, e.created_at as entered_at
        from public.aw_requests r
        cross join lateral (select x.id, x.created_at from public.aw_request_events x where x.request_id = r.id
          and x.to_status = 'pricing_pending' and x.from_status is distinct from x.to_status order by x.id desc limit 1) e
       where r.status = 'pricing_pending'
      union all
      select 'execution_review', e.id, r.request_number, e.created_at
        from public.aw_requests r
        cross join lateral (select x.id, x.created_at from public.aw_request_events x where x.request_id = r.id
          and x.to_status = 'execution_reported' and x.from_status is distinct from x.to_status order by x.id desc limit 1) e
       where r.status = 'execution_reported'
      union all
      select 'cancellation_requested', e.id, r.request_number, e.created_at
        from public.aw_requests r
        cross join lateral (select x.id, x.created_at from public.aw_request_events x where x.request_id = r.id
          and x.action = 'cancellation_requested' order by x.id desc limit 1) e
       where r.status = 'ready_to_execute' and r.cancellation_requested_at is not null
      union all
      select 'late_collection', f.id, r.request_number, f.recorded_at
        from public.finance_customer_receipts f join public.aw_requests r on r.id = f.request_id
       where f.late_recording
      union all
      select 'refund_pending_verification', f.id, r.request_number, coalesce(f.proof_recorded_at, f.approved_at)
        from public.finance_refunds f join public.aw_requests r on r.id = f.request_id
       where f.status = 'executed_pending_verification'
      union all
      -- The invoice half of the awaiting_external_invoice queue; the credit-note half is split per refund and correction below.
      select 'awaiting_external_invoice', r.id, r.request_number, r.updated_at
        from public.aw_requests r
       where public.aw_queue_predicate('awaiting_external_invoice', r)
         and not exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice')
      union all
      select 'awaiting_credit_note_refund', f.id, r.request_number, f.approved_at
        from public.finance_refunds f join public.aw_requests r on r.id = f.request_id
       where f.scope in ('full', 'partial') and r.status <> 'closed'
         and exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice')
         and not exists (select 1 from public.aw_external_invoices n where n.refund_id = f.id)
      union all
      select 'awaiting_credit_note_correction', q.id, r.request_number, q.created_at
        from public.aw_quantity_corrections q join public.aw_requests r on r.id = q.request_id
       where r.status <> 'closed'
         and exists (select 1 from public.aw_external_invoices i where i.request_id = r.id and i.kind = 'invoice')
         and not exists (select 1 from public.aw_external_invoices n where n.correction_id = q.id)
      union all
      select 'unremitted_custody_24h', f.id, r.request_number, f.recorded_at + interval '24 hours'
        from public.finance_customer_receipts f join public.aw_requests r on r.id = f.request_id
       where f.status = 'recorded' and f.method = 'contractor_collected' and f.recorded_at < now() - interval '24 hours'
      union all
      -- One episode per entry into needs_attention: the latest write_needs_attention event of the job's link. Approving a
      -- new identity supersedes the old job, so an account has at most one such job.
      select 'daftra_update_needs_attention', e.id, a.legal_name, e.created_at
        from public.daftra_outbox o join public.customer_accounts a on a.id = o.customer_account_id
        cross join lateral (select x.id, x.created_at from public.daftra_sync_events x where x.link_id = o.link_id
          and x.action = 'write_needs_attention' order by x.id desc limit 1) e
       where o.status = 'needs_attention'
      union all
      -- One episode per drift: the identity_drift event that opened it (a match closes it, the next drift opens another).
      select 'daftra_identity_drift', k.drift_event_id, a.legal_name, k.checked_at
        from public.daftra_identity_checks k join public.customer_accounts a on a.id = k.customer_account_id
       where k.result = 'drift'
    ) p
    where not exists (select 1 from public.finance_alert_claims a where a.kind = p.kind and a.subject_id = p.subject_id)
    order by p.entered_at, p.subject_id, p.kind
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    ) b
    order by b.kind, b.subject_id
  loop
    -- A concurrent sweep that inserted the same claim first wins; this one waits for it, then skips the item.
    insert into public.finance_alert_claims (kind, subject_id) values (c.kind, c.subject_id)
      on conflict (kind, subject_id) do nothing;
    if not found then continue; end if;
    claimed := claimed + 1;
    foreach recipient in array recipients loop
      perform public.create_operational_notification(recipient, titles->>c.kind, c.label, 'aw_finance', null, 'accountant');
      notified := notified + 1;
    end loop;
  end loop;
  return jsonb_build_object('claimed', claimed, 'notified', notified, 'recipients', cardinality(recipients));
end;
$$;

-- Z. Grants: service_role only. -----------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.daftra_outbox_claim_accounts(bigint[])', 'public.daftra_identity_check_targets(integer)',
    'public.daftra_identity_check_record(bigint, bigint, bigint, text, text[])', 'public.fin_claim_accountant_alerts(integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
