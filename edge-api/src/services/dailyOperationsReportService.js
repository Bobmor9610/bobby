const TERMINAL_STATUSES = new Set(["completed", "canceled", "cancelled", "returned", "refunded"]);
const CANCELED_STATUSES = new Set(["canceled", "cancelled"]);
const MAX_PAGE_SIZE = 100;

const text = (value) => String(value ?? "").trim();
const normalized = (value) => text(value).toLowerCase();
const isYes = (value) => ["yes", "true", "1", "نعم"].includes(normalized(value));
const isTerminal = (status) => TERMINAL_STATUSES.has(normalized(status));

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

function compactOrder(order = {}, operationalDate = "") {
  return {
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
    devices: Number(order.acCount || order.devices || 0) || 0,
    acCount: Number(order.acCount || order.devices || 0) || 0,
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

function incrementRow(map, key, order, operationalDate, fallbackLabel) {
  const normalizedKey = text(key) || fallbackLabel;
  if (!map.has(normalizedKey)) {
    map.set(normalizedKey, { key: normalizedKey, label: normalizedKey, total: 0, completed: 0, open: 0, canceled: 0, returns: 0, devices: 0 });
  }
  const row = map.get(normalizedKey);
  const status = normalized(order.status);
  row.total += 1;
  row.completed += status === "completed" ? 1 : 0;
  row.canceled += CANCELED_STATUSES.has(status) ? 1 : 0;
  row.open += isTerminal(status) ? 0 : 1;
  row.returns += isOpenReturn(order) ? 1 : 0;
  row.devices += Number(order.acCount || 0) || 0;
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
    summary.slaRisk += open && isYes(order.exceedSLA) ? 1 : 0;
    summary.devices += Number(order.acCount || 0) || 0;
    incrementRow(technicianRows, unassigned ? "" : order.technicianName, order, operationalDate, "Unassigned");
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
