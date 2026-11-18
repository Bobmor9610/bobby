-- Behavioural checks for 20261119120000_order_message_idempotency.sql.
-- Run with supabase/tests/run_order_message_checks.sh (local container, one transaction, always rolled back).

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

insert into public.service_orders (id, customer_name, phone, address, ac_type, status, request_number, city) overriding system value values
  (961001, 'Customer A', '0511111111', 'addr', 'split', 'scheduled', 'SO-MSG-1', 'Dammam'),
  (961002, 'Customer B', '0522222222', 'addr', 'split', 'scheduled', 'SO-MSG-2', 'Dammam');

do $$
declare
  k uuid := '5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b';
  first_reply jsonb;
  second_reply jsonb;
  audit_before int;
begin
  -- 1. A keyed message is stored once and reports replayed=false.
  first_reply := public.append_order_message(961001, '  On my way  ', 9101, 'Tech', 'technician', '{"type":"internal_order_message"}', k);
  perform pg_temp.eq(first_reply->>'replayed', 'false', 'first send is new');
  perform pg_temp.eq(first_reply->>'body', 'On my way', 'body is trimmed');
  perform pg_temp.eq(first_reply->>'client_message_id', k::text, 'key stored');
  select jsonb_array_length(audit_log_json) into audit_before from public.service_orders where id = 961001;

  -- 2. The same actor, key, order and text replays the first row, adds nothing, audits nothing.
  second_reply := public.append_order_message(961001, 'On my way', 9101, 'Tech', 'technician', '{"type":"internal_order_message"}', k);
  perform pg_temp.eq(second_reply->>'replayed', 'true', 'resend is a replay');
  perform pg_temp.eq(second_reply->>'id', first_reply->>'id', 'replay returns the first row');
  perform pg_temp.eq((select count(*) from public.order_messages where order_id = 961001), 1::bigint, 'one row only');
  perform pg_temp.eq((select jsonb_array_length(audit_log_json) from public.service_orders where id = 961001), audit_before, 'replay writes no audit');

  -- 3. Another actor may use the same key value: keys are per actor.
  perform public.append_order_message(961001, 'On my way', 9102, 'Manager', 'technician', '{}', k);
  perform pg_temp.eq((select count(*) from public.order_messages where order_id = 961001), 2::bigint, 'keys are per actor');

  -- 4. Calls without a key (web panel) are never deduplicated.
  perform public.append_order_message(961002, 'Same text', 9101, 'Tech', 'technician', '{}');
  perform public.append_order_message(961002, 'Same text', 9101, 'Tech', 'technician', '{}');
  perform pg_temp.eq((select count(*) from public.order_messages where order_id = 961002), 2::bigint, 'unkeyed sends both stored');
end;
$$;

-- 5. Reusing a key for other text or another order is refused.
select pg_temp.expect_error($$select public.append_order_message(961001, 'Different', 9101, 'Tech', 'technician', '{}', '5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b')$$, 'ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED');
select pg_temp.expect_error($$select public.append_order_message(961002, 'On my way', 9101, 'Tech', 'technician', '{}', '5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b')$$, 'ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED');
-- 6. A key needs a signed-in actor.
select pg_temp.expect_error($$select public.append_order_message(961001, 'x', null, 'System', '', '{}', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')$$, 'ORDER_MESSAGE_ACTOR_REQUIRED');
-- 7. Existing validation still applies.
select pg_temp.expect_error($$select public.append_order_message(961001, '   ', 9101, 'Tech', 'technician', '{}', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeef')$$, 'invalid order message');
select pg_temp.expect_error($$select public.append_order_message(999999999, 'x', 9101, 'Tech', 'technician', '{}', 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee0')$$, 'service order not found');
-- 8. Browser roles cannot call it; only service_role can.
select pg_temp.eq(has_function_privilege('anon', 'public.append_order_message(bigint,text,bigint,text,text,jsonb,uuid)', 'execute'), false, 'anon denied');
select pg_temp.eq(has_function_privilege('authenticated', 'public.append_order_message(bigint,text,bigint,text,text,jsonb,uuid)', 'execute'), false, 'authenticated denied');
select pg_temp.eq(has_function_privilege('service_role', 'public.append_order_message(bigint,text,bigint,text,text,jsonb,uuid)', 'execute'), true, 'service_role allowed');
select pg_temp.eq(to_regprocedure('public.append_order_message(bigint,text,bigint,text,text,jsonb)') is null, true, 'old signature removed');

select 'order message idempotency checks passed';
