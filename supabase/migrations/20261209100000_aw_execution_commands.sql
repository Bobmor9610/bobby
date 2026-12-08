-- supabase/migrations/20261209100000_aw_execution_commands.sql
-- Spec «إلغاء بند غير منفّذ» and «إلغاء جزء من كمية البند» (plan ruling 3): the technician (or the top-level
-- manager) reports executed quantities and shortfall reasons; the accountant reviews, which fixes the final
-- basis and approves the refund computed here in SQL. The refund itself is executed separately (Task 10 flow).
-- Retained + refunded = paid, to the halala: per line, retained net = line_net - share(line_net), retained VAT =
-- round(retained net * vat_rate, 2), and the refund gross is what is left of line_gross.
-- Lock order: request first (FOR UPDATE), then lines, then receipt/payable inside fin_apply_reduction.
-- Each command bumps aw_requests.version exactly once and writes one event row and one audit_logs row.

set lock_timeout = '5s';

create or replace function public.aw_report_execution(
  p_request_id bigint, p_expected_version integer, p_lines jsonb, p_idempotency_key uuid, p_fingerprint text,
  p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; d jsonb; l public.aw_request_lines%rowtype; executed numeric; reason text;
  seen bigint[] := '{}'; report_no smallint; normalized jsonb := '[]'::jsonb; line_count integer; kind text; canceled_total numeric := 0;
begin
  perform public.aw_require_actor(p_actor_user_id, array['technician']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_report_execution', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    -- M5: the parent row is locked FOR UPDATE before any line is read or written.
    r := public.aw_lock_request_for_technician(p_request_id, p_actor_user_id);
    if p_expected_version is null or r.version <> p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
    if r.status <> 'ready_to_execute' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
    if r.cancellation_requested_at is not null then raise exception 'AW_CANCELLATION_REQUESTED' using errcode = 'PT409'; end if;
    select count(*) into line_count from public.aw_request_lines where request_id = r.id;
    if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) <> line_count then
      raise exception 'AW_LINES_INVALID' using errcode = 'P0001'; end if;
    for d in select value from jsonb_array_elements(p_lines) loop
      if jsonb_typeof(d) is distinct from 'object' or coalesce(d->>'lineId', '') !~ '^[0-9]{1,18}$'
         or exists (select 1 from jsonb_object_keys(d) k where k not in ('lineId', 'executedQuantity', 'shortfallReason'))
         or (d ? 'shortfallReason' and jsonb_typeof(d->'shortfallReason') is distinct from 'string') then
        raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      select * into l from public.aw_request_lines where id = (d->>'lineId')::bigint and request_id = r.id for update;
      if not found or l.id = any(seen) then raise exception 'AW_LINE_INVALID' using errcode = 'P0001'; end if;
      seen := seen || l.id;
      executed := public.aw_parse_quantity(d->>'executedQuantity');
      if executed > l.ordered_quantity then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      if l.catalog_item_id is not null then
        select quantity_kind into kind from public.additional_work_catalog_items where id = l.catalog_item_id;
        if kind = 'integer' and l.ordered_quantity = trunc(l.ordered_quantity) and executed <> trunc(executed) then raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001'; end if;
      end if;
      reason := btrim(coalesce(d->>'shortfallReason', ''));
      if length(reason) > 500 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
      if executed < l.ordered_quantity and reason = '' then raise exception 'AW_SHORTFALL_REASON_REQUIRED' using errcode = 'P0001'; end if;
      if executed = l.ordered_quantity then reason := ''; end if;
      update public.aw_request_lines set executed_quantity = executed, canceled_quantity = l.ordered_quantity - executed, shortfall_reason = reason
       where id = l.id;
      canceled_total := canceled_total + (l.ordered_quantity - executed);
      normalized := normalized || jsonb_build_array(jsonb_build_object('lineId', l.id, 'orderedQuantity', l.ordered_quantity::text,
        'executedQuantity', executed::text, 'shortfallReason', reason));
    end loop;
    select coalesce(max(e.report_no), 0) + 1 into report_no from public.aw_execution_reports e where e.request_id = r.id;
    insert into public.aw_execution_reports (request_id, report_no, lines, reported_by_user_id) values (r.id, report_no, normalized, p_actor_user_id);
    update public.aw_requests set status = 'execution_reported', version = version + 1 where id = r.id;
    perform public.aw_append_event(r.id, 'execution_reported', r.status, 'execution_reported', p_actor_user_id, 'technician', '',
      p_worker_request_id, jsonb_build_object('reportNo', report_no, 'lines', normalized, 'canceledQuantityTotal', canceled_total::text));
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_report_execution', p_fingerprint, public.aw_request_result(r.id));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

create or replace function public.aw_review_execution(
  p_request_id bigint, p_expected_version integer, p_action text, p_supply_date date, p_invoice_due_date date, p_note text,
  p_idempotency_key uuid, p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare replay jsonb; r public.aw_requests%rowtype; l public.aw_request_lines%rowtype; note text := btrim(coalesce(p_note, ''));
  net_cut numeric; ret_net numeric; ret_vat numeric; gross_cut numeric; total_gross_cut numeric := 0; total_net_cut numeric := 0;
  final_net numeric := 0; final_vat numeric := 0; detail jsonb := '[]'::jsonb; refund_id bigint; next_status text;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  replay := public.aw_idempotency_begin(p_actor_user_id, p_idempotency_key, 'aw_review_execution', p_fingerprint);
  if replay is not null then return replay; end if;
  begin
    r := public.aw_lock_request(p_request_id, p_expected_version);
    if r.status <> 'execution_reported' then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
    if p_action is null or p_action not in ('approve', 'return') then raise exception 'AW_ACTION_INVALID' using errcode = 'P0001'; end if;
    if length(note) > 1000 then raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
    if p_action = 'return' then
      if length(note) < 3 then raise exception 'AW_REASON_REQUIRED' using errcode = 'P0001'; end if;
      next_status := 'ready_to_execute';
      update public.aw_request_lines set executed_quantity = null, canceled_quantity = 0, shortfall_reason = '' where request_id = r.id;
      update public.aw_requests set status = next_status, version = version + 1 where id = r.id;
    else
      if p_supply_date is null or p_supply_date > (now() at time zone 'Asia/Riyadh')::date
         or p_supply_date < (coalesce(r.price_locked_at, r.created_at) at time zone 'Asia/Riyadh')::date then
        raise exception 'AW_SUPPLY_DATE_INVALID' using errcode = 'P0001'; end if;
      if r.buyer_kind = 'company' and (p_invoice_due_date is null or p_invoice_due_date < p_supply_date) then
        raise exception 'AW_DUE_DATE_REQUIRED' using errcode = 'P0001'; end if;
      for l in select * from public.aw_request_lines where request_id = r.id order by line_no for update loop
        if l.executed_quantity is null then raise exception 'AW_INVALID_STATE' using errcode = 'PT409'; end if;
        net_cut := public.aw_share(l.line_net, l.canceled_quantity, l.ordered_quantity);
        ret_net := l.line_net - net_cut;
        ret_vat := round(ret_net * l.vat_rate, 2);
        gross_cut := l.line_gross - (ret_net + ret_vat);
        final_net := final_net + ret_net; final_vat := final_vat + ret_vat;
        if l.canceled_quantity > 0 then
          total_gross_cut := total_gross_cut + gross_cut; total_net_cut := total_net_cut + net_cut;
          detail := detail || jsonb_build_array(jsonb_build_object('lineId', l.id, 'canceledQuantity', l.canceled_quantity::text,
            'gross', to_char(gross_cut, 'FM9999999990.00'), 'net', to_char(net_cut, 'FM9999999990.00')));
        end if;
      end loop;
      next_status := 'execution_approved';
      update public.aw_requests set status = next_status, supply_date = p_supply_date,
        invoice_due_date = case when r.buyer_kind = 'company' then p_invoice_due_date else null end,
        final_net_total = final_net, final_vat_total = final_vat, final_gross_total = final_net + final_vat, version = version + 1
       where id = r.id;
      if r.buyer_kind = 'individual' then
        if total_gross_cut > 0 then
          refund_id := public.fin_apply_reduction(r.id, total_gross_cut, total_net_cut, 'line_cancel',
            case when final_net + final_vat = 0 then 'full' else 'partial' end,
            jsonb_build_object('lines', detail),
            case when length(note) >= 3 then note else 'execution shortfall' end, p_actor_user_id);
        end if;
      elsif final_net > 0 then
        if r.contractor_technician_id is null then raise exception 'AW_CONTRACTOR_UNRESOLVED' using errcode = 'PT409'; end if;
        insert into public.contractor_payables (request_id, contractor_technician_id, basis_gross, basis_vat, original_amount, amount, status)
          values (r.id, r.contractor_technician_id, final_net + final_vat, final_vat, final_net, final_net, 'awaiting_funds');
      end if;
    end if;
    perform public.aw_append_event(r.id, case p_action when 'approve' then 'execution_approved' else 'execution_returned' end,
      r.status, next_status, p_actor_user_id, 'accountant', note, p_worker_request_id,
      jsonb_build_object('lines', detail, 'refundId', refund_id, 'supplyDate', p_supply_date, 'invoiceDueDate', p_invoice_due_date));
    return public.aw_idempotency_finish(p_actor_user_id, p_idempotency_key, 'aw_review_execution', p_fingerprint,
      public.aw_request_result(r.id) || jsonb_build_object('refund', case when refund_id is null then null else public.fin_refund_json(refund_id) end));
  exception
    when unique_violation or foreign_key_violation then raise exception 'AW_CONFLICT' using errcode = 'PT409';
    when lock_not_available or deadlock_detected or serialization_failure then raise exception 'AW_REQUEST_BUSY' using errcode = 'PT409';
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      raise exception 'AW_PAYLOAD_INVALID' using errcode = 'P0001';
  end;
end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_report_execution', 'aw_review_execution')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
