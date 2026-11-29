import { mergeZamilHistory } from "../edge-api/src/sync/sources/zamil/zamilHistory.js";
import { sourceOrderChanged,reconcileZamilOperationalFields,zamilHistorySnapshotChanged,zamilOrderInActiveWindow,zamilOldHistoryBackfillDue } from "./zamil-sync-policy.mjs";

export function createZamilOrderWriter(sql, { now: clock = Date.now } = {}) {
function nextAudit(existing = [], order, action) {
  const rows = Array.isArray(existing) ? existing : [];
  return [
    ...rows,
    {
      type: "sync",
      actor: "zamil_import_runner",
      source: "zamil",
      action,
      siteStatus: order.status,
      zamilStatus: order.zamilStatus,
      externalOrderId: order.externalOrderId,
      externalWorkOrderId: order.externalWorkOrderId,
      createdAt: new Date().toISOString(),
    },
  ];
}

function returnFields(order) {
  if (order.status !== "return_request") {
    return {
      returnPhase: "none",
      returnStartedAt: "",
      returnDeadline: "",
      returnSource: "",
    };
  }
  const startedAt = order.scheduledDate || new Date().toISOString().slice(0, 10);
  const deadline = new Date(`${startedAt}T00:00:00Z`);
  deadline.setUTCDate(deadline.getUTCDate() + 2);
  return {
    returnPhase: "open",
    returnStartedAt: startedAt,
    returnDeadline: deadline.toISOString().slice(0, 10),
    returnSource: "zamil",
  };
}

async function findExistingOrder(tx, order) {
  // xmin changes on every row update: the unchanged fast path proves the row it read is
  // still current once its claim has serialized the identity's captured writers.
  const rows = await tx`
    select *, xmin::text as zamil_fast_row_version
    from service_orders
    where (lower(trim(coalesce(provider_id,'')))='zamil' or lower(trim(coalesce(source,'')))='zamil' or lower(trim(coalesce(import_source,'')))='zamil'
      or (coalesce(trim(provider_id),'')='' and coalesce(trim(source),'')='' and coalesce(trim(import_source),'')='')) and ((
      ${order.externalWorkOrderId} <> ''
      and upper(trim(external_work_order_id)) = upper(trim(${order.externalWorkOrderId}))
    )
    or (
      ${order.externalOrderId} <> '' and (${order.externalWorkOrderId} = '' or coalesce(trim(external_work_order_id),'') = '')
      and (
        external_order_id = ${order.externalOrderId}
        or request_number = ${order.externalOrderId}
      )
    )
    or (
      ${order.requestNumber} <> '' and (${order.externalWorkOrderId} = '' or coalesce(trim(external_work_order_id),'') = '')
      and request_number = ${order.requestNumber}
    )
    ) order by
      case
        when ${order.externalWorkOrderId} <> '' and upper(trim(external_work_order_id)) = upper(trim(${order.externalWorkOrderId})) then 1
        when ${order.externalOrderId} <> '' and external_order_id = ${order.externalOrderId} then 2
        when ${order.requestNumber} <> '' and request_number = ${order.requestNumber} then 3
        else 9
      end,
      id desc
    limit 2
  `;
  if(rows.length>1) {
    const exact=rows.filter(row=>order.externalWorkOrderId&&String(row.external_work_order_id||'').trim().toUpperCase()===String(order.externalWorkOrderId).trim().toUpperCase());
    if(exact.length===1)return exact[0];
    throw Object.assign(new Error('ZAMIL_CAPTURE_AMBIGUOUS_IDENTITY'),{code:'PT409'});
  }
  return rows[0] || null;
}

function prepareIncoming(existing, incoming) {
  const next = existing ? reconcileZamilOperationalFields(existing, incoming) : {...incoming};
  next.zamilHistory = mergeZamilHistory(existing?.zamil_history_json || {}, next.zamilHistory,{ordered:Boolean(incoming.sourceCaptureId)});
  if (next.sourceReview) next.zamilHistory = {...next.zamilHistory,review:next.sourceReview};
  return next;
}

function longClosedStatusChanged(existing, next) {
  return String(existing.zamil_status ?? "").trim() !== String(next.zamilStatus ?? "").trim();
}

function writeNeeded(existing, next) {
  if (!zamilOrderInActiveWindow(existing, clock())) {
    if (longClosedStatusChanged(existing, next)) return true;
    return next.zamilHistory?.version === 1 && zamilOldHistoryBackfillDue(existing, clock());
  }
  if (sourceOrderChanged(existing, next)) return true;
  return next.zamilHistory?.version === 1
    && zamilHistorySnapshotChanged(existing.zamil_history_json || {}, next.zamilHistory);
}

async function upsertOrder(tx, order, dry = false) {
  if (!order.externalOrderId && !order.externalWorkOrderId) {
    return { action: "skipped", reason: "missing_external_reference" };
  }
  let existing = await findExistingOrder(tx, order);
  let next = prepareIncoming(existing, order);
  if(dry && order.sourceCaptureId) {
    const [observation]=await tx`select i.payload,w.capture_id as previous_id from public.zamil_capture_items i
      join public.zamil_capture_cycles c on c.id=i.capture_id and c.state='sealed'
      left join public.zamil_source_watermarks w on w.identity_key=i.identity_key
      where i.capture_id=${order.sourceCaptureId} and i.identity_key=public.zamil_capture_identity(${sql.json(order)})
      and i.payload=(${sql.json(order)}::jsonb-'sourceCaptureId')`;
    if(!observation)throw Object.assign(new Error('ZAMIL_CAPTURE_PAYLOAD_MISMATCH'),{code:'PT409'});
    if(observation.previous_id && BigInt(observation.previous_id)>BigInt(order.sourceCaptureId))return {action:'skipped',reason:'stale_capture',id:existing?.id||null};
    if(String(observation.previous_id)===String(order.sourceCaptureId))return {action:'unchanged',id:existing?.id||null};
  }
  if (!dry) {
    if (!order.sourceCaptureId && existing && !writeNeeded(existing, next)) return { action: "unchanged", id: existing.id };
    // Serialize the read/modify/write snapshot with manual assignment and all guarded writers,
    // then decide again: the unlocked read above may already be out of date.
    await tx.unsafe('lock table public.service_orders in share row exclusive mode nowait');
    if (order.sourceCaptureId) {
      const [claim] = await tx`select public.claim_zamil_capture_item(${order.sourceCaptureId},${sql.json(order)}) as decision`;
      if (claim.decision === 'stale') return {action:'skipped',reason:'stale_capture',id:existing?.id || null};
      if (claim.decision === 'replay') return {action:'unchanged',id:existing?.id || null};
    }
    existing = await findExistingOrder(tx, order);
    next = prepareIncoming(existing, order);
    if (existing && !writeNeeded(existing, next)) return { action: "unchanged", id: existing.id };
  }
  order = next;
  if (dry) {
    return {
      action: existing
        ? sourceOrderChanged(existing, order) ? "would_update" : "unchanged"
        : "would_insert",
    };
  }

  const now = new Date().toISOString();
  const completedAt = order.status === "completed" ? now : null;
  const canceledAt = order.status === "canceled" ? now : null;
  const returns = existing && existing.return_phase && existing.return_phase !== 'none'
    ? {returnPhase:existing.return_phase,returnStartedAt:existing.return_started_at || '',returnDeadline:existing.return_deadline || '',returnSource:existing.return_source || ''}
    : returnFields(order);

  if (existing) {
    // A long-closed order gets history only: source field noise must not rewrite it.
    const historyOnly = !zamilOrderInActiveWindow(existing, clock()) && !longClosedStatusChanged(existing, order);
    if (historyOnly || !sourceOrderChanged(existing, order)) {
      if (order.zamilHistory?.version === 1) await tx`update service_orders set zamil_history_json=${sql.json(order.zamilHistory)} where id=${existing.id}`;
      return { action: "unchanged", id: existing.id };
    }
    await tx`
      update service_orders
      set customer_name = ${order.customerName},
          phone = ${order.phone},
          secondary_phone = ${order.secondaryPhone},
          whatsapp_phone = ${order.whatsappPhone},
          district = ${order.district},
          city = ${order.city},
          address = ${order.address},
          address_text = ${order.addressText},
          landmark = ${order.landmark},
          map_link = ${order.mapLink},
          ac_type = ${order.acType},
          work_type = ${order.workType},
          ac_count = ${order.acCount},
          status = ${order.status},
          priority = ${order.priority},
          delivery_type = ${order.deliveryType},
          preferred_date = ${order.preferredDate || null},
          preferred_time = ${order.preferredTime},
          scheduled_date = ${order.scheduledDate || null},
          scheduled_time = ${order.scheduledTime},
          source = ${order.source},
          notes = ${order.notes},
          completed_at = case when ${order.status} = 'completed' then coalesce(completed_at, ${completedAt}) else null end,
          canceled_at = case when ${order.status} = 'canceled' then coalesce(canceled_at, ${canceledAt}) else null end,
          service_items_json = ${sql.json(order.serviceItems)},
          audit_log_json = ${sql.json(nextAudit(existing.audit_log_json, order, "updated"))},
          provider_id = ${order.providerId},
          import_source = ${order.importSource},
          external_order_id = ${order.externalOrderId},
          external_work_order_id = ${order.externalWorkOrderId},
          zamil_status = ${order.zamilStatus},
          zamil_history_json = ${sql.json(order.zamilHistory)},
          return_phase = ${returns.returnPhase},
          return_started_at = ${returns.returnStartedAt},
          return_deadline = ${returns.returnDeadline},
          return_source = ${returns.returnSource},
          updated_at = now()
      where id = ${existing.id}
    `;
    return { action: "updated", id: existing.id };
  }

  const inserted = await tx`
    insert into service_orders (
      customer_name, request_number, phone, secondary_phone, whatsapp_phone, district, city, address, address_text,
      landmark, map_link, ac_type, service_category, standard_duration_minutes, work_type, ac_count, status, priority,
      delivery_type, preferred_date, preferred_time, scheduled_date, scheduled_time, coordination_note, source, notes,
      customer_action, reschedule_reason, cancellation_reason, canceled_at, completed_at, technician_id, copper_meters,
      base_included, extras_total, service_items_json, audit_log_json, provider_id, import_source, external_order_id,
      external_work_order_id, zamil_status, return_phase, return_started_at, return_deadline, return_source,
      zamil_history_json, created_by_user_id, updated_at
    ) values (
      ${order.customerName}, ${order.requestNumber}, ${order.phone}, ${order.secondaryPhone}, ${order.whatsappPhone}, ${order.district}, ${order.city}, ${order.address}, ${order.addressText},
      ${order.landmark}, ${order.mapLink}, ${order.acType}, 'split_installation', 120, ${order.workType}, ${order.acCount}, ${order.status}, ${order.priority},
      ${order.deliveryType}, ${order.preferredDate || null}, ${order.preferredTime}, ${order.scheduledDate || null}, ${order.scheduledTime}, '', ${order.source}, ${order.notes},
      'none', '', '', ${canceledAt}, ${completedAt}, null, 0,
      false, 0, ${sql.json(order.serviceItems)}, ${sql.json(nextAudit([], order, "created"))}, ${order.providerId}, ${order.importSource}, ${order.externalOrderId},
      ${order.externalWorkOrderId}, ${order.zamilStatus}, ${returns.returnPhase}, ${returns.returnStartedAt}, ${returns.returnDeadline}, ${returns.returnSource},
      ${sql.json(order.zamilHistory)}, null, now()
    )
    returning id
  `;
  return { action: "inserted", id: inserted[0]?.id || null };
}


// One unlocked read: lets the batch group rows that need no write into a single transaction.
upsertOrder.isNoOp = async (tx, order) => {
  // An unchanged *newer* observation must commit its watermark. The ordinary
  // no-op fast path would leave a gap for an older different snapshot.
  if (order.sourceCaptureId) return false;
  if (!order.externalOrderId && !order.externalWorkOrderId) return false;
  const existing = await findExistingOrder(tx, order);
  return Boolean(existing) && !writeNeeded(existing, prepareIncoming(existing, order));
};

// Captured unchanged fast path, step 1 (unlocked read). Returns the row identity and
// version when this captured observation needs no service_orders write, else null.
upsertOrder.findUnchangedCaptured = async (tx, order) => {
  if (!order.sourceCaptureId) return null;
  if (!order.externalOrderId && !order.externalWorkOrderId) return null;
  const existing = await findExistingOrder(tx, order);
  if (!existing || writeNeeded(existing, prepareIncoming(existing, order))) return null;
  return { id: existing.id, rowVersion: existing.zamil_fast_row_version };
};

// Step 2: claim the capture item (advancing the watermark) only if the row is still the
// version step 1 read. 'changed' means the claim was undone; use the locked write path.
upsertOrder.claimUnchangedCaptured = async (tx, order, candidate) => {
  const [row] = await tx`select public.claim_zamil_capture_if_unchanged(${order.sourceCaptureId},${sql.json(order)},${candidate.id},${candidate.rowVersion}) as decision`;
  return row.decision;
};

return upsertOrder;
}
