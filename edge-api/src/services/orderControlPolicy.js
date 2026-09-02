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
]);

const SCHEDULING_UPDATE_FIELDS = new Set([
  "scheduledDate",
  "scheduledTime",
  "coordinationNote",
  "status",
  "customerAction",
]);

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

export function getOrderControlCapabilities({ isSystemOwner, order = {}, archived = false } = {}) {
  if (!isSystemOwner || classifyOrderControlDomain(order) === "project") return [];
  // Keep archive/restore in the approved registry, but do not advertise them
  // until dependent rows and files can be preserved atomically.
  if (archived) return [];

  const status = normalized(order.status);
  const terminal = status === "completed" || status === "canceled";
  const capabilities = [
    "order.edit_core",
    "order.correct_references",
  ];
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
