import { createReturnsService } from "./returnsService.js";

export function createNotificationHelpers(deps = {}) {
  const {
    normalizeRoleList,
    normalizeServerRole,
    isMissingUserWorkspaceRolesTableError,
    getRiyadhTodayString,
    shiftRiyadhDateString,
    resolveImportedTechnicianTarget,
    buildOperationsNewOrderNotification,
    createNotificationRecord,
    sendPushToUser,
  } = deps;

  async function createNotification(env, userId, title, body, kind = "info", relatedOrderId = null, targetRole = "") {
    const created = await createNotificationRecord(env, userId, title, body, kind, relatedOrderId, targetRole);

    try {
      await sendPushToUser(env, userId, {
        title,
        body,
        kind,
        notificationId: created?.meta?.last_row_id || created?.lastRowId || null,
        relatedOrderId,
        role: String(targetRole || "").trim(),
      });
    } catch (error) {
      console.error("Push delivery failed", error);
    }
  }

  async function notifyUsersByRoles(env, roles = [], title, body, relatedOrderId = null, kind = "status_update") {
    const normalizedRoles = normalizeRoleList(roles);
    if (!normalizedRoles.length) {
      return;
    }

    const recipients = await readActiveUsersByRoles(env, normalizedRoles);
    for (const recipient of recipients) {
      await createNotification(env, recipient.id, title, body, kind, relatedOrderId, recipient.targetRole);
    }
  }

  async function readActiveUsersByRoles(env, roles = []) {
    const normalizedRoles = normalizeRoleList(roles);
    if (!normalizedRoles.length) {
      return [];
    }

    const placeholders = normalizedRoles.map(() => "?").join(", ");

    try {
      const { results } = await env.DB.prepare(
        `SELECT DISTINCT u.id, uwr.role AS target_role
         FROM users u
         INNER JOIN user_workspace_roles uwr ON uwr.user_id = u.id
         WHERE u.status = 'active' AND uwr.role IN (${placeholders})`
      )
        .bind(...normalizedRoles)
        .all();

      const mappedRecipients = (results || []).map((row) => ({
        id: Number(row.id),
        targetRole: normalizeServerRole(row.target_role),
      }));

      if (mappedRecipients.length) {
        return mappedRecipients;
      }
    } catch (error) {
      if (!isMissingUserWorkspaceRolesTableError(error)) {
        throw error;
      }
    }

    const { results } = await env.DB.prepare(
      `SELECT id, role FROM users WHERE status = 'active' AND role IN (${placeholders})`
    )
      .bind(...normalizedRoles)
      .all();

    return (results || []).map((row) => ({
      id: Number(row.id),
      targetRole: normalizeServerRole(row.role),
    }));
  }

  async function readOperationsRemainingTodaySummary(env, targetDate = getRiyadhTodayString()) {
    const row = await env.DB.prepare(
      `SELECT
        COUNT(*) AS remaining_orders,
        COALESCE(SUM(COALESCE(ac_count, 0)), 0) AS remaining_devices
       FROM service_orders
       WHERE status NOT IN ('completed', 'canceled')
         AND COALESCE(
           NULLIF(CAST(scheduled_date AS TEXT), ''),
           NULLIF(CAST(preferred_date AS TEXT), ''),
           substr(CAST(created_at AS TEXT), 1, 10)
         ) = ?`
    )
      .bind(String(targetDate || "").trim() || getRiyadhTodayString())
      .first();

    return {
      date: String(targetDate || "").trim() || getRiyadhTodayString(),
      remainingOrders: Number(row?.remaining_orders || 0),
      remainingDevices: Number(row?.remaining_devices || 0),
    };
  }

  async function readTechnicianTaskSummary(env, technicianId, targetDate = getRiyadhTodayString()) {
    const today = String(targetDate || "").trim() || getRiyadhTodayString();
    const tomorrow = shiftRiyadhDateString(today, 1);
    const row = await env.DB.prepare(
      `SELECT
        COUNT(CASE WHEN task_date = ? AND status NOT IN ('completed', 'canceled') THEN 1 END) AS today_orders,
        COALESCE(SUM(CASE WHEN task_date = ? AND status NOT IN ('completed', 'canceled') THEN COALESCE(ac_count, 0) ELSE 0 END), 0) AS today_devices,
        COUNT(CASE WHEN task_date = ? AND status NOT IN ('completed', 'canceled') THEN 1 END) AS tomorrow_orders,
        COALESCE(SUM(CASE WHEN task_date = ? AND status NOT IN ('completed', 'canceled') THEN COALESCE(ac_count, 0) ELSE 0 END), 0) AS tomorrow_devices
       FROM (
         SELECT
           status,
           COALESCE(ac_count, 0) AS ac_count,
           COALESCE(
             NULLIF(CAST(scheduled_date AS TEXT), ''),
             NULLIF(CAST(preferred_date AS TEXT), ''),
             substr(CAST(created_at AS TEXT), 1, 10)
           ) AS task_date
         FROM service_orders
         WHERE technician_id = ?
       ) scoped_orders`
    )
      .bind(today, today, tomorrow, tomorrow, Number(technicianId))
      .first();

    return {
      today,
      tomorrow,
      todayOrders: Number(row?.today_orders || 0),
      todayDevices: Number(row?.today_devices || 0),
      tomorrowOrders: Number(row?.tomorrow_orders || 0),
      tomorrowDevices: Number(row?.tomorrow_devices || 0),
    };
  }

  function formatTechnicianTaskSummary(summary) {
    if (!summary) {
      return "";
    }

    const todayLine = `مهام اليوم: ${summary.todayOrders} طلب${summary.todayDevices ? ` / ${summary.todayDevices} جهاز` : ""}.`;
    const tomorrowLine = `مهام الغد: ${summary.tomorrowOrders} طلب${summary.tomorrowDevices ? ` / ${summary.tomorrowDevices} جهاز` : ""}.`;
    return [todayLine, tomorrowLine].join("\n");
  }

  async function buildTechnicianTaskNotificationBody(env, technicianId, leadLine, targetDate = getRiyadhTodayString()) {
    const normalizedLeadLine = String(leadLine || "").trim();
    try {
      const summary = await readTechnicianTaskSummary(env, technicianId, targetDate);
      return [normalizedLeadLine, formatTechnicianTaskSummary(summary)].filter(Boolean).join("\n");
    } catch (error) {
      console.warn("Technician task notification summary failed", {
        technicianId: Number(technicianId || 0),
        message: error?.message || String(error),
      });
      return normalizedLeadLine;
    }
  }

  async function appendOperationsRemainingSummary(env, body) {
    const summary = await readOperationsRemainingTodaySummary(env);
    const suffix = `المتبقي في مهام اليوم: ${summary.remainingOrders} طلب${summary.remainingDevices ? ` / ${summary.remainingDevices} جهاز` : ""}.`;
    return [String(body || "").trim(), suffix].filter(Boolean).join("\n");
  }

  async function notifyOperationsManagersAboutNewOrder(env, normalized, relatedOrderId) {
    const notification = buildOperationsNewOrderNotification(normalized);
    const body = await appendOperationsRemainingSummary(env, notification.body);
    return notifyUsersByRoles(env, ["operations_manager"], notification.title, body, relatedOrderId, "new_order");
  }

  async function notifyImportedOrderStakeholders(env, normalized, relatedOrderId, options = {}) {
    const notification = buildOperationsNewOrderNotification(normalized);
    const sharedBody = await appendOperationsRemainingSummary(env, notification.body);
    await notifyUsersByRoles(
      env,
      ["admin", "operations_manager", "customer_service", "excel_uploader"],
      notification.title,
      sharedBody,
      relatedOrderId,
      "new_order"
    );

    if (options.notifyTechnicians !== true) {
      return;
    }

    const assignmentTarget = resolveImportedTechnicianTarget(normalized, {
      technicianCodeLookup: options.technicianCodeLookup,
      autoAssignmentContext: options.autoAssignmentContext,
      allowExcelCodeAssignment: true,
      allowCoverageFallback: false,
    });
    const technician = assignmentTarget.technician;
    const technicianUserId = Number(technician?.userId || technician?.user_id || 0);
    if (technicianUserId && technician?.id) {
      const reference = normalized?.requestNumber || normalized?.soId || normalized?.woId || String(relatedOrderId || "").trim() || "-";
      await createNotification(
        env,
        technicianUserId,
        "تمت إضافة مهمة جديدة لك",
        await buildTechnicianTaskNotificationBody(env, technician.id, `تمت إضافة الطلب رقم ${reference} إلى مهامك.`),
        "assignment",
        relatedOrderId,
        "technician"
      );
    }
  }

  async function notifyOperationsManagersAboutStatusChange(env, title, body, relatedOrderId = null) {
    const nextBody = await appendOperationsRemainingSummary(env, body);
    return notifyUsersByRoles(env, ["operations_manager"], title, nextBody, relatedOrderId, "status_update");
  }

  const { maybeNotifyOperationsManagersAboutReturnOverdue } = createReturnsService({
    createNotification,
    getToday: getRiyadhTodayString,
    readActiveUsersByRoles,
  });

  return {
    createNotification,
    notifyUsersByRoles,
    readActiveUsersByRoles,
    notifyOperationsManagersAboutNewOrder,
    notifyImportedOrderStakeholders,
    notifyOperationsManagersAboutStatusChange,
    maybeNotifyOperationsManagersAboutReturnOverdue,
    appendOperationsRemainingSummary,
    buildTechnicianTaskNotificationBody,
  };
}
