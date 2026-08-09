import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildAssignmentRequestContext,
  dispatchAssignmentPushOutbox,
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

  it("dispatches 205 outbox IDs as 100, 100, and 5 ID-only messages", async () => {
    const batches = [];
    const recorded = [];
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          batches.push(messages);
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued({ outboxIds }) {
          recorded.push(outboxIds);
          return { recordedCount: outboxIds.length };
        },
      },
    };
    const outboxIds = Array.from({ length: 205 }, (_, index) => index + 1);

    const result = await dispatchAssignmentPushOutbox(env, {
      outboxIds,
      requestId: "phase3-request",
    }, database);

    assert.deepEqual(result, {
      status: "complete",
      consideredCount: 205,
      enqueuedCount: 205,
      recordedCount: 205,
      pendingCount: 0,
      failedBatchIndex: null,
      failedStage: null,
    });
    assert.deepEqual(batches.map((batch) => batch.length), [100, 100, 5]);
    assert.deepEqual(recorded.map((ids) => ids.length), [100, 100, 5]);
    assert.deepEqual(batches[0][0].body, {
      type: "assignmentPushOutbox",
      outboxId: 1,
      requestId: "phase3-request",
    });
  });

  it("records only the first successful chunk and stops after a later Queue failure", async () => {
    const batches = [];
    const recorded = [];
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          batches.push(messages);
          if (batches.length === 2) throw new Error("Queue unavailable");
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued({ outboxIds }) {
          recorded.push(outboxIds);
          return { recordedCount: outboxIds.length };
        },
      },
    };

    const result = await dispatchAssignmentPushOutbox(env, {
      outboxIds: Array.from({ length: 205 }, (_, index) => index + 1),
    }, database);

    assert.deepEqual(batches.map((batch) => batch.length), [100, 100]);
    assert.deepEqual(recorded.map((ids) => ids.length), [100]);
    assert.deepEqual(result, {
      status: "partial",
      consideredCount: 205,
      enqueuedCount: 100,
      recordedCount: 100,
      pendingCount: 105,
      failedBatchIndex: 1,
      failedStage: "queue",
    });
  });

  it("reports unavailable and keeps all work pending when Queue binding is absent", async () => {
    let recordCalls = 0;
    const database = {
      operations: {
        async recordAssignmentPushEnqueued() {
          recordCalls += 1;
        },
      },
    };

    const result = await dispatchAssignmentPushOutbox({}, { outboxIds: [1, 2, 3] }, database);

    assert.deepEqual(result, {
      status: "unavailable",
      consideredCount: 3,
      enqueuedCount: 0,
      recordedCount: 0,
      pendingCount: 3,
      failedBatchIndex: null,
      failedStage: "queue",
    });
    assert.equal(recordCalls, 0);
  });

  it("sanitizes and deduplicates positive safe IDs before applying the 500 cap", async () => {
    const sentIds = [];
    const database = {
      operations: {
        async recordAssignmentPushEnqueued() {},
      },
    };
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          sentIds.push(...messages.map((message) => message.body.outboxId));
        },
      },
    };
    const noisyIds = [0, -1, 1.2, "invalid", null, 1, "2", 2, 1, ...Array.from({ length: 600 }, (_, i) => i + 3)];

    const result = await dispatchAssignmentPushOutbox(env, { outboxIds: noisyIds }, database);

    assert.equal(result.consideredCount, 500);
    assert.equal(result.enqueuedCount, 500);
    assert.equal(new Set(sentIds).size, 500);
    assert.deepEqual(sentIds.slice(0, 4), [1, 2, 3, 4]);
    assert.equal(sentIds.at(-1), 500);
  });

  it("considers at most 500 rows when the database returns 501", async () => {
    const sentIds = [];
    const database = {
      operations: {
        async listPendingAssignmentPushOutbox({ limit }) {
          assert.equal(limit, 500);
          return Array.from({ length: 501 }, (_, index) => ({ outboxId: index + 1 }));
        },
        async recordAssignmentPushEnqueued() {},
      },
    };
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          sentIds.push(...messages.map((message) => message.body.outboxId));
        },
      },
    };

    const result = await dispatchAssignmentPushOutbox(env, {}, database);

    assert.equal(result.consideredCount, 500);
    assert.equal(result.enqueuedCount, 500);
    assert.equal(sentIds.includes(501), false);
  });

  it("rethrows a missing bookkeeping RPC after Queue acceptance", async () => {
    let sendCalls = 0;
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch() {
          sendCalls += 1;
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued() {
          const error = new Error("Required assignment transaction RPC is unavailable");
          error.code = "ASSIGNMENT_TRANSACTION_RPC_REQUIRED";
          throw error;
        },
      },
    };

    await assert.rejects(
      dispatchAssignmentPushOutbox(env, { outboxIds: [1, 2] }, database),
      (error) => error?.code === "ASSIGNMENT_TRANSACTION_RPC_REQUIRED"
    );
    assert.equal(sendCalls, 1);
  });

  it("counts Queue-accepted messages without claiming failed bookkeeping was recorded", async () => {
    const batches = [];
    let recordCalls = 0;
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(messages) {
          batches.push(messages);
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued({ outboxIds }) {
          recordCalls += 1;
          if (recordCalls === 2) throw new Error("temporary bookkeeping outage");
          return { recordedCount: outboxIds.length };
        },
      },
    };

    const result = await dispatchAssignmentPushOutbox(env, {
      outboxIds: Array.from({ length: 205 }, (_, index) => index + 1),
    }, database);

    assert.deepEqual(batches.map((batch) => batch.length), [100, 100]);
    assert.deepEqual(result, {
      status: "partial",
      consideredCount: 205,
      enqueuedCount: 200,
      recordedCount: 100,
      pendingCount: 105,
      failedBatchIndex: 1,
      failedStage: "bookkeeping",
    });
  });

  it("accepts recordedCount zero when a fast consumer already claimed the row", async () => {
    let sendCalls = 0;
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch() {
          sendCalls += 1;
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued() {
          return { recordedCount: 0 };
        },
      },
    };

    const result = await dispatchAssignmentPushOutbox(env, { outboxIds: [7] }, database);

    assert.equal(sendCalls, 1);
    assert.deepEqual(result, {
      status: "complete",
      consideredCount: 1,
      enqueuedCount: 1,
      recordedCount: 0,
      pendingCount: 0,
      failedBatchIndex: null,
      failedStage: null,
    });
  });

  it("keeps the existing assignment bridge ID-only while routes migrate to dispatcher results", async () => {
    const messages = [];
    const recorded = [];
    const env = {
      IMPORT_JOBS_QUEUE: {
        async sendBatch(batch) {
          messages.push(...batch);
        },
      },
    };
    const database = {
      operations: {
        async recordAssignmentPushEnqueued({ outboxIds }) {
          recorded.push(...outboxIds);
        },
      },
    };

    const queued = await enqueueAssignmentPushNotifications(env, [{
      orderId: 99,
      notificationId: 88,
      outboxId: 77,
      notification: { userId: 66, title: "sensitive", body: "customer data" },
    }], { requestId: "request-1" }, database);

    assert.equal(queued, 1);
    assert.deepEqual(recorded, [77]);
    assert.deepEqual(messages, [{
      body: { type: "assignmentPushOutbox", outboxId: 77, requestId: "request-1" },
    }]);
  });
});
