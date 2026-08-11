import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFcmSender } from "../src/services/fcmSender.js";

const serviceAccount = {
  project_id: "workmanager-9dc7f",
  client_email: "firebase-adminsdk@example.iam.gserviceaccount.com",
  private_key: "-----BEGIN PRIVATE KEY-----\ntest-only\n-----END PRIVATE KEY-----\n",
};

describe("FCM HTTP v1 sender", () => {
  it("sends a session-aware data-only Android message", async () => {
    const requests = [];
    const sender = createFcmSender({
      accessTokenProvider: async () => "test-access-token",
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        return new Response(JSON.stringify({ name: "projects/test/messages/1" }), { status: 200 });
      },
    });

    const result = await sender.sendToToken(
      { FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(serviceAccount) },
      "device-token",
      {
        notificationId: 41,
        title: "مهمة جديدة",
        body: "تم إسناد الطلب",
        kind: "assignment",
        relatedOrderId: 77,
        role: "technician",
      },
    );

    assert.deepEqual(result, { status: "sent" });
    assert.equal(requests[0].url, "https://fcm.googleapis.com/v1/projects/workmanager-9dc7f/messages:send");
    assert.equal(requests[0].init.headers.authorization, "Bearer test-access-token");
    const body = JSON.parse(requests[0].init.body);
    assert.equal(body.message.notification, undefined);
    assert.deepEqual(body.message.data, {
      notificationId: "41",
      title: "مهمة جديدة",
      body: "تم إسناد الطلب",
      kind: "assignment",
      relatedOrderId: "77",
      workspaceRole: "technician",
    });
    assert.equal(body.message.android.priority, "HIGH");
  });

  it("classifies an unregistered device token for cleanup", async () => {
    const sender = createFcmSender({
      accessTokenProvider: async () => "test-access-token",
      fetchImpl: async () => new Response(JSON.stringify({
        error: { details: [{ errorCode: "UNREGISTERED" }] },
      }), { status: 404, headers: { "content-type": "application/json" } }),
    });

    const result = await sender.sendToToken(
      { FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount },
      "expired-token",
      { title: "test" },
    );

    assert.equal(result.status, "invalid_token");
  });

  it("does not call FCM when server credentials are absent", async () => {
    let called = false;
    const sender = createFcmSender({ fetchImpl: async () => { called = true; } });

    assert.deepEqual(await sender.sendToToken({}, "device-token", {}), { status: "not_configured" });
    assert.equal(called, false);
  });

  it("classifies throttling and server failures as retryable", async () => {
    for (const status of [429, 500, 503]) {
      const sender = createFcmSender({
        accessTokenProvider: async () => "test-access-token",
        fetchImpl: async () => new Response("{}", { status }),
      });

      assert.deepEqual(
        await sender.sendToToken({ FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount }, "device-token", {}),
        { status: "retryable_failure", httpStatus: status },
      );
    }
  });

  it("classifies transport errors as retryable without exposing their message", async () => {
    const sender = createFcmSender({
      accessTokenProvider: async () => "test-access-token",
      fetchImpl: async () => {
        throw new Error("secret provider response");
      },
    });

    assert.deepEqual(
      await sender.sendToToken({ FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount }, "device-token", {}),
      { status: "retryable_failure" },
    );
  });

  it("classifies non-token client failures as permanent", async () => {
    const sender = createFcmSender({
      accessTokenProvider: async () => "test-access-token",
      fetchImpl: async () => new Response(JSON.stringify({ error: { message: "bad request" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      }),
    });

    assert.deepEqual(
      await sender.sendToToken({ FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount }, "device-token", {}),
      { status: "permanent_failure", httpStatus: 400 },
    );
  });

  it("classifies an OAuth client rejection as permanent", async () => {
    const sender = createFcmSender({
      accessTokenProvider: async () => {
        const error = new Error("credential rejected");
        error.httpStatus = 400;
        throw error;
      },
    });

    assert.deepEqual(
      await sender.sendToToken({ FIREBASE_SERVICE_ACCOUNT_JSON: serviceAccount }, "device-token", {}),
      { status: "permanent_failure", httpStatus: 400 },
    );
  });
});
