import { ORDER_STATUSES, RETURN_STATUSES, USER_ROLES } from "../constants/index.js";

export function normalizeReturnStatusText(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

export function isZamilOpenReturnStatus(value) {
  const status = normalizeReturnStatusText(value);
  if (!status) return false;
  if (status.includes("return completed") || status === "returned" || status === "refunded") return false;
  if (["return request", "return requested", "return in progress"].includes(status)) return true;
  if (status.includes("return request") || status.includes("return in progress")) return true;
  if (status.includes("ارجاع") || status.includes("إرجاع") || status.includes("استرجاع") || status.includes("مرتجع")) {
    return !status.includes("مكتمل") && !status.includes("منجز");
  }
  return false;
}

export function isZamilClosedReturnStatus(value) {
  const status = normalizeReturnStatusText(value);
  if (!status) return false;
  return status.includes("return completed")
    || status === "returned"
    || status === "refunded"
    || (status.includes("مكتمل") && (status.includes("استرجاع") || status.includes("ارجاع") || status.includes("إرجاع")));
}

export function resolveReturnFieldsFromSyncItem(item = {}, siteStatus = "") {
  const rawPhase = String(item?.returnPhase || item?.return_phase || "").trim().toLowerCase();
  const phase = rawPhase === "closed" ? RETURN_STATUSES.RESOLVED : rawPhase === "overdue" ? RETURN_STATUSES.OPEN : rawPhase;
  const startedAt = String(item?.returnStartedAt || item?.return_started_at || "").trim();
  const deadline = String(item?.returnDeadline || item?.return_deadline || "").trim();
  const source = String(item?.returnSource || item?.return_source || "").trim();
  const zamilStatus = String(item?.zamilStatus || item?.zamil_status || item?.status || "").trim();

  if (siteStatus === ORDER_STATUSES.CANCELED) {
    return { returnPhase: RETURN_STATUSES.CANCELED, returnStartedAt: startedAt, returnDeadline: deadline, returnSource: source, zamilStatus };
  }

  if (phase === RETURN_STATUSES.RESOLVED || phase === RETURN_STATUSES.CANCELED || isZamilClosedReturnStatus(zamilStatus)) {
    return { returnPhase: RETURN_STATUSES.RESOLVED, returnStartedAt: startedAt, returnDeadline: deadline, returnSource: source, zamilStatus };
  }

  if (
    siteStatus === ORDER_STATUSES.RETURN_REQUEST
    || phase === RETURN_STATUSES.OPEN
    || isZamilOpenReturnStatus(zamilStatus)
  ) {
    return { returnPhase: RETURN_STATUSES.OPEN, returnStartedAt: startedAt, returnDeadline: deadline, returnSource: source, zamilStatus };
  }

  return { returnPhase: RETURN_STATUSES.NONE, returnStartedAt: "", returnDeadline: "", returnSource: "", zamilStatus };
}

export function createReturnsService(deps = {}) {
  const { createNotification, getToday, readActiveUsersByRoles } = deps;

  async function readReturnOverdueOrdersCount(env) {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS overdue_count
       FROM service_orders
       WHERE status = 'return_request'
         AND return_phase = 'open'
         AND return_deadline != ''
         AND return_deadline < datetime('now')`
    ).first();
    return Number(row?.overdue_count || 0);
  }

  async function hasReturnOverdueDigestTodayForUser(env, userId, targetDate = getToday()) {
    const today = String(targetDate || "").trim() || getToday();
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS digest_count
       FROM notifications
       WHERE user_id = ? AND kind = 'return_overdue' AND substr(created_at, 1, 10) = ?`
    ).bind(Number(userId), today).first();
    return Number(row?.digest_count || 0) > 0;
  }

  async function maybeNotifyOperationsManagersAboutReturnOverdue(env) {
    const overdueCount = await readReturnOverdueOrdersCount(env);
    if (!overdueCount) return;

    const recipients = await readActiveUsersByRoles(env, [USER_ROLES.OPERATIONS_MANAGER]);
    for (const recipient of recipients) {
      if (await hasReturnOverdueDigestTodayForUser(env, recipient.id)) continue;
      await createNotification(
        env,
        recipient.id,
        "Alert: overdue returns",
        `${overdueCount} return requests exceeded the 3-day deadline. Review the operations dashboard.`,
        "return_overdue",
        null,
        recipient.targetRole
      );
    }
  }

  return { hasReturnOverdueDigestTodayForUser, maybeNotifyOperationsManagersAboutReturnOverdue, readReturnOverdueOrdersCount };
}
