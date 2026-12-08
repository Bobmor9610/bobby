-- supabase/migrations/20261209093000_aw_helpers.sql
-- Shared helpers for additional works accounting phase 1. Money is numeric(12,2); Postgres round()
-- is half away from zero, mirrored by edge-api/src/services/awMoney.js for fixtures.

set lock_timeout = '5s';

create or replace function public.aw_parse_money(p_value text, p_max numeric default 10000000)
returns numeric language plpgsql immutable security invoker set search_path = '' as $$
declare parsed numeric;
begin
  if p_value is null or p_value !~ '^(0|[1-9][0-9]{0,9})\.[0-9]{2}$' then
    raise exception 'AW_MONEY_FORMAT_INVALID' using errcode = 'P0001';
  end if;
  parsed := p_value::numeric;
  if parsed > p_max then raise exception 'AW_MONEY_FORMAT_INVALID' using errcode = 'P0001'; end if;
  return parsed;
end;
$$;

create or replace function public.aw_parse_quantity(p_value text)
returns numeric language plpgsql immutable security invoker set search_path = '' as $$
begin
  if p_value is null or p_value !~ '^(0|[1-9][0-9]{0,7})(\.[0-9]{1,2})?$' then
    raise exception 'AW_QUANTITY_INVALID' using errcode = 'P0001';
  end if;
  return round(p_value::numeric, 2);
end;
$$;

create or replace function public.aw_line_amounts(
  p_quantity numeric, p_unit_price numeric, p_discount numeric, p_vat_rate numeric,
  out line_net numeric, out line_vat numeric, out line_gross numeric)
language plpgsql immutable security invoker set search_path = '' as $$
begin
  if p_quantity is null or p_unit_price is null or p_discount is null or p_vat_rate is null or p_discount < 0 then
    raise exception 'AW_MONEY_INVALID' using errcode = 'P0001';
  end if;
  line_net := round(p_quantity * p_unit_price, 2) - p_discount;
  if line_net < 0 then raise exception 'AW_DISCOUNT_EXCEEDS_LINE' using errcode = 'P0001'; end if;
  line_vat := round(line_net * p_vat_rate, 2);
  line_gross := line_net + line_vat;
end;
$$;

create or replace function public.aw_share(p_total numeric, p_part numeric, p_whole numeric)
returns numeric language sql immutable security invoker set search_path = '' as $$
  select case when p_whole is null or p_whole <= 0 then 0::numeric else round(p_total * p_part / p_whole, 2) end;
$$;

-- Contractor = top-level manager of the technician's team (decision 7).
create or replace function public.aw_contractor_for_technician(p_technician_id bigint)
returns bigint language sql stable security invoker set search_path = '' as $$
  with recursive chain(id, manager_id, depth) as (
    select t.id, t.manager_technician_id, 0 from public.technicians t where t.id = p_technician_id
    union all
    select m.id, m.manager_technician_id, c.depth + 1
      from chain c join public.technicians m on m.id = c.manager_id
     where c.depth < 10
  )
  select id from chain where manager_id is null order by depth desc limit 1;
$$;

create or replace function public.aw_actor_is_system_owner(p_user_id bigint)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.users u
      join public.system_authority_grants g on g.user_id = u.id
     where u.id = p_user_id and u.status = 'active' and u.role = 'admin'
       and g.authority = 'system_owner' and g.revoked_at is null);
$$;

create or replace function public.aw_require_actor(p_user_id bigint, p_roles text[])
returns text language plpgsql stable security invoker set search_path = '' as $$
declare r text;
begin
  foreach r in array p_roles loop
    if public.additional_work_actor_has_role(p_user_id, r) then return r; end if;
  end loop;
  raise exception 'AW_ACTOR_INVALID' using errcode = 'P0001';
end;
$$;

create or replace function public.aw_idempotency_begin(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare existing public.aw_command_log%rowtype;
begin
  if p_actor_user_id is null or p_key is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$'
     or p_command is null or p_command !~ '^[a-z_]{3,64}$' then
    raise exception 'AW_IDEMPOTENCY_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor_user_id::text || ':' || p_key::text, 0));
  select * into existing from public.aw_command_log where actor_user_id = p_actor_user_id and idempotency_key = p_key;
  if not found then return null; end if;
  if existing.command <> p_command or existing.fingerprint <> p_fingerprint then
    raise exception 'AW_IDEMPOTENCY_KEY_REUSED' using errcode = 'PT409';
  end if;
  return existing.result || jsonb_build_object('replayed', true);
end;
$$;

create or replace function public.aw_idempotency_finish(p_actor_user_id bigint, p_key uuid, p_command text, p_fingerprint text, p_result jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.aw_command_log (actor_user_id, idempotency_key, command, fingerprint, result)
    values (p_actor_user_id, p_key, p_command, p_fingerprint, p_result - 'replayed');
  return (p_result - 'replayed') || jsonb_build_object('replayed', false);
end;
$$;

create or replace function public.aw_audit(
  p_event_type text, p_target_type text, p_target_id bigint, p_label text, p_action text,
  p_actor_user_id bigint, p_actor_role text, p_before jsonb, p_after jsonb, p_metadata jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
  ) select p_event_type, u.id, coalesce(u.name, ''), coalesce(u.email, ''), p_actor_role, p_target_type, p_target_id::text,
      coalesce(p_label, ''), p_action, coalesce(p_before, '{}'::jsonb), coalesce(p_after, '{}'::jsonb),
      coalesce(p_metadata, '{}'::jsonb), '', ''
    from public.users u where u.id = p_actor_user_id;
  if not found then raise exception 'AW_ACTOR_NOT_FOUND' using errcode = 'P0001'; end if;
end;
$$;

create or replace function public.aw_request_snapshot(p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'requestNumber', r.request_number, 'status', r.status, 'version', r.version,
    'buyerKind', r.buyer_kind, 'customerAccountId', r.customer_account_id, 'branchId', r.branch_id,
    'netTotal', to_char(r.net_total, 'FM9999999990.00'), 'vatTotal', to_char(r.vat_total, 'FM9999999990.00'),
    'grossTotal', to_char(r.gross_total, 'FM9999999990.00'),
    'finalGrossTotal', case when r.final_gross_total is null then null else to_char(r.final_gross_total, 'FM9999999990.00') end,
    'priceLockedAt', r.price_locked_at,
    'lines', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'lineNo', l.line_no, 'pricingKind', l.pricing_kind, 'catalogItemId', l.catalog_item_id,
        'labelAr', l.label_ar, 'labelEn', l.label_en, 'unitAr', l.unit_ar, 'unitEn', l.unit_en,
        'discountReason', l.discount_reason, 'shortfallReason', l.shortfall_reason,
        'listUnitPrice', to_char(l.list_unit_price, 'FM9999999990.00'), 'customUnitPrice', to_char(l.custom_unit_price, 'FM9999999990.00'),
        'orderedQuantity', l.ordered_quantity::text, 'executedQuantity', l.executed_quantity::text,
        'canceledQuantity', l.canceled_quantity::text, 'correctedQuantity', l.corrected_quantity::text,
        'discountRequested', to_char(l.discount_requested, 'FM9999999990.00'), 'discountStatus', l.discount_status,
        'discountApproved', to_char(l.discount_approved, 'FM9999999990.00'),
        'lineNet', to_char(l.line_net, 'FM9999999990.00'), 'lineVat', to_char(l.line_vat, 'FM9999999990.00'),
        'lineGross', to_char(l.line_gross, 'FM9999999990.00')) order by l.line_no)
      from public.aw_request_lines l where l.request_id = r.id), '[]'::jsonb))
  from public.aw_requests r where r.id = p_request_id;
$$;

create or replace function public.aw_append_event(
  p_request_id bigint, p_action text, p_from_status text, p_to_status text, p_actor_user_id bigint,
  p_actor_role text, p_note text, p_worker_request_id text, p_metadata jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare before_snapshot jsonb; after_snapshot jsonb;
begin
  select metadata->'afterSnapshot' into before_snapshot from public.aw_request_events
   where request_id = p_request_id order by id desc limit 1;
  after_snapshot := public.aw_request_snapshot(p_request_id);
  insert into public.aw_request_events (request_id, action, from_status, to_status, actor_user_id, actor_role, note, metadata, worker_request_id)
    values (p_request_id, p_action, p_from_status, p_to_status, p_actor_user_id, p_actor_role, left(coalesce(p_note, ''), 1000),
      coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('afterSnapshot', after_snapshot),
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('additional_work_v2', 'aw_request', p_request_id, after_snapshot->>'requestNumber', p_action,
    p_actor_user_id, p_actor_role, before_snapshot, after_snapshot,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object('workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
end;
$$;

create or replace function public.fin_append_event(
  p_entity_type text, p_entity_id bigint, p_request_id bigint, p_action text, p_actor_user_id bigint,
  p_actor_role text, p_metadata jsonb, p_worker_request_id text)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.finance_events (entity_type, entity_id, request_id, action, actor_user_id, actor_role, metadata, worker_request_id)
    values (p_entity_type, p_entity_id, p_request_id, p_action, p_actor_user_id, p_actor_role, coalesce(p_metadata, '{}'::jsonb),
      left(btrim(coalesce(p_worker_request_id, '')), 200));
  perform public.aw_audit('finance', p_entity_type, p_entity_id, p_entity_type || ':' || p_entity_id, p_action,
    p_actor_user_id, p_actor_role, '{}'::jsonb, coalesce(p_metadata, '{}'::jsonb),
    jsonb_build_object('requestId', p_request_id, 'workerRequestId', left(coalesce(p_worker_request_id, ''), 200)));
end;
$$;

-- This helper OWNS the version bump for the aw_requests row: callers must not bump aw_requests.version
-- again in the same command.
create or replace function public.aw_recompute_request_totals(p_request_id bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare n numeric; v numeric;
begin
  select coalesce(sum(line_net), 0), coalesce(sum(line_vat), 0) into n, v from public.aw_request_lines where request_id = p_request_id;
  update public.aw_requests set net_total = n, vat_total = v, gross_total = n + v, version = version + 1 where id = p_request_id;
  if not found then raise exception 'AW_REQUEST_NOT_FOUND' using errcode = 'P0001'; end if;
end;
$$;

-- aw_custody_balance(request_id) runs once per request in the reconciliation and statement reads; PR 1 only indexes
-- (contractor_technician_id, request_id). Added here because PR 1 is already applied.
create index if not exists contractor_custody_entries_request_idx on public.contractor_custody_entries (request_id);

create or replace function public.aw_custody_balance(p_request_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(case kind when 'collected' then amount else -amount end), 0)
    from public.contractor_custody_entries where request_id = p_request_id;
$$;

create or replace function public.aw_invoice_due(p_external_invoice_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select i.gross_amount - coalesce((select sum(a.amount) from public.finance_allocations a where a.external_invoice_id = i.id), 0)
    from public.aw_external_invoices i where i.id = p_external_invoice_id and i.kind = 'invoice';
$$;

-- Unallocated balance of a company money source (bank transfer in, or an external credit note).
create or replace function public.fin_source_available(p_kind text, p_id bigint)
returns numeric language sql stable security invoker set search_path = '' as $$
  select case p_kind
    when 'bank_transaction' then (
      select t.amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'bank_transaction' and a.source_id = t.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'bank_transaction' and f.source_id = t.id), 0)
        - coalesce((select sum(c.amount) from public.finance_customer_receipts c where c.bank_transaction_id = t.id), 0)
        - coalesce((select sum(m.amount) from public.contractor_remittances m where m.bank_transaction_id = t.id), 0)
      from public.finance_bank_transactions t where t.id = p_id and t.direction = 'in')
    when 'credit_note' then (
      select i.gross_amount
        - coalesce((select sum(a.amount) from public.finance_allocations a where a.source_kind = 'credit_note' and a.source_id = i.id), 0)
        - coalesce((select sum(f.amount) from public.finance_refunds f where f.source_kind = 'credit_note' and f.source_id = i.id), 0)
      from public.aw_external_invoices i where i.id = p_id and i.kind = 'credit_note' and i.correction_id is not null)
  end;
$$;

do $$
declare fn regprocedure;
begin
  for fn in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('aw_parse_money', 'aw_parse_quantity', 'aw_line_amounts', 'aw_share',
      'aw_contractor_for_technician', 'aw_actor_is_system_owner', 'aw_require_actor', 'aw_idempotency_begin',
      'aw_idempotency_finish', 'aw_audit', 'aw_request_snapshot', 'aw_append_event', 'fin_append_event',
      'aw_recompute_request_totals', 'aw_custody_balance', 'aw_invoice_due', 'fin_source_available')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
