-- Additional works commands and scoped reads.
--
-- Plan: docs/superpowers/plans/2026-11-11-additional-works-accounting-plan.md (Task 2)
-- Storage and integrity guards: 20261111130000_additional_works_foundation.sql
--
-- Every function is SECURITY INVOKER with an empty search_path, is revoked
-- from PUBLIC/anon/authenticated, and is executable only by service_role
-- after Worker authorization. Each command re-checks the actor, locks the
-- rows it changes, verifies optimistic versions, and appends its event in the
-- same transaction.
--
-- Errors are raised as stable codes (message = code) for the Worker to map:
--   ADDITIONAL_WORK_ACTOR_INVALID            actor inactive or lacks the role
--   ADDITIONAL_WORK_ORDER_NOT_FOUND          missing or outside the actor's scope
--   ADDITIONAL_WORK_ORDER_NOT_ELIGIBLE       order is not in_transit/completed
--   ADDITIONAL_WORK_OPEN_REQUEST_EXISTS      the order already has an open request
--   ADDITIONAL_WORK_IDEMPOTENCY_INVALID      missing key or malformed fingerprint
--   ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED   same key, different command
--   ADDITIONAL_WORK_LINES_INVALID            not an array of 1..20 lines
--   ADDITIONAL_WORK_LINE_INVALID             malformed line or unknown field
--   ADDITIONAL_WORK_QUANTITY_INVALID         <= 0, > max, > 2 decimals, or fractional for integer items
--   ADDITIONAL_WORK_PRICE_INVALID            negative, too large, or > 2 decimals
--   ADDITIONAL_WORK_CATALOG_ITEM_UNAVAILABLE missing or inactive catalog item
--   ADDITIONAL_WORK_CATALOG_ITEM_DUPLICATE   catalog item repeated in one request
--   ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED price differs from reference without a reason
--   ADDITIONAL_WORK_AMOUNT_INVALID           collected amount or totals out of range
--   ADDITIONAL_WORK_NOTE_TOO_LONG            note or reason longer than allowed
--   ADDITIONAL_WORK_REQUEST_NOT_FOUND        missing or outside the actor's scope
--   ADDITIONAL_WORK_VERSION_CONFLICT         expected_version is stale
--   ADDITIONAL_WORK_INVALID_STATE            command not allowed in the current status
--   ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN  decider or voider is the submitter
--   ADDITIONAL_WORK_ACTION_INVALID           unknown decision action
--   ADDITIONAL_WORK_REASON_REQUIRED          reject/return/void without a reason
--   ADDITIONAL_WORK_LINE_PRICES_NOT_ALLOWED  line prices sent with reject/return
--   ADDITIONAL_WORK_ADJUSTMENT_REASON_REQUIRED approved price differs without a reason
--   ADDITIONAL_WORK_PHOTO_REQUIRED           a photo-required item has no attached photo
--   ADDITIONAL_WORK_FILE_INVALID             file metadata fails validation
--   ADDITIONAL_WORK_FILE_EXISTS              object key already used differently
--   ADDITIONAL_WORK_FILE_LIMIT               more than 20 files on one request
--   ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT stale catalog version
--   ADDITIONAL_WORK_CATALOG_ITEM_INVALID     malformed catalog item
--   ADDITIONAL_WORK_CATALOG_CODE_EXISTS      new catalog code already exists
--   ADDITIONAL_WORK_QUERY_INVALID            invalid read filter

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.additional_work_actor_has_role(p_user_id bigint, p_role text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.users u
    where u.id = p_user_id
      and u.status = 'active'
      and (
        u.role = p_role
        or exists (
          select 1 from public.user_workspace_roles r
          where r.user_id = u.id and r.role = p_role
        )
      )
  );
$$;

-- Technicians whose orders the actor may act on: the actor's own technician
-- record, plus direct members when the actor is a top-level team manager.
-- Same rule as closure authorization (authorizeClosureActor in the Worker and
-- 20261108150000_internal_completion_team_manager.sql): members must have
-- team_role 'member', so a sub-manager never falls inside another manager's scope.
create or replace function public.additional_work_actor_technician_ids(p_user_id bigint)
returns setof bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select t.id
  from public.technicians t
  where t.user_id = p_user_id
  union
  select member.id
  from public.technicians me
  join public.technicians member on member.manager_technician_id = me.id
  where me.user_id = p_user_id
    and me.team_role = 'manager'
    and me.manager_technician_id is null
    and member.team_role = 'member';
$$;

-- Parses a JSON number with at most two decimals in [0, p_max]; null otherwise.
create or replace function public.additional_work_parse_amount(p_value jsonb, p_max numeric)
returns numeric
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  parsed numeric;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' then
    return null;
  end if;
  parsed := (p_value #>> '{}')::numeric;
  if parsed < 0 or parsed > p_max or parsed <> round(parsed, 2) then
    return null;
  end if;
  return parsed;
end;
$$;

-- Same rule for numeric command arguments.
create or replace function public.additional_work_valid_amount(p_value numeric, p_max numeric)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select p_value is not null and p_value >= 0 and p_value <= p_max and p_value = round(p_value, 2);
$$;

create or replace function public.additional_work_bounded_text(p_value text, p_max integer)
returns text
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  cleaned text := btrim(coalesce(p_value, ''));
begin
  if length(cleaned) > p_max then
    raise exception 'ADDITIONAL_WORK_NOTE_TOO_LONG';
  end if;
  return cleaned;
end;
$$;

-- Validates technician lines against the active catalog and returns the
-- normalized rows (snapshots, price source, line totals). Raises on any error.
create or replace function public.normalize_additional_work_lines(p_lines jsonb)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  allowed_keys constant text[] := array[
    'catalogItemId', 'quantity', 'proposedUnitPrice', 'overrideReason',
    'labelAr', 'labelEn', 'unitAr', 'unitEn'
  ];
  custom_only_keys constant text[] := array['labelAr', 'labelEn', 'unitAr', 'unitEn'];
  max_unit_price constant numeric := 1000000;
  max_line_total constant numeric := 1000000;
  max_custom_quantity constant numeric := 10000;
  result jsonb := '[]'::jsonb;
  element jsonb;
  line_position integer;
  item public.additional_work_catalog_items%rowtype;
  item_id bigint;
  seen_items bigint[] := '{}';
  quantity numeric;
  price numeric;
  reference_price numeric;
  source text;
  reason text;
  label_ar text;
  label_en text;
  unit_ar text;
  unit_en text;
begin
  if p_lines is null or jsonb_typeof(p_lines) <> 'array'
    or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 20
  then
    raise exception 'ADDITIONAL_WORK_LINES_INVALID';
  end if;

  for element, line_position in
    select value, ordinality from jsonb_array_elements(p_lines) with ordinality order by ordinality
  loop
    if jsonb_typeof(element) <> 'object'
      or exists (select 1 from jsonb_object_keys(element) k where not (k = any(allowed_keys)))
    then
      raise exception 'ADDITIONAL_WORK_LINE_INVALID';
    end if;

    if element ? 'overrideReason' and jsonb_typeof(element->'overrideReason') not in ('string', 'null') then
      raise exception 'ADDITIONAL_WORK_LINE_INVALID';
    end if;
    reason := btrim(coalesce(element->>'overrideReason', ''));
    if length(reason) > 500 then
      raise exception 'ADDITIONAL_WORK_NOTE_TOO_LONG';
    end if;

    if element ? 'catalogItemId' and jsonb_typeof(element->'catalogItemId') <> 'null' then
      -- Catalog line: snapshots come from the catalog, never from the client.
      if jsonb_typeof(element->'catalogItemId') <> 'number'
        or exists (select 1 from jsonb_object_keys(element) k where k = any(custom_only_keys))
      then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;
      begin
        item_id := (element->>'catalogItemId')::bigint;
      exception when others then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end;
      if item_id is null or item_id <= 0 or (element->>'catalogItemId')::numeric <> item_id then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;

      select * into item from public.additional_work_catalog_items where id = item_id;
      if not found or item.status <> 'active' then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_UNAVAILABLE';
      end if;
      if item.id = any(seen_items) then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_DUPLICATE';
      end if;
      seen_items := seen_items || item.id;

      quantity := public.additional_work_parse_amount(element->'quantity', item.max_quantity);
      if quantity is null or quantity <= 0
        or (item.quantity_kind = 'integer' and quantity <> trunc(quantity))
      then
        raise exception 'ADDITIONAL_WORK_QUANTITY_INVALID';
      end if;

      reference_price := item.reference_unit_price;
      if element ? 'proposedUnitPrice' and jsonb_typeof(element->'proposedUnitPrice') <> 'null' then
        price := public.additional_work_parse_amount(element->'proposedUnitPrice', max_unit_price);
        if price is null then
          raise exception 'ADDITIONAL_WORK_PRICE_INVALID';
        end if;
      else
        price := reference_price;
      end if;

      if price = reference_price then
        source := 'catalog';
        reason := '';
      else
        source := 'override';
        if reason = '' then
          raise exception 'ADDITIONAL_WORK_OVERRIDE_REASON_REQUIRED';
        end if;
      end if;

      label_ar := item.label_ar;
      label_en := item.label_en;
      unit_ar := item.unit_ar;
      unit_en := item.unit_en;
    else
      -- Custom line: the technician describes work that is not in the catalog.
      if jsonb_typeof(element->'labelAr') is distinct from 'string'
        or jsonb_typeof(element->'unitAr') is distinct from 'string'
        or (element ? 'labelEn' and jsonb_typeof(element->'labelEn') not in ('string', 'null'))
        or (element ? 'unitEn' and jsonb_typeof(element->'unitEn') not in ('string', 'null'))
      then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;
      label_ar := btrim(element->>'labelAr');
      unit_ar := btrim(element->>'unitAr');
      label_en := btrim(coalesce(element->>'labelEn', ''));
      unit_en := btrim(coalesce(element->>'unitEn', ''));
      if length(label_ar) not between 1 and 300 or length(unit_ar) not between 1 and 60
        or length(label_en) > 300 or length(unit_en) > 60
      then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;

      quantity := public.additional_work_parse_amount(element->'quantity', max_custom_quantity);
      if quantity is null or quantity <= 0 then
        raise exception 'ADDITIONAL_WORK_QUANTITY_INVALID';
      end if;
      price := public.additional_work_parse_amount(element->'proposedUnitPrice', max_unit_price);
      if price is null then
        raise exception 'ADDITIONAL_WORK_PRICE_INVALID';
      end if;
      item_id := null;
      reference_price := null;
      source := 'custom';
    end if;

    if round(quantity * price, 2) > max_line_total then
      raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
    end if;

    result := result || jsonb_build_array(jsonb_build_object(
      'line_no', line_position,
      'catalog_item_id', item_id,
      'price_source', source,
      'label_ar', label_ar,
      'label_en', label_en,
      'unit_ar', unit_ar,
      'unit_en', unit_en,
      'quantity', quantity,
      'reference_unit_price', reference_price,
      'requires_photo', case when source = 'custom' then false else item.requires_photo end,
      'proposed_unit_price', price,
      'override_reason', reason,
      'line_total', round(quantity * price, 2)
    ));
  end loop;

  return result;
end;
$$;

create or replace function public.insert_additional_work_lines(p_request_id bigint, p_lines jsonb)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.additional_work_request_lines (
    request_id, line_no, catalog_item_id, price_source, label_ar, label_en, unit_ar, unit_en,
    quantity, reference_unit_price, proposed_unit_price, override_reason, requires_photo
  )
  select
    p_request_id, x.line_no, x.catalog_item_id, x.price_source, x.label_ar, x.label_en, x.unit_ar, x.unit_en,
    x.quantity, x.reference_unit_price, x.proposed_unit_price, x.override_reason, x.requires_photo
  from jsonb_to_recordset(p_lines) as x(
    line_no smallint, catalog_item_id bigint, price_source text, label_ar text, label_en text,
    unit_ar text, unit_en text, quantity numeric, reference_unit_price numeric,
    proposed_unit_price numeric, override_reason text, requires_photo boolean
  );
$$;

create or replace function public.additional_work_request_summary(p_request public.additional_work_requests)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_request.id,
    'requestNumber', p_request.request_number,
    'serviceOrderId', p_request.service_order_id,
    'technicianId', p_request.technician_id,
    'status', p_request.status,
    'version', p_request.version,
    'lastSubmittedByUserId', p_request.last_submitted_by_user_id,
    'currency', p_request.currency,
    'vatRate', p_request.vat_rate,
    'proposedSubtotal', p_request.proposed_subtotal,
    'proposedVatAmount', p_request.proposed_vat_amount,
    'proposedTotal', p_request.proposed_total,
    'approvedSubtotal', p_request.approved_subtotal,
    'approvedVatAmount', p_request.approved_vat_amount,
    'approvedTotal', p_request.approved_total,
    'collectedAmount', p_request.collected_amount,
    'submittedAt', p_request.submitted_at,
    'decidedAt', p_request.decided_at,
    'voidedAt', p_request.voided_at
  );
$$;

create or replace function public.format_additional_work_request_number(p_value bigint)
returns text language sql immutable security invoker set search_path = '' as $$
  select lpad(p_value::text, greatest(6, length(p_value::text)), '0');
$$;

-- Financial revision history intentionally omits private object keys and idempotency credentials.
create or replace function public.additional_work_revision_snapshot(p_request_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.additional_work_request_summary(r) || jsonb_build_object(
    'submittedByUserId', r.submitted_by_user_id, 'technicianNote', r.technician_note,
    'decisionNote', r.decision_note, 'voidReason', r.void_reason,
    'catalogVersion', r.catalog_version,
    'lines', coalesce((select jsonb_agg(to_jsonb(l) - array['created_at','updated_at'] order by l.line_no)
      from public.additional_work_request_lines l where l.request_id = r.id), '[]'::jsonb),
    'fileIds', coalesce((select jsonb_agg(f.id order by f.id) from public.additional_work_request_files f
      where f.request_id = r.id), '[]'::jsonb)
  ) from public.additional_work_requests r where r.id = p_request_id;
$$;

create or replace function public.write_additional_work_audit(
  p_target_type text, p_target_id bigint, p_label text, p_action text,
  p_actor_user_id bigint, p_actor_role text, p_before jsonb, p_after jsonb, p_metadata jsonb
)
returns void language sql security invoker set search_path = '' as $$
  insert into public.audit_logs (
    event_type, actor_user_id, actor_name, actor_email, actor_role, target_type, target_id,
    target_label, action, before_json, after_json, metadata_json, ip_address, user_agent
  ) select 'additional_work', u.id, coalesce(u.name,''), coalesce(u.email,''), p_actor_role,
    p_target_type, p_target_id::text, coalesce(p_label,''), p_action,
    coalesce(p_before,'{}'::jsonb), coalesce(p_after,'{}'::jsonb), coalesce(p_metadata,'{}'::jsonb), '', ''
    from public.users u where u.id = p_actor_user_id;
$$;

create or replace function public.append_additional_work_event(
  p_request_id bigint,
  p_action text,
  p_from_status text,
  p_to_status text,
  p_actor_user_id bigint,
  p_actor_role text,
  p_note text,
  p_worker_request_id text,
  p_metadata jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare before_snapshot jsonb; after_snapshot jsonb; audit_metadata jsonb;
begin
  select metadata->'afterSnapshot' into before_snapshot
    from public.additional_work_request_events where request_id = p_request_id order by id desc limit 1;
  after_snapshot := public.additional_work_revision_snapshot(p_request_id);
  audit_metadata := coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
    'workerRequestId', left(btrim(coalesce(p_worker_request_id,'')),200),
    'beforeSnapshot', coalesce(before_snapshot,'{}'::jsonb), 'afterSnapshot', after_snapshot
  );
  insert into public.additional_work_request_events (
    request_id, action, from_status, to_status, actor_user_id, actor_role, note, worker_request_id, metadata
  ) values (
    p_request_id, p_action, p_from_status, p_to_status, p_actor_user_id, p_actor_role,
    coalesce(p_note, ''), left(btrim(coalesce(p_worker_request_id, '')), 200), audit_metadata
  );
  perform public.write_additional_work_audit('additional_work_request', p_request_id,
    after_snapshot->>'requestNumber', p_action, p_actor_user_id, p_actor_role,
    before_snapshot, after_snapshot, jsonb_build_object('workerRequestId', p_worker_request_id));
end;
$$;

-- ---------------------------------------------------------------------------
-- Submit
-- ---------------------------------------------------------------------------

create or replace function public.submit_additional_work_request(
  p_service_order_id bigint,
  p_lines jsonb,
  p_collected_amount numeric,
  p_technician_note text,
  p_idempotency_key uuid,
  p_fingerprint text,
  p_actor_user_id bigint,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  eligible_order_statuses constant text[] := array['in_transit', 'completed'];
  max_collected constant numeric := 100000000;
  max_subtotal constant numeric := 10000000;
  target_order record;
  existing public.additional_work_requests%rowtype;
  created public.additional_work_requests%rowtype;
  state public.additional_work_catalog_state%rowtype;
  normalized jsonb;
  subtotal numeric(12,2);
  vat_amount numeric(12,2);
  note text;
  previous_line_context text := current_setting('rentit.additional_work_line_request', true);
begin
  if p_idempotency_key is null or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception 'ADDITIONAL_WORK_IDEMPOTENCY_INVALID';
  end if;
  if not public.additional_work_actor_has_role(p_actor_user_id, 'technician') then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  -- The order lock serializes concurrent submissions (including same-key
  -- retries) for the same order.
  select id, technician_id, status into target_order
  from public.service_orders
  where id = p_service_order_id
  for update;
  if not found then
    raise exception 'ADDITIONAL_WORK_ORDER_NOT_FOUND';
  end if;

  select * into existing
  from public.additional_work_requests
  where submitted_by_user_id = p_actor_user_id and idempotency_key = p_idempotency_key;
  if found then
    if existing.command_fingerprint = p_fingerprint then
      return public.additional_work_request_summary(existing) || jsonb_build_object('replayed', true);
    end if;
    raise exception 'ADDITIONAL_WORK_IDEMPOTENCY_KEY_REUSED';
  end if;

  if target_order.technician_id is null
    or target_order.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id))
  then
    raise exception 'ADDITIONAL_WORK_ORDER_NOT_FOUND';
  end if;
  if not (target_order.status = any(eligible_order_statuses)) then
    raise exception 'ADDITIONAL_WORK_ORDER_NOT_ELIGIBLE';
  end if;
  if exists (
    select 1 from public.additional_work_requests
    where service_order_id = target_order.id and status in ('submitted', 'returned_for_correction')
  ) then
    raise exception 'ADDITIONAL_WORK_OPEN_REQUEST_EXISTS';
  end if;

  note := public.additional_work_bounded_text(p_technician_note, 1000);
  if not public.additional_work_valid_amount(p_collected_amount, max_collected) then
    raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
  end if;

  select * into state from public.additional_work_catalog_state where id for share;
  normalized := public.normalize_additional_work_lines(p_lines);
  select coalesce(sum((x->>'line_total')::numeric), 0) into subtotal from jsonb_array_elements(normalized) x;
  if subtotal > max_subtotal then
    raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
  end if;
  vat_amount := round(subtotal * state.vat_rate, 2);

  insert into public.additional_work_requests (
    request_number, service_order_id, technician_id, submitted_by_user_id, last_submitted_by_user_id, catalog_version, vat_rate,
    proposed_subtotal, proposed_vat_amount, proposed_total, collected_amount, technician_note,
    idempotency_key, command_fingerprint
  ) values (
    'AW-' || to_char(now() at time zone 'Asia/Riyadh', 'YYYY') || '-'
      || public.format_additional_work_request_number(nextval('public.additional_work_request_number_seq')),
    target_order.id, target_order.technician_id, p_actor_user_id, p_actor_user_id, state.catalog_version, state.vat_rate,
    subtotal, vat_amount, subtotal + vat_amount, p_collected_amount, note,
    p_idempotency_key, p_fingerprint
  )
  returning * into created;

  perform set_config('rentit.additional_work_line_request', created.id::text, true);
  perform public.insert_additional_work_lines(created.id, normalized);
  perform set_config('rentit.additional_work_line_request', coalesce(previous_line_context,''), true);

  perform public.append_additional_work_event(
    created.id, 'submitted', null, 'submitted', p_actor_user_id, 'technician', note, p_worker_request_id,
    jsonb_build_object(
      'lineCount', jsonb_array_length(normalized),
      'proposedTotal', created.proposed_total,
      'collectedAmount', created.collected_amount
    )
  );

  return public.additional_work_request_summary(created) || jsonb_build_object('replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Resubmit after correction
-- ---------------------------------------------------------------------------

create or replace function public.resubmit_additional_work_request(
  p_request_id bigint,
  p_expected_version integer,
  p_lines jsonb,
  p_collected_amount numeric,
  p_technician_note text,
  p_actor_user_id bigint,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  max_collected constant numeric := 100000000;
  max_subtotal constant numeric := 10000000;
  target public.additional_work_requests%rowtype;
  updated public.additional_work_requests%rowtype;
  state public.additional_work_catalog_state%rowtype;
  normalized jsonb;
  subtotal numeric(12,2);
  vat_amount numeric(12,2);
  note text;
begin
  if not public.additional_work_actor_has_role(p_actor_user_id, 'technician') then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into target from public.additional_work_requests where id = p_request_id for update;
  if not found
    or target.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id))
  then
    raise exception 'ADDITIONAL_WORK_REQUEST_NOT_FOUND';
  end if;
  if target.version <> coalesce(p_expected_version, -1) then
    raise exception 'ADDITIONAL_WORK_VERSION_CONFLICT';
  end if;
  if target.status <> 'returned_for_correction' then
    raise exception 'ADDITIONAL_WORK_INVALID_STATE';
  end if;

  note := public.additional_work_bounded_text(p_technician_note, 1000);
  if not public.additional_work_valid_amount(p_collected_amount, max_collected) then
    raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
  end if;

  -- Corrections are re-priced against the current catalog; the VAT rate stays
  -- the one snapshotted when the request was first submitted.
  select * into state from public.additional_work_catalog_state where id for share;
  normalized := public.normalize_additional_work_lines(p_lines);
  select coalesce(sum((x->>'line_total')::numeric), 0) into subtotal from jsonb_array_elements(normalized) x;
  if subtotal > max_subtotal then
    raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
  end if;
  vat_amount := round(subtotal * target.vat_rate, 2);

  delete from public.additional_work_request_lines where request_id = target.id;
  perform public.insert_additional_work_lines(target.id, normalized);

  update public.additional_work_requests
  set status = 'submitted',
      last_submitted_by_user_id = p_actor_user_id,
      version = target.version + 1,
      catalog_version = state.catalog_version,
      proposed_subtotal = subtotal,
      proposed_vat_amount = vat_amount,
      proposed_total = subtotal + vat_amount,
      collected_amount = p_collected_amount,
      technician_note = note,
      submitted_at = now(),
      decided_at = null,
      decided_by_user_id = null,
      decided_by_role = null,
      decision_note = ''
  where id = target.id
  returning * into updated;

  perform public.append_additional_work_event(
    target.id, 'resubmitted', 'returned_for_correction', 'submitted', p_actor_user_id, 'technician',
    note, p_worker_request_id,
    jsonb_build_object(
      'lineCount', jsonb_array_length(normalized),
      'previousProposedTotal', target.proposed_total,
      'proposedTotal', updated.proposed_total,
      'collectedAmount', updated.collected_amount
    )
  );

  return public.additional_work_request_summary(updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- Accountant decision: approve / reject / return
-- ---------------------------------------------------------------------------

create or replace function public.decide_additional_work_request(
  p_request_id bigint,
  p_expected_version integer,
  p_action text,
  p_note text,
  p_line_prices jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  max_unit_price constant numeric := 1000000;
  target public.additional_work_requests%rowtype;
  updated public.additional_work_requests%rowtype;
  note text;
  element jsonb;
  line_record record;
  seen_lines bigint[] := '{}';
  line_id bigint;
  price numeric;
  reason text;
  adjustments jsonb := '[]'::jsonb;
  v_approved_subtotal numeric(12,2);
  v_approved_vat numeric(12,2);
  next_status text;
  event_action text;
begin
  if p_actor_role not in ('accountant', 'admin')
    or not public.additional_work_actor_has_role(p_actor_user_id, p_actor_role)
  then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;
  if p_action is null or p_action not in ('approve', 'reject', 'return') then
    raise exception 'ADDITIONAL_WORK_ACTION_INVALID';
  end if;

  select * into target from public.additional_work_requests where id = p_request_id for update;
  if not found then
    raise exception 'ADDITIONAL_WORK_REQUEST_NOT_FOUND';
  end if;
  if target.version <> coalesce(p_expected_version, -1) then
    raise exception 'ADDITIONAL_WORK_VERSION_CONFLICT';
  end if;
  if target.status <> 'submitted' then
    raise exception 'ADDITIONAL_WORK_INVALID_STATE';
  end if;
  if target.submitted_by_user_id = p_actor_user_id or target.last_submitted_by_user_id = p_actor_user_id then
    raise exception 'ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN';
  end if;

  note := public.additional_work_bounded_text(p_note, 1000);

  if p_action in ('reject', 'return') then
    if note = '' then
      raise exception 'ADDITIONAL_WORK_REASON_REQUIRED';
    end if;
    if p_line_prices is not null and p_line_prices <> '[]'::jsonb and p_line_prices <> 'null'::jsonb then
      raise exception 'ADDITIONAL_WORK_LINE_PRICES_NOT_ALLOWED';
    end if;
    next_status := case p_action when 'reject' then 'rejected' else 'returned_for_correction' end;
    event_action := case p_action when 'reject' then 'rejected' else 'returned' end;

    update public.additional_work_requests
    set status = next_status,
        version = target.version + 1,
        decided_at = now(),
        decided_by_user_id = p_actor_user_id,
        decided_by_role = p_actor_role,
        decision_note = note
    where id = target.id
    returning * into updated;

    perform public.append_additional_work_event(
      target.id, event_action, 'submitted', next_status, p_actor_user_id, p_actor_role,
      note, p_worker_request_id, '{}'::jsonb
    );
    return public.additional_work_request_summary(updated);
  end if;

  -- Approve.
  if exists (
    select 1
    from public.additional_work_request_lines l
    where l.request_id = target.id and l.requires_photo
  ) and not exists (
    select 1 from public.additional_work_request_files f where f.request_id = target.id
  ) then
    raise exception 'ADDITIONAL_WORK_PHOTO_REQUIRED';
  end if;

  if p_line_prices is not null and p_line_prices <> 'null'::jsonb then
    if jsonb_typeof(p_line_prices) <> 'array' or jsonb_array_length(p_line_prices) > 20 then
      raise exception 'ADDITIONAL_WORK_LINE_INVALID';
    end if;
    for element in select value from jsonb_array_elements(p_line_prices) loop
      if jsonb_typeof(element) <> 'object'
        or exists (
          select 1 from jsonb_object_keys(element) k
          where not (k = any(array['lineId', 'approvedUnitPrice', 'reason']))
        )
        or jsonb_typeof(element->'lineId') is distinct from 'number'
        or (element ? 'reason' and jsonb_typeof(element->'reason') not in ('string', 'null'))
      then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;
      begin
        line_id := (element->>'lineId')::bigint;
      exception when others then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end;
      if line_id is null or line_id <= 0 or (element->>'lineId')::numeric <> line_id
        or line_id = any(seen_lines) or not exists (
        select 1 from public.additional_work_request_lines where id = line_id and request_id = target.id
      ) then
        raise exception 'ADDITIONAL_WORK_LINE_INVALID';
      end if;
      seen_lines := seen_lines || line_id;
      price := public.additional_work_parse_amount(element->'approvedUnitPrice', max_unit_price);
      if price is null then
        raise exception 'ADDITIONAL_WORK_PRICE_INVALID';
      end if;
      reason := btrim(coalesce(element->>'reason', ''));
      if length(reason) > 500 then
        raise exception 'ADDITIONAL_WORK_NOTE_TOO_LONG';
      end if;

      select id, proposed_unit_price into line_record
      from public.additional_work_request_lines where id = line_id;
      if price <> line_record.proposed_unit_price then
        if reason = '' then
          raise exception 'ADDITIONAL_WORK_ADJUSTMENT_REASON_REQUIRED';
        end if;
        update public.additional_work_request_lines
        set approved_unit_price = price, price_adjustment_reason = reason
        where id = line_id;
        adjustments := adjustments || jsonb_build_array(jsonb_build_object(
          'lineId', line_id, 'from', line_record.proposed_unit_price, 'to', price, 'reason', reason
        ));
      end if;
    end loop;
  end if;

  -- Lines without an explicit adjustment are approved at the proposed price.
  update public.additional_work_request_lines
  set approved_unit_price = proposed_unit_price, price_adjustment_reason = ''
  where request_id = target.id and approved_unit_price is null;

  select coalesce(sum(round(quantity * approved_unit_price, 2)), 0) into v_approved_subtotal
  from public.additional_work_request_lines where request_id = target.id;
  v_approved_vat := round(v_approved_subtotal * target.vat_rate, 2);

  update public.additional_work_requests
  set status = 'approved',
      version = target.version + 1,
      decided_at = now(),
      decided_by_user_id = p_actor_user_id,
      decided_by_role = p_actor_role,
      decision_note = note,
      approved_subtotal = v_approved_subtotal,
      approved_vat_amount = v_approved_vat,
      approved_total = v_approved_subtotal + v_approved_vat
  where id = target.id
  returning * into updated;

  perform public.append_additional_work_event(
    target.id, 'approved', 'submitted', 'approved', p_actor_user_id, p_actor_role, note, p_worker_request_id,
    jsonb_build_object(
      'adjustedLines', adjustments,
      'proposedTotal', updated.proposed_total,
      'approvedTotal', updated.approved_total,
      'collectedAmount', updated.collected_amount,
      'collectedDifference', updated.collected_amount - updated.approved_total
    )
  );

  return public.additional_work_request_summary(updated);
exception when numeric_value_out_of_range then
  raise exception 'ADDITIONAL_WORK_AMOUNT_INVALID';
end;
$$;

-- ---------------------------------------------------------------------------
-- Void (admin only)
-- ---------------------------------------------------------------------------

create or replace function public.void_additional_work_request(
  p_request_id bigint,
  p_expected_version integer,
  p_reason text,
  p_actor_user_id bigint,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.additional_work_requests%rowtype;
  updated public.additional_work_requests%rowtype;
  reason text;
begin
  if not public.additional_work_actor_has_role(p_actor_user_id, 'admin') then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into target from public.additional_work_requests where id = p_request_id for update;
  if not found then
    raise exception 'ADDITIONAL_WORK_REQUEST_NOT_FOUND';
  end if;
  if target.version <> coalesce(p_expected_version, -1) then
    raise exception 'ADDITIONAL_WORK_VERSION_CONFLICT';
  end if;
  if target.status <> 'approved' then
    raise exception 'ADDITIONAL_WORK_INVALID_STATE';
  end if;
  if target.submitted_by_user_id = p_actor_user_id or target.last_submitted_by_user_id = p_actor_user_id then
    raise exception 'ADDITIONAL_WORK_SELF_DECISION_FORBIDDEN';
  end if;

  reason := public.additional_work_bounded_text(p_reason, 1000);
  if reason = '' then
    raise exception 'ADDITIONAL_WORK_REASON_REQUIRED';
  end if;

  update public.additional_work_requests
  set status = 'voided',
      version = target.version + 1,
      voided_at = now(),
      voided_by_user_id = p_actor_user_id,
      void_reason = reason
  where id = target.id
  returning * into updated;

  perform public.append_additional_work_event(
    target.id, 'voided', 'approved', 'voided', p_actor_user_id, 'admin', reason, p_worker_request_id,
    jsonb_build_object('approvedTotal', target.approved_total)
  );

  return public.additional_work_request_summary(updated);
end;
$$;

-- ---------------------------------------------------------------------------
-- Attach file metadata (object already stored in private R2 by the Worker)
-- ---------------------------------------------------------------------------

create or replace function public.attach_additional_work_request_file(
  p_request_id bigint,
  p_object_key text,
  p_file_name text,
  p_content_type text,
  p_size_bytes integer,
  p_sha256 text,
  p_kind text,
  p_actor_user_id bigint,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  target public.additional_work_requests%rowtype;
  existing public.additional_work_request_files%rowtype;
  created public.additional_work_request_files%rowtype;
  v_file_name text := btrim(coalesce(p_file_name, ''));
  previous_file_context text := current_setting('rentit.additional_work_file_request', true);
begin
  if not public.additional_work_actor_has_role(p_actor_user_id, 'technician') then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into target from public.additional_work_requests where id = p_request_id for update;
  if not found
    or target.technician_id not in (select public.additional_work_actor_technician_ids(p_actor_user_id))
  then
    raise exception 'ADDITIONAL_WORK_REQUEST_NOT_FOUND';
  end if;

  if p_object_key is null or length(p_object_key) not between 1 and 512
    or length(v_file_name) not between 1 and 255
    or p_content_type is null or p_content_type not in ('image/jpeg', 'image/png', 'image/webp')
    or p_size_bytes is null or p_size_bytes not between 1 and 5242880
    or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
    or p_kind is null or p_kind not in ('before', 'after', 'other')
  then
    raise exception 'ADDITIONAL_WORK_FILE_INVALID';
  end if;

  select * into existing from public.additional_work_request_files where object_key = p_object_key;
  if found then
    if existing.request_id = target.id and existing.sha256 = p_sha256 then
      return jsonb_build_object('id', existing.id, 'requestId', existing.request_id, 'version', target.version, 'replayed', true);
    end if;
    raise exception 'ADDITIONAL_WORK_FILE_EXISTS';
  end if;

  if target.status not in ('submitted', 'returned_for_correction') then
    raise exception 'ADDITIONAL_WORK_INVALID_STATE';
  end if;
  if (select count(*) from public.additional_work_request_files where request_id = target.id) >= 20 then
    raise exception 'ADDITIONAL_WORK_FILE_LIMIT';
  end if;

  insert into public.additional_work_request_files (
    request_id, object_key, file_name, content_type, size_bytes, sha256, kind, uploaded_by_user_id
  ) values (
    target.id, p_object_key, v_file_name, p_content_type, p_size_bytes, p_sha256, p_kind, p_actor_user_id
  )
  returning * into created;

  perform set_config('rentit.additional_work_file_request', target.id::text, true);
  update public.additional_work_requests set version = target.version + 1 where id = target.id returning * into target;
  perform set_config('rentit.additional_work_file_request', coalesce(previous_file_context,''), true);

  perform public.append_additional_work_event(
    target.id, 'file_added', target.status, target.status, p_actor_user_id, 'technician', '', p_worker_request_id,
    jsonb_build_object('fileId', created.id, 'kind', created.kind)
  );

  return jsonb_build_object('id', created.id, 'requestId', created.request_id, 'version', target.version, 'replayed', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------

create or replace function public.read_additional_work_catalog(p_include_inactive boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'catalogVersion', s.catalog_version,
    'vatRate', s.vat_rate,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'code', c.code,
        'labelAr', c.label_ar,
        'labelEn', c.label_en,
        'unitAr', c.unit_ar,
        'unitEn', c.unit_en,
        'referenceUnitPrice', c.reference_unit_price,
        'quantityKind', c.quantity_kind,
        'maxQuantity', c.max_quantity,
        'requiresPhoto', c.requires_photo,
        'status', c.status,
        'sortOrder', c.sort_order,
        'updatedAt', c.updated_at
      ) order by c.sort_order, c.id)
      from public.additional_work_catalog_items c
      where coalesce(p_include_inactive, false) or c.status = 'active'
    ), '[]'::jsonb)
  )
  from public.additional_work_catalog_state s
  where s.id;
$$;

-- Upserts the given items (others are untouched; nothing is ever deleted).
-- Each item: { id?, code, labelAr, labelEn, unitAr, unitEn, referenceUnitPrice,
--              quantityKind, maxQuantity, requiresPhoto, status, sortOrder, reason? }
create or replace function public.save_additional_work_catalog(
  p_expected_catalog_version integer,
  p_items jsonb,
  p_actor_user_id bigint,
  p_actor_role text,
  p_worker_request_id text default ''
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  allowed_keys constant text[] := array[
    'id', 'code', 'labelAr', 'labelEn', 'unitAr', 'unitEn', 'referenceUnitPrice',
    'quantityKind', 'maxQuantity', 'requiresPhoto', 'status', 'sortOrder', 'reason'
  ];
  state public.additional_work_catalog_state%rowtype;
  next_version integer;
  element jsonb;
  item_id bigint;
  current_item public.additional_work_catalog_items%rowtype;
  saved_item public.additional_work_catalog_items%rowtype;
  seen_ids bigint[] := '{}';
  seen_codes text[] := '{}';
  v_code text;
  v_label_ar text;
  v_label_en text;
  v_unit_ar text;
  v_unit_en text;
  reference_price numeric;
  v_quantity_kind text;
  v_max_quantity numeric;
  v_requires_photo boolean;
  item_status text;
  v_sort_order integer;
  reason text;
  action text;
  changed integer := 0;
begin
  if p_actor_role not in ('accountant', 'admin')
    or not public.additional_work_actor_has_role(p_actor_user_id, p_actor_role)
  then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into state from public.additional_work_catalog_state where id for update;
  if state.catalog_version <> coalesce(p_expected_catalog_version, -1) then
    raise exception 'ADDITIONAL_WORK_CATALOG_VERSION_CONFLICT';
  end if;
  next_version := state.catalog_version + 1;

  if p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100
  then
    raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
  end if;

  for element in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(element) <> 'object'
      or exists (select 1 from jsonb_object_keys(element) k where not (k = any(allowed_keys)))
      or jsonb_typeof(element->'code') is distinct from 'string'
      or jsonb_typeof(element->'labelAr') is distinct from 'string'
      or jsonb_typeof(element->'labelEn') is distinct from 'string'
      or jsonb_typeof(element->'unitAr') is distinct from 'string'
      or jsonb_typeof(element->'unitEn') is distinct from 'string'
      or jsonb_typeof(element->'quantityKind') is distinct from 'string'
      or jsonb_typeof(element->'requiresPhoto') is distinct from 'boolean'
      or jsonb_typeof(element->'status') is distinct from 'string'
      or jsonb_typeof(element->'sortOrder') is distinct from 'number'
      or (element ? 'id' and jsonb_typeof(element->'id') not in ('number', 'null'))
      or (element ? 'reason' and jsonb_typeof(element->'reason') not in ('string', 'null'))
    then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;

    v_code := btrim(element->>'code');
    v_label_ar := btrim(element->>'labelAr');
    v_label_en := btrim(element->>'labelEn');
    v_unit_ar := btrim(element->>'unitAr');
    v_unit_en := btrim(element->>'unitEn');
    v_quantity_kind := element->>'quantityKind';
    v_requires_photo := (element->>'requiresPhoto')::boolean;
    item_status := element->>'status';
    reason := btrim(coalesce(element->>'reason', ''));
    reference_price := public.additional_work_parse_amount(element->'referenceUnitPrice', 1000000);
    v_max_quantity := public.additional_work_parse_amount(element->'maxQuantity', 99999999.99);
    begin
      v_sort_order := (element->>'sortOrder')::integer;
    exception when others then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end;

    if v_code !~ '^[a-z][a-z0-9_]{1,63}$'
      or v_code = any(seen_codes)
      or length(v_label_ar) not between 1 and 300 or length(v_label_en) not between 1 and 300
      or length(v_unit_ar) not between 1 and 60 or length(v_unit_en) not between 1 and 60
      or v_quantity_kind not in ('integer', 'decimal')
      or item_status not in ('active', 'inactive')
      or reference_price is null
      or v_max_quantity is null or v_max_quantity <= 0
      or (v_quantity_kind = 'integer' and v_max_quantity <> trunc(v_max_quantity))
      or v_sort_order not between -100000 and 100000
      or (element->>'sortOrder')::numeric <> v_sort_order
      or length(reason) > 1000
    then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;
    seen_codes := seen_codes || v_code;

    item_id := null;
    if element ? 'id' and jsonb_typeof(element->'id') = 'number' then
      begin
        item_id := (element->>'id')::bigint;
      exception when others then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end;
    end if;

    if item_id is not null and (item_id <= 0 or (element->>'id')::numeric <> item_id) then
      raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
    end if;
    if item_id is null then
      if exists (select 1 from public.additional_work_catalog_items where additional_work_catalog_items.code = v_code) then
        raise exception 'ADDITIONAL_WORK_CATALOG_CODE_EXISTS';
      end if;
      insert into public.additional_work_catalog_items (
        code, label_ar, label_en, unit_ar, unit_en, reference_unit_price, quantity_kind, max_quantity,
        requires_photo, status, sort_order, created_by_user_id, updated_by_user_id
      ) values (
        v_code, v_label_ar, v_label_en, v_unit_ar, v_unit_en, reference_price, v_quantity_kind, v_max_quantity,
        v_requires_photo, item_status, v_sort_order, p_actor_user_id, p_actor_user_id
      )
      returning * into saved_item;

      insert into public.additional_work_catalog_events (
        catalog_item_id, action, catalog_version, before_state, after_state, reason,
        actor_user_id, actor_role, worker_request_id
      ) values (
        saved_item.id, 'created', next_version, null,
        to_jsonb(saved_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
        reason, p_actor_user_id, p_actor_role, left(btrim(coalesce(p_worker_request_id, '')), 200)
      );
      perform public.write_additional_work_audit('additional_work_catalog_item', saved_item.id, saved_item.code, 'created',
        p_actor_user_id, p_actor_role, null, to_jsonb(saved_item), jsonb_build_object('workerRequestId',p_worker_request_id,'catalogVersion',next_version));
      changed := changed + 1;
    else
      if item_id = any(seen_ids) then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end if;
      seen_ids := seen_ids || item_id;

      select * into current_item from public.additional_work_catalog_items where id = item_id for update;
      if not found or current_item.code <> v_code then
        raise exception 'ADDITIONAL_WORK_CATALOG_ITEM_INVALID';
      end if;

      if (current_item.label_ar, current_item.label_en, current_item.unit_ar, current_item.unit_en,
          current_item.reference_unit_price, current_item.quantity_kind, current_item.max_quantity,
          current_item.requires_photo, current_item.status, current_item.sort_order)
        is distinct from
         (v_label_ar, v_label_en, v_unit_ar, v_unit_en, reference_price, v_quantity_kind, v_max_quantity,
          v_requires_photo, item_status, v_sort_order)
      then
        update public.additional_work_catalog_items
        set label_ar = v_label_ar,
            label_en = v_label_en,
            unit_ar = v_unit_ar,
            unit_en = v_unit_en,
            reference_unit_price = reference_price,
            quantity_kind = v_quantity_kind,
            max_quantity = v_max_quantity,
            requires_photo = v_requires_photo,
            status = item_status,
            sort_order = v_sort_order,
            updated_by_user_id = p_actor_user_id
        where id = item_id
        returning * into saved_item;

        action := case
          when current_item.status = 'inactive' and item_status = 'active' then 'activated'
          when current_item.status = 'active' and item_status = 'inactive' then 'deactivated'
          else 'updated'
        end;

        insert into public.additional_work_catalog_events (
          catalog_item_id, action, catalog_version, before_state, after_state, reason,
          actor_user_id, actor_role, worker_request_id
        ) values (
          item_id, action, next_version,
          to_jsonb(current_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
          to_jsonb(saved_item) - array['created_at', 'updated_at', 'created_by_user_id', 'updated_by_user_id'],
          reason, p_actor_user_id, p_actor_role, left(btrim(coalesce(p_worker_request_id, '')), 200)
        );
        perform public.write_additional_work_audit('additional_work_catalog_item', saved_item.id, saved_item.code, action,
          p_actor_user_id, p_actor_role, to_jsonb(current_item), to_jsonb(saved_item), jsonb_build_object('workerRequestId',p_worker_request_id,'catalogVersion',next_version));
        changed := changed + 1;
      end if;
    end if;
  end loop;

  if changed > 0 then
    update public.additional_work_catalog_state
    set catalog_version = next_version, updated_by_user_id = p_actor_user_id, updated_at = now()
    where id;
  end if;

  return public.read_additional_work_catalog(true) || jsonb_build_object('changedItems', changed);
end;
$$;

-- ---------------------------------------------------------------------------
-- Scoped reads
-- ---------------------------------------------------------------------------

-- Technicians see their own (and, for top-level managers, their team's)
-- requests; accountant, admin, and operations_manager see all.
create or replace function public.additional_work_actor_can_read_all(p_user_id bigint, p_role text)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select p_role in ('accountant', 'admin', 'operations_manager')
    and public.additional_work_actor_has_role(p_user_id, p_role);
$$;

create or replace function public.read_additional_work_requests(
  p_actor_user_id bigint,
  p_actor_role text,
  p_status text default null,
  p_technician_id bigint default null,
  p_submitted_from date default null,
  p_submitted_to date default null,
  p_cursor_submitted_at timestamptz default null,
  p_cursor_id bigint default null,
  p_limit integer default 50,
  p_city text default null
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  read_all boolean;
  page_size integer := coalesce(p_limit, 50);
  page_rows jsonb;
  has_more boolean;
  last_row jsonb;
begin
  read_all := public.additional_work_actor_can_read_all(p_actor_user_id, p_actor_role);
  if read_all is not true and (
    p_actor_role = 'technician' and public.additional_work_actor_has_role(p_actor_user_id, 'technician')
  ) is not true then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;
  if page_size not between 1 and 100
    or (p_status is not null and p_status not in ('submitted', 'returned_for_correction', 'approved', 'rejected', 'voided'))
    or ((p_cursor_submitted_at is null) <> (p_cursor_id is null))
    or length(coalesce(p_city,'')) > 160
    or (p_submitted_from is not null and p_submitted_to is not null and p_submitted_to < p_submitted_from)
  then
    raise exception 'ADDITIONAL_WORK_QUERY_INVALID';
  end if;

  with page as (
    select r.*, o.customer_name, o.request_number as order_reference, o.city, t.name as technician_name,
      (select count(*) from public.additional_work_request_lines l where l.request_id = r.id) as line_count,
      exists (select 1 from public.additional_work_request_lines l where l.request_id = r.id and l.price_source = 'override') as has_override,
      exists (select 1 from public.additional_work_request_lines l where l.request_id = r.id and l.price_source = 'custom') as has_custom
    from public.additional_work_requests r
    join public.service_orders o on o.id = r.service_order_id
    join public.technicians t on t.id = r.technician_id
    where (read_all or r.technician_id in (select public.additional_work_actor_technician_ids(p_actor_user_id)))
      and (p_status is null or r.status = p_status)
      and (p_technician_id is null or r.technician_id = p_technician_id)
      and (nullif(btrim(p_city),'') is null or lower(btrim(o.city)) = lower(btrim(p_city)))
      and (p_submitted_from is null or r.submitted_at >= (p_submitted_from::timestamp at time zone 'Asia/Riyadh'))
      and (p_submitted_to is null or r.submitted_at < ((p_submitted_to + 1)::timestamp at time zone 'Asia/Riyadh'))
      and (p_cursor_id is null or (r.submitted_at, r.id) < (p_cursor_submitted_at, p_cursor_id))
    order by r.submitted_at desc, r.id desc
    limit page_size + 1
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', p.id,
      'requestNumber', p.request_number,
      'serviceOrderId', p.service_order_id,
      'orderReference', p.order_reference,
      'customerName', p.customer_name,
      'city', p.city,
      'technicianId', p.technician_id,
      'technicianName', p.technician_name,
      'status', p.status,
      'version', p.version,
      'proposedTotal', p.proposed_total,
      'approvedTotal', p.approved_total,
      'collectedAmount', p.collected_amount,
      'lineCount', p.line_count,
      'hasOverride', p.has_override,
      'hasCustom', p.has_custom,
      'submittedAt', p.submitted_at,
      'decidedAt', p.decided_at
    ) order by p.submitted_at desc, p.id desc
  ), '[]'::jsonb)
  into page_rows
  from page p;

  has_more := jsonb_array_length(page_rows) > page_size;
  if has_more then
    page_rows := page_rows - page_size;
  end if;
  last_row := page_rows -> (jsonb_array_length(page_rows) - 1);

  return jsonb_build_object(
    'items', page_rows,
    'nextCursor', case when has_more then jsonb_build_object(
      'submittedAt', last_row->'submittedAt', 'id', last_row->'id'
    ) else null end
  );
end;
$$;

create or replace function public.read_additional_work_request(
  p_request_id bigint,
  p_actor_user_id bigint,
  p_actor_role text
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  read_all boolean;
  target public.additional_work_requests%rowtype;
begin
  read_all := public.additional_work_actor_can_read_all(p_actor_user_id, p_actor_role);
  if read_all is not true and (
    p_actor_role = 'technician' and public.additional_work_actor_has_role(p_actor_user_id, 'technician')
  ) is not true then
    raise exception 'ADDITIONAL_WORK_ACTOR_INVALID';
  end if;

  select * into target from public.additional_work_requests where id = p_request_id;
  if not found or not (
    read_all or target.technician_id in (select public.additional_work_actor_technician_ids(p_actor_user_id))
  ) then
    raise exception 'ADDITIONAL_WORK_REQUEST_NOT_FOUND';
  end if;

  return public.additional_work_request_summary(target) || jsonb_build_object(
    'technicianNote', target.technician_note,
    'decisionNote', target.decision_note,
    'voidReason', target.void_reason,
    'catalogVersion', target.catalog_version,
    'canDecide', target.status = 'submitted'
      and p_actor_role in ('accountant', 'admin')
      and target.submitted_by_user_id <> p_actor_user_id
      and target.last_submitted_by_user_id <> p_actor_user_id,
    'order', (
      select jsonb_build_object(
        'id', o.id, 'reference', o.request_number, 'customerName', o.customer_name,
        'city', o.city, 'status', o.status
      )
      from public.service_orders o where o.id = target.service_order_id
    ),
    'technician', (
      select jsonb_build_object('id', t.id, 'name', t.name)
      from public.technicians t where t.id = target.technician_id
    ),
    'currentRevisionSubmittedBy', (select jsonb_build_object('id', u.id, 'name', u.name) from public.users u where u.id = target.last_submitted_by_user_id),
    'submittedBy', (select jsonb_build_object('id', u.id, 'name', u.name) from public.users u where u.id = target.submitted_by_user_id),
    'decidedBy', (select jsonb_build_object('id', u.id, 'name', u.name) from public.users u where u.id = target.decided_by_user_id),
    'voidedBy', (select jsonb_build_object('id', u.id, 'name', u.name) from public.users u where u.id = target.voided_by_user_id),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id,
        'lineNo', l.line_no,
        'catalogItemId', l.catalog_item_id,
        'priceSource', l.price_source,
        'labelAr', l.label_ar,
        'labelEn', l.label_en,
        'unitAr', l.unit_ar,
        'unitEn', l.unit_en,
        'quantity', l.quantity,
        'referenceUnitPrice', l.reference_unit_price,
        'proposedUnitPrice', l.proposed_unit_price,
        'overrideReason', l.override_reason,
        'approvedUnitPrice', l.approved_unit_price,
        'priceAdjustmentReason', l.price_adjustment_reason,
        'proposedLineTotal', l.proposed_line_total,
        'approvedLineTotal', l.approved_line_total,
        'requiresPhoto', l.requires_photo,
        'belowReference', l.reference_unit_price is not null and l.proposed_unit_price < l.reference_unit_price
      ) order by l.line_no)
      from public.additional_work_request_lines l
      where l.request_id = target.id
    ), '[]'::jsonb),
    -- objectKey is for the Worker to sign a short-lived URL; never forward it.
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'fileName', f.file_name, 'contentType', f.content_type, 'sizeBytes', f.size_bytes,
        'kind', f.kind, 'objectKey', f.object_key, 'createdAt', f.created_at
      ) order by f.created_at, f.id)
      from public.additional_work_request_files f
      where f.request_id = target.id
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', e.id, 'action', e.action, 'fromStatus', e.from_status, 'toStatus', e.to_status,
        'actorUserId', e.actor_user_id, 'actorName', u.name, 'actorRole', e.actor_role,
        'note', e.note, 'metadata', e.metadata, 'createdAt', e.created_at
      ) order by e.created_at, e.id)
      from public.additional_work_request_events e
      left join public.users u on u.id = e.actor_user_id
      where e.request_id = target.id
    ), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Execution privileges: service_role only.
-- ---------------------------------------------------------------------------

do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'additional_work_actor_has_role',
        'additional_work_actor_technician_ids',
        'additional_work_parse_amount',
        'additional_work_valid_amount',
        'additional_work_bounded_text',
        'normalize_additional_work_lines',
        'insert_additional_work_lines',
        'additional_work_request_summary',
        'append_additional_work_event',
        'format_additional_work_request_number',
        'additional_work_revision_snapshot',
        'write_additional_work_audit',
        'submit_additional_work_request',
        'resubmit_additional_work_request',
        'decide_additional_work_request',
        'void_additional_work_request',
        'attach_additional_work_request_file',
        'read_additional_work_catalog',
        'save_additional_work_catalog',
        'additional_work_actor_can_read_all',
        'read_additional_work_requests',
        'read_additional_work_request'
      )
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;
