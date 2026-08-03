import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  handleQueueReadinessProbe,
  queueReadinessReceiptKey,
} from "../src/services/queueReadinessService.js";

function createMessage(body, attempts = 1) {
  return {
    body,
    attempts,
    acknowledgements: 0,
    retries: [],
    ack() {
      this.acknowledgements += 1;
    },
    retry(options) {
      this.retries.push(options);
    },
  };
}

describe("queue readiness service", () => {
  it("ignores ordinary queue messages", async () => {
    const message = createMessage({ type: "assignmentPush" });
    assert.equal(await handleQueueReadinessProbe(message, { ENVIRONMENT: "staging" }), false);
    assert.equal(message.acknowledgements, 0);
    assert.deepEqual(message.retries, []);
  });

  it("forces the first Staging attempt through the retry path", async () => {
    const message = createMessage({
      type: "readinessProbe",
      probeId: "readiness-12345678",
      failUntilAttempt: 1,
    });

    assert.equal(await handleQueueReadinessProbe(message, { ENVIRONMENT: "staging" }), true);
    assert.equal(message.acknowledgements, 0);
    assert.deepEqual(message.retries, [{ delaySeconds: 1 }]);
  });

  it("writes a bounded receipt and acknowledges the recovered attempt", async () => {
    const writes = [];
    const message = createMessage({
      type: "readinessProbe",
      probeId: "readiness-12345678",
      failUntilAttempt: 1,
    }, 2);
    const env = {
      ENVIRONMENT: "staging",
      LICENSE_KV: {
        async put(...args) {
          writes.push(args);
        },
      },
    };

    assert.equal(await handleQueueReadinessProbe(message, env), true);
    assert.equal(message.acknowledgements, 1);
    assert.deepEqual(message.retries, []);
    assert.equal(writes[0][0], queueReadinessReceiptKey("readiness-12345678"));
    assert.equal(writes[0][2].expirationTtl, 600);
    assert.deepEqual(JSON.parse(writes[0][1]), {
      ok: true,
      probeId: "readiness-12345678",
      attempt: 2,
      recoveredAfterRetry: true,
      completedAt: JSON.parse(writes[0][1]).completedAt,
    });
  });

  it("never writes a readiness receipt outside Staging", async () => {
    let wrote = false;
    const message = createMessage({
      type: "readinessProbe",
      probeId: "readiness-12345678",
    });
    const env = {
      ENVIRONMENT: "production",
      LICENSE_KV: { async put() { wrote = true; } },
    };

    assert.equal(await handleQueueReadinessProbe(message, env), true);
    assert.equal(message.acknowledgements, 1);
    assert.equal(wrote, false);
  });

  it("retries when the receipt cannot be persisted", async () => {
    const message = createMessage({
      type: "readinessProbe",
      probeId: "readiness-12345678",
    }, 2);
    const env = {
      ENVIRONMENT: "staging",
      LICENSE_KV: { async put() { throw new Error("temporary KV failure"); } },
    };

    assert.equal(await handleQueueReadinessProbe(message, env), true);
    assert.equal(message.acknowledgements, 0);
    assert.deepEqual(message.retries, [{ delaySeconds: 5 }]);
  });
});
