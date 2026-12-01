import webpush from "web-push";
import { createFcmSender } from "./fcmSender.js";
import { DAY_CLOSE_NOTIFICATION_KINDS, dayCloseReportPath, readDayCloseNotificationDate } from "./dayCloseNotifications.js";

const DEFAULT_VAPID_PUBLIC_KEY = "BJDe1im_oVNRMdPrjtBjE7qwlb-CJUDIxxc_Dp-mhPwuiuSgTHcFxWgS3MX-gyVyy3YPMS8nGQ6YaJIb1rrGgyo";
const DEFAULT_VAPID_CONTACT_EMAIL = "kumeelalnahab@gmail.com";

let webPushConfigCacheKey = "";

export function getNotificationTargetPath(role, { relatedOrderId = null } = {}) {
  const normalized = String(role || '').trim();
  const base = { admin: '/admin', operations_manager: '/operations-manager', technician: '/technician',
    customer_service: '/customer-service', excel_uploader: '/excel-uploader', accountant: '/accountant' }[normalized] || '/signin';
  const id = Number(relatedOrderId);
  if (Number.isSafeInteger(id) && id > 0) {
    if (normalized === 'admin') return `/admin/operations/orders/${id}`;
    if (['operations_manager', 'customer_service', 'technician'].includes(normalized)) return `${base}/orders/${id}`;
  }
  return base;
}

export function createNotificationService(deps = {}) {
  const { json, readJson, readActiveUser, requireAdmin, getWorkspacePathForRole, getDatabase } = deps;
  const fcmSender = deps.fcmSender || createFcmSender(deps.fcmSenderDeps);
  const webpushImpl = deps.webpushImpl || webpush;

  function getWebPushConfig(env = {}) {
    const publicKey = String(env.WEB_PUSH_PUBLIC_KEY || DEFAULT_VAPID_PUBLIC_KEY || "").trim();
    const privateKey = String(env.WEB_PUSH_PRIVATE_KEY || "").trim();
    const rawContact = String(env.WEB_PUSH_CONTACT_EMAIL || DEFAULT_VAPID_CONTACT_EMAIL || "").trim();
    const contactEmail = rawContact ? (rawContact.startsWith("mailto:") ? rawContact : `mailto:${rawContact}`) : "";

    return {
      enabled: Boolean(publicKey && privateKey && contactEmail),
      publicKey,
      privateKey,
      contactEmail,
    };
  }

  function ensureWebPushConfigured(env = {}) {
    const config = getWebPushConfig(env);
    if (!config.enabled) {
      return null;
    }

    const cacheKey = `${config.publicKey}:${config.privateKey}:${config.contactEmail}`;
    if (webPushConfigCacheKey !== cacheKey) {
      webpushImpl.setVapidDetails(config.contactEmail, config.publicKey, config.privateKey);
      webPushConfigCacheKey = cacheKey;
    }

    return config;
  }

  async function getPushNotificationConfig(request, env) {
    const config = getWebPushConfig(env);
    return json(
      {
        enabled: config.enabled,
        publicKey: config.publicKey || null,
      },
      200,
      request,
      env
    );
  }

  async function subscribe(request, env) {
    const body = await readJson(request);
    const { endpoint, keys } = body;
    const user = await readActiveUser(request, env);
    if (!user) return json({ message: "Unauthorized" }, 401, request, env);

    if (!endpoint || !keys || !keys.p256dh || !keys.auth) {
      return json({ message: "Invalid subscription" }, 400, request, env);
    }

    await getDatabase(env).notifications.upsertPushSubscription({
      endpoint,
      p256dh: keys.p256dh,
      auth: keys.auth,
      userId: user.sub,
    });

    return json({ message: "Subscription saved" }, 201, request, env);
  }

  async function pushNotification(request, env) {
    if (typeof requireAdmin === "function") {
      const actor = await requireAdmin(request, env);
      if (!actor) {
        return json({ message: "Admin access required" }, 403, request, env);
      }
    }

    if (!ensureWebPushConfigured(env)) {
      return json({ message: "Push notifications are not configured" }, 503, request, env);
    }

    const body = await readJson(request);
    const { message, title = "Professional Customer Care", url = "/login", tag = "broadcast" } = body;

    if (!message) {
      return json({ message: "Message is required" }, 400, request, env);
    }

    const database = getDatabase(env);
    const { results } = await database.notifications.listPushSubscriptions();
    const payload =
      typeof message === "string"
        ? JSON.stringify({ title, body: message, url, tag, silent: false })
        : JSON.stringify({ title, url, tag, silent: false, ...message });

    await Promise.allSettled(
      (results || []).map(async (subscription) => {
        try {
          return await webpushImpl.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: {
                p256dh: subscription.p256dh,
                auth: subscription.auth,
              },
            },
            payload
          );
        } catch (error) {
          if ([404, 410].includes(Number(error?.statusCode))) {
            await database.notifications.deletePushSubscription({ id: subscription.id });
          }
          return null;
        }
      })
    );

    return json({ message: "Push notifications sent" }, 200, request, env);
  }

  async function sendPushToUser(env, userId, payload = {}) {
    if (!userId) return aggregateDeliveryChannels(emptyChannelSummary(), emptyChannelSummary());
    const [webPush, fcm] = await Promise.all([
      sendWebPushToUser(env, userId, payload),
      sendFcmToUser(env, userId, payload),
    ]);
    return aggregateDeliveryChannels(webPush, fcm);
  }

  async function sendWebPushToUser(env, userId, payload = {}) {
    const database = getDatabase(env);
    if (typeof database?.notifications?.listPushSubscriptions !== "function") return emptyChannelSummary();
    const { results } = await database.notifications.listPushSubscriptions({ userId: Number(userId) });

    if (!results?.length) return emptyChannelSummary();
    if (!ensureWebPushConfigured(env)) {
      return summarizeRecipientStatuses(results.map(() => "not_configured"));
    }

    const role = String(payload.role || results[0]?.role || "").trim();
    // Day-close notifications open the end-of-day report page for their date (gap 8).
    const targetUrl =
      payload.url ||
      (DAY_CLOSE_NOTIFICATION_KINDS.includes(String(payload.kind || ""))
        ? dayCloseReportPath(role, readDayCloseNotificationDate(payload.body))
        : getWorkspacePathForRole(role, { relatedOrderId: payload.relatedOrderId || null }));
    const message = JSON.stringify({
      title: payload.title || "Professional Customer Care",
      body: payload.body || "",
      url: targetUrl,
      role,
      tag: payload.tag || (payload.relatedOrderId ? `order-${payload.relatedOrderId}` : `user-${userId}`),
      relatedOrderId: payload.relatedOrderId || null,
      silent: false,
    });

    const statuses = await Promise.all(
      results.map(async (subscription) => {
        try {
          await webpushImpl.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: {
                p256dh: subscription.p256dh,
                auth: subscription.auth,
              },
            },
            message
          );
          return "sent";
        } catch (error) {
          if ([404, 410].includes(Number(error?.statusCode))) {
            await database.notifications.deletePushSubscription({ id: subscription.id }).catch(() => {});
            return "invalid_token";
          }
          if (Number(error?.statusCode) === 429 || Number(error?.statusCode) >= 500 || !Number(error?.statusCode)) {
            return "retryable_failure";
          }
          return "permanent_failure";
        }
      })
    );
    return summarizeRecipientStatuses(statuses);
  }

  async function sendFcmToUser(env, userId, payload = {}) {
    const db = getDatabase(env);
    const { results } = await db.notifications.listFcmDeviceTokensForUser({
      userId: Number(userId),
      role: String(payload.role || "").trim(),
    });
    const statuses = await Promise.all(
      (results || []).map(async ({ token }) => {
        let result;
        try {
          result = await fcmSender.sendToToken(env, token, payload);
        } catch {
          return "retryable_failure";
        }
        if (result.status === "invalid_token") {
          await db.notifications.disableFcmDeviceToken({ token }).catch(() => {});
        }
        return result.status;
      }),
    );
    return summarizeRecipientStatuses(statuses);
  }

  async function listNotifications(request, env) {
    const user = await readActiveUser(request, env);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const sinceId = Number(new URL(request.url).searchParams.get("sinceId") || 0);
    const db = getDatabase(env);
    const { results } = await db.notifications.listRowsForUser({
      userId: Number(user.sub),
      role: user.role,
      sinceId,
    });
    const unreadRow = await db.notifications.getUnreadCountForUser({
      userId: Number(user.sub),
      role: user.role,
    });
    const items = (results || []).map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      kind: row.kind,
      relatedOrderId: row.related_order_id,
      isRead: Boolean(row.is_read),
      createdAt: row.created_at,
    }));

    return json(
      {
        notifications: items,
        unreadCount: Number(unreadRow?.unread_count || 0),
      },
      200,
      request,
      env
    );
  }

  async function registerFcmDeviceToken(request, env) {
    const user = await readActiveUser(request, env);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const body = await readJson(request);
    const token = String(body.token || "").trim();
    const installationId = String(body.installationId || "").trim();
    if (token.length < 20 || token.length > 4096 || installationId.length > 200) {
      return json({ message: "Invalid Firebase device token" }, 400, request, env);
    }

    await getDatabase(env).notifications.upsertFcmDeviceToken({
      token,
      userId: Number(user.sub),
      role: String(user.role || "").trim(),
      installationId,
    });
    return json({ ok: true }, 200, request, env);
  }

  async function markNotificationRead(request, id, env) {
    const user = await readActiveUser(request, env);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const notificationId = Number(id);
    if (!Number.isInteger(notificationId) || notificationId <= 0) {
      return json({ message: "Invalid notification id" }, 400, request, env);
    }
    const db = getDatabase(env);
    await db.notifications.markReadForUser({
      notificationId,
      userId: Number(user.sub),
      role: user.role,
    });

    return json({ ok: true }, 200, request, env);
  }

  async function markAllNotificationsRead(request, env) {
    const user = await readActiveUser(request, env);
    if (!user) {
      return json({ message: "Unauthorized" }, 401, request, env);
    }

    const db = getDatabase(env);
    await db.notifications.markAllReadForUser({
      userId: Number(user.sub),
      role: user.role,
    });

    return json({ ok: true }, 200, request, env);
  }

  return {
    getPushNotificationConfig,
    subscribe,
    pushNotification,
    sendPushToUser,
    listNotifications,
    registerFcmDeviceToken,
    markNotificationRead,
    markAllNotificationsRead,
  };
}

function emptyChannelSummary() {
  return {
    outcome: "no_recipients",
    sentCount: 0,
    recipientCount: 0,
    invalidRecipientCount: 0,
    retryableFailureCount: 0,
    permanentFailureCount: 0,
  };
}

function summarizeRecipientStatuses(statuses = []) {
  const summary = emptyChannelSummary();
  summary.recipientCount = statuses.length;
  for (const status of statuses) {
    if (status === "sent") summary.sentCount += 1;
    else if (status === "invalid_token") summary.invalidRecipientCount += 1;
    else if (["retryable_failure", "not_configured"].includes(status)) summary.retryableFailureCount += 1;
    else summary.permanentFailureCount += 1;
  }
  summary.outcome = classifyDeliveryOutcome(summary);
  if (statuses.length > 0 && statuses.every((status) => status === "not_configured")) {
    summary.outcome = "not_configured";
  }
  return summary;
}

function classifyDeliveryOutcome(summary) {
  if (summary.sentCount > 0) return "delivered";
  if (summary.recipientCount === 0) return "no_recipients";
  if (summary.retryableFailureCount > 0) return "retryable_failure";
  return "permanent_failure";
}

function aggregateDeliveryChannels(webPush, fcm) {
  const aggregate = {
    sentCount: webPush.sentCount + fcm.sentCount,
    recipientCount: webPush.recipientCount + fcm.recipientCount,
    invalidRecipientCount: webPush.invalidRecipientCount + fcm.invalidRecipientCount,
    retryableFailureCount: webPush.retryableFailureCount + fcm.retryableFailureCount,
    permanentFailureCount: webPush.permanentFailureCount + fcm.permanentFailureCount,
    channels: { webPush, fcm },
  };
  return { outcome: classifyDeliveryOutcome(aggregate), ...aggregate };
}
