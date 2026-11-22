-- Behavioural checks for 20261112160000_order_site_issues.sql.
-- Run with supabase/tests/run_order_site_issue_checks.sh (local container, one transaction, always rolled back).

create function pg_temp.expect_error(p_sql text, p_code text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(p_code in sqlerrm) = 0 then
      raise exception 'expected % but got "%" for: %', p_code, sqlerrm, p_sql;
    end if;
    return;
  end;
  raise exception 'expected % but statement succeeded: %', p_code, p_sql;
end;
$$;

create function pg_temp.eq(p_actual anyelement, p_expected anyelement, p_label text)
returns void language plpgsql as $$
begin
  if p_actual is distinct from p_expected then
    raise exception '%: expected %, got %', p_label, p_expected, p_actual;
  end if;
end;
$$;

-- 940001 manager tech (team lead of 940002), 940002 member tech, 940003 other technician,
-- 940004 operations manager, 940005 customer service, 940006 inactive technician.
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (940001, 'Manager Tech', 'si1@example.test', 'x', 'technician', 'active'),
  (940002, 'Member Tech', 'si2@example.test', 'x', 'technician', 'active'),
  (940003, 'Other Tech', 'si3@example.test', 'x', 'technician', 'active'),
  (940004, 'Ops', 'si4@example.test', 'x', 'operations_manager', 'active'),
  (940005, 'Customer Service', 'si5@example.test', 'x', 'customer_service', 'active'),
  (940006, 'Inactive Tech', 'si6@example.test', 'x', 'technician', 'inactive');
insert into public.technicians (id, user_id, name, phone, zone, team_role, manager_technician_id, status) overriding system value values
  (950001, 940001, 'Manager Tech', '0500000011', 'dammam', 'manager', null, 'available'),
  (950002, 940002, 'Member Tech', '0500000012', 'dammam', 'member', 950001, 'available'),
  (950003, 940003, 'Other Tech', '0500000013', 'riyadh', 'manager', null, 'available'),
  (950006, 940006, 'Inactive Tech', '0500000016', 'dammam', 'member', 950001, 'available');
insert into public.service_orders (id, customer_name, phone, address, ac_type, status, technician_id, request_number, city, scheduled_date) overriding system value values
  (960001, 'Customer A', '0511111111', 'addr', 'split', 'scheduled', 950002, 'SO-SI-1', 'Dammam', '2026-11-12'),
  (960002, 'Customer B', '0522222222', 'addr', 'split', 'completed', 950002, 'SO-SI-2', 'Dammam', '2026-11-10'),
  (960003, 'Customer C', '0533333333', 'addr', 'split', 'pending', null, 'SO-SI-3', 'Dammam', null);

create temp table snapshot_before as select id, status, scheduled_date, technician_id, updated_at, audit_log_json from public.service_orders where id = 960001;

-- 1. Validation and scope -------------------------------------------------------
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940002, 'site_not_ready', '', null)$$, 'SITE_ISSUE_IDEMPOTENCY_INVALID');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940002, 'reschedule', '', gen_random_uuid())$$, 'SITE_ISSUE_CATEGORY_INVALID');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940002, 'other', '   ', gen_random_uuid())$$, 'SITE_ISSUE_NOTE_REQUIRED');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940002, 'site_not_ready', repeat('x', 1001), gen_random_uuid())$$, 'SITE_ISSUE_NOTE_TOO_LONG');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940004, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ACTOR_INVALID');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940006, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ACTOR_INVALID');
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940003, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ORDER_NOT_FOUND');
select pg_temp.expect_error($$select public.report_order_site_issue(960003, 940002, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ORDER_NOT_FOUND');
select pg_temp.expect_error($$select public.report_order_site_issue(999999, 940002, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ORDER_NOT_FOUND');
select pg_temp.expect_error($$select public.report_order_site_issue(960002, 940002, 'site_not_ready', '', gen_random_uuid())$$, 'SITE_ISSUE_ORDER_CLOSED');
select pg_temp.eq((select count(*)::int from public.order_site_issues), 0, 'refused reports write nothing');

-- A failed inbox write rolls back the report, chat, audit and delivery intent.
create function pg_temp.fail_site_issue_notification() returns trigger language plpgsql as $$
begin
  if new.kind = 'site_issue' then raise exception 'synthetic_notification_failure'; end if;
  return new;
end; $$;
create trigger site_issue_test_notification_failure before insert on public.notifications
for each row execute function pg_temp.fail_site_issue_notification();
select pg_temp.expect_error($$select public.report_order_site_issue(960001,940002,'site_not_ready','',gen_random_uuid())$$, 'synthetic_notification_failure');
select pg_temp.eq((select count(*)::int from public.order_site_issues), 0, 'notification failure rolls back report');
select pg_temp.eq((select count(*)::int from public.order_messages where order_id=960001 and metadata_json->>'action'='site_issue_reported'), 0, 'notification failure rolls back chat');
drop trigger site_issue_test_notification_failure on public.notifications;

-- 2. Reporting by the technician and by the top-level manager ----------------------
do $$
declare r jsonb; m jsonb; replay jsonb;
begin
  r := public.report_order_site_issue(960001, 940002, 'customer_unreachable', '  Called twice, no answer  ', '00000000-0000-0000-0000-0000000000a1', 'req-1');
  perform pg_temp.eq(r->>'reporterRole', 'technician', 'assigned technician role');
  perform pg_temp.eq(r->>'status', 'open', 'new issue is open');
  perform pg_temp.eq(r->>'note', 'Called twice, no answer', 'note trimmed');
  perform pg_temp.eq((r->>'replayed')::boolean, false, 'first report not replayed');
  replay := public.report_order_site_issue(960001, 940002, 'customer_unreachable', 'Called twice, no answer', '00000000-0000-0000-0000-0000000000a1', 'req-1b');
  perform pg_temp.eq((replay->>'replayed')::boolean, true, 'exact retry replays');
  perform pg_temp.eq(replay->>'id', r->>'id', 'replay returns the same issue');
  perform pg_temp.eq(replay->'deliveryOutboxIds', r->'deliveryOutboxIds', 'replay recovers persisted push intents');
  perform pg_temp.eq((select count(*)::int from public.notifications where related_order_id = 960001 and kind = 'site_issue' and user_id = 940004), 1, 'one ops inbox record after replay');
  perform pg_temp.eq((select count(*)::int from public.notifications where related_order_id = 960001 and kind = 'site_issue' and user_id = 940005), 1, 'one customer service inbox record after replay');
  perform pg_temp.eq((select count(*)::int from public.notifications where related_order_id = 960001 and kind = 'site_issue' and body like '%: العميل لا يرد / غير موجود — Called twice, no answer'), 2, 'inbox text uses the Arabic category label');
  perform pg_temp.eq((select count(*)::int from public.assignment_push_outbox where payload_json->>'kind' = 'site_issue' and payload_json->>'body' like '%customer_unreachable%'), 0, 'push text never shows the raw category code');
  m := public.report_order_site_issue(960001, 940001, 'missing_parts', 'Need a longer copper pipe', '00000000-0000-0000-0000-0000000000a2');
  perform pg_temp.eq(m->>'reporterRole', 'technician_manager', 'top-level manager role');
  perform pg_temp.eq((select count(*)::int from public.order_site_issues where service_order_id = 960001), 2, 'two issues');
  perform pg_temp.eq((select count(*)::int from public.order_messages where order_id = 960001 and kind = 'system' and metadata_json->>'action' = 'site_issue_reported'), 2, 'one chat line per new report');
  perform pg_temp.eq((select count(*)::int from public.audit_logs where event_type = 'order_site_issue' and action = 'site_issue_reported' and target_id = '960001'), 2, 'one audit per new report');
end;
$$;
select pg_temp.expect_error($$select public.report_order_site_issue(960001, 940002, 'site_not_ready', 'Different', '00000000-0000-0000-0000-0000000000a1')$$, 'SITE_ISSUE_IDEMPOTENCY_KEY_REUSED');

-- A report never touches the order itself.
select pg_temp.eq(
  (select row(o.status, o.scheduled_date, o.technician_id, o.updated_at, o.audit_log_json)::text from public.service_orders o where o.id = 960001),
  (select row(s.status, s.scheduled_date, s.technician_id, s.updated_at, s.audit_log_json)::text from snapshot_before s),
  'order status, date, assignment and audit unchanged');

-- 3. Resolution ----------------------------------------------------------------------
do $$
declare issue_id bigint := (select id from public.order_site_issues where category = 'customer_unreachable'); r jsonb;
begin
  perform pg_temp.expect_error(format('select public.resolve_order_site_issue(%s, 940002, %L, %L)', issue_id, 'technician', 'x'), 'SITE_ISSUE_ACTOR_INVALID');
  perform pg_temp.expect_error(format('select public.resolve_order_site_issue(%s, 940005, %L, %L)', issue_id, 'operations_manager', 'x'), 'SITE_ISSUE_ACTOR_INVALID');
  perform pg_temp.expect_error(format('select public.resolve_order_site_issue(%s, 940005, %L, %L)', issue_id, 'customer_service', '  '), 'SITE_ISSUE_NOTE_REQUIRED');
  r := public.resolve_order_site_issue(issue_id, 940005, 'customer_service', 'Reached the customer; new appointment set', 'req-2');
  perform pg_temp.eq(r->>'status', 'resolved', 'resolved');
  perform pg_temp.eq(r->>'resolvedByRole', 'customer_service', 'resolver role');
  perform pg_temp.eq(r->>'resolvedByName', 'Customer Service', 'resolver name');
  perform pg_temp.expect_error(format('select public.resolve_order_site_issue(%s, 940004, %L, %L)', issue_id, 'operations_manager', 'again'), 'SITE_ISSUE_ALREADY_RESOLVED');
  perform pg_temp.expect_error('select public.resolve_order_site_issue(999999, 940004, ''operations_manager'', ''x'')', 'SITE_ISSUE_NOT_FOUND');
  perform pg_temp.eq((select count(*)::int from public.audit_logs where event_type = 'order_site_issue' and action = 'site_issue_resolved'), 1, 'one resolution audit');
end;
$$;

-- 4. Integrity guard -------------------------------------------------------------------
select pg_temp.expect_error($$update public.order_site_issues set category = 'other', note = 'x' where category = 'missing_parts'$$, 'can only move from open to resolved');
select pg_temp.expect_error($$update public.order_site_issues set status = 'open', resolved_by_user_id = null, resolved_by_role = null, resolved_at = null, resolution_note = '' where status = 'resolved'$$, 'can only move from open to resolved');
select pg_temp.expect_error($$delete from public.order_site_issues$$, 'never deleted');

-- 5. Reads and privileges --------------------------------------------------------------
select pg_temp.eq(jsonb_array_length(public.read_order_site_issues(960001)), 2, 'order read returns both issues');
select pg_temp.eq(jsonb_array_length(public.read_open_site_issues(50)), 1, 'open queue has the unresolved issue');
select pg_temp.eq((public.read_open_site_issues(50)->0->>'orderReference'), 'SO-SI-1', 'queue carries the order reference');
select pg_temp.eq(has_table_privilege('anon', 'public.order_site_issues', 'select'), false, 'anon cannot read');
select pg_temp.eq(has_table_privilege('authenticated', 'public.order_site_issues', 'select'), false, 'authenticated cannot read');
select pg_temp.eq(has_function_privilege('authenticated', 'public.report_order_site_issue(bigint,bigint,text,text,uuid,text)', 'execute'), false, 'authenticated cannot report');
select pg_temp.eq(has_function_privilege('anon', 'public.resolve_order_site_issue(bigint,bigint,text,text,text)', 'execute'), false, 'anon cannot resolve');
select pg_temp.eq(has_function_privilege('service_role', 'public.report_order_site_issue(bigint,bigint,text,text,uuid,text)', 'execute'), true, 'service_role reports');
select pg_temp.eq((select relrowsecurity from pg_class where oid = 'public.order_site_issues'::regclass), true, 'RLS enabled');

select 'order site issue checks passed' as result;
