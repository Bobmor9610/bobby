import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handleAssignmentPushOutboxMessage,
  handleLegacyAssignmentPushMessage,
  scheduleAssignmentPushOutboxReplay,
} from "../src/services/assignmentPushOutboxService.js";

describe("assignment push outbox consumer", () => {
  it("retries a duplicate leased message, then a terminal replay, without a second provider send", async () => {
    const provider = deferred();
    let claimNumber = 0;
    let providerCalls = 0;
    const fixture = createFixture({
      claim: async () => {
        claimNumber += 1;
        if (claimNumber === 1) return claimedRow({ attemptCount: 1 });
        if (claimNumber === 2) return { claimed: false, reason: "leased" };
        return { claimed: false, reason: "terminal" };
      },
      sendPushToUser: async () => {
        providerCalls += 1;
        return provider.promise;
      },
    });

    const first = handleAssignmentPushOutboxMessage(fixture.message(), {}, fixture.deps);
    await Promise.resolve();
    const duplicate = fixture.message();
    await handleAssignmentPushOutboxMessage(duplicate, {}, fixture.deps);
    assert.deepEqual(duplicate.decisions, [["retry", { delaySeconds: 30 }]]);

    provider.resolve(delivery("delivered", { sentCount: 1, recipientCount: 1 }));
    await first;
    const replay = fixture.message();
    await handleAssignmentPushOutboxMessage(replay, {}, fixture.deps);

    assert.equal(providerCalls, 1);
    assert.deepEqual(replay.decisions, [["ack"]]);
  });

  it("expires an old queued claim before a provider call, even without the replay scanner", async () => {
    let calls = 0;
    const fixture = createFixture({
      claim: async () => ({ ...claimedRow(), createdAt: '2026-11-01T00:00:00Z' }),
      sendPushToUser: async () => { calls++; return delivery('delivered', { sentCount: 1 }); },
      finishResult: { status: 'failed_permanent', attemptCount: 1 },
    });
    const message = fixture.message();
    await handleAssignmentPushOutboxMessage(message, {}, { ...fixture.deps, now: () => Date.parse('2026-11-15T00:00:00Z') });
    assert.equal(calls, 0);
    assert.equal(fixture.finishes[0].outcome, 'permanent_failure');
    assert.match(fixture.finishes[0].error, /expired.*24h/i);
    assert.deepEqual(message.decisions, [['ack']]);
  });

  it("finishes a delivered row with the matching lease before acknowledging", async () => {
    const fixture = createFixture({ delivery: delivery("delivered", { sentCount: 1, recipientCount: 2 }) });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(fixture.sequence, ["claim", "provider", "finish:delivered", "ack"]);
    assert.equal(fixture.finishes[0].leaseToken, "lease-1");
    assert.equal(fixture.finishes[0].deliverySummary.sentCount, 1);
  });

  it("records no recipients as terminal before acknowledging", async () => {
    const fixture = createFixture({ delivery: delivery("no_recipients") });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(fixture.sequence, ["claim", "provider", "finish:no_recipients", "ack"]);
  });

  it("releases a retryable failure and retries exactly once", async () => {
    const fixture = createFixture({
      delivery: delivery("retryable_failure", { retryableFailureCount: 2, recipientCount: 2 }),
      finishResult: { outboxId: 700, status: "pending", attemptCount: 2 },
    });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(fixture.sequence, ["claim", "provider", "finish:retry", "retry"]);
    assert.deepEqual(message.decisions, [["retry", { delaySeconds: 60 }]]);
    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_delivered"), false);
  });

  it("releases and retries when the provider throws without persisting or logging provider detail", async () => {
    const fixture = createFixture({
      sendPushToUser: async () => {
        fixture.sequence.push("provider");
        throw new Error("token-and-endpoint-secret");
      },
      finishResult: { outboxId: 700, status: "pending", attemptCount: 2 },
    });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(message.decisions, [["retry", { delaySeconds: 60 }]]);
    assert.equal(fixture.finishes[0].error, "push delivery failed before classification");
    assert.doesNotMatch(JSON.stringify(fixture.logs), /token-and-endpoint-secret/u);
    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_delivered"), false);
  });

  it("does not log all-provider failure as delivered", async () => {
    const fixture = createFixture({
      delivery: delivery("retryable_failure", { retryableFailureCount: 2, recipientCount: 2 }),
      finishResult: { outboxId: 700, status: "pending", attemptCount: 3 },
    });

    await handleAssignmentPushOutboxMessage(fixture.message(), {}, fixture.deps);

    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_delivered"), false);
    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_retry_scheduled"), true);
  });

  it("keeps a not-configured delivery pending instead of acknowledging it", async () => {
    const fixture = createFixture({
      delivery: delivery("not_configured", { recipientCount: 2 }),
      finishResult: { outboxId: 700, status: "pending", attemptCount: 2 },
    });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.equal(fixture.finishes[0].outcome, "retry");
    assert.deepEqual(message.decisions, [["retry", { delaySeconds: 60 }]]);
  });

  it("acknowledges an attempt-eight retry after the database marks it permanently failed", async () => {
    const fixture = createFixture({
      claim: async () => claimedRow({ attemptCount: 8 }),
      delivery: delivery("retryable_failure", { retryableFailureCount: 1, recipientCount: 1 }),
      finishResult: { outboxId: 700, status: "failed_permanent", attemptCount: 8 },
    });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(message.decisions, [["ack"]]);
    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_failed_permanent"), true);
  });

  it("retries when finishing loses the lease and never acknowledges delivery", async () => {
    const fixture = createFixture({ delivery: delivery("delivered", { sentCount: 1, recipientCount: 1 }), finishResult: null });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.deepEqual(message.decisions, [["retry", { delaySeconds: 30 }]]);
    assert.equal(fixture.logs.some((entry) => entry.event === "assignment_push_delivered"), false);
  });

  it("acks an exhausted final lease without a ninth provider call", async () => {
    let providerCalls = 0;
    const fixture = createFixture({
      claim: async () => ({ claimed: false, reason: "exhausted" }),
      sendPushToUser: async () => { providerCalls += 1; },
    });
    const message = fixture.message();

    await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);

    assert.equal(providerCalls, 0);
    assert.deepEqual(message.decisions, [["ack"]]);
  });
});

describe("assignment push compatibility and replay", () => {
  it("keeps a legacy retryable message pending and never emits a delivered event", async () => {
    const decisions = [];
    const logs = [];
    const message = {
      attempts: 1,
      body: { type: "assignmentPush", userId: 77, requestId: "req", payload: { title: "private" } },
      ack: () => decisions.push(["ack"]),
      retry: (options) => decisions.push(["retry", options]),
    };

    await handleLegacyAssignmentPushMessage(message, {}, {
      sendPushToUser: async () => delivery("retryable_failure", { retryableFailureCount: 1, recipientCount: 1 }),
      logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) },
    });

    assert.deepEqual(decisions, [["retry", { delaySeconds: 60 }]]);
    assert.equal(logs.some((entry) => entry.event === "assignment_push_delivered"), false);
    assert.doesNotMatch(JSON.stringify(logs), /private/u);
  });

  it("keeps a legacy not-configured message pending without a delivered event", async () => {
    const decisions = [];
    const logs = [];
    const message = {
      attempts: 1,
      body: { type: "assignmentPush", userId: 77, requestId: "req", payload: {} },
      ack: () => decisions.push(["ack"]),
      retry: (options) => decisions.push(["retry", options]),
    };

    await handleLegacyAssignmentPushMessage(message, {}, {
      sendPushToUser: async () => delivery("not_configured", { recipientCount: 1 }),
      logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) },
    });

    assert.deepEqual(decisions, [["retry", { delaySeconds: 60 }]]);
    assert.equal(logs.some((entry) => entry.event === "assignment_push_delivered"), false);
  });

  it("schedules one bounded replay promise with limit 500", async () => {
    const waits = [];
    const calls = [];
    const ctx = { waitUntil: (promise) => waits.push(promise) };

    scheduleAssignmentPushOutboxReplay(ctx, {}, {
      dispatch: async (_env, options) => {
        calls.push(options);
        return { status: "complete" };
      },
      logger: { error: () => {} },
    });
    await Promise.all(waits);

    assert.equal(waits.length, 1);
    assert.deepEqual(calls, [{ limit: 500 }]);
  });
});

function createFixture({
  claim = async () => claimedRow(),
  delivery: deliveryResult = delivery("delivered", { sentCount: 1, recipientCount: 1 }),
  sendPushToUser,
  finishResult = { outboxId: 700, status: "delivered", attemptCount: 1 },
} = {}) {
  const sequence = [];
  const finishes = [];
  const logs = [];
  const database = {
    operations: {
      claimAssignmentPushOutbox: async (params) => {
        sequence.push("claim");
        return claim(params);
      },
      finishAssignmentPushOutbox: async (params) => {
        finishes.push(params);
        sequence.push(`finish:${params.outcome}`);
        return finishResult;
      },
    },
  };
  const fixture = {
    sequence,
    finishes,
    logs,
    message: () => {
      const decisions = [];
      return {
        attempts: 1,
        body: { type: "assignmentPushOutbox", outboxId: 700, requestId: "request-1" },
        decisions,
        ack: () => { decisions.push(["ack"]); sequence.push("ack"); },
        retry: (options) => { decisions.push(["retry", options]); sequence.push("retry"); },
      };
    },
  };
  fixture.deps = {
    database,
    randomUUID: () => "lease-1",
    sendPushToUser: sendPushToUser || (async () => {
      sequence.push("provider");
      return deliveryResult;
    }),
    logger: { info: (entry) => logs.push(entry), error: (entry) => logs.push(entry) },
  };
  return fixture;
}

function claimedRow({ attemptCount = 1 } = {}) {
  return {
    claimed: true,
    outboxId: 700,
    notificationId: 90,
    userId: 77,
    payload: { title: "private", relatedOrderId: 42 },
    attemptCount,
    leaseToken: "lease-1",
  };
}

function delivery(outcome, overrides = {}) {
  return {
    outcome,
    sentCount: 0,
    recipientCount: 0,
    invalidRecipientCount: 0,
    retryableFailureCount: 0,
    permanentFailureCount: 0,
    channels: {
      webPush: { outcome: "no_recipients", sentCount: 0, recipientCount: 0, invalidRecipientCount: 0, retryableFailureCount: 0, permanentFailureCount: 0 },
      fcm: { outcome: "no_recipients", sentCount: 0, recipientCount: 0, invalidRecipientCount: 0, retryableFailureCount: 0, permanentFailureCount: 0 },
    },
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

it('expires a delayed push without contacting a provider or deleting its inbox record', async () => {
  const fixture = createFixture({
    claim: async () => ({ ...claimedRow(), createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() }),
    sendPushToUser: async () => { throw new Error('Expired push must never be sent'); },
    finishResult: { status: 'failed_permanent' },
  });
  const message = fixture.message();
  await handleAssignmentPushOutboxMessage(message, {}, fixture.deps);
  assert.equal(fixture.finishes[0].outcome, 'permanent_failure');
  assert.match(fixture.finishes[0].error, /expired/);
  assert.deepEqual(message.decisions, [['ack']]);
});
