import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAssignmentRequestContext,
  enqueueAssignmentPushNotifications,
} from "../src/services/assignmentBatchService.js";

describe("assignment batch service", () => {
  it("builds a bounded request context from forwarded headers", () => {
    const request = new Request("https://api.example.test/api/auto-assign", {
      headers: {
        "X-Forwarded-For": "10.0.0.1, 10.0.0.2",
        "User-Agent": "VPS runner",
      },
    });

    assert.deepEqual(buildAssignmentRequestContext(request), {
      requestId: "",
      ipAddress: "10.0.0.1",
      userAgent: "VPS runner",
    });
  });

  it("queues assignment pushes in batches of at most 100 messages", async () => {
    const batches = [];
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          batches.push(messages);
        },
      },
    };
    const assignments = Array.from({ length: 205 }, (_, index) => ({
      orderId: index + 1,
      notificationId: index + 1000,
      notification: {
        userId: index + 10,
        title: "Assignment",
        body: `Order ${index + 1}`,
        kind: "assignment",
        targetRole: "technician",
      },
    }));

    const queued = await enqueueAssignmentPushNotifications(env, assignments, { requestId: "phase3-request" });

    assert.equal(queued, 205);
    assert.deepEqual(batches.map((batch) => batch.length), [100, 100, 5]);
    assert.deepEqual(batches[0][0].body, {
      type: "assignmentPush",
      requestId: "phase3-request",
      userId: 10,
      payload: {
        title: "Assignment",
        body: "Order 1",
        kind: "assignment",
        notificationId: 1000,
        relatedOrderId: 1,
        role: "technician",
      },
    });
  });

  it("does not enqueue assignments without a notification recipient", async () => {
    let called = false;
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch() {
          called = true;
        },
      },
    };

    const queued = await enqueueAssignmentPushNotifications(env, [
      { orderId: 1, notification: null },
      { orderId: 2, notification: { userId: 0 } },
    ]);

    assert.equal(queued, 0);
    assert.equal(called, false);
  });
});
