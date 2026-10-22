import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createNotificationHelpers } from "../src/services/notificationsHelpers.js";
import { createNotificationService } from "../src/services/notificationsService.js";

describe("notification service wiring", () => {
  it("listNotifications uses injected readActiveUser dependency", async () => {
    let readActiveUserCalled = false;
    const { listNotifications } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readActiveUser: async () => {
        readActiveUserCalled = true;
        return { sub: "53", role: "operations_manager" };
      },
      getDatabase: () => ({
        notifications: {
          listRowsForUser: async () => ({ results: [] }),
          getUnreadCountForUser: async () => ({ unread_count: 0 }),
        },
      }),
    });

    const response = await listNotifications(new Request("https://example.test/api/notifications"), {});
    const body = await response.json();

    assert.equal(readActiveUserCalled, true);
    assert.equal(response.status, 200);
    assert.deepEqual(body, { notifications: [], unreadCount: 0 });
  });

  it("listNotifications queries notifications for the active workspace role", async () => {
    const calls = [];
    const { listNotifications } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readActiveUser: async () => ({
        sub: "77",
        role: "technician",
        workspaceRoles: ["operations_manager", "technician"],
      }),
      getDatabase: () => ({
        notifications: {
          listRowsForUser: async (params) => {
            calls.push(["list", params]);
            return { results: [] };
          },
          getUnreadCountForUser: async (params) => {
            calls.push(["unread", params]);
            return { unread_count: 0 };
          },
        },
      }),
    });

    await listNotifications(new Request("https://example.test/api/notifications"), {});

    assert.deepEqual(calls, [
      ["list", { userId: 77, role: "technician", sinceId: 0 }],
      ["unread", { userId: 77, role: "technician" }],
    ]);
  });

  it("marks a notification through the configured database adapter with user and role scope", async () => {
    const calls = [];
    const { markNotificationRead } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readActiveUser: async () => ({ sub: "77", role: "technician" }),
      getDatabase: () => ({
        notifications: {
          markReadForUser: async (params) => calls.push(params),
        },
      }),
    });

    const response = await markNotificationRead(
      new Request("https://example.test/api/notifications/15/read", { method: "PUT" }),
      "15",
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{ notificationId: 15, userId: 77, role: "technician" }]);
  });

  it("rejects an invalid notification id before database work", async () => {
    let databaseRead = false;
    const { markNotificationRead } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readActiveUser: async () => ({ sub: "77", role: "technician" }),
      getDatabase: () => {
        databaseRead = true;
        return {};
      },
    });

    const response = await markNotificationRead(
      new Request("https://example.test/api/notifications/nope/read", { method: "PUT" }),
      "nope",
      {},
    );

    assert.equal(response.status, 400);
    assert.equal(databaseRead, false);
  });

  it("registers an FCM token for the authenticated user and active role", async () => {
    const calls = [];
    const { registerFcmDeviceToken } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readJson: async (request) => request.json(),
      readActiveUser: async () => ({ sub: "77", role: "technician" }),
      getDatabase: () => ({
        notifications: {
          upsertFcmDeviceToken: async (params) => calls.push(params),
        },
      }),
    });

    const response = await registerFcmDeviceToken(
      new Request("https://example.test/api/notifications/fcm-token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "firebase-registration-token-long-enough", installationId: "install-1" }),
      }),
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(calls, [{
      token: "firebase-registration-token-long-enough",
      userId: 77,
      role: "technician",
      installationId: "install-1",
    }]);
  });

  it("rejects FCM token registration without an authenticated user", async () => {
    const { registerFcmDeviceToken } = createNotificationService({
      json: (body, status) => new Response(JSON.stringify(body), { status }),
      readActiveUser: async () => null,
    });

    const response = await registerFcmDeviceToken(
      new Request("https://example.test/api/notifications/fcm-token", { method: "POST" }),
      {},
    );

    assert.equal(response.status, 401);
  });

  it("delivers user notifications through FCM and disables expired tokens", async () => {
    const sent = [];
    const disabled = [];
    const { sendPushToUser } = createNotificationService({
      getWorkspacePathForRole: () => "/operations",
      getDatabase: () => ({
        notifications: {
          listFcmDeviceTokensForUser: async (params) => {
            assert.deepEqual(params, { userId: 77, role: "technician" });
            return { results: [{ token: "valid-token" }, { token: "expired-token" }] };
          },
          disableFcmDeviceToken: async ({ token }) => disabled.push(token),
        },
      }),
      fcmSender: {
        sendToToken: async (env, token, payload) => {
          sent.push({ env, token, payload });
          return { status: token === "expired-token" ? "invalid_token" : "sent" };
        },
      },
    });
    const env = { DB: {} };
    const payload = { title: "مهمة", role: "technician" };

    const result = await sendPushToUser(env, 77, payload);

    assert.deepEqual(sent.map((item) => item.token), ["valid-token", "expired-token"]);
    assert.deepEqual(sent.map((item) => item.payload), [payload, payload]);
    assert.deepEqual(disabled, ["expired-token"]);
    assert.equal(result.outcome, "delivered");
    assert.equal(result.sentCount, 1);
    assert.equal(result.invalidRecipientCount, 1);
  });

  it("reports no recipients when neither delivery channel has registrations", async () => {
    const { service, env } = createAggregateNotificationFixture();

    const result = await service.sendPushToUser(env, 77, { role: "technician" });

    assert.equal(result.outcome, "no_recipients");
    assert.equal(result.recipientCount, 0);
    assert.equal(result.sentCount, 0);
  });

  it("reports retryable failure when no channel sends and one recipient can be retried", async () => {
    const { service, env } = createAggregateNotificationFixture({
      fcmStatuses: ["retryable_failure"],
    });

    const result = await service.sendPushToUser(env, 77, { role: "technician" });

    assert.equal(result.outcome, "retryable_failure");
    assert.equal(result.retryableFailureCount, 1);
    assert.equal(result.sentCount, 0);
  });

  it("reports permanent failure when every recipient is invalid or permanently rejected", async () => {
    const { service, env, disabled } = createAggregateNotificationFixture({
      webStatuses: ["invalid_token"],
      fcmStatuses: ["permanent_failure", "invalid_token"],
    });

    const result = await service.sendPushToUser(env, 77, { role: "technician" });

    assert.equal(result.outcome, "permanent_failure");
    assert.equal(result.invalidRecipientCount, 2);
    assert.equal(result.permanentFailureCount, 1);
    assert.deepEqual(disabled, ["web-1", "fcm-1"]);
  });

  it("keeps channel failures in the summary when another channel delivers", async () => {
    const { service, env } = createAggregateNotificationFixture({
      webStatuses: ["sent"],
      fcmStatuses: ["retryable_failure"],
    });

    const result = await service.sendPushToUser(env, 77, { role: "technician" });

    assert.equal(result.outcome, "delivered");
    assert.equal(result.sentCount, 1);
    assert.equal(result.retryableFailureCount, 1);
    assert.equal(result.channels.webPush.sentCount, 1);
    assert.equal(result.channels.fcm.retryableFailureCount, 1);
  });

  it("keeps registered recipients retryable while both providers are not configured", async () => {
    const { service, env } = createAggregateNotificationFixture({
      webStatuses: ["sent"],
      fcmStatuses: ["not_configured"],
      providersConfigured: false,
    });

    const result = await service.sendPushToUser(env, 77, { role: "technician" });

    assert.equal(result.outcome, "retryable_failure");
    assert.equal(result.recipientCount, 2);
    assert.equal(result.retryableFailureCount, 2);
    assert.equal(result.permanentFailureCount, 0);
    assert.equal(result.channels.webPush.outcome, "not_configured");
    assert.equal(result.channels.fcm.outcome, "not_configured");
  });

  it("notifyUsersByRoles targets every active workspace role match", async () => {
    const created = [];
    const helpers = createNotificationHelpers({
      normalizeRoleList: (roles = []) => Array.from(new Set((Array.isArray(roles) ? roles : [roles]).filter(Boolean))),
      normalizeServerRole: (role) => String(role || "").trim(),
      isMissingUserWorkspaceRolesTableError: () => false,
      getRiyadhTodayString: () => "2026-07-14",
      shiftRiyadhDateString: (date) => date,
      createNotificationRecord: async (env, userId, title, body, kind, relatedOrderId, targetRole) => {
        created.push({ userId, title, body, kind, relatedOrderId, targetRole });
      },
      sendPushToUser: async () => {},
      getDatabase: () => ({
        notifications: {
          listActiveUsersByRoles: async ({ roles }) => {
            assert.deepEqual(roles, ["admin", "operations_manager"]);
            return {
              results: [
                { id: 1, target_role: "admin" },
                { id: 1, target_role: "operations_manager" },
                { id: 2, target_role: "operations_manager" },
              ],
            };
          },
        },
      }),
    });
    const env = {};

    await helpers.notifyUsersByRoles(env, ["admin", "operations_manager"], "Title", "Body", 42, "status_update");

    assert.deepEqual(created, [
      { userId: 1, title: "Title", body: "Body", kind: "status_update", relatedOrderId: 42, targetRole: "admin" },
      { userId: 1, title: "Title", body: "Body", kind: "status_update", relatedOrderId: 42, targetRole: "operations_manager" },
      { userId: 2, title: "Title", body: "Body", kind: "status_update", relatedOrderId: 42, targetRole: "operations_manager" },
    ]);
  });

  it("buildTechnicianTaskNotificationBody keeps the assignment message when summary lookup fails", async () => {
    const helpers = createNotificationHelpers({
      getRiyadhTodayString: () => "2026-07-29",
      shiftRiyadhDateString: () => "2026-07-30",
      getDatabase: () => {
        throw new Error("Request failed");
      },
    });
    const env = {};

    const body = await helpers.buildTechnicianTaskNotificationBody(
      env,
      44,
      "Order 13083 assigned.",
      "2026-07-29"
    );

    assert.equal(body, "Order 13083 assigned.");
  });
});

function createAggregateNotificationFixture({ webStatuses = [], fcmStatuses = [], providersConfigured = true } = {}) {
  const disabled = [];
  const webRows = webStatuses.map((status, index) => ({
    id: index + 1,
    endpoint: `https://push.example.test/${index}`,
    p256dh: `key-${index}`,
    auth: `auth-${index}`,
    role: "technician",
    status,
  }));
  const fcmRows = fcmStatuses.map((status, index) => ({ token: `fcm-${index}`, status }));
  const env = {
    WEB_PUSH_PUBLIC_KEY: providersConfigured ? "public" : "",
    WEB_PUSH_PRIVATE_KEY: providersConfigured ? "private" : "",
    WEB_PUSH_CONTACT_EMAIL: providersConfigured ? "ops@example.test" : "",
  };
  const service = createNotificationService({
    getWorkspacePathForRole: () => "/technician",
    webpushImpl: {
      setVapidDetails: () => {},
      sendNotification: async ({ endpoint }) => {
        const row = webRows.find((item) => item.endpoint === endpoint);
        if (row?.status === "sent") return { statusCode: 201 };
        const error = new Error("provider detail must stay private");
        error.statusCode = row?.status === "invalid_token" ? 410
          : row?.status === "retryable_failure" ? 503
            : 400;
        throw error;
      },
    },
    getDatabase: () => ({
      notifications: {
        listPushSubscriptions: async () => ({ results: webRows }),
        deletePushSubscription: async ({ id }) => disabled.push(`web-${id}`),
        listFcmDeviceTokensForUser: async () => ({ results: fcmRows }),
        disableFcmDeviceToken: async ({ token }) => disabled.push(token),
      },
    }),
    fcmSender: {
      sendToToken: async (_env, token) => ({ status: fcmRows.find((item) => item.token === token)?.status }),
    },
  });
  return { service, env, disabled };
}


describe("operational notification delivery", () => {
  it("does not raise a new-task arrival for an already terminal imported order", async () => {
    const helpers = createNotificationHelpers({
      getDatabase: () => { throw new Error('Terminal arrivals must not notify'); },
    });
    for (const status of ['completed', 'canceled', 'returned', 'refunded']) {
      await helpers.notifyOperationsManagersAboutNewOrder({}, { status, preferredDate: '2026-10-22' }, 7);
    }
  });
  it("queues durable notifications without a second direct push", async () => {
    const calls = [];
    const helpers = createNotificationHelpers({
      createNotificationRecord: async () => ({ lastRowId: 7, outboxId: 8 }),
      dispatchNotificationPush: async (_env, input) => calls.push(input),
      sendPushToUser: async () => { throw new Error("Direct send duplicates the outbox"); },
    });
    await helpers.createNotification({}, 3, "Today task", "SO-7", "new_order_today", 4, "operations_manager");
    assert.deepEqual(calls, [{ outboxIds: [8] }]);
  });

  it("keeps the durable record recoverable when queue dispatch throws", async () => {
    const helpers = createNotificationHelpers({
      createNotificationRecord: async () => ({ lastRowId: 7, outboxId: 8 }),
      dispatchNotificationPush: async () => { throw new Error("Queue unavailable"); },
      sendPushToUser: async () => { throw new Error("Should not send directly"); },
    });
    await helpers.createNotification({}, 3, "Task", "SO-7");
  });

  it("rejects anonymous device subscriptions", async () => {
    const service = createNotificationService({
      readJson: async () => ({ endpoint: 'https://example.test/push', keys: { p256dh: 'key', auth: 'auth' } }),
      readActiveUser: async () => null,
      json: (body, status) => Response.json(body, { status }),
      getDatabase: () => { throw new Error('Must not store an anonymous subscription'); },
    });
    const response = await service.subscribe(new Request('https://example.test/api/notifications/subscribe'), {});
    assert.equal(response.status, 401);
  });
});

it('sends the canonical SO ID and English assignment text through both device channels', async () => {
  const payloads = [];
  const service = createNotificationService({
    getWorkspacePathForRole: () => '/technician',
    webpushImpl: { setVapidDetails() {}, sendNotification: async (_subscription, message) => { payloads.push(JSON.parse(message)); return { statusCode: 201 }; } },
    getDatabase: () => ({ notifications: {
      getOrderPushReference: async ({ orderId }) => { assert.equal(orderId, 42); return { external_order_id: '987654321', request_number: 'REQUEST-42' }; },
      listPushSubscriptions: async () => ({ results: [{ endpoint: 'https://push.example.test/fixture', p256dh: 'fixture', auth: 'fixture' }] }),
      listFcmDeviceTokensForUser: async () => ({ results: [{ token: 'fixture-token' }] }),
    } }),
    fcmSender: { sendToToken: async (_env, _token, payload) => { payloads.push(payload); return { status: 'sent' }; } },
  });
  const result = await service.sendPushToUser({ WEB_PUSH_PUBLIC_KEY: 'fixture-public', WEB_PUSH_PRIVATE_KEY: 'fixture-private' }, 7, { kind: 'assignment', title: 'طلب جديد', body: 'طلب 42', relatedOrderId: 42 });
  assert.equal(result.outcome, 'delivered');
  assert.equal(payloads.length, 2);
  for (const payload of payloads) {
    assert.match(payload.body, /SO ID 987654321/);
    assert.doesNotMatch(payload.body, /REQUEST-42|[ء-ي]/);
  }
});
