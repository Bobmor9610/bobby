// One order, one Riyadh operational date -> the facts every daily screen uses
// (2026-11-29 design, section 4.1). Pure: no I/O, no clock.
const TERMINAL_STATUSES = new Set(["completed", "canceled", "cancelled", "returned", "refunded"]);
const CANCELED_STATUSES = new Set(["canceled", "cancelled"]);
const RIYADH_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" });
const RIYADH_CLOCK = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
// Policy v3 (2026-12-01 design, section 2): a completion at or after 22:00 Riyadh on D is a late closure.
export const LATE_CLOSURE_FROM_HOUR = 22;

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLowerCase();
const datePart = (value) => text(value).slice(0, 10);
const isYes = (value) => ["yes", "true", "1", "نعم"].includes(normalized(value));

function riyadhDate(value) {
  const raw = text(value);
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const instant = new Date(raw);
  return Number.isFinite(instant.getTime()) ? RIYADH_DATE.format(instant) : datePart(raw);
}

// "HH:MM" in Riyadh for an instant; "" for a date-only or unparseable value.
export function riyadhClock(value) {
  const raw = text(value);
  if (!raw || /^\d{4}-\d{2}-\d{2}$/.test(raw)) return "";
  const instant = new Date(raw);
  return Number.isFinite(instant.getTime()) ? RIYADH_CLOCK.format(instant) : "";
}

export { riyadhDate };

export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.has(normalized(status));
}

function completedOnOperationalDate(order, operationalDate) {
  if (typeof order.completedOnDate === "boolean") return order.completedOnDate;
  return normalized(order.statusAtEnd || order.status) === "completed" && riyadhDate(order.completedAt) === operationalDate;
}

function isSameDayEmergency(order, operationalDate) {
  const priority = normalized(order.priority || order.urgency);
  const source = normalized(order.workloadSource || order.sourceChannel || order.source);
  const urgent = ["urgent", "emergency", "عاجل", "طارئ"].includes(priority) || source.includes("emergency") || source.includes("urgent");
  return urgent && riyadhDate(order.receivedAt || order.createdAt) === operationalDate;
}

export function classifyOrderCohort(order = {}, operationalDate = "") {
  if (isSameDayEmergency(order, operationalDate)) return "same_day_emergency";
  const scheduledDate = datePart(order.scheduledDate || order.taskDate || order.preferredDate);
  const completedBeforeDate = normalized(order.statusAtStart) === "completed"
    || (riyadhDate(order.completedAt) && riyadhDate(order.completedAt) < operationalDate);
  const actionableAtStart = typeof order.actionableAtStart === "boolean" ? order.actionableAtStart : !completedBeforeDate;
  if (scheduledDate && scheduledDate < operationalDate && actionableAtStart) return "prior_backlog";
  if (scheduledDate === operationalDate) return "today_commitment";
  return "unclassified";
}

// The report's "add reason" action stores an unreachable customer as a delayReason equal to
// this reserved token (contactOutcome is not stored on the order, and no migration is allowed).
// Exact match only, so typed text is never misclassified; the optional note lives in delayNote.
export const UNREACHABLE_REASON_TOKEN = "[unreachable]";

function recordedReason(order = {}) {
  const action = normalized(order.customerAction || order.customer_action);
  const cancellationReason = normalized(order.cancellationReason || order.cancellation_reason);
  if (action === "cancel_requested" || cancellationReason.includes("customer") || cancellationReason.includes("عميل")) return "customer_canceled";
  if (action === "reschedule_requested" || action === "defer_requested") return "customer_deferred";
  if (normalized(order.contactOutcome).includes("unreachable")) return "customer_unreachable";
  if (text(order.delayReason || order.delay_reason)=== UNREACHABLE_REASON_TOKEN) return "customer_unreachable";
  if (text(order.delayReason || order.delay_reason || order.cancellationReason || order.cancellation_reason || order.rescheduleReason || order.suspensionReason)) {
    return "operational_reason";
  }
  return "awaiting_reason";
}

export function classifyOrderOutcome(order = {}, operationalDate = "") {
  if (completedOnOperationalDate(order, operationalDate)) return { key: "completed", completed: true, reasonCategory: "" };
  let status = normalized(order.statusAtEnd || order.status);
  // Completed after D (e.g. 00:01 Riyadh the next day) was still open at the end of D, as the
  // read model's status_at_end already says; the legacy order path only has the current status.
  if (status === "completed" && riyadhDate(order.completedAt) > operationalDate) status = "pending";
  const action = normalized(order.customerAction || order.customer_action);
  const reasonCategory = recordedReason(order);
  if (CANCELED_STATUSES.has(status)) return { key: "canceled", completed: false, reasonCategory };
  if (["reschedule_requested", "defer_requested"].includes(action)) return { key: "deferred", completed: false, reasonCategory: "customer_deferred" };
  // awaiting_reason applies only to open and canceled orders; other terminal outcomes carry no reason.
  if (isTerminalStatus(status)) return { key: ["returned", "refunded"].includes(status) ? status : "other_terminal", completed: false, reasonCategory: reasonCategory === "awaiting_reason" ? "" : reasonCategory };
  return { key: reasonCategory === "awaiting_reason" ? "awaiting_reason" : "open", completed: false, reasonCategory };
}

export function managerIdentity(order = {}) {
  const managerId = Number(order.managerTechnicianId || order.manager_technician_id || 0);
  if (!managerId) return { managerKey: "unowned", managerTechnicianId: null, managerName: "Unowned" };
  return { managerKey: String(managerId), managerTechnicianId: managerId, managerName: text(order.managerName || order.manager_name) || `Manager ${managerId}` };
}

function isLateClosure(order = {}, outcome = {}, operationalDate = "") {
  if (!outcome.completed) return false;
  const clock = riyadhClock(order.completedAt);
  return Boolean(clock) && riyadhDate(order.completedAt) === operationalDate && Number(clock.slice(0, 2)) >= LATE_CLOSURE_FROM_HOUR;
}

function riskFlags(order = {}, outcome = {}, operationalDate = "") {
  const status = normalized(order.statusAtEnd || order.status);
  const externalStatus = normalized(order.externalStatus || order.zamilStatus);
  const taskDate = datePart(order.scheduledDate || order.taskDate || order.preferredDate);
  return {
    overdue_return: Boolean(order.returnOverdue),
    sla_exceeded: isYes(order.exceedSLA) || Boolean(order.slaExceeded),
    status_mismatch: Boolean(order.statusMismatch) || Boolean(externalStatus && (isTerminalStatus(status) !== isTerminalStatus(externalStatus))),
    unassigned: !text(order.technicianId || order.technician_id),
    missing_schedule: !taskDate,
    awaiting_reason: !outcome.completed && outcome.reasonCategory === "awaiting_reason",
    late_closure: isLateClosure(order, outcome, operationalDate),
  };
}

export function classifyOrderFacts(order = {}, operationalDate = "") {
  const cohort = classifyOrderCohort(order, operationalDate);
  const outcome = classifyOrderOutcome(order, operationalDate);
  return {
    cohort,
    outcome,
    risks: riskFlags(order, outcome, operationalDate),
    emergencyHandledSameDay: cohort === "same_day_emergency" && outcome.completed,
  };
}
