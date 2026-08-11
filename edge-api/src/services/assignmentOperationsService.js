const ASSIGNMENT_PAGE_LIMIT = 500;

export const ASSIGNMENT_OPERATION_ROLES = Object.freeze({
  autoAssign: Object.freeze(["admin", "operations_manager"]),
  autoUnassign: Object.freeze(["admin", "operations_manager"]),
  rematchExcel: Object.freeze(["admin", "operations_manager", "excel_uploader"]),
});

export function getAssignmentOperationRoles(operation) {
  return ASSIGNMENT_OPERATION_ROLES[operation] || [];
}

export function parseAssignmentPageRequest(body = {}) {
  const value = body?.afterOrderId;
  if (value === undefined) {
    return { afterOrderId: 0 };
  }
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    const error = new Error("Invalid assignment cursor");
    error.status = 400;
    error.code = "INVALID_ASSIGNMENT_CURSOR";
    throw error;
  }
  return { afterOrderId: value };
}

export function buildAssignmentReviewFingerprint({
  source = "",
  reviewReason = "",
  matchType = "",
  excelTechnicianCode = "",
} = {}) {
  return JSON.stringify({
    version: 1,
    source: String(source || "").trim(),
    reviewReason: String(reviewReason || "").trim(),
    matchType: String(matchType || "").trim(),
    excelTechnicianCode: String(excelTechnicianCode || "").trim(),
  });
}

export function splitAssignmentCandidatePage(rows = [], afterOrderId = 0) {
  const candidates = Array.isArray(rows) ? rows : [];
  const hasMoreCandidates = candidates.length > ASSIGNMENT_PAGE_LIMIT;
  const items = candidates.slice(0, ASSIGNMENT_PAGE_LIMIT);
  return {
    items,
    completionStatus: hasMoreCandidates ? "partial" : "complete",
    hasMoreCandidates,
    pageLimit: ASSIGNMENT_PAGE_LIMIT,
    afterOrderId,
    nextAfterOrderId: hasMoreCandidates ? Number(items.at(-1)?.id || 0) || null : null,
    scannedCount: items.length,
  };
}

export function buildAssignmentPageRetryContract(
  candidatePage = {},
  { dateFrom = "", dateTo = "", mode = "" } = {}
) {
  return {
    completionStatus: candidatePage.completionStatus,
    hasMoreCandidates: candidatePage.hasMoreCandidates === true,
    pageLimit: candidatePage.pageLimit,
    afterOrderId: candidatePage.afterOrderId,
    nextAfterOrderId: candidatePage.nextAfterOrderId,
    scannedCount: candidatePage.scannedCount,
    dateFrom,
    dateTo,
    mode,
  };
}

export async function readAutoAssignmentCandidatePage(db, {
  taskDateSql,
  dateFrom,
  dateTo,
  afterOrderId = 0,
} = {}) {
  const { results } = await db.prepare(
    `SELECT id, request_number, city, district, notes, audit_log_json,
            scheduled_date, preferred_date, created_at, ac_count
     FROM service_orders
     WHERE technician_id IS NULL
       AND status NOT IN ('completed', 'canceled')
       AND ${taskDateSql} BETWEEN ? AND ?
       AND id > ?
     ORDER BY id ASC
     LIMIT 501`
  )
    .bind(dateFrom, dateTo, afterOrderId)
    .all();
  return splitAssignmentCandidatePage(results || [], afterOrderId);
}
