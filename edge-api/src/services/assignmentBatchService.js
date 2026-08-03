export function buildAssignmentRequestContext(request) {
  return {
    requestId: String(request?.headers?.get("X-Request-ID") || request?.headers?.get("CF-Ray") || "").slice(0, 100),
    ipAddress: String(request?.headers?.get("CF-Connecting-IP") || request?.headers?.get("X-Forwarded-For") || "")
      .split(",")[0]
      .trim()
      .slice(0, 80),
    userAgent: String(request?.headers?.get("User-Agent") || "").slice(0, 300),
  };
}

export async function enqueueAssignmentPushNotifications(env, appliedAssignments = [], context = {}) {
  const queue = env?.IMPORT_JOBS_QUEUE;
  if (!queue || typeof queue.sendBatch !== "function") {
    if (appliedAssignments.some((item) => Number(item?.notification?.userId || 0) > 0)) {
      console.warn("Assignment push notifications were stored but not queued", {
        reason: "IMPORT_JOBS_QUEUE.sendBatch is unavailable",
      });
    }
    return 0;
  }

  const messages = appliedAssignments
    .filter((item) => Number(item?.notification?.userId || 0) > 0)
    .map((item) => ({
      body: {
        type: "assignmentPush",
        requestId: String(context.requestId || "").slice(0, 100),
        userId: Number(item.notification.userId),
        payload: {
          title: String(item.notification.title || "تم إسناد مهمة لك تلقائيًا"),
          body: String(item.notification.body || ""),
          kind: String(item.notification.kind || "assignment"),
          notificationId: Number(item.notificationId || 0) || null,
          relatedOrderId: Number(item.orderId || 0) || null,
          role: String(item.notification.targetRole || "technician"),
        },
      },
    }));

  for (let index = 0; index < messages.length; index += 100) {
    await queue.sendBatch(messages.slice(index, index + 100));
  }
  return messages.length;
}
