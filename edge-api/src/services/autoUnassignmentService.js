import { isImportedAutomaticAssignmentMetadata } from "../modules/autoAssignment.js";
import { applySkippingPaidOrders } from "./assignmentBatchService.js";
import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";
import { splitAssignmentCandidatePage } from "./assignmentOperationsService.js";

const MAX_SKIPPED_ORDER_DETAILS = 25;

function parseAuditEntries(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readLatestAssignmentEntry(entries = []) {
  const auditEntries = parseAuditEntries(entries);
  for (let index = auditEntries.length - 1; index >= 0; index -= 1) {
    const entry = auditEntries[index];
    if (entry && typeof entry === "object" && String(entry.type || "").trim() === "assignment") {
      return entry;
    }
  }
  return null;
}

function assignmentTransactionRpcRequiredError(candidatePage) {
  const error = new Error("Required assignment transaction RPC is unavailable");
  error.status = 503;
  error.code = "ASSIGNMENT_TRANSACTION_RPC_REQUIRED";
  error.candidatePage = candidatePage;
  return error;
}

function buildSkippedOrder(order, reason) {
  return {
    orderId: Number(order?.id || order?.orderId || 0) || null,
    requestNumber: String(order?.request_number || order?.requestNumber || "").trim(),
    operation: "unassignment",
    reason,
  };
}

function buildUnassignmentMutation(order, latestAssignment, actor, dateFrom, dateTo, createdAt) {
  return {
    orderId: Number(order.id),
    requestNumber: String(order.request_number || order.id),
    expectedTechnicianId: Number(order.technician_id),
    expectedLatestAssignmentEntry: latestAssignment,
    eventType: AUDIT_EVENT_TYPES.TECHNICIAN_ASSIGNMENT,
    action: AUDIT_ACTIONS.AUTO_UNASSIGNED_TECHNICIAN,
    auditEntry: {
      type: "assignment",
      actor: actor?.role === "admin" ? "admin" : "operations_manager",
      source: "manual",
      autoAssigned: false,
      technicianId: null,
      technicianName: "",
      message: "تم إلغاء الإسناد التلقائي يدويًا من مدير العمليات.",
      createdAt,
    },
    metadata: { source: "auto_unassign", dateFrom, dateTo },
  };
}

export async function executeAutoUnassignmentPage({
  db,
  database,
  actor = {},
  requestContext = {},
  dateFrom,
  dateTo,
  afterOrderId = 0,
  taskDateSql,
  now = () => new Date().toISOString(),
} = {}) {
  const { results } = await db.prepare(
    `SELECT id, request_number, audit_log_json, technician_id
     FROM service_orders
     WHERE technician_id IS NOT NULL
       AND status NOT IN ('completed', 'canceled')
       AND ${taskDateSql} BETWEEN ? AND ?
       AND id > ?
     ORDER BY id ASC
     LIMIT 501`
  )
    .bind(dateFrom, dateTo, afterOrderId)
    .all();
  const candidatePage = splitAssignmentCandidatePage(results || [], afterOrderId);
  const mutations = [];
  const localSkipped = [];
  const createdAt = now();

  for (const order of candidatePage.items) {
    const latestAssignment = readLatestAssignmentEntry(order.audit_log_json);
    if (!latestAssignment || !isImportedAutomaticAssignmentMetadata(latestAssignment)) {
      localSkipped.push(buildSkippedOrder(order, "state_changed_or_not_automatic"));
      continue;
    }
    mutations.push(buildUnassignmentMutation(order, latestAssignment, actor, dateFrom, dateTo, createdAt));
  }

  if (mutations.length && typeof database?.operations?.applyAutoUnassignmentBatch !== "function") {
    throw assignmentTransactionRpcRequiredError(candidatePage);
  }

  let batchResult = { unassignments: [], skipped: [] };
  if (mutations.length) {
    try {
      batchResult = await applySkippingPaidOrders(
        (batch) => database.operations.applyAutoUnassignmentBatch(batch),
        { unassignments: mutations, actor, requestContext },
        "unassignments",
      );
    } catch (error) {
      if (error?.code === "ASSIGNMENT_TRANSACTION_RPC_REQUIRED") {
        error.status = 503;
        error.candidatePage = candidatePage;
      }
      throw error;
    }
  }

  const applied = Array.isArray(batchResult?.unassignments) ? batchResult.unassignments : [];
  const rpcSkipped = (Array.isArray(batchResult?.skipped) ? batchResult.skipped : []).map((item) => ({
    orderId: Number(item?.orderId || 0) || null,
    operation: String(item?.operation || "unassignment"),
    reason: String(item?.reason || "state_changed_or_not_automatic"),
  }));
  const removedCount = applied.length;
  const skippedCount = Math.max(0, candidatePage.scannedCount - removedCount);
  const skippedOrders = [...localSkipped, ...rpcSkipped].slice(0, MAX_SKIPPED_ORDER_DETAILS);

  return {
    removedCount,
    skippedCount,
    skippedOrders,
    completionStatus: candidatePage.completionStatus,
    hasMoreCandidates: candidatePage.hasMoreCandidates,
    pageLimit: candidatePage.pageLimit,
    afterOrderId: candidatePage.afterOrderId,
    nextAfterOrderId: candidatePage.nextAfterOrderId,
    scannedCount: candidatePage.scannedCount,
    dateFrom,
    dateTo,
  };
}
