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

    await sendPushToUser(env, 77, payload);

    assert.deepEqual(sent.map((item) => item.token), ["valid-token", "expired-token"]);
    assert.deepEqual(sent.map((item) => item.payload), [payload, payload]);
    assert.deepEqual(disabled, ["expired-token"]);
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
    });
    const env = {
      DB: {
        prepare: (sql) => ({
          bind: (...roles) => ({
            all: async () => {
              assert.match(sql, /user_workspace_roles/);
              assert.deepEqual(roles, ["admin", "operations_manager"]);
              return {
                results: [
                  { id: 1, target_role: "admin" },
                  { id: 1, target_role: "operations_manager" },
                  { id: 2, target_role: "operations_manager" },
                ],
              };
            },
          }),
        }),
      },
    };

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
    });
    const env = {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              throw new Error("Request failed");
            },
          }),
        }),
      },
    };

    const body = await helpers.buildTechnicianTaskNotificationBody(
      env,
      44,
      "Order 13083 assigned.",
      "2026-07-29"
    );

    assert.equal(body, "Order 13083 assigned.");
  });
});
