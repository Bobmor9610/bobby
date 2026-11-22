import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { webcrypto } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { dispatchAssignmentPushOutbox } from "../src/services/assignmentBatchService.js";

// Use the same real Worker entry on Node 18+, replacing only Cloudflare host classes.
// The loader is scoped to a child so it cannot affect other test suites.
if (!process.env.RENTIT_OUTBOX_RUNTIME_CHILD) {
  it("Worker queue runtime integration", () => {
    const loader = `export async function resolve(specifier, context, nextResolve) {
      if (specifier === "cloudflare:email" || specifier === "cloudflare:workers") {
        return { url: "data:text/javascript," + encodeURIComponent(
          "export class EmailMessage {} export class DurableObject {}"
        ), shortCircuit: true };
      }
      return nextResolve(specifier, context);
    }`;
    const childEnv = { ...process.env, RENTIT_OUTBOX_RUNTIME_CHILD: "1" };
    delete childEnv.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, [
      "--experimental-loader", "data:text/javascript," + encodeURIComponent(loader),
      "--test", fileURLToPath(import.meta.url),
    ], { env: childEnv, encoding: "utf8", timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /tests 8/, "all eight child regressions must execute");
  });
} else {
globalThis.crypto ||= webcrypto;
const { default: application } = await import("../src/index.js");
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const env = {
  DB_PROVIDER: "supabase", SUPABASE_API_MODE: "test",
  SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "test-only",
};
// Outbox assertions exclude the independently tested 09:00/15:00 Riyadh digest.
// An empty event used wall-clock time and changed the task count in those slots.
const replayEvent = { scheduledTime: Date.parse("2026-11-13T07:05:00.000Z") };
function message(outboxId = 7) {
  const decisions = [];
  return { body: { type: "assignmentPushOutbox", outboxId }, decisions,
    ack() { decisions.push("ack"); }, retry(options) { decisions.push(["retry", options]); } };
}

it("actual application queue claims and finishes the Supabase outbox before acknowledging", async () => {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(String(input)).pathname.split("/").pop();
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ path, body });
    if (path === "claim_assignment_push_outbox") {
      assert.deepEqual(Object.keys(body).sort(), ["p_lease_seconds", "p_lease_token", "p_outbox_id"]);
      assert.equal(init.method, "POST");
      assert.equal(body.p_outbox_id, 7);
      assert.equal(body.p_lease_seconds, 120);
      assert.match(body.p_lease_token, /^[a-f0-9-]{36}$/);
      return Response.json({ claimed: true, outboxId: 7, userId: 42, leaseToken: body.p_lease_token, payload: {} });
    }
    if (path === "finish_assignment_push_outbox") {
      assert.deepEqual(queued.decisions, [], "must finish persistence before ack");
      assert.deepEqual(Object.keys(body).sort(), ["p_delivery_summary", "p_error", "p_lease_token", "p_outbox_id", "p_outcome", "p_retry_delay_seconds"]);
      assert.equal(body.p_outbox_id, 7);
      assert.equal(body.p_error, "");
      assert.equal(body.p_delivery_summary.outcome, "no_recipients");
      assert.equal(body.p_delivery_summary.recipientCount, 0);
      assert.equal(body.p_outcome, "no_recipients");
      assert.equal(body.p_lease_token, calls[0].body.p_lease_token);
      assert.equal(body.p_retry_delay_seconds, 60);
      return Response.json({ status: "no_recipients", attemptCount: 1 });
    }
    assert.ok(["push_subscriptions", "fcm_device_tokens"].includes(path), `unexpected fetch: ${path}`);
    assert.equal(new URL(String(input)).searchParams.get("user_id"), "eq.42");
    assert.equal(init.method, "GET");
    return Response.json([]);
  };
  const queued = message();
  await application.queue({ messages: [queued] }, env);
  assert.deepEqual(queued.decisions, ["ack"]);
  assert.equal(calls[0].path, "claim_assignment_push_outbox");
  assert.equal(calls.at(-1).path, "finish_assignment_push_outbox");
});

it("actual queue retries failed claims and unsupported D1 instead of silently acknowledging", async () => {
  const calls = [];
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    assert.equal(path, "/rest/v1/rpc/claim_assignment_push_outbox");
    return Response.json({ message: "missing RPC" }, { status: 404 });
  };
  for (const runtimeEnv of [env, { DB_PROVIDER: "d1", DB: {} }]) {
    const queued = message();
    await application.queue({ messages: [queued] }, runtimeEnv);
    assert.deepEqual(queued.decisions, [["retry", { delaySeconds: 60 }]]);
  }
  assert.equal(calls.length, 1);
});

it("actual adapter replay lists candidates and records each queue batch via the deployed RPCs", async () => {
  const recorded = [];
  globalThis.fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.split("/").pop();
    const body = JSON.parse(init.body);
    if (path === "list_pending_assignment_push_outbox") {
      assert.deepEqual(body, { p_limit: 500 });
      return Response.json(Array.from({ length: 205 }, (_, index) => ({ outboxId: index + 1 })));
    }
    assert.equal(path, "record_assignment_push_enqueued");
    assert.equal(init.method, "POST");
    assert.deepEqual(Object.keys(body), ["p_outbox_ids"]);
    assert.deepEqual(body.p_outbox_ids, queued[recorded.length].map((entry) => entry.body.outboxId), "record only after the matching sendBatch resolves");
    recorded.push(body.p_outbox_ids);
    return Response.json({ recordedCount: body.p_outbox_ids.length });
  };
  const queued = [];
  const result = await dispatchAssignmentPushOutbox({ IMPORT_JOBS_QUEUE: { sendBatch: async (batch) => queued.push(batch) } }, {}, createSupabaseDatabaseAdapter(env));
  assert.deepEqual(queued.map((batch) => batch.length), [100, 100, 5]);
  assert.deepEqual(recorded.map((batch) => batch.length), [100, 100, 5]);
  assert.equal(queued[0][0].body.type, "assignmentPushOutbox");
  assert.equal(result.recordedCount, 205);
  assert.equal(result.status, "complete");
});

it("adapter bookkeeping failure stops dispatch before sending another queue batch", async () => {
  globalThis.fetch = async () => Response.json({ message: "RPC unavailable" }, { status: 503 });
  let queueCalls = 0;
  const result = await dispatchAssignmentPushOutbox({ IMPORT_JOBS_QUEUE: { sendBatch: async () => { queueCalls += 1; } } }, {
    outboxIds: Array.from({ length: 205 }, (_, index) => index + 1),
  }, createSupabaseDatabaseAdapter(env));
  assert.equal(queueCalls, 1);
  assert.equal(result.enqueuedCount, 100);
  assert.equal(result.recordedCount, 0);
  assert.equal(result.failedStage, "bookkeeping");
  assert.equal(result.status, "partial");
});

it("malformed replay candidates fail instead of reporting a complete dispatch", async () => {
  globalThis.fetch = async () => Response.json({ unexpected: "not an array" });
  let queueCalls = 0;
  await assert.rejects(() => dispatchAssignmentPushOutbox({
    IMPORT_JOBS_QUEUE: { sendBatch: async () => { queueCalls += 1; } },
  }, {}, createSupabaseDatabaseAdapter(env)), /Invalid assignment outbox candidate response/);
  assert.equal(queueCalls, 0);
});

it("a rejected queue send never records outbox bookkeeping", async () => {
  let fetchCalls = 0;
  globalThis.fetch = async () => { fetchCalls += 1; throw new Error("unexpected bookkeeping"); };
  const result = await dispatchAssignmentPushOutbox({
    IMPORT_JOBS_QUEUE: { sendBatch: async () => { throw new Error("queue unavailable"); } },
  }, { outboxIds: [7] }, createSupabaseDatabaseAdapter(env));
  assert.equal(fetchCalls, 0);
  assert.equal(result.enqueuedCount, 0);
  assert.equal(result.recordedCount, 0);
  assert.equal(result.failedStage, "queue");
});


it("actual scheduled entry registers replay and completes real candidate, queue and bookkeeping work", async () => {
  const calls = [];
  const tasks = [];
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(String(input)).pathname.split("/").pop();
    calls.push(path);
    if (path === "list_pending_assignment_push_outbox") {
      assert.deepEqual(JSON.parse(init.body), { p_limit: 500 });
      return Response.json([{ outboxId: 17 }]);
    }
    if (path === "record_assignment_push_enqueued") {
      assert.deepEqual(JSON.parse(init.body), { p_outbox_ids: [17] });
      assert.ok(calls.indexOf("queue") < calls.indexOf(path));
      return Response.json({ recordedCount: 1 });
    }
    // Independent scheduled jobs keep their existing caught error paths.
    throw new Error("unrelated scheduled job unavailable in fixture");
  };
  await application.scheduled(replayEvent, { ...env, IMPORT_JOBS_QUEUE: {
    async sendBatch(batch) {
      assert.deepEqual(batch.map((entry) => entry.body), [{ type: "assignmentPushOutbox", outboxId: 17, requestId: "" }]);
      await new Promise((resolve) => setImmediate(resolve));
      calls.push("queue");
    },
  } }, { waitUntil(task) { tasks.push(task); } });
  assert.equal(tasks.length, 2, "both replay and existing scheduled jobs must be registered");
  await Promise.all(tasks);
  assert.ok(calls.includes("record_assignment_push_enqueued"));
  assert.ok(calls.some((path) => path.includes("customer_engagement_follow")), "existing follow-up task still runs");
});

it("actual scheduled replay catches dispatch errors and its waitUntil task settles", async () => {
  const tasks = [];
  const errors = [];
  const originalError = console.error;
  console.error = (...args) => errors.push(args);
  let replayCalls = 0;
  let queueCalls = 0;
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname.split("/").pop();
    if (path === "list_pending_assignment_push_outbox") {
      replayCalls += 1;
      return Response.json({ malformed: true });
    }
    throw new Error("unrelated scheduled job unavailable in fixture");
  };
  try {
    await application.scheduled(replayEvent, { ...env, IMPORT_JOBS_QUEUE: {
      async sendBatch() { queueCalls += 1; },
    } }, { waitUntil(task) { tasks.push(task); } });
    assert.equal(tasks.length, 2);
    await Promise.all(tasks);
    assert.equal(replayCalls, 1);
    assert.equal(queueCalls, 0);
    assert.ok(errors.some((args) => args[0]?.event === "assignment_push_replay_failed"));
    const legacyTasks = [];
    await application.scheduled(replayEvent, { DB_PROVIDER: "d1", DB: {} }, {
      waitUntil(task) { legacyTasks.push(task); },
    });
    assert.equal(legacyTasks.length, 1, "legacy D1 keeps existing scheduled tasks without unsupported outbox replay");
    await Promise.all(legacyTasks);
    assert.equal(replayCalls, 1);
  } finally {
    console.error = originalError;
  }
});

}
