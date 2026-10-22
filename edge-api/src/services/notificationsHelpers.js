import { createReturnsService } from "./returnsService.js";

const isTerminalArrival = (order) => ['completed', 'canceled', 'cancelled', 'returned', 'refunded']
  .includes(String(order?.status || '').trim().toLowerCase());

export function createNotificationHelpers(deps = {}) {
  const {
    normalizeRoleList,
    normalizeServerRole,
    getRiyadhTodayString,
    shiftRiyadhDateString,
    resolveImportedTechnicianTarget,
    buildOperationsNewOrderNotification,
    createNotificationRecord,
    sendPushToUser,
    getDatabase,
    dispatchNotificationPush,
  } = deps;

  async function createNotification(env, userId, title, body, kind = "info", relatedOrderId = null, targetRole = "") {
    const created = await createNotificationRecord(env, userId, title, body, kind, relatedOrderId, targetRole);

    if (created?.outboxId) {
      // The durable replay will recover a queue outage. Do not also send directly.
      try {
        await dispatchNotificationPush(env, { outboxIds: [created.outboxId] });
      } catch {
        console.warn('notification_push_dispatch_pending', { notificationId: created.lastRowId });
      }
      return;
    }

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

    const { results } = await getDatabase(env).notifications.listActiveUsersByRoles({ roles: normalizedRoles });

    return (results || []).map((row) => ({
      id: Number(row.id),
      targetRole: normalizeServerRole(row.target_role || row.role),
    }));
  }

  async function readOperationsRemainingTodaySummary(env, targetDate = getRiyadhTodayString()) {
    const date = String(targetDate || "").trim() || getRiyadhTodayString();
    const row = await getDatabase(env).notifications.getOperationsRemainingSummary({ targetDate: date });

    return {
      date,
      remainingOrders: Number(row?.remainingOrders ?? row?.remaining_orders ?? 0),
      remainingDevices: Number(row?.remainingDevices ?? row?.remaining_devices ?? 0),
    };
  }

  async function readTechnicianTaskSummary(env, technicianId, targetDate = getRiyadhTodayString()) {
    const today = String(targetDate || "").trim() || getRiyadhTodayString();
    const tomorrow = shiftRiyadhDateString(today, 1);
    const row = await getDatabase(env).notifications.getTechnicianTaskSummary({
      technicianId: Number(technicianId),
      today,
      tomorrow,
    });

    return {
      today,
      tomorrow,
      todayOrders: Number(row?.todayOrders || 0),
      todayDevices: Number(row?.todayDevices || 0),
      tomorrowOrders: Number(row?.tomorrowOrders || 0),
      tomorrowDevices: Number(row?.tomorrowDevices || 0),
    };
  }

  function formatTechnicianTaskSummary(summary) {
    if (!summary) {
      return "";
    }

    const todayLine = `Today: ${summary.todayOrders} tasks${summary.todayDevices ? ` / ${summary.todayDevices} devices` : ""}.`;
    const tomorrowLine = `Tomorrow: ${summary.tomorrowOrders} tasks${summary.tomorrowDevices ? ` / ${summary.tomorrowDevices} devices` : ""}.`;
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
    const suffix = `Remaining today: ${summary.remainingOrders} tasks${summary.remainingDevices ? ` / ${summary.remainingDevices} devices` : ""}.`;
    return [String(body || "").trim(), suffix].filter(Boolean).join("\n");
  }

  async function notifyOperationsManagersAboutNewOrder(env, normalized, relatedOrderId) {
    if (isTerminalArrival(normalized)) return;
    const notification = buildOperationsNewOrderNotification(normalized);
    const body = await appendOperationsRemainingSummary(env, notification.body);
    return notifyUsersByRoles(env, ["operations_manager"], notification.title, body, relatedOrderId, notification.kind || "new_order");
  }

  async function notifyImportedOrderStakeholders(env, normalized, relatedOrderId, options = {}) {
    const notification = buildOperationsNewOrderNotification(normalized);
    const sharedBody = await appendOperationsRemainingSummary(env, notification.body);
    await notifyUsersByRoles(
      env,
      ["admin", "customer_service", "excel_uploader"],
      notification.title,
      sharedBody,
      relatedOrderId,
      "new_order"
    );
    if (!isTerminalArrival(normalized)) {
      await notifyUsersByRoles(env, ["operations_manager"], notification.title, sharedBody, relatedOrderId, notification.kind || "new_order");
    }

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
        "New task received",
        await buildTechnicianTaskNotificationBody(env, technician.id, `Task ${reference} was added to your tasks.`),
        "task_received",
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
