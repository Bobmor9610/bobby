-- supabase/tests/aw_finance_alerts.sql
-- Accountant alerts (Task 37, rulings PR6-3 and PR6-4): one claim per (kind, subject) episode, one in-app
-- notification per active accountant (primary or workspace role) per claim, p_limit clamp, oldest first,
-- and a second run that claims nothing. Runs inside the rolled-back transaction of run_aw_finance_checks.sh.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
create function pg_temp.fp(p text) returns text language sql as $f$ select md5(p) || md5(p || '.') $f$;
create function pg_temp.fx(p text) returns bigint language sql as $f$ select id from fx where name = p $f$;
create function pg_temp.order_for(p_tm bigint, p_tag text) returns bigint language sql as $f$
  insert into public.service_orders (customer_name, phone, address, city, status, technician_id, ac_type)
    values ('[CHECK] ' || p_tag, '0500000020', 'a', 'Riyadh', 'scheduled', p_tm, 'split') returning id
$f$;
create function pg_temp.line_of(p_request bigint) returns bigint language sql as $f$
  select id from public.aw_request_lines where request_id = p_request order by line_no limit 1
$f$;
create function pg_temp.claims() returns text[] language sql as $f$
  select coalesce(array_agg(kind || ':' || subject_id order by kind, subject_id), '{}') from public.finance_alert_claims
$f$;
-- The sweep runs as service_role, the Worker's role (pattern of additional_works_commands.sql). Hosted Supabase gives
-- service_role SELECT on the identity tables; some local stacks lack that default, so it is mirrored inside the
-- rolled-back transaction. SET LOCAL ROLE inside the helper ends with the transaction or the reset below.
grant select on public.users, public.user_workspace_roles to service_role;
create function pg_temp.sweep(p_limit integer) returns jsonb language plpgsql as $f$
declare res jsonb;
begin
  set local role service_role;
  res := public.fin_claim_accountant_alerts(p_limit);
  reset role;
  return res;
end;
$f$;
create function pg_temp.notes(p_user bigint) returns bigint language sql as $f$
  select count(*) from public.notifications where user_id = p_user and kind = 'aw_finance'
$f$;

-- Fixtures: two active accountants (primary role and workspace role), an inactive accountant, an operations
-- manager, a plain admin, and the contractor (top-level team manager) who submits and collects.
do $$
declare acc bigint; accw bigint; acc_off bigint; ws_off bigint; ws_other bigint; om bigint; adm bigint; tmu bigint; tm bigint; pipe bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'al.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] accw', 'al.accw@local.test', 'x', 'admin', 'active') returning id into accw;
  insert into public.user_workspace_roles (user_id, role) values (accw, 'accountant');
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc off', 'al.accoff@local.test', 'x', 'accountant', 'inactive') returning id into acc_off;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] om', 'al.om@local.test', 'x', 'operations_manager', 'active') returning id into om;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'al.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tm', 'al.tm@local.test', 'x', 'technician', 'active') returning id into tmu;
  insert into public.technicians (name, user_id, team_role, phone, zone) values ('[CHECK] tm', tmu, 'manager', '0500000000', 'E2E') returning id into tm;
  insert into public.additional_work_catalog_items (code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity, created_by_user_id, updated_by_user_id)
    values ('al_pipe', 'بند', 'Item', 'متر', 'm', 100.00, 'decimal', 50, acc, acc) returning id into pipe;
  -- An inactive user with the accountant workspace role, and an active user with another workspace role: no alerts.
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] ws off', 'al.wsoff@local.test', 'x', 'admin', 'inactive') returning id into ws_off;
  insert into public.user_workspace_roles (user_id, role) values (ws_off, 'accountant');
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] ws other', 'al.wsother@local.test', 'x', 'admin', 'active') returning id into ws_other;
  insert into public.user_workspace_roles (user_id, role) values (ws_other, 'customer_service');
  insert into fx values ('ws_off', ws_off), ('ws_other', ws_other);
  insert into fx values ('acc', acc), ('accw', accw), ('acc_off', acc_off), ('om', om), ('adm', adm), ('tmu', tmu), ('tm', tm), ('pipe', pipe);
end;
$$;

-- Access: the notification function accepts the accountant role and keeps its contract; the claim function and
-- the claims table are service_role only, RLS on with no policy, append-only, and the kind list is closed.
do $$
declare acc bigint := pg_temp.fx('acc'); res jsonb;
begin
  res := public.create_operational_notification(acc, 'check', 'body', 'check', null, 'accountant');
  if res->>'notificationId' is null then raise exception 'accountant notification not created %', res; end if;
  begin perform public.create_operational_notification(acc, 'check', 'body', 'check', null, 'bogus'); raise exception 'bogus role accepted';
  exception when sqlstate '22023' then null; end;
  if not exists (select 1 from pg_proc where oid = 'public.create_operational_notification(bigint,text,text,text,bigint,text)'::regprocedure
      and not prosecdef and proconfig = array['search_path=""']) then raise exception 'create_operational_notification lost invoker or search_path'; end if;
  if has_function_privilege('anon', 'public.create_operational_notification(bigint,text,text,text,bigint,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.create_operational_notification(bigint,text,text,text,bigint,text)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.create_operational_notification(bigint,text,text,text,bigint,text)', 'EXECUTE') then
    raise exception 'create_operational_notification ACL changed'; end if;
  if has_function_privilege('anon', 'public.fin_claim_accountant_alerts(integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.fin_claim_accountant_alerts(integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.fin_claim_accountant_alerts(integer)', 'EXECUTE') then
    raise exception 'fin_claim_accountant_alerts must be service_role only'; end if;
  begin
    set local role authenticated;
    perform public.fin_claim_accountant_alerts(1);
    raise exception 'authenticated ran the alert sweep';
  exception when insufficient_privilege then null; end;
  reset role;
  if not exists (select 1 from pg_proc where oid = 'public.fin_claim_accountant_alerts(integer)'::regprocedure and not prosecdef
      and 'search_path=""' = any(proconfig)) then raise exception 'claim function must be security invoker with an empty search_path'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.finance_alert_claims'::regclass) then raise exception 'claims RLS off'; end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'finance_alert_claims') then raise exception 'claims has a policy'; end if;
  if has_table_privilege('authenticated', 'public.finance_alert_claims', 'SELECT') or has_table_privilege('anon', 'public.finance_alert_claims', 'SELECT')
     or has_table_privilege('service_role', 'public.finance_alert_claims', 'UPDATE') or has_table_privilege('service_role', 'public.finance_alert_claims', 'DELETE')
     or not has_table_privilege('service_role', 'public.finance_alert_claims', 'INSERT') then raise exception 'claims grants'; end if;
  if has_sequence_privilege('authenticated', 'public.finance_alert_claims_id_seq', 'USAGE') then raise exception 'claims sequence grant'; end if;
  begin insert into public.finance_alert_claims (kind, subject_id) values ('bogus', 1); raise exception 'unknown kind accepted';
  exception when check_violation then null; end;
  raise notice 'aw_finance_alerts access: ok';
end;
$$;

-- One subject per kind.
do $$
declare acc bigint := pg_temp.fx('acc'); tmu bigint := pg_temp.fx('tmu'); tm bigint := pg_temp.fx('tm'); pipe bigint := pg_temp.fx('pipe');
  res jsonb; r1 bigint; r2 bigint; r3 bigint; r4 bigint; r5 bigint; r6 bigint; r7 bigint; rc bigint; ref bigint; cor bigint; file_id bigint;
  one jsonb := jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1'));
begin
  -- R1 pricing_pending (discount requested).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r1'), 'individual', jsonb_build_array(jsonb_build_object('catalogItemId', pipe, 'quantity', '1',
    'discountRequested', '10.00', 'discountReason', 'x')), null, gen_random_uuid(), pg_temp.fp('r1'), tmu);
  r1 := (res->>'id')::bigint;
  if res->>'status' <> 'pricing_pending' then raise exception 'R1 %', res; end if;
  -- R2 collected, then execution reported (execution_review + awaiting_external_invoice).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r2'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r2'), tmu);
  r2 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(r2, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('r2c'), tmu);
  res := public.aw_report_execution(r2, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', pg_temp.line_of(r2), 'executedQuantity', '1')),
    gen_random_uuid(), pg_temp.fp('r2e'), tmu);
  if res->>'status' <> 'execution_reported' then raise exception 'R2 %', res; end if;
  -- R3 collected, then cancellation requested (cancellation_requested + awaiting_external_invoice).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r3'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r3'), tmu);
  r3 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(r3, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('r3c'), tmu);
  res := public.aw_request_cancellation(r3, (res->>'version')::int, 'العميل اعتذر', gen_random_uuid(), pg_temp.fp('r3x'), tmu);
  -- R4 collected two hours after receipt (late_collection + awaiting_external_invoice).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r4'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r4'), tmu);
  r4 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(r4, (res->>'version')::int, '115.00', now() - interval '2 hours', gen_random_uuid(), pg_temp.fp('r4c'), tmu);
  if res->>'lateRecording' <> 'true' then raise exception 'R4 not late %', res; end if;
  -- R5 collected; a contractor refund with proof awaits verification (refund_pending_verification + awaiting_external_invoice).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r5'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r5'), tmu);
  r5 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(r5, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('r5c'), tmu);
  file_id := (public.fin_attach_file('refund_proof', 'finance/refund_proof/' || tmu || '/' || gen_random_uuid() || '/' || repeat('a', 64) || '.pdf',
    'proof.pdf', 'application/pdf', 1000, repeat('a', 64), tmu)->>'id')::bigint;
  insert into public.finance_refunds (request_id, receipt_id, scope, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id,
      proof_file_id, proof_recorded_by_user_id, proof_recorded_at)
    values (r5, (res->>'receiptId')::bigint, 'partial', 11.50, 10.00, 1.50, 'contractor', 'executed_pending_verification', 'check', acc, file_id, tmu, now())
    returning id into ref;
  insert into fx values ('r5_refund', ref);
  -- R6 collected and invoiced; a refund and a quantity correction both lack their credit note (two credit-note kinds).
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r6'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r6'), tmu);
  r6 := (res->>'id')::bigint;
  res := public.fin_record_contractor_collection(r6, (res->>'version')::int, '115.00', now(), gen_random_uuid(), pg_temp.fp('r6c'), tmu);
  rc := (res->>'receiptId')::bigint;
  insert into public.aw_external_invoices (request_id, kind, number, issue_date, gross_amount, receipt_id, recorded_by_user_id)
    values (r6, 'invoice', 'AL-INV-' || r6, current_date, 115.00, rc, acc);
  insert into public.finance_refunds (request_id, receipt_id, scope, amount, net_amount, vat_amount, payer, status, reason, approved_by_user_id)
    values (r6, rc, 'partial', 11.50, 10.00, 1.50, 'contractor', 'approved', 'check', acc) returning id into ref;
  insert into public.aw_quantity_corrections (request_id, lines, net_amount, vat_amount, gross_amount, reason, created_by_user_id)
    values (r6, '[{}]', 10.00, 1.50, 11.50, 'check', acc) returning id into cor;
  insert into fx values ('r6_refund', ref), ('r6_correction', cor);
  if not public.aw_queue_predicate('awaiting_external_invoice', (select r from public.aw_requests r where r.id = r6)) then
    raise exception 'R6 must be in the awaiting_external_invoice queue'; end if;
  -- R7: contractor custody recorded 30 days ago and never remitted (unremitted_custody_24h), the oldest item.
  res := public.aw_submit_request(pg_temp.order_for(tm, 'r7'), 'individual', one, null, gen_random_uuid(), pg_temp.fp('r7'), tmu);
  r7 := (res->>'id')::bigint;
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, recorded_at, late_recording, received_by_technician_id, recorded_by_user_id, status)
    values (r7, 'contractor_collected', 115.00, now() - interval '30 days', now() - interval '30 days', false, tm, tmu, 'recorded') returning id into rc;
  insert into fx values ('r1', r1), ('r2', r2), ('r3', r3), ('r4', r4), ('r5', r5), ('r6', r6), ('r7', r7), ('r7_receipt', rc);
end;
$$;

-- No active accountant (finding 1 of the PR 6 final review): the sweep claims nothing and notifies nobody, so the
-- pending items still alert once an accountant exists. Every active accountant is deactivated, then restored.
do $$
declare res jsonb; parked bigint[];
begin
  parked := array(select u.id from public.users u where public.additional_work_actor_has_role(u.id, 'accountant'));
  if cardinality(parked) < 2 then raise exception 'fixture accountants missing'; end if;
  update public.users set status = 'inactive' where id = any(parked);
  res := pg_temp.sweep(50);
  if (res->>'claimed')::int <> 0 or (res->>'notified')::int <> 0 or (res->>'recipients')::int <> 0 then
    raise exception 'no-accountant sweep must claim nothing %', res; end if;
  if exists (select 1 from public.finance_alert_claims) then raise exception 'no-accountant sweep wrote claims %', pg_temp.claims(); end if;
  if exists (select 1 from public.notifications where kind = 'aw_finance') then raise exception 'no-accountant sweep wrote notifications'; end if;
  update public.users set status = 'active' where id = any(parked);
  raise notice 'aw_finance_alerts no accountant: ok';
end;
$$;

-- First sweeps: the clamp floor (p_limit 0 claims one), oldest first across kinds, then the default limit, then nothing.
do $$
declare acc bigint := pg_temp.fx('acc'); accw bigint := pg_temp.fx('accw'); res jsonb; expected text[]; recipients int;
  ev_r1 bigint; ev_r2 bigint; ev_r3 bigint; rcpt_r4 bigint; n record;
begin
  select count(*) into recipients from public.users u where u.status = 'active'
    and (u.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'accountant'));
  if recipients < 2 then raise exception 'fixture accountants missing'; end if;
  if pg_temp.notes(acc) <> 0 then raise exception 'no aw_finance notification before the first sweep'; end if;

  res := pg_temp.sweep(0);
  if (res->>'claimed')::int <> 1 or (res->>'notified')::int <> recipients or (res->>'recipients')::int <> recipients then
    raise exception 'p_limit 0 must clamp to 1 %', res; end if;
  -- The custody item is the oldest, though its kind sorts last by name.
  if pg_temp.claims() <> array['unremitted_custody_24h:' || pg_temp.fx('r7_receipt')] then raise exception 'oldest first %', pg_temp.claims(); end if;
  select * into n from public.notifications where user_id = acc and kind = 'aw_finance';
  if n.title <> 'مبلغ لدى المقاول لم يُورَّد خلال 24 ساعة' or n.body <> (select request_number from public.aw_requests where id = pg_temp.fx('r7'))
     or n.target_role <> 'accountant' or n.related_order_id is not null or n.is_read then raise exception 'custody notification %', row_to_json(n); end if;
  if not exists (select 1 from public.assignment_push_outbox o where o.notification_id = n.id) then raise exception 'notification has no delivery intent'; end if;

  res := pg_temp.sweep(null);
  if (res->>'claimed')::int <> 11 or (res->>'notified')::int <> 11 * recipients then raise exception 'default sweep %', res; end if;
  select id into ev_r1 from public.aw_request_events where request_id = pg_temp.fx('r1') and to_status = 'pricing_pending' order by id desc limit 1;
  select id into ev_r2 from public.aw_request_events where request_id = pg_temp.fx('r2') and to_status = 'execution_reported' order by id desc limit 1;
  select id into ev_r3 from public.aw_request_events where request_id = pg_temp.fx('r3') and action = 'cancellation_requested' order by id desc limit 1;
  select id into rcpt_r4 from public.finance_customer_receipts where request_id = pg_temp.fx('r4');
  select array_agg(x order by x) into expected from unnest(array[
    'pricing_pending:' || ev_r1, 'execution_review:' || ev_r2, 'cancellation_requested:' || ev_r3, 'late_collection:' || rcpt_r4,
    'refund_pending_verification:' || pg_temp.fx('r5_refund'),
    'awaiting_external_invoice:' || pg_temp.fx('r2'), 'awaiting_external_invoice:' || pg_temp.fx('r3'),
    'awaiting_external_invoice:' || pg_temp.fx('r4'), 'awaiting_external_invoice:' || pg_temp.fx('r5'),
    'awaiting_credit_note_refund:' || pg_temp.fx('r6_refund'), 'awaiting_credit_note_correction:' || pg_temp.fx('r6_correction'),
    'unremitted_custody_24h:' || pg_temp.fx('r7_receipt')]) x;
  if pg_temp.claims() <> (select array_agg(c order by split_part(c, ':', 1), split_part(c, ':', 2)::bigint) from unnest(expected) c) then
    raise exception 'claimed set % expected %', pg_temp.claims(), expected; end if;

  -- One notification per active accountant per claim: primary and workspace role; never inactive, OM, admin or technician.
  if pg_temp.notes(acc) <> 12 or pg_temp.notes(accw) <> 12 then raise exception 'accountants notified % %', pg_temp.notes(acc), pg_temp.notes(accw); end if;
  if pg_temp.notes(pg_temp.fx('acc_off')) <> 0 or pg_temp.notes(pg_temp.fx('om')) <> 0 or pg_temp.notes(pg_temp.fx('adm')) <> 0
     or pg_temp.notes(pg_temp.fx('tmu')) <> 0 or pg_temp.notes(pg_temp.fx('ws_off')) <> 0 or pg_temp.notes(pg_temp.fx('ws_other')) <> 0 then
    raise exception 'a non-recipient was notified'; end if;
  if exists (select 1 from public.notifications where kind = 'aw_finance' and user_id in (acc, accw)
      and (target_role <> 'accountant' or related_order_id is not null or body !~ '^AWR-')) then raise exception 'notification shape'; end if;
  if (select count(distinct title) from public.notifications where user_id = acc and kind = 'aw_finance') <> 9 then raise exception 'one title per kind'; end if;

  res := pg_temp.sweep(50);
  if (res->>'claimed')::int <> 0 or (res->>'notified')::int <> 0 then raise exception 'alerts must be claimed once %', res; end if;
  -- An event that does not enter the state (same from/to status) is not a new episode.
  perform public.aw_append_event(pg_temp.fx('r1'), 'check_noop', 'pricing_pending', 'pricing_pending', acc, 'accountant', '', '', '{}');
  res := pg_temp.sweep(50);
  if (res->>'claimed')::int <> 0 then raise exception 'same-state event re-alerted %', res; end if;
  -- Claims are append-only.
  begin update public.finance_alert_claims set claimed_at = now() where true; raise exception 'claim updated';
  exception when sqlstate 'P0001' then if sqlerrm not like '%append-only%' then raise; end if; end;
  raise notice 'aw_finance_alerts kinds: ok';
end;
$$;

-- Episodes: a returned execution that is reported again, and a declined cancellation that is requested again, alert again.
do $$
declare acc bigint := pg_temp.fx('acc'); tmu bigint := pg_temp.fx('tmu'); r2 bigint := pg_temp.fx('r2'); r3 bigint := pg_temp.fx('r3');
  res jsonb; before text[] := pg_temp.claims(); ev_r2 bigint; ev_r3 bigint;
begin
  res := public.aw_review_execution(r2, (select version from public.aw_requests where id = r2), 'return', null, null, 'أعد القياس',
    gen_random_uuid(), pg_temp.fp('r2ret'), acc);
  res := public.aw_report_execution(r2, (res->>'version')::int, jsonb_build_array(jsonb_build_object('lineId', pg_temp.line_of(r2), 'executedQuantity', '1')),
    gen_random_uuid(), pg_temp.fp('r2e2'), tmu);
  res := public.aw_decline_cancellation(r3, (select version from public.aw_requests where id = r3), 'سيُنفَّذ العمل', gen_random_uuid(), pg_temp.fp('r3d'), acc);
  res := public.aw_request_cancellation(r3, (res->>'version')::int, 'العميل اعتذر مرة أخرى', gen_random_uuid(), pg_temp.fp('r3x2'), tmu);
  select id into ev_r2 from public.aw_request_events where request_id = r2 and to_status = 'execution_reported' order by id desc limit 1;
  select id into ev_r3 from public.aw_request_events where request_id = r3 and action = 'cancellation_requested' order by id desc limit 1;
  if ('execution_review:' || ev_r2) = any(before) or ('cancellation_requested:' || ev_r3) = any(before) then raise exception 'episode ids reused'; end if;
  res := pg_temp.sweep(50);
  if (res->>'claimed')::int <> 2 then raise exception 'second episodes %', res; end if;
  if not (pg_temp.claims() @> (before || array['execution_review:' || ev_r2, 'cancellation_requested:' || ev_r3])) then raise exception 'episode claims %', pg_temp.claims(); end if;
  if (pg_temp.sweep(50)->>'claimed')::int <> 0 then raise exception 'episodes claimed twice'; end if;
  raise notice 'aw_finance_alerts episodes: ok';
end;
$$;

-- Clamp ceiling: 201 pending items are claimed as 1 (negative limit) + 200 (limit 1000), then nothing.
do $$
declare acc bigint := pg_temp.fx('acc'); tmu bigint := pg_temp.fx('tmu'); tm bigint := pg_temp.fx('tm'); res jsonb;
begin
  with req as (
    insert into public.aw_requests (request_number, service_order_id, technician_id, contractor_technician_id, submitted_by_user_id, parent_request_id,
        buyer_kind, execution_site, status, catalog_version, vat_rate, net_total, vat_total, gross_total)
      select 'AWR-2026-' || (880000 + g), (select service_order_id from public.aw_requests where id = pg_temp.fx('r7')), tm, tm, tmu, pg_temp.fx('r7'),
        'individual', '{}', 'awaiting_payment', 1, 0.15, 100.00, 15.00, 115.00
      from generate_series(1, 201) g returning id)
  insert into public.finance_customer_receipts (request_id, method, amount, received_at, recorded_at, late_recording, received_by_technician_id, recorded_by_user_id, status)
    select id, 'contractor_collected', 115.00, now() - interval '2 hours', now(), true, tm, tmu, 'recorded' from req;
  res := pg_temp.sweep(-5);
  if (res->>'claimed')::int <> 1 then raise exception 'negative p_limit must clamp to 1 %', res; end if;
  res := pg_temp.sweep(1000);
  if (res->>'claimed')::int <> 200 then raise exception 'p_limit must clamp to 200 %', res; end if;
  res := pg_temp.sweep(1000);
  if (res->>'claimed')::int <> 0 then raise exception 'backlog not drained %', res; end if;
  if pg_temp.notes(acc) <> 12 + 2 + 201 then raise exception 'accountant notifications %', pg_temp.notes(acc); end if;
  raise notice 'aw_finance_alerts clamp: ok';
  raise notice 'aw_finance_alerts: ok';
end;
$$;
rollback;
