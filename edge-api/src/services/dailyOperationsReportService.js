import { buildDailyManagerPerformance, DAILY_PERFORMANCE_POLICY } from "./dailyPerformanceEngine.js";
import { priorOperationalDates } from "./dailyHistory.js";
import { buildDayCloseReport, DAY_CLOSE_WINDOW_DAYS, riyadhToday } from "./dailyDayClose.js";

const TERMINAL_STATUSES = new Set(["completed", "canceled", "cancelled", "returned", "refunded"]);
const CANCELED_STATUSES = new Set(["canceled", "cancelled"]);
const MAX_PAGE_SIZE = 100;
const DAILY_REPORT_QUERY_KEYS = new Set(["date", "mode", "limit", "cursor", "carryForwardCursor", "includeOrders"]);

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLowerCase();
const isYes = (value) => ["yes", "true", "1", "نعم"].includes(normalized(value));
const isTerminal = (status) => TERMINAL_STATUSES.has(normalized(status));

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export async function fingerprintDailyReport(report = {}) {
  const identity = {
    operationalDate: report.operationalDate,
    summary: report.summary,
    workload: report.workload,
    // Whitelist: history, actionItems, dayClose and closePunctuality (day-close punctuality of
    // operations managers, policy v3) are outside the identity, so closing the day never
    // changes the fingerprint it was checked against.
    // direction is derived from the seven-day history, not the day's own facts; a prior-day
    // snapshot or a transient history failure must not make the close fail as stale.
    managerPerformance: (report.managerPerformance || []).map(({ direction: _direction, ...manager }) => manager),
    policy: report.policy,
    dataQuality: report.dataQuality,
  };
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonicalJson(identity)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function deviceCount(order = {}) {
  const value = Number(order.acCount ?? order.devices ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function isOpenReturn(order = {}) {
  const status = normalized(order.status);
  const externalStatus = normalized(order.externalStatus || order.zamilStatus);
  const returnPhase = normalized(order.returnPhase);
  if (isTerminal(status)) return false;
  if (status === "return_request" || returnPhase === "open") return true;
  return externalStatus.includes("return") && !externalStatus.includes("completed");
}

function isOverdueReturn(order = {}, operationalDate = "") {
  const deadline = text(order.returnDeadline).slice(0, 10);
  return Boolean(isOpenReturn(order) && /^\d{4}-\d{2}-\d{2}$/.test(deadline) && deadline < operationalDate);
}

function hasStatusMismatch(order = {}) {
  const internalStatus = normalized(order.status);
  const externalStatus = normalized(order.externalStatus || order.zamilStatus);
  if (!internalStatus || !externalStatus) return false;
  return isTerminal(internalStatus) !== isTerminal(externalStatus);
}

function getReasons(order = {}, operationalDate = "", mode = "end_of_day") {
  const reasons = [];
  const status = normalized(order.status);
  const open = !isTerminal(status);
  const unassigned = !text(order.technicianId);
  const openReturn = isOpenReturn(order);
  const overdueReturn = isOverdueReturn(order, operationalDate);
  const externalStatus = normalized(order.externalStatus || order.zamilStatus);

  if (mode === "end_of_day" && open) reasons.push("open");
  if (open && unassigned) reasons.push("unassigned");
  if (["delayed", "suspended"].includes(status)) reasons.push("delayed_or_suspended");
  if (open && normalized(order.priority) === "urgent") reasons.push("urgent");
  if (open && isYes(order.exceedSLA)) reasons.push("sla_exceeded");
  if (openReturn) reasons.push("open_return");
  if (overdueReturn) reasons.push("overdue_return");
  if (hasStatusMismatch(order)) reasons.push("status_mismatch");
  if (status === "completed" && externalStatus && !isTerminal(externalStatus)) reasons.push("external_closure_pending");
  if (open && !text(order.taskDate || order.scheduledDate || order.preferredDate)) reasons.push("missing_schedule");
  return [...new Set(reasons)];
}

// Explicit export contract. Never spread the complete operational order (OTP/internal metadata).
const REPORT_EXPORT_FIELDS = [
  "whatsappPhone", "email", "region", "address", "addressText", "mapLink",
  "closurePolicy", "taskDateBasis", "sourceChannel", "source", "acType", "acDetails", "serviceItems", "serviceSummary", "serviceType", "workType",
  "scheduledDate", "scheduledTime", "preferredDate", "preferredTime", "installationDate",
  "deliveryDate", "pickupDate", "deliveryType", "createdAt", "notes",
  "excelTechnicianCode", "importedExcelCode", "techId", "areaCode", "techCode", "areaName", "techShortName",
  "withinSLA", "courier", "courierNum", "returnPhase", "customerAction", "rescheduleReason", "cancellationReason",
];

// Match operations_analytics: risk includes delayed/suspended and recorded exceed-SLA notes,
// including historical completed orders; it is distinct from an open SLA-exceeded issue.
function hasSlaRisk(order) {
  return ["delayed", "suspended"].includes(normalized(order.status))
    || /completed exceed sla:.*yes/s.test(normalized(order.notes));
}

function compactOrder(order = {}, operationalDate = "") {
  return {
    ...Object.fromEntries(REPORT_EXPORT_FIELDS.filter(key => order[key] !== undefined).map(key => [key, order[key]])),
    id: order.id,
    numericId: order.numericId || null,
    requestNumber: order.requestNumber || "",
    soId: order.soId || "",
    woId: order.woId || "",
    customerName: order.customerName || "",
    phone: order.phone || "",
    city: order.city || "",
    district: order.district || "",
    status: order.status || "",
    externalStatus: order.externalStatus || order.zamilStatus || "",
    technicianId: order.technicianId || "",
    technicianName: order.technicianName || "",
    devices: deviceCount(order),
    acCount: deviceCount(order),
    taskDate: order.taskDate || order.scheduledDate || "",
    priority: order.priority || "",
    exceedSLA: order.exceedSLA || "",
    returnOpen: isOpenReturn(order),
    returnOverdue: isOverdueReturn(order, operationalDate),
    returnDeadline: order.returnDeadline || "",
    completedAt: order.completedAt || "",
    updatedAt: order.updatedAt || "",
  };
}

function incrementRow(map, key, order, operationalDate, fallbackLabel, label) {
  const normalizedKey = text(key) || fallbackLabel;
  if (!map.has(normalizedKey)) {
    map.set(normalizedKey, { key: normalizedKey, label: text(label) || normalizedKey, total: 0, completed: 0, open: 0, canceled: 0, returns: 0, devices: 0 });
  }
  const row = map.get(normalizedKey);
  const status = normalized(order.status);
  row.total += 1;
  row.completed += status === "completed" ? 1 : 0;
  row.canceled += CANCELED_STATUSES.has(status) ? 1 : 0;
  row.open += isTerminal(status) ? 0 : 1;
  row.returns += isOpenReturn(order) ? 1 : 0;
  row.devices += deviceCount(order);
}

function issueScore(reasons = []) {
  const weights = { overdue_return: 80, external_closure_pending: 70, status_mismatch: 60, sla_exceeded: 50, delayed_or_suspended: 40, urgent: 30, unassigned: 20, open_return: 15, missing_schedule: 10, open: 1 };
  return reasons.reduce((score, reason) => score + (weights[reason] || 0), 0);
}

function issueSortId(order = {}) {
  return text(order.numericId || order.id || order.soId || order.woId || order.requestNumber);
}

function encodeCursor(issue) {
  return btoa(encodeURIComponent(JSON.stringify([issue.score, issue.sortId]))).replaceAll("=", "");
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const [score, sortId] = JSON.parse(decodeURIComponent(atob(String(cursor))));
    if (!Number.isFinite(Number(score)) || !text(sortId)) return null;
    return { score: Number(score), sortId: text(sortId) };
  } catch {
    return null;
  }
}

function encodeCarryForwardCursor(item) {
  return btoa(encodeURIComponent(JSON.stringify([item.managerKey, item.id]))).replaceAll("=", "");
}

function decodeCarryForwardCursor(cursor) {
  if (!cursor) return null;
  try {
    const [managerKey, id] = JSON.parse(decodeURIComponent(atob(String(cursor))));
    if (!text(managerKey) || !text(id)) return null;
    return { managerKey: text(managerKey), id: text(id) };
  } catch {
    return null;
  }
}

function buildExecutiveLayer(performance) {
  const managerPerformance = performance.managerPerformance || [];
  const reasonLabels = {
    customerCanceled: "customer_canceled",
    customerDeferred: "customer_deferred",
    customerUnreachable: "customer_unreachable",
    operationalReason: "operational_reason",
    awaitingReason: "awaiting_reason",
  };
  const leadingReasons = Object.entries(performance.workload?.reasons || {})
    .filter(([, count]) => Number(count) > 0)
    .map(([key, count]) => ({ key: reasonLabels[key] || key, count: Number(count) }))
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key));
  const directionCounts = managerPerformance.reduce((result, manager) => {
    const direction = manager.direction?.direction || "insufficient_history";
    result[direction] = (result[direction] || 0) + 1;
    return result;
  }, {});
  const interventionManagers = managerPerformance
    .filter((manager) => manager.label === "intervention_required")
    .map((manager) => ({
      managerTechnicianId: manager.managerTechnicianId,
      managerName: manager.managerName,
      score: manager.score,
      confidence: manager.confidence,
    }));
  const decisionItems = [];
  if (performance.dataQuality?.unownedOrders) decisionItems.push({ key: "assign_unowned_orders", count: performance.dataQuality.unownedOrders });
  if (performance.dataQuality?.unclassifiedOrders) decisionItems.push({ key: "classify_unscheduled_work", count: performance.dataQuality.unclassifiedOrders });
  if (interventionManagers.length) decisionItems.push({ key: "manager_intervention", count: interventionManagers.length });
  return {
    workloadTotal: performance.workload?.total || 0,
    completedTotal: performance.workload?.outcomes?.completed || 0,
    carryForwardTotal: performance.workload?.carryForward || 0,
    interventionManagers,
    leadingReasons,
    direction: { counts: directionCounts },
    decisionItems,
  };
}

function paginateCarryForward(managerPerformance = [], limit = 40, cursor = "") {
  const items = managerPerformance.flatMap((manager) => (manager.carryForward || []).map((item) => ({
    ...item,
    managerKey: manager.managerKey,
    managerTechnicianId: manager.managerTechnicianId,
    managerName: manager.managerName,
  })));
  const decoded = decodeCarryForwardCursor(cursor);
  if (cursor && !decoded) {
    const error = new Error("Invalid carry-forward cursor");
    error.status = 400;
    throw error;
  }
  let start = 0;
  if (decoded) {
    const index = items.findIndex((item) => item.managerKey === decoded.managerKey && text(item.id) === decoded.id);
    if (index < 0) {
      const error = new Error("Daily report changed; refresh carry-forward from the first page");
      error.status = 409;
      error.code = "DAILY_REPORT_CURSOR_STALE";
      throw error;
    }
    start = index + 1;
  }
  const page = items.slice(start, start + limit);
  const hasMore = start + limit < items.length;
  return {
    total: items.length,
    items: page,
    hasMore,
    nextCursor: hasMore && page.length ? encodeCarryForwardCursor(page.at(-1)) : "",
  };
}

export function buildDailyPerformanceReport({ operationalDate, performanceInput = {}, limit = 40, carryForwardCursor = "", includeOrders = false } = {}) {
  const performance = buildDailyManagerPerformance({
    operationalDate,
    orders: Array.isArray(performanceInput?.orders) ? performanceInput.orders : [],
    history: Array.isArray(performanceInput?.history) ? performanceInput.history : [],
    policy: performanceInput?.policy || {},
  });
  return {
    executive: buildExecutiveLayer(performance),
    workload: performance.workload,
    managerPerformance: performance.managerPerformance,
    trend: { managerDirections: Object.fromEntries(performance.managerPerformance.map((manager) => [manager.managerKey, manager.direction])) },
    carryForward: paginateCarryForward(performance.managerPerformance, limit, carryForwardCursor),
    policy: performance.policy,
    dataQuality: {
      ...performance.dataQuality,
      candidateCount: Number(performanceInput?.candidateCount ?? performance.dataQuality.totalOrders),
      ownershipMode: text(performanceInput?.ownershipMode) || "unknown",
    },
    ...(includeOrders ? { allCarryForward: performance.managerPerformance.flatMap((manager) => (manager.carryForward || []).map((item) => ({ ...item, managerKey: manager.managerKey, managerTechnicianId: manager.managerTechnicianId, managerName: manager.managerName }))) } : {}),
  };
}

// Closing the day stores the same direction the screen showed: the snapshot reads the same
// seven-day history as the report read. A failed history read must not block the close; it
// falls back to no history (direction insufficient_history) and logs a warning. Direction is
// outside the fingerprint, so either way the stale check is unaffected.
export async function buildEndOfDaySnapshotPerformance({
  env,
  operationalDate,
  performanceInput = {},
  readHistory,
  limit = 100,
  includeOrders = true,
  warn = (...args) => console.warn(...args),
} = {}) {
  let history = [];
  if (typeof readHistory === "function") {
    try {
      const result = await readHistory(env, operationalDate);
      history = Array.isArray(result?.flat) ? result.flat : [];
    } catch (error) {
      warn("end_of_day_snapshot_history_unavailable", { message: String(error?.message || error).slice(0, 200) });
    }
  }
  return buildDailyPerformanceReport({
    operationalDate,
    performanceInput: { ...performanceInput, history },
    limit,
    includeOrders,
  });
}

export function buildDailyOperationsReport({ operationalDate, orders = [], mode = "end_of_day", limit = 40, cursor = "", includeOrders = false } = {}) {
  const reportMode = mode === "monitoring" ? "monitoring" : "end_of_day";
  const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(Number(limit) || 40)));
  const summary = { total: orders.length, completed: 0, canceled: 0, open: 0, unassigned: 0, returnOpen: 0, returnOverdue: 0, urgentOpen: 0, slaRisk: 0, devices: 0, completionRate: 0 };
  const technicianRows = new Map();
  const cityRows = new Map();
  const statusRows = new Map();
  const compactOrders = [];
  const allIssues = [];

  orders.forEach((order) => {
    const status = normalized(order.status);
    const open = !isTerminal(status);
    const unassigned = !text(order.technicianId);
    const returnOpen = isOpenReturn(order);
    const returnOverdue = isOverdueReturn(order, operationalDate);
    summary.completed += status === "completed" ? 1 : 0;
    summary.canceled += CANCELED_STATUSES.has(status) ? 1 : 0;
    summary.open += open ? 1 : 0;
    summary.unassigned += unassigned ? 1 : 0;
    summary.returnOpen += returnOpen ? 1 : 0;
    summary.returnOverdue += returnOverdue ? 1 : 0;
    summary.urgentOpen += open && normalized(order.priority) === "urgent" ? 1 : 0;
    summary.slaRisk += hasSlaRisk(order) ? 1 : 0;
    summary.devices += deviceCount(order);
    incrementRow(technicianRows, unassigned ? "" : order.technicianId, order, operationalDate, "Unassigned", unassigned ? "Unassigned" : order.technicianName || order.technicianId);
    incrementRow(cityRows, order.city, order, operationalDate, "Unspecified city");
    incrementRow(statusRows, order.status || order.externalStatus, order, operationalDate, "Unknown status");
    const compact = compactOrder(order, operationalDate);
    if (includeOrders) compactOrders.push(compact);
    const reasons = getReasons(order, operationalDate, reportMode);
    if (reasons.length) allIssues.push({ ...compact, reasons, score: issueScore(reasons), sortId: issueSortId(order) });
  });

  summary.completionRate = summary.total ? Math.round((summary.completed / summary.total) * 100) : 0;
  allIssues.sort((left, right) => (right.score - left.score) || right.sortId.localeCompare(left.sortId, "en", { numeric: true }));
  const decodedCursor = decodeCursor(cursor);
  if (cursor && !decodedCursor) {
    const error = new Error("Invalid daily report cursor");
    error.status = 400;
    throw error;
  }
  let start = 0;
  if (decodedCursor) {
    const index = allIssues.findIndex((item) => item.score === decodedCursor.score && item.sortId === decodedCursor.sortId);
    if (index < 0) {
      const error = new Error("Daily report changed; refresh from the first page");
      error.status = 409;
      error.code = "DAILY_REPORT_CURSOR_STALE";
      throw error;
    }
    start = index + 1;
  }
  const items = allIssues.slice(start, start + pageSize).map(({ score: _score, sortId: _sortId, ...item }) => item);
  const last = allIssues[start + pageSize - 1];
  const hasMore = start + pageSize < allIssues.length;
  const sortRows = (rows) => rows.sort((left, right) => (right.open - left.open) || (right.total - left.total) || left.label.localeCompare(right.label));

  return {
    operationalDate,
    mode: reportMode,
    generatedAt: new Date().toISOString(),
    summary,
    technicianRows: sortRows([...technicianRows.values()]),
    cityRows: sortRows([...cityRows.values()]),
    statusRows: sortRows([...statusRows.values()]),
    issues: { total: allIssues.length, items, hasMore, nextCursor: hasMore && last ? encodeCursor(last) : "" },
    ...(includeOrders ? { orders: compactOrders, allIssues: allIssues.map(({ score: _score, sortId: _sortId, ...item }) => item) } : {}),
  };
}

export function dailyReportToSnapshotStorage({ report, title, user = {} } = {}) {
  return {
    operationalDate: report.operationalDate,
    title,
    summaryJson: JSON.stringify(report.summary),
    technicianRowsJson: JSON.stringify(report.technicianRows),
    cityRowsJson: JSON.stringify(report.cityRows),
    statusRowsJson: JSON.stringify(report.statusRows),
    attentionOrdersJson: JSON.stringify(report.allIssues || report.issues?.items || []),
    ordersJson: JSON.stringify(report.orders || []),
    createdByUserId: user.id || user.sub || null,
    createdByRole: user.role || "",
    createdByEmail: user.email || "",
  };
}

function isValidOperationalDate(value) {
  const date = text(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function readBoolean(value, fallback = false) {
  if (value === null || value === undefined || value === "") return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  return null;
}

export function createDailyOperationsReportEndpointService({
  json,
  requireRoles,
  readActiveUser,
  readOrdersForDate,
  readPerformanceInput,
  readHistory,
  readActionItems,
  readDayCloses,
  now = () => new Date(),
} = {}) {
  async function getDailyOperationsReport(request, url, env) {
    const user = await requireRoles(request, env, ["admin", "operations_manager"]);
    if (!user) {
      const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
      const status = activeUser ? 403 : 401;
      return json(
        { message: status === 401 ? "Authentication required" : "Operations access required" },
        status,
        request,
        env
      );
    }

    for (const key of url.searchParams.keys()) {
      if (!DAILY_REPORT_QUERY_KEYS.has(key)) {
        return json({ message: "Invalid daily report query" }, 400, request, env);
      }
    }

    const operationalDate = text(url.searchParams.get("date"));
    const mode = text(url.searchParams.get("mode") || "end_of_day");
    const rawLimit = text(url.searchParams.get("limit") || "40");
    const limit = Number(rawLimit);
    const cursor = text(url.searchParams.get("cursor"));
    const carryForwardCursor = text(url.searchParams.get("carryForwardCursor"));
    const includeOrders = readBoolean(url.searchParams.get("includeOrders"), false);
    if (!isValidOperationalDate(operationalDate)) {
      return json({ message: "Valid report date is required" }, 400, request, env);
    }
    if (!["monitoring", "end_of_day"].includes(mode)) {
      return json({ message: "Invalid daily report mode" }, 400, request, env);
    }
    if (!/^\d{1,3}$/.test(rawLimit) || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
      return json({ message: "Invalid daily report limit" }, 400, request, env);
    }
    if (cursor.length > 512 || carryForwardCursor.length > 512 || includeOrders === null) {
      return json({ message: "Invalid daily report query" }, 400, request, env);
    }

    try {
      const orders = await readOrdersForDate(env, operationalDate);
      const performanceInput = typeof readPerformanceInput === "function"
        ? await readPerformanceInput(env, operationalDate)
        : { operationalDate, candidateCount: orders.length, ownershipMode: "legacy_selected_date", orders, history: [] };
      // History failure: every prior day is "unavailable", never an empty trend.
      // Action-item failure: reported as actionItemsError, never as an empty list.
      const unavailableHistory = () => ({
        points: priorOperationalDates(operationalDate, 6).map((date) => ({ operationalDate: date, source: "unavailable", policyVersion: DAILY_PERFORMANCE_POLICY.version, managers: {} })),
        flat: [],
      });
      // Monitoring mode shows today only (2026-11-29 design, 4.3): the seven-day history
      // recalculation runs only for the end-of-day report.
      const includeHistory = mode !== "monitoring";
      const dayCloseFrom = priorOperationalDates(operationalDate, DAY_CLOSE_WINDOW_DAYS - 1)[0];
      const [history, actionItemsResult, dayCloseResult] = await Promise.all([
        !includeHistory
          ? null
          : typeof readHistory === "function"
          ? readHistory(env, operationalDate).catch((error) => {
            console.error("daily_history_unavailable", { message: String(error?.message || error).slice(0, 200) });
            return unavailableHistory();
          })
          : unavailableHistory(),
        typeof readActionItems === "function"
          ? readActionItems(env, operationalDate).then((items) => ({ items, error: false })).catch((error) => {
            console.error("action_items_unavailable", { message: String(error?.message || error).slice(0, 200) });
            return { items: [], error: true };
          })
          : { items: [], error: false },
        // Day-close punctuality (policy v3, section 4): end-of-day mode only, one range read.
        // A failed read is dayCloseError, never "not closed".
        !includeHistory || typeof readDayCloses !== "function"
          ? { report: null, error: includeHistory }
          : readDayCloses(env, { fromDate: dayCloseFrom, toDate: operationalDate })
            .then((closes) => ({ report: buildDayCloseReport({ operationalDate, closes, today: riyadhToday(now()) }), error: false }))
            .catch((error) => {
              console.error("day_close_unavailable", { message: String(error?.message || error).slice(0, 200) });
              return { report: null, error: true };
            }),
      ]);
      const performanceReport = buildDailyPerformanceReport({ operationalDate, performanceInput: { ...performanceInput, history: history ? history.flat : [] }, limit, carryForwardCursor, includeOrders });
      const report = buildDailyOperationsReport({
        operationalDate,
        orders,
        mode,
        limit,
        cursor,
        includeOrders,
      });
      const responseReport = {
        ...report,
        ...performanceReport,
        history: history ? { points: history.points, boundary: new Set(history.points.map((point) => point.policyVersion)).size > 1 } : null,
        actionItems: actionItemsResult.items,
        actionItemsError: actionItemsResult.error,
        dayClose: dayCloseResult.report?.dayClose || null,
        closePunctuality: dayCloseResult.report?.closePunctuality || null,
        dayCloseError: dayCloseResult.error,
      };
      responseReport.reportFingerprint = await fingerprintDailyReport(responseReport);
      return json(responseReport, 200, request, env);
    } catch (error) {
      if ([400, 409, 503].includes(Number(error?.status))) {
        return json(
          {
            message: String(error?.message || "Daily report request failed").slice(0, 160),
            ...(error?.code ? { code: String(error.code).slice(0, 80) } : {}),
          },
          Number(error.status),
          request,
          env
        );
      }
      throw error;
    }
  }

  return { getDailyOperationsReport };
}
