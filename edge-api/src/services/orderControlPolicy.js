export const ORDER_CONTROL_ACTIONS = Object.freeze([
  "order.edit_core",
  "order.assign",
  "order.change_status",
  "order.cancel",
  "order.restore",
  "order.archive",
  "order.approve_proof",
  "order.override_closure",
  "order.correct_references",
]);

const LEGACY_PROTECTED_FIELDS = new Set([
  "status",
  "technicianId",
  "requestNumber",
  "soId",
  "woId",
  "source",
  "sourceChannel",
  "orderSourceCode",
  "intakeChannelCode",
  "importMethodCode",
  "closurePolicy",
  "approvalStatus",
  "proofStatus",
  "approvedAt",
  "approvedBy",
  "zamilClosureStatus",
  "zamilCloseRequestedAt",
  "zamilOtpCode",
  "zamilOtpSubmittedAt",
  "zamilClosedAt",
  "completedAt",
  "canceledAt",
  "cancellationReason",
  "exceptionStatus",
  "auditLog",
  "archivedAt", "archivedByUserId", "archiveReason",
  "archived_at", "archived_by_user_id", "archive_reason",
]);

const SCHEDULING_UPDATE_FIELDS = new Set([
  "scheduledDate",
  "scheduledTime",
  "coordinationNote",
  "status",
  "customerAction",
  "rescheduleReason",
]);

// Reasons recorded from the end-of-day report ("add reason") travel through the order update
// route as delayReason / delayNote / customerAction. Lengths are bounded; any role that may
// reach the route is held to the same limits. Returns an error body or null.
export const ORDER_REASON_LIMITS = Object.freeze({ delayReason: 500, delayNote: 1000, rescheduleReason: 1000 });

export function validateOrderReasonFields(body = {}) {
  if (!body || typeof body !== "object") return null;
  for (const [field, max] of Object.entries(ORDER_REASON_LIMITS)) {
    if (body[field] === undefined || body[field] === null) continue;
    if (typeof body[field] !== "string") return { message: "Invalid reason text.", code: "ORDER_REASON_INVALID", field };
    if (body[field].trim().length > max) return { message: `Reason is too long (max ${max} characters).`, code: "ORDER_REASON_TOO_LONG", field };
  }
  return null;
}

function normalized(value) {
  return String(value || "").trim().toLowerCase();
}

export function classifyOrderControlDomain(order = {}) {
  if (
    Number(order.project_id || order.projectId || 0) > 0
    || normalized(order.order_source_code || order.orderSourceCode).includes("project")
    || normalized(order.source).includes("project")
  ) {
    return "project";
  }
  if (normalized(order.closure_policy || order.closurePolicy) === "provider_otp") return "zamil";
  return "manual";
}

function dateOnly(value) {
  const text = String(value ?? "").trim();
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : text;
}

/** Owner decision 2026-11-12: a Zamil order's appointment date is owned by Zamil and only
 *  reaches RentIT through the sync. Returns the first payload field that would change that
 *  date locally ("scheduledDate" or "preferredDate"), or "" when the change is allowed:
 *  non-Zamil orders, unchanged dates, and time/coordination edits. */
export function findZamilOrderDateChange(order = {}, payload = {}) {
  if (classifyOrderControlDomain(order) !== "zamil" || !payload || typeof payload !== "object") return "";
  const fields = [
    ["scheduledDate", "scheduled_date"],
    ["preferredDate", "preferred_date"],
  ];
  for (const [camel, snake] of fields) {
    const provided = Object.prototype.hasOwnProperty.call(payload, camel) ? payload[camel]
      : Object.prototype.hasOwnProperty.call(payload, snake) ? payload[snake] : undefined;
    if (provided === undefined) continue;
    const current = order[snake] ?? order[camel];
    if (dateOnly(provided) !== dateOnly(current)) return camel;
  }
  return "";
}

export function getOrderControlCapabilities({ isSystemOwner, order = {}, archived = false } = {}) {
  if (!isSystemOwner || classifyOrderControlDomain(order) === "project") return [];
  // Legacy moved archives cannot use the in-place lifecycle.
  if (archived) return [];
  if (order.archived_at || order.archivedAt) return ['order.restore'];

  const status = normalized(order.status);
  const terminal = ['completed', 'canceled', 'cancelled'].includes(status);
  const capabilities = [
    "order.edit_core",
    "order.correct_references",
  ];
  if (terminal) capabilities.push('order.archive');
  if (!terminal) capabilities.push("order.assign", "order.change_status", "order.cancel");
  const proofStatus = normalized(order.proof_status || order.proofStatus);
  const photosKnown = Object.prototype.hasOwnProperty.call(order, "photos");
  const hasProof = !photosKnown || (Array.isArray(order.photos) && order.photos.length > 0);
  if (proofStatus !== "approved" && hasProof) capabilities.push("order.approve_proof");
  if (!terminal && classifyOrderControlDomain(order) === "zamil") capabilities.push("order.override_closure");
  return ORDER_CONTROL_ACTIONS.filter((action) => capabilities.includes(action));
}

export function getOrderConfirmationReference(order = {}) {
  return String(
    order.request_number
    || order.requestNumber
    || order.external_order_id
    || order.externalOrderId
    || order.id
    || ""
  ).trim();
}

export function isDedicatedSchedulingUpdate(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body).filter((key) => body[key] !== undefined);
  if (!keys.includes("scheduledDate") || keys.some((key) => !SCHEDULING_UPDATE_FIELDS.has(key))) return false;
  return body.status === undefined || String(body.status || "").trim() === "scheduled";
}

export function buildOrderScheduleAudit(existing = {}, next = {}) {
  return {
    before: {
      scheduledDate: String(existing.scheduled_date || "").trim(),
      scheduledTime: String(existing.scheduled_time || "").trim(),
      coordinationNote: String(existing.coordination_note || "").trim(),
    },
    after: {
      scheduledDate: next.scheduledDate,
      scheduledTime: next.scheduledTime,
      coordinationNote: next.coordinationNote,
    },
    reason: String(next.coordinationNote || "").trim(),
    ...(String(next.rescheduleReason || "").trim() ? { rescheduleReason: String(next.rescheduleReason).trim() } : {}),
  };
}

export function validateOrderControlCommand({
  action,
  order = {},
  capabilities = [],
  reason,
  confirmationReference,
  expectedVersion,
} = {}) {
  if (!ORDER_CONTROL_ACTIONS.includes(action) || !capabilities.includes(action)) {
    return { code: "ORDER_CONTROL_ACTION_FORBIDDEN", message: "Action is not available for this order" };
  }
  if (String(reason || "").trim().length < 10) {
    return { code: "ORDER_CONTROL_REASON_REQUIRED", message: "A reason of at least 10 characters is required" };
  }
  if (String(confirmationReference || "").trim() !== getOrderConfirmationReference(order)) {
    return { code: "ORDER_CONTROL_CONFIRMATION_MISMATCH", message: "Order reference confirmation does not match" };
  }
  if (!Number.isSafeInteger(Number(expectedVersion)) || Number(expectedVersion) < 0) {
    return { code: "ORDER_CONTROL_VERSION_REQUIRED", message: "A valid observed order version is required" };
  }
  return null;
}

export function validateLegacyOrderUpdateKeys(keys = []) {
  return {
    rejectedKeys: (Array.isArray(keys) ? keys : []).filter((key) => LEGACY_PROTECTED_FIELDS.has(key)),
  };
}
