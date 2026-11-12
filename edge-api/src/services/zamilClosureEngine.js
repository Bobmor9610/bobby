// Decides each Zamil OTP closure step from the live provider record and the
// local order, so retries and double taps never re-send a provider transition.

export const ZAMIL_CLOSURE_REQUEST_LEASE_MS = 60 * 1000;

const CANCELED_STATUSES = new Set(["cancelled", "canceled"]);
const COMPLETED_STATUSES = new Set(["completed", "closed"]);

function normalizeStatus(value) {
  return String(value == null ? "" : value).trim().toLowerCase();
}

// Zamil "installed" means the customer OTP is still pending, not that the order is done.
export function isZamilAwaitingOtpStatus(value) {
  return normalizeStatus(value) === "installed";
}

export function readZamilLiveStatus(record) {
  if (!record || typeof record !== "object") return { phase: "unknown", status: "", nextStatuses: [] };
  const status = normalizeStatus(record.status || record.statusText);
  const nextStatuses = Array.isArray(record.nextStatuses) ? record.nextStatuses.map(normalizeStatus) : [];
  if (!status) return { phase: "unknown", status, nextStatuses };
  if (CANCELED_STATUSES.has(status)) return { phase: "canceled", status, nextStatuses };
  if (COMPLETED_STATUSES.has(status)) return { phase: "completed", status, nextStatuses };
  if (status === "installed") return { phase: "installed", status, nextStatuses };
  return { phase: "open", status, nextStatuses };
}

// Counts how often a status appears in the provider history, for diagnosing
// duplicate transitions such as a repeated "installed".
export function countZamilStatusHistory(record, status) {
  const target = normalizeStatus(status);
  const history = Array.isArray(record?.statuses) ? record.statuses : [];
  return history.filter((entry) => normalizeStatus(entry?.status || entry?.statusText) === target).length;
}

export function decideZamilClosureRequest({ localClosureStatus = "idle", live = readZamilLiveStatus(null) } = {}) {
  const local = normalizeStatus(localClosureStatus) || "idle";
  const locallyRequested = ["requested", "otp_submitted"].includes(local);
  if (local === "closed") return { action: "already_closed" };
  if (live.phase === "completed") return { action: "reconcile_closed" };
  if (live.phase === "canceled") return { action: "reject", reason: "provider_canceled" };
  // A repeated tap must not append another request entry to the order log.
  if (locallyRequested && ["installed", "unknown"].includes(live.phase)) return { action: "already_requested" };
  if (live.phase === "installed") return { action: "mark_requested", providerAlreadyInstalled: true };
  if (live.phase === "open" && live.nextStatuses.length && !live.nextStatuses.includes("installed")) {
    return { action: "reject", reason: "transition_not_allowed" };
  }
  return { action: "send_installed" };
}

export function decideZamilClosureVerify({ live = readZamilLiveStatus(null) } = {}) {
  if (live.phase === "completed") return { action: "reconcile_closed" };
  if (live.phase === "canceled") return { action: "reject", reason: "provider_canceled" };
  if (live.phase === "open") return { action: "reset_request", reason: "provider_not_installed" };
  return { action: "send_otp" };
}

export function zamilClosureRequestLeaseCutoff(nowDate) {
  return new Date(nowDate.getTime() - ZAMIL_CLOSURE_REQUEST_LEASE_MS).toISOString();
}

// Aligns a local order with the live Zamil state for an operations supervisor.
// It never calls a Zamil write: Zamil stays the source of truth.
export function decideZamilClosureReconcile({ localStatus = "", localClosureStatus = "idle", live = readZamilLiveStatus(null) } = {}) {
  const status = normalizeStatus(localStatus);
  const local = normalizeStatus(localClosureStatus) || "idle";
  const locallyRequested = ["requested", "otp_submitted"].includes(local);
  if (live.phase === "unknown") return { action: "unavailable" };
  if (live.phase === "canceled") return { action: "report_canceled" };
  if (live.phase === "completed") {
    return local === "closed" && status === "completed" ? { action: "in_sync" } : { action: "close" };
  }
  if (live.phase === "installed") {
    return locallyRequested && status !== "completed" ? { action: "in_sync" } : { action: "reopen_awaiting_otp" };
  }
  return locallyRequested || (status === "completed" && local !== "closed")
    ? { action: "reset_request" }
    : { action: "in_sync" };
}
