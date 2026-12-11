-- supabase/migrations/20261209110000_aw_accountant_alerts.sql
-- Accountant alerts (Task 37; rulings PR6-3, PR6-4). A system sweep, run by the Worker as service_role,
-- claims each pending accounting item once per episode and writes one in-app notification (with its push
-- delivery intent) per active accountant. The sweep is an unaudited system action: it writes no audit_logs or
-- finance_events row, because finance_alert_claims is itself the append-only record of what was alerted and when.
--
-- Episodes: a request that re-enters a state alerts again. For request-state kinds the subject is the id of the
-- latest aw_request_events row that entered the state (from_status differs from to_status, or the
-- cancellation_requested action); receipt, refund and correction kinds use their own row ids. A missing credit
-- note is its own kind per refund or quantity correction. The backlog is taken oldest first across kinds.

set lock_timeout = '5s';

-- Owner decision 18: accounting adds 'accountant' to create_operational_notification; the quality plan adds its
-- role on top of this body (and must restamp after 20261209110000). Only the role list line changes;
-- CREATE OR REPLACE keeps owner, ACL, security and search_path. The guard refuses to run unless the reviewed
-- line occurs exactly once, and a rerun on the new body is a no-op.
do $aw$
declare
  target regprocedure := 'public.create_operational_notification(bigint,text,text,text,bigint,text)'::regprocedure;
  old_line constant text := 'if p_target_role not in ('''', ''admin'', ''operations_manager'', ''technician'', ''customer_service'', ''excel_uploader'') then';
  new_line constant text := 'if p_target_role not in ('''', ''admin'', ''operations_manager'', ''technician'', ''customer_service'', ''excel_uploader'', ''accountant'') then';
  definition text := pg_get_functiondef(target);
begin
  if position(new_line in definition) > 0 then return; end if;
  if (length(definition) - length(replace(definition, old_line, ''))) / length(old_line) <> 1 then
    raise exception 'AW alerts guard: create_operational_notification does not hold the reviewed role list exactly once';
  end if;
  execute replace(definition, old_line, new_line);
end
$aw$;

create table public.finance_alert_claims (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('pricing_pending', 'execution_review', 'cancellation_requested', 'late_collection',
    'refund_pending_verification', 'awaiting_external_invoice', 'awaiting_credit_note_refund', 'awaiting_credit_note_correction',
    'unremitted_custody_24h')),
  subject_id bigint not null,
  claimed_at timestamptz not null default now(),
  unique (kind, subject_id)
);
create trigger finance_alert_claims_append_only before update or delete on public.finance_alert_claims
  for each row execute function public.guard_aw_finance_append_only();
alter table public.finance_alert_claims enable row level security;
revoke all on public.finance_alert_claims from public, anon, authenticated, service_role;
revoke all on sequence public.finance_alert_claims_id_seq from public, anon, authenticated, service_role;
grant select, insert on public.finance_alert_claims to service_role;
grant usage, select on sequence public.finance_alert_claims_id_seq to service_role;

create or replace function public.fin_claim_accountant_alerts(p_limit integer default 50)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c record; claimed integer := 0; notified integer := 0; recipient bigint; recipients bigint[];
  titles constant jsonb := '{"pricing_pending":"طلب أعمال إضافية بانتظار قرار التسعير","execution_review":"تنفيذ أعمال إضافية بانتظار المراجعة",
    "cancellation_requested":"طلب إلغاء أعمال إضافية","late_collection":"تحصيل سُجّل متأخرًا","refund_pending_verification":"إثبات رد بانتظار التحقق",
    "awaiting_external_invoice":"طلب بانتظار مرجع الفاتورة الخارجية","awaiting_credit_note_refund":"رد بانتظار مرجع الإشعار الدائن الخارجي",
    "awaiting_credit_note_correction":"تصحيح كمية بانتظار مرجع الإشعار الدائن الخارجي",
    "unremitted_custody_24h":"مبلغ لدى المقاول لم يُورَّد خلال 24 ساعة"}';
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

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('fin_claim_accountant_alerts')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
