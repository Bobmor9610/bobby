// Operations dashboard read model (2026-12-01 design, sections 4-6; proposal sections 4-5).
// Pure: no I/O and no clock. The caller passes bounded rows and the instant `asOf`, and every
// time boundary (13:00 pickup, 17:00 completion, 22:00 close, 3-day inactivity) is measured
// against that one instant in Riyadh time (UTC+3, no daylight saving time).
import { buildDailyManagerPerformance, DAILY_PERFORMANCE_POLICY } from "./dailyPerformanceEngine.js";
import { isTerminalStatus, riyadhClock, riyadhDate } from "./dailyOrderFacts.js";
import { isZamilOpenReturnStatus } from "./returnsService.js";

export const DASHBOARD_SCHEMA_VERSION = 1;
export const DASHBOARD_TIMEZONE = "Asia/Riyadh";
export const DASHBOARD_POLICY = Object.freeze({
  id: "operations-dashboard",
  version: 1,
  pickupByHour: 13,
  completeByHour: 17,
  closeByHour: 22,
  forgottenAfterDays: 3,
  syncFreshMinutes: 30,
  syncLateMinutes: 90,
  maxAgeUnits: 6,
  // Safety cap only: the queue returns every order that needs action (one row per order).
  actionQueueLimit: 200,
});

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const PICKUP_ZAMIL_STATUSES = new Set(["shipped", "installed", "completed"]);
const EMERGENCY_PRIORITIES = new Set(["urgent", "emergency", "عاجل", "طارئ"]);

// Action-queue categories in tie-break order (design section 5.3). The first three are the
// owner's top problems (group 0); the rest form group 1.
export const QUEUE_CATEGORIES = Object.freeze(["late_execution", "forgotten", "zamil_return", "at_risk", "open_emergency", "unassigned_today"]);
const OWNER_GROUP = new Set(["late_execution", "forgotten", "zamil_return"]);
// The "now" strip order (design section 5.2).
const COUNTER_ORDER = Object.freeze(["at_risk", "late_execution", "forgotten", "zamil_return", "unassigned_today", "open_emergency"]);

// Every category the orders list accepts. Membership is computed by this module only, so a
// counter and the list behind it can never disagree.
export const LIST_CATEGORIES = Object.freeze([
  "at_risk", "awaiting_pickup", "no_pickup_signal", "late_execution", "forgotten",
  "zamil_return", "return_overdue", "return_due_soon", "open_emergency", "unassigned_today",
  "action_needed", "day_orders", "day_completed", "completed_today", "planned_hour", "started_hour", "completed_hour", "unscheduled_time",
]);
const HOUR_CATEGORIES = new Set(["planned_hour", "started_hour", "completed_hour"]);

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLowerCase();

function instantMs(value) {
  const raw = text(value);
  if (!raw || /^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

export function isValidDashboardDate(value) {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function addDays(date, days) {
  const base = new Date(`${date}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

// Riyadh wall-clock instant on a date, as epoch milliseconds.
export function riyadhInstant(date, hour = 0, minute = 0) {
  return Date.parse(`${date}T00:00:00+03:00`) + hour * HOUR_MS + minute * 60 * 1000;
}

// Live reads measure today at the request instant. A past date is measured at the end of that
// day (all milestones passed); the order states are still the current ones.
export function resolveDashboardAsOf(operationalDate, nowMs) {
  const endOfDay = riyadhInstant(addDays(operationalDate, 1)) - 1;
  return new Date(Math.min(nowMs, endOfDay)).toISOString();
}

function calendarDate(value) {
  const raw = text(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(raw) && (raw.length === 10 || !instantMs(raw))) return raw.slice(0, 10);
  const ms = instantMs(raw);
  return ms === null ? "" : riyadhDate(new Date(ms).toISOString());
}

function scheduledHour(value) {
  const match = text(value).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hour = Number(match[1]);
  return hour >= 0 && hour <= 23 && Number(match[2]) < 60 ? hour : null;
}

function riyadhHour(ms) {
  if (ms === null) return null;
  const clock = riyadhClock(new Date(ms).toISOString());
  return clock ? Number(clock.slice(0, 2)) : null;
}

// One service_orders row (snake_case from the adapter, or camelCase) -> the fields the model reads.
export function normalizeDashboardOrder(row = {}) {
  const pick = (snake, camel) => row[snake] ?? row[camel];
  const id = Number(row.id ?? row.numericId);
  const createdAt = text(pick("created_at", "createdAt"));
  const scheduledDate = calendarDate(pick("scheduled_date", "scheduledDate"));
  const preferredDate = calendarDate(pick("preferred_date", "preferredDate"));
  return {
    id,
    soId: text(pick("external_order_id", "soId")),
    woId: text(pick("external_work_order_id", "woId")),
    requestNumber: text(pick("request_number", "requestNumber")),
    status: normalized(row.status),
    zamilStatus: text(pick("zamil_status", "zamilStatus")),
    priority: normalized(row.priority),
    source: normalized(row.source),
    closurePolicy: text(pick("closure_policy", "closurePolicy")),
    providerId: normalized(pick("provider_id", "providerId")),
    city: text(row.city),
    technicianId: text(pick("technician_id", "technicianId")),
    taskDate: scheduledDate || preferredDate || calendarDate(createdAt),
    // False when the task date only falls back to the creation date (no appointment was set).
    hasSchedule: Boolean(scheduledDate || preferredDate),
    scheduledHour: scheduledHour(pick("scheduled_time", "scheduledTime")),
    createdMs: instantMs(createdAt),
    updatedMs: instantMs(pick("updated_at", "updatedAt")),
    lastMessageMs: instantMs(pick("last_message_at", "lastMessageAt")),
    completedMs: instantMs(pick("completed_at", "completedAt")),
    workStartedMs: instantMs(pick("work_started_at", "workStartedAt")),
    warehouseReceivedMs: instantMs(pick("warehouse_received_at", "warehouseReceivedAt")),
    returnPhase: normalized(pick("return_phase", "returnPhase")),
    returnDeadline: calendarDate(pick("return_deadline", "returnDeadline")),
    archived: Boolean(pick("archived_at", "archivedAt")),
  };
}

export function isZamilOrder(order) {
  return order.closurePolicy === "provider_otp" || order.providerId === "zamil" || Boolean(order.zamilStatus) || order.source.includes("zamil");
}

function isEmergency(order) {
  return EMERGENCY_PRIORITIES.has(order.priority) || order.source.includes("emergency") || order.source.includes("urgent");
}

// Same rule as dailyOrderFacts.isSameDayEmergency (received on D in Riyadh).
function isSameDayEmergency(order, date) {
  return isEmergency(order) && order.createdMs !== null && riyadhDate(new Date(order.createdMs).toISOString()) === date;
}

function hasPickupSignal(order) {
  return order.warehouseReceivedMs !== null || order.workStartedMs !== null || PICKUP_ZAMIL_STATUSES.has(normalized(order.zamilStatus));
}

// Open return: same membership as the end-of-day report (dailyOperationsReportService.isOpenReturn),
// widened to the Zamil return statuses the returns workspace recognises.
function isOpenReturn(order) {
  if (isTerminalStatus(order.status)) return false;
  if (order.returnPhase === "open" || order.status === "return_request" || order.status === "return") return true;
  return isZamilOpenReturnStatus(order.zamilStatus);
}

// Team = the technician's manager, or the technician himself when he is a top-level team
// manager. Same rule as read_daily_manager_performance_input (migration 20261201090000).
export function createTeamResolver(technicians = []) {
  const byId = new Map((technicians || []).map((row) => [text(row.id), {
    id: text(row.id),
    name: text(row.name),
    teamRole: normalized(row.teamRole ?? row.team_role) || "manager",
    managerTechnicianId: text(row.managerTechnicianId ?? row.manager_technician_id),
  }]));
  const isTopManager = (technician) => technician && technician.teamRole === "manager" && !technician.managerTechnicianId;
  return function teamOf(technicianId) {
    const technician = byId.get(text(technicianId));
    if (!technician) return { teamKey: "unowned", managerTechnicianId: null, managerName: "" };
    const validManager = isTopManager(technician) ? technician : (isTopManager(byId.get(technician.managerTechnicianId)) ? byId.get(technician.managerTechnicianId) : null);
    const managerId = validManager?.id || technician.managerTechnicianId || "";
    if (!managerId) return { teamKey: "unowned", managerTechnicianId: null, managerName: "" };
    return { teamKey: managerId, managerTechnicianId: Number(managerId), managerName: validManager?.name || `Manager ${managerId}` };
  };
}

function ageUnits(fromMs, asOfMs, unitMs) {
  if (fromMs === null || asOfMs <= fromMs) return 0;
  return Math.floor((asOfMs - fromMs) / unitMs);
}

function orderRef(order) {
  return order.soId || order.requestNumber || order.woId || `#${order.id}`;
}

// Per-order facts for one operational date at one instant. Everything the counters, the queue,
// the team cards, the flow and the list filter read comes from here.
export function classifyDashboardOrder(order, { date, asOfMs }) {
  const open = !isTerminalStatus(order.status);
  const sameDayEmergency = isSameDayEmergency(order, date);
  const dayOrder = order.taskDate === date || sameDayEmergency;
  const pickupReached = asOfMs >= riyadhInstant(date, DASHBOARD_POLICY.pickupByHour);
  const completeReached = asOfMs >= riyadhInstant(date, DASHBOARD_POLICY.completeByHour);
  const signal = hasPickupSignal(order);
  const zamil = isZamilOrder(order);
  const facts = {
    open, dayOrder, sameDayEmergency, zamil, pickupSignal: signal,
    completedToday: order.status === "completed" && order.completedMs !== null && riyadhDate(new Date(order.completedMs).toISOString()) === date,
    categories: new Set(),
    candidates: [],
  };
  const add = (category, candidate) => {
    facts.categories.add(category);
    if (candidate) facts.candidates.push({ category, ...candidate });
  };

  // All counts skip archived orders (design section 4).
  if (order.archived) return facts;
  if (dayOrder) add("day_orders");
  if (facts.completedToday) add("completed_today");
  // The team card's "done": orders of D completed on D (completed_today also holds carried orders).
  if (dayOrder && facts.completedToday) add("day_completed");

  if (dayOrder && open && !signal) {
    add("no_pickup_signal");
    if (pickupReached) {
      // An emergency received after 13:00 starts its age at its receipt.
      const eventMs = Math.max(riyadhInstant(date, DASHBOARD_POLICY.pickupByHour), order.createdMs ?? -Infinity);
      add("at_risk", { severity: 3, eventMs, units: ageUnits(eventMs, asOfMs, HOUR_MS), unit: "hour" });
    } else {
      add("awaiting_pickup");
    }
  }

  if (dayOrder && open && completeReached) {
    const eventMs = Math.max(riyadhInstant(date, DASHBOARD_POLICY.completeByHour), order.createdMs ?? -Infinity);
    add("late_execution", { severity: 3, eventMs, units: ageUnits(eventMs, asOfMs, HOUR_MS), unit: "hour" });
  }

  if (open) {
    const conditions = [];
    const lastActivityMs = Math.max(order.updatedMs ?? -Infinity, order.lastMessageMs ?? -Infinity, order.createdMs ?? -Infinity);
    if (Number.isFinite(lastActivityMs) && asOfMs - lastActivityMs >= DASHBOARD_POLICY.forgottenAfterDays * DAY_MS) {
      conditions.push({ basis: "inactive", eventMs: lastActivityMs + DASHBOARD_POLICY.forgottenAfterDays * DAY_MS, inactiveDays: Math.floor((asOfMs - lastActivityMs) / DAY_MS) });
    }
    if (order.taskDate && order.taskDate < date) {
      conditions.push({ basis: "past_schedule", eventMs: riyadhInstant(addDays(order.taskDate, 1)), daysPastSchedule: Math.round((riyadhInstant(date) - riyadhInstant(order.taskDate)) / DAY_MS) });
    }
    if (conditions.length) {
      // The earliest condition sets the age (proposal section 4, row 2).
      const earliest = conditions.sort((left, right) => left.eventMs - right.eventMs)[0];
      add("forgotten", {
        severity: 3, eventMs: earliest.eventMs, units: ageUnits(earliest.eventMs, asOfMs, DAY_MS), unit: "day",
        detail: {
          basis: earliest.basis,
          inactiveDays: conditions.find((item) => item.basis === "inactive")?.inactiveDays ?? null,
          daysPastSchedule: conditions.find((item) => item.basis === "past_schedule")?.daysPastSchedule ?? null,
        },
      });
    }
  }

  if (isOpenReturn(order)) {
    const deadline = order.returnDeadline;
    if (!deadline) {
      add("return_unknown_deadline");
    } else if (deadline < date) {
      const eventMs = riyadhInstant(addDays(deadline, 1));
      add("return_overdue");
      add("zamil_return", { severity: 3, eventMs, units: ageUnits(eventMs, asOfMs, DAY_MS), unit: "day", detail: { returnState: "overdue", deadline } });
    } else if (deadline === date || deadline === addDays(date, 1)) {
      add("return_due_soon");
      add("zamil_return", { severity: deadline === date ? 2 : 1, eventMs: riyadhInstant(deadline), units: 0, unit: "day", detail: { returnState: deadline === date ? "due_today" : "due_tomorrow", deadline } });
    }
  }

  if (sameDayEmergency && open) {
    add("open_emergency", { severity: 2, eventMs: order.createdMs, units: ageUnits(order.createdMs, asOfMs, HOUR_MS), unit: "hour" });
  }

  if (dayOrder && open && !order.technicianId) {
    // Entered today's scope at its creation on D, or at the start of D for an older order.
    const eventMs = order.createdMs === null ? null : Math.max(order.createdMs, riyadhInstant(date));
    add("unassigned_today", { severity: 2, eventMs, units: ageUnits(eventMs, asOfMs, HOUR_MS), unit: "hour" });
  }

  if (dayOrder && order.status !== "canceled" && order.status !== "cancelled") {
    add(order.scheduledHour === null ? "unscheduled_time" : "planned_hour");
  }
  if (order.workStartedMs !== null && riyadhDate(new Date(order.workStartedMs).toISOString()) === date) add("started_hour");
  if (facts.completedToday) add("completed_hour");
  // Exactly the orders behind the "do now" queue: any order with at least one ranked reason.
  if (facts.candidates.length) facts.categories.add("action_needed");
  return facts;
}

function hourOfCategory(order, category) {
  if (category === "planned_hour") return order.scheduledHour;
  if (category === "started_hour") return riyadhHour(order.workStartedMs);
  if (category === "completed_hour") return riyadhHour(order.completedMs);
  return null;
}

export function points(candidate) {
  return candidate.severity * (1 + Math.min(candidate.units, DASHBOARD_POLICY.maxAgeUnits));
}

// Group (owner problems first) -> points desc -> category order -> oldest reliable event -> id asc.
export function compareCandidates(left, right) {
  const group = (candidate) => (OWNER_GROUP.has(candidate.category) ? 0 : 1);
  const event = (candidate) => (Number.isFinite(candidate.eventMs) ? candidate.eventMs : Number.POSITIVE_INFINITY);
  return group(left) - group(right)
    || points(right) - points(left)
    || QUEUE_CATEGORIES.indexOf(left.category) - QUEUE_CATEGORIES.indexOf(right.category)
    || event(left) - event(right)
    || left.orderId - right.orderId;
}

function hoursLabel(units, ar) {
  if (ar) return units <= 0 ? "منذ أقل من ساعة" : units === 1 ? "منذ ساعة" : units === 2 ? "منذ ساعتين" : `منذ ${units} ساعات`;
  return units <= 0 ? "under an hour ago" : units === 1 ? "1 hour ago" : `${units} hours ago`;
}

function daysLabel(units, ar) {
  if (ar) return units === 1 ? "يوم واحد" : units === 2 ? "يومان" : `${units} أيام`;
  return units === 1 ? "1 day" : `${units} days`;
}

// One plain sentence per queue item, in Arabic and English (proposal section 4).
function describeCandidate(candidate, order, facts) {
  const ref = orderRef(order);
  switch (candidate.category) {
    case "late_execution":
      return {
        messageKey: "late_execution",
        textAr: `${ref}: لم يكتمل بعد موعد الإنجاز 17:00 — ${hoursLabel(candidate.units, true)}.`,
        textEn: `${ref}: not completed by the 17:00 milestone — ${hoursLabel(candidate.units, false)}.`,
      };
    case "forgotten":
      if (candidate.detail.basis === "past_schedule" && !order.hasSchedule) {
        return {
          messageKey: "forgotten_unscheduled",
          textAr: `${ref}: أُنشئ قبل ${daysLabel(candidate.detail.daysPastSchedule, true)} بلا موعد وما زال مفتوحاً.`,
          textEn: `${ref}: created ${daysLabel(candidate.detail.daysPastSchedule, false)} ago with no appointment and still open.`,
        };
      }
      if (candidate.detail.basis === "past_schedule") {
        return {
          messageKey: "forgotten_past_schedule",
          textAr: `${ref}: موعده قبل ${daysLabel(candidate.detail.daysPastSchedule, true)} وما زال مفتوحاً.`,
          textEn: `${ref}: scheduled ${daysLabel(candidate.detail.daysPastSchedule, false)} ago and still open.`,
        };
      }
      return {
        messageKey: "forgotten_inactive",
        textAr: `${ref}: بلا أي تحديث منذ ${daysLabel(candidate.detail.inactiveDays, true)}.`,
        textEn: `${ref}: no update for ${daysLabel(candidate.detail.inactiveDays, false)}.`,
      };
    case "zamil_return":
      if (candidate.detail.returnState === "overdue") {
        return {
          messageKey: "return_overdue",
          textAr: `${ref}: انقضت مهلة المرتجع في ${candidate.detail.deadline}.`,
          textEn: `${ref}: return deadline passed on ${candidate.detail.deadline}.`,
        };
      }
      return {
        messageKey: candidate.detail.returnState === "due_today" ? "return_due_today" : "return_due_tomorrow",
        textAr: `${ref}: مهلة المرتجع ${candidate.detail.returnState === "due_today" ? "اليوم" : "غداً"}.`,
        textEn: `${ref}: return due ${candidate.detail.returnState === "due_today" ? "today" : "tomorrow"}.`,
      };
    case "at_risk":
      if (facts.zamil) {
        return {
          messageKey: "at_risk_zamil",
          textAr: `${ref}: حالة زامل «${order.zamilStatus || "—"}» ولم تصل إلى الشحن بعد 13:00 — ${hoursLabel(candidate.units, true)}.`,
          textEn: `${ref}: Zamil status "${order.zamilStatus || "—"}", not shipped after 13:00 — ${hoursLabel(candidate.units, false)}.`,
        };
      }
      // Owner decision: never "not picked up" for a non-Zamil order without a signal.
      return {
        messageKey: "at_risk_no_pickup_signal",
        textAr: `${ref}: بلا إشارة استلام بعد 13:00 — ${hoursLabel(candidate.units, true)}.`,
        textEn: `${ref}: no pickup signal after 13:00 — ${hoursLabel(candidate.units, false)}.`,
      };
    case "open_emergency":
      return {
        messageKey: "open_emergency",
        textAr: `${ref}: طارئ اليوم ما زال مفتوحاً — سُجّل ${hoursLabel(candidate.units, true)}.`,
        textEn: `${ref}: today's emergency is still open — logged ${hoursLabel(candidate.units, false)}.`,
      };
    default:
      return {
        messageKey: "unassigned_today",
        textAr: `${ref}: طلب اليوم بلا فني مسند.`,
        textEn: `${ref}: today's order has no technician.`,
      };
  }
}

function target(category, { date, asOf, team, hour } = {}) {
  return {
    kind: "orders",
    category,
    date,
    asOf,
    ...(team !== undefined && team !== null ? { team: String(team) } : {}),
    ...(hour !== undefined && hour !== null ? { hour } : {}),
  };
}

function severityName(level) {
  return level >= 3 ? "critical" : level === 2 ? "warning" : level === 1 ? "info" : "none";
}

// Classify every order once. Archived orders are kept out of every count (design section 4).
export function classifyDashboardOrders({ operationalDate, asOf, orders = [], teamOf = createTeamResolver([]) }) {
  const asOfMs = Date.parse(asOf);
  return orders.map(normalizeDashboardOrder)
    .filter((order) => Number.isSafeInteger(order.id) && order.id > 0 && !order.archived)
    .map((order) => ({ order, team: teamOf(order.technicianId), facts: classifyDashboardOrder(order, { date: operationalDate, asOfMs }) }));
}

// Order ids behind one counter, team-card value or flow cell, for the paginated orders list.
export function selectCategoryOrderIds(classified = [], { category, team = null, hour = null } = {}) {
  return classified
    .filter(({ order, team: orderTeam, facts }) => facts.categories.has(category)
      && (team === null || team === undefined || team === "" || orderTeam.teamKey === String(team))
      && (!HOUR_CATEGORIES.has(category) || hour === null || hour === undefined || hourOfCategory(order, category) === Number(hour)))
    .map(({ order }) => order.id)
    .sort((left, right) => left - right);
}

function countCategory(classified, category) {
  return classified.reduce((sum, item) => sum + (item.facts.categories.has(category) ? 1 : 0), 0);
}

export function buildCounters(classified, { operationalDate, asOf }) {
  const asOfMs = Date.parse(asOf);
  const pickupReached = asOfMs >= riyadhInstant(operationalDate, DASHBOARD_POLICY.pickupByHour);
  const context = { date: operationalDate, asOf };
  const maxSeverity = (category) => classified.reduce((max, item) => Math.max(max, ...item.facts.candidates.filter((candidate) => candidate.category === category).map((candidate) => candidate.severity), 0), 0);
  const counters = {
    at_risk: pickupReached
      ? (() => {
        const value = countCategory(classified, "at_risk");
        const zamil = classified.filter((item) => item.facts.categories.has("at_risk") && item.facts.zamil).length;
        return { key: "at_risk", phase: "at_risk", value, severity: severityName(value ? 3 : 0),
          breakdown: { zamilNotShipped: zamil, noPickupSignal: value - zamil }, target: target("at_risk", context) };
      })()
      : (() => {
        // Before 13:00 the same orders are "awaiting pickup" (amber) and stay out of the queue.
        const value = countCategory(classified, "awaiting_pickup");
        return { key: "at_risk", phase: "awaiting_pickup", value, severity: value ? "warning" : "none", target: target("awaiting_pickup", context) };
      })(),
    late_execution: { key: "late_execution", value: countCategory(classified, "late_execution"), target: target("late_execution", context) },
    forgotten: { key: "forgotten", value: countCategory(classified, "forgotten"), target: target("forgotten", context) },
    zamil_return: {
      key: "zamil_return",
      value: countCategory(classified, "zamil_return"),
      breakdown: {
        overdue: { value: countCategory(classified, "return_overdue"), target: target("return_overdue", context) },
        dueSoon: { value: countCategory(classified, "return_due_soon"), target: target("return_due_soon", context) },
        // Open returns with no deadline: shown in the returns workspace, not in this counter.
        unknownDeadline: countCategory(classified, "return_unknown_deadline"),
      },
      target: target("zamil_return", context),
    },
    unassigned_today: { key: "unassigned_today", value: countCategory(classified, "unassigned_today"), target: target("unassigned_today", context) },
    open_emergency: { key: "open_emergency", value: countCategory(classified, "open_emergency"), target: target("open_emergency", context) },
  };
  for (const key of ["late_execution", "forgotten", "zamil_return", "unassigned_today", "open_emergency"]) {
    counters[key].severity = counters[key].value ? severityName(maxSeverity(key)) : "none";
  }
  return COUNTER_ORDER.map((key) => counters[key]);
}

// Every (order, reason) candidate, ranked. Used whole by the executive top-3 and de-duplicated
// (best reason per order) by the action queue.
export function rankCandidates(classified) {
  return classified.flatMap(({ order, team, facts }) => facts.candidates.map((candidate) => ({ ...candidate, orderId: order.id, order, team, facts })))
    .sort(compareCandidates);
}

export function buildActionQueue(ranked, { operationalDate, asOf, limit = DASHBOARD_POLICY.actionQueueLimit }) {
  const seen = new Set();
  const best = [];
  for (const candidate of ranked) {
    if (seen.has(candidate.orderId)) continue;
    seen.add(candidate.orderId);
    best.push(candidate);
  }
  const items = best.slice(0, limit).map((candidate, index) => ({
    rank: index + 1,
    orderId: candidate.orderId,
    soId: candidate.order.soId || null,
    requestNumber: candidate.order.requestNumber || null,
    woId: candidate.order.woId || null,
    // The exact reference the sentence starts with (SO, request number, WO, then #id).
    reference: orderRef(candidate.order),
    category: candidate.category,
    // Every reason of the order, in ranking order; the first one is the row's category.
    reasons: candidate.facts.candidates.map((item) => ({ ...item, orderId: candidate.orderId })).sort(compareCandidates)
      .map((item) => item.category).filter((value, position, list) => list.indexOf(value) === position),
    severity: candidate.severity,
    points: points(candidate),
    ageUnits: candidate.units,
    ageUnit: candidate.unit,
    eventAt: Number.isFinite(candidate.eventMs) ? new Date(candidate.eventMs).toISOString() : null,
    zamil: candidate.facts.zamil,
    teamKey: candidate.team.teamKey,
    ...describeCandidate(candidate, candidate.order, candidate.facts),
    target: { kind: "order", orderId: candidate.orderId, date: operationalDate, asOf },
    listTarget: target(candidate.category, { date: operationalDate, asOf }),
  }));
  return { items, total: best.length };
}

export function buildTeams(classified, { operationalDate, asOf }) {
  const teams = new Map();
  for (const { team, facts } of classified) {
    if (!facts.dayOrder) continue;
    if (!teams.has(team.teamKey)) {
      teams.set(team.teamKey, { teamKey: team.teamKey, managerTechnicianId: team.managerTechnicianId, name: team.managerName, orders: 0, completed: 0, atRisk: 0, noPickupSignal: 0, late: 0 });
    }
    const row = teams.get(team.teamKey);
    row.orders += 1;
    row.completed += facts.categories.has("day_completed") ? 1 : 0;
    row.atRisk += facts.categories.has("at_risk") ? 1 : 0;
    row.noPickupSignal += facts.categories.has("no_pickup_signal") ? 1 : 0;
    row.late += facts.categories.has("late_execution") ? 1 : 0;
  }
  const context = { date: operationalDate, asOf };
  return [...teams.values()]
    .sort((left, right) => (left.teamKey === "unowned") - (right.teamKey === "unowned") || right.late - left.late || right.atRisk - left.atRisk || right.orders - left.orders || left.name.localeCompare(right.name))
    .map((row) => ({
      ...row,
      targets: {
        orders: target("day_orders", { ...context, team: row.teamKey }),
        completed: target("day_completed", { ...context, team: row.teamKey }),
        atRisk: target("at_risk", { ...context, team: row.teamKey }),
        noPickupSignal: target("no_pickup_signal", { ...context, team: row.teamKey }),
        late: target("late_execution", { ...context, team: row.teamKey }),
      },
    }));
}

export function buildFlow(classified, { operationalDate, asOf }) {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, planned: 0, started: 0, completed: 0 }));
  let unscheduled = 0;
  for (const { order, facts } of classified) {
    if (facts.categories.has("planned_hour")) hours[order.scheduledHour].planned += 1;
    if (facts.categories.has("unscheduled_time")) unscheduled += 1;
    if (facts.categories.has("started_hour")) hours[riyadhHour(order.workStartedMs)].started += 1;
    if (facts.categories.has("completed_hour")) hours[riyadhHour(order.completedMs)].completed += 1;
  }
  const context = { date: operationalDate, asOf };
  const asOfMs = Date.parse(asOf);
  return {
    currentHour: riyadhDate(asOf) === operationalDate ? riyadhHour(asOfMs) : null,
    hours: hours.map((row) => ({
      ...row,
      targets: {
        planned: target("planned_hour", { ...context, hour: row.hour }),
        started: target("started_hour", { ...context, hour: row.hour }),
        completed: target("completed_hour", { ...context, hour: row.hour }),
      },
    })),
    unscheduledTime: { planned: unscheduled, target: target("unscheduled_time", context) },
  };
}

// Team score = the day's report policy applied to the day's facts, as the workload-weighted mean
// of the scored team managers. The unowned group is not a team and a manager labelled
// insufficient_data has no reliable score: both stay out. Null when no manager remains.
// The aggregate itself awaits owner approval; `rule` names it so it can be changed visibly.
export const TEAM_SCORE_RULE = "workload_weighted_team_managers";

export function teamScoreFromManagers(managerPerformance = []) {
  const scored = (managerPerformance || []).filter((manager) => manager
    && String(manager.managerKey ?? "") !== "unowned"
    && manager.label !== "insufficient_data"
    && manager.score !== null && manager.score !== undefined && Number.isFinite(Number(manager.score)));
  const sample = scored.reduce((sum, manager) => sum + Math.max(0, Number(manager.workload?.total) || 0), 0);
  if (!scored.length || !sample) return { score: null, sample: 0, managersScored: 0, rule: TEAM_SCORE_RULE };
  const weighted = scored.reduce((sum, manager) => sum + Number(manager.score) * Math.max(0, Number(manager.workload?.total) || 0), 0);
  return { score: Math.round((weighted / sample) * 10) / 10, sample, managersScored: scored.length, rule: TEAM_SCORE_RULE };
}

export function buildFactsSummary(performanceInput, operationalDate) {
  if (!performanceInput) return null;
  // Same inputs as buildDailyPerformanceReport, including a policy override when the read carries one.
  const performance = buildDailyManagerPerformance({
    operationalDate,
    orders: Array.isArray(performanceInput.orders) ? performanceInput.orders : [],
    policy: performanceInput.policy || {},
  });
  return { workload: performance.workload, managerPerformance: performance.managerPerformance, policyVersion: performance.policy.version };
}

function rate(numerator, denominator) {
  return { numerator, denominator, value: denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : null };
}

const REASON_KEYS = Object.freeze({
  customerCanceled: "customer_canceled", customerDeferred: "customer_deferred", customerUnreachable: "customer_unreachable",
  operationalReason: "operational_reason", awaitingReason: "awaiting_reason",
});

// Trends from closed-day snapshots (the report's own facts at close); today uses the live facts
// when the day is not closed yet. A day with neither is "unavailable", never zero.
// Distinct orders per city whose task date in [fromDate, toDate] passed without completion:
// completed after the task date, or still open with a task date before D. Canceled orders and
// orders still within their own day are not late (proposal section 5, trends).
export function buildDelayedCities(trendOrders, { fromDate, toDate, operationalDate, limit = 5 }) {
  if (!Array.isArray(trendOrders)) return null;
  const cities = new Map();
  for (const row of trendOrders) {
    const order = normalizeDashboardOrder(row);
    if (order.archived || !Number.isSafeInteger(order.id) || !order.taskDate || order.taskDate < fromDate || order.taskDate > toDate) continue;
    if (order.status === "canceled" || order.status === "cancelled") continue;
    const completedDate = order.completedMs === null ? "" : riyadhDate(new Date(order.completedMs).toISOString());
    const late = order.status === "completed"
      ? Boolean(completedDate) && completedDate > order.taskDate
      : !isTerminalStatus(order.status) && order.taskDate < operationalDate;
    if (!late) continue;
    const city = order.city || "unspecified";
    if (!cities.has(city)) cities.set(city, new Set());
    cities.get(city).add(order.id);
  }
  return [...cities.entries()].map(([city, ids]) => ({ city, lateOrders: ids.size }))
    .sort((left, right) => right.lateOrders - left.lateOrders || left.city.localeCompare(right.city)).slice(0, limit);
}

export function buildTrends({ operationalDate, snapshots = [], liveWorkload = null, trendOrders = null, days = 30 }) {
  const latestByDate = new Map();
  for (const row of snapshots || []) {
    const date = text(row.operational_date ?? row.operationalDate).slice(0, 10);
    const current = latestByDate.get(date);
    if (!current || Number(row.id) > Number(current.id)) latestByDate.set(date, row);
  }
  const dates = Array.from({ length: days }, (_, index) => addDays(operationalDate, index - days + 1));
  const points = dates.map((date) => {
    const snapshot = latestByDate.get(date);
    const summary = snapshot?.summary_json && typeof snapshot.summary_json === "object" ? snapshot.summary_json : {};
    const workload = snapshot?.workload && typeof snapshot.workload === "object" ? snapshot.workload : null;
    const live = !snapshot && date === operationalDate && liveWorkload ? liveWorkload : null;
    const source = workload ? "snapshot" : snapshot ? "snapshot_summary" : live ? "live" : "unavailable";
    const facts = workload || live;
    const total = facts ? Number(facts.total) || 0 : snapshot ? Number(summary.total) || 0 : null;
    const completed = facts ? Number(facts.outcomes?.completed) || 0 : snapshot ? Number(summary.completed) || 0 : null;
    const carryForward = facts ? Number(facts.carryForward) || 0 : snapshot ? Number(summary.open) || 0 : null;
    const reasons = facts ? Object.fromEntries(Object.entries(REASON_KEYS).map(([key, label]) => [label, Number(facts.reasons?.[key]) || 0])) : null;
    return {
      date,
      source,
      total,
      completed,
      carryForward,
      reasons,
      returnsOpen: snapshot ? Number(summary.returnOpen) || 0 : null,
      returnsOverdue: snapshot ? Number(summary.returnOverdue) || 0 : null,
      target: { kind: "daily_report", date },
    };
  });
  const window = (size) => {
    const slice = points.slice(-size);
    const available = slice.filter((point) => point.source !== "unavailable");
    const sum = (key) => available.reduce((total, point) => total + (Number(point[key]) || 0), 0);
    const reasons = {};
    for (const point of available) for (const [key, value] of Object.entries(point.reasons || {})) reasons[key] = (reasons[key] || 0) + value;
    return {
      fromDate: slice[0].date,
      toDate: slice[slice.length - 1].date,
      daysAvailable: available.length,
      completion: rate(sum("completed"), sum("total")),
      carryForward: rate(sum("carryForward"), sum("total")),
      carryForwardReasons: Object.entries(reasons).filter(([, value]) => value > 0).map(([key, value]) => ({ key, value })).sort((left, right) => right.value - left.value || left.key.localeCompare(right.key)),
      // Distinct late orders per city in the window; null when the order read failed.
      delayedCities: buildDelayedCities(trendOrders, { fromDate: slice[0].date, toDate: slice[slice.length - 1].date, operationalDate }),
      returns: slice.map((point) => ({ date: point.date, open: point.returnsOpen, overdue: point.returnsOverdue })),
      targets: { weekly: { kind: "performance", period: "week", date: operationalDate }, monthly: { kind: "performance", period: "month", date: operationalDate }, report: { kind: "daily_report", date: operationalDate } },
    };
  };
  return {
    windows: { 7: window(7), 30: window(30) },
    points,
  };
}

export function buildCommand({ operationalDate, asOf, lastSuccessfulSyncAt = null, dayClose = null }) {
  const asOfMs = Date.parse(asOf);
  const syncMs = instantMs(lastSuccessfulSyncAt);
  const minutes = syncMs === null ? null : Math.max(0, Math.floor((asOfMs - syncMs) / 60000));
  const syncState = minutes === null ? "unknown"
    : minutes < DASHBOARD_POLICY.syncFreshMinutes ? "fresh"
      : minutes < DASHBOARD_POLICY.syncLateMinutes ? "late" : "needs_review";
  const closeTargetMs = riyadhInstant(operationalDate, DASHBOARD_POLICY.closeByHour);
  const closed = ["on_time", "late"].includes(dayClose?.status);
  return {
    lastSuccessfulSyncAt: syncMs === null ? null : new Date(syncMs).toISOString(),
    minutesSinceSync: minutes,
    syncState,
    closeTargetAt: new Date(closeTargetMs).toISOString(),
    minutesToClose: closed ? null : Math.max(0, Math.ceil((closeTargetMs - asOfMs) / 60000)),
    closeState: closed ? "closed" : asOfMs >= closeTargetMs ? "close_due" : "open",
    closedAt: closed ? dayClose.closedAt : null,
    targets: { sync: { kind: "sync_log", source: "zamil" }, close: { kind: "daily_report", date: operationalDate } },
  };
}

export function buildDayCloseSection({ operationalDate, dayClose = null, awaitingReason = null, actionItems = null }) {
  const status = dayClose?.status || null;
  const openFollowUps = Array.isArray(actionItems) ? actionItems.filter((item) => normalized(item.status) === "open").length : null;
  return {
    state: status === "on_time" ? "closed_on_time" : status === "late" ? "closed_late" : status === "not_closed" ? "not_closed" : status === "pending" ? "open" : "unknown",
    awaitingReason,
    openFollowUps,
    closedAt: dayClose?.closedAt || null,
    closedAtRiyadh: dayClose?.closedAtRiyadh || null,
    closedBy: dayClose?.closedBy || null,
    targets: {
      awaitingReason: { kind: "daily_report", date: operationalDate, section: "awaiting_reason" },
      openFollowUps: { kind: "daily_report", date: operationalDate, section: "action_items" },
      report: { kind: "daily_report", date: operationalDate },
    },
  };
}

// Owner card (proposal section 3): the first three distinct categories in the full ranked
// candidate list, each with its unique-order total; day status from the most severe live item.
export function buildExecutive({ operationalDate, asOf, ranked = [], counters = [], ordersAvailable = true, teamScore = null, dayCloseSection = null }) {
  const counterByKey = new Map(counters.map((counter) => [counter.key, counter]));
  const topCategories = [];
  for (const candidate of ranked) {
    if (topCategories.length >= 3) break;
    if (topCategories.some((item) => item.key === candidate.category)) continue;
    const counter = counterByKey.get(candidate.category);
    topCategories.push({
      key: candidate.category,
      ...(counter?.phase ? { phase: counter.phase } : {}),
      value: counter?.value ?? 0,
      severity: counter?.severity || severityName(candidate.severity),
      target: counter?.target || target(candidate.category, { date: operationalDate, asOf }),
    });
  }
  const worst = ranked.reduce((max, candidate) => Math.max(max, candidate.severity), 0);
  const status = !ordersAvailable ? "incomplete" : worst >= 3 ? "needs_intervention" : worst >= 1 ? "under_watch" : "stable";
  return {
    status,
    teamScore: teamScore || { score: null, sample: 0, managersScored: 0, rule: TEAM_SCORE_RULE, state: "insufficient_data" },
    topCategories,
    dayClose: dayCloseSection,
    targets: { dashboard: { kind: "dashboard", view: "operations", date: operationalDate }, score: { kind: "daily_report", date: operationalDate, section: "performance" } },
  };
}

export const DASHBOARD_POLICY_VERSION = { dashboard: DASHBOARD_POLICY.version, report: DAILY_PERFORMANCE_POLICY.version };
