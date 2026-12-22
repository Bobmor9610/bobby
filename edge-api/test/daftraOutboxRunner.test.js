// edge-api/test/daftraOutboxRunner.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { identityFingerprint, pickDaftraIdentity } from "../src/services/customerIdentity.js";
import { isDaftraWritesEnabled, parseWriteAllowlist, runDaftraOutbox, scheduleDaftraOutbox } from "../src/services/daftraOutboxRunner.js";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

const ENV = { DAFTRA_SYNC_ENABLED: "true", DAFTRA_WRITES_ENABLED: "true", DAFTRA_WRITE_ACCOUNT_IDS: "*", DAFTRA_SUBDOMAIN: "trkeebpro",
  DAFTRA_API_KEY: "test-key-not-real" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const RAW = { id: 5, business_name: "Old", bn1: "399990000000113", bn2: "", address1: "", address2: "", city: "", postal_code: "",
  country_code: "SA", email: "keep@x.test" };
const ADDR = { building_no: "", short_address: "", state: "" };
const PAYLOAD = { business_name: "New", bn2: "7010000011", ...ADDR };
const job = (over = {}) => ({ id: 7, daftraClientId: 5, version: 12, before: pickDaftraIdentity(RAW), payload: PAYLOAD, attempts: 1, ...over });

function harness({ jobs = [job()], responses, env = ENV }) {
  const recorded = [];
  const claims = [];
  const queue = [...jobs];
  const db = { daftra: { claimOutbox: async (args) => { claims.push(args); return queue.shift() ?? null; },
    recordOutbox: async (args) => { recorded.push(args); return {}; } } };
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push(init.method); const next = responses.shift(); return typeof next === "function" ? next(url, init) : next; };
  const logs = [];
  const logger = { info: (...a) => logs.push(a), warn: (...a) => logs.push(a), error: (...a) => logs.push(a) };
  return { recorded, claims, calls, logs, run: () => runDaftraOutbox(env, { getDatabase: () => db, fetchImpl, logger }) };
}

test("writes needs DAFTRA_WRITES_ENABLED exactly true plus the sync switch and key", () => {
  assert.equal(isDaftraWritesEnabled(ENV), true);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_WRITES_ENABLED: "1" }), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_SYNC_ENABLED: "false" }), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_API_KEY: "" }), false);
});

test("the write allowlist fails closed: absent, empty or malformed means no account", () => {
  assert.equal(parseWriteAllowlist("*"), null);
  assert.deepEqual(parseWriteAllowlist(" 12, 40 ,12"), [12, 40]);
  for (const value of [undefined, "", " ", "0", "-3", "1.5", "12,", "abc", "12;40", "**", Array.from({ length: 201 }, (_, i) => i + 1).join(",")]) {
    assert.equal(parseWriteAllowlist(value), undefined, String(value));
  }
  const { DAFTRA_WRITE_ACCOUNT_IDS: _omit, ...withoutList } = ENV;
  assert.equal(isDaftraWritesEnabled(withoutList), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_WRITE_ACCOUNT_IDS: "x" }), false);
  assert.equal(isDaftraWritesEnabled({ ...ENV, DAFTRA_WRITE_ACCOUNT_IDS: "6" }), true);
});

test("the claim carries the allowlist; '*' passes null; no list claims nothing and calls Daftra never", async () => {
  const listed = harness({ env: { ...ENV, DAFTRA_WRITE_ACCOUNT_IDS: "6,9" }, jobs: [], responses: [] });
  await listed.run();
  assert.deepEqual(listed.claims, [{ accountIds: [6, 9] }]);
  const all = harness({ jobs: [], responses: [] });
  await all.run();
  assert.deepEqual(all.claims, [{ accountIds: null }]);
  const none = harness({ env: { ...ENV, DAFTRA_WRITE_ACCOUNT_IDS: "" }, responses: [] });
  assert.deepEqual(await none.run(), { processed: 0, outcomes: [] });
  assert.deepEqual(none.claims, []);
  assert.deepEqual(none.calls, []);
});

test("happy path: GET, full PUT keeping other fields, GET verify, done with the claim version", async () => {
  let putBody;
  const h = harness({ responses: [json({ data: { Client: RAW } }), (_u, init) => { putBody = JSON.parse(init.body); return json({ result: "successful" }); },
    json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  const result = await h.run();
  assert.deepEqual(h.calls, ["GET", "PUT", "GET"]);
  assert.equal(putBody.Client.email, "keep@x.test");
  assert.equal(putBody.Client.business_name, "New");
  assert.equal(putBody.Client.id, undefined);
  assert.equal(h.recorded[0].outcome, "done");
  assert.equal(h.recorded[0].outboxId, 7);
  assert.equal(h.recorded[0].expectedVersion, 12);
  assert.deepEqual(result, { processed: 1, outcomes: ["done"] });
});

test("Daftra's leading space + zero-width space on addresses does not cause a mismatch", async () => {
  const payload = { business_name: "New", address1: "12 Main St", ...ADDR };
  const stored = { ...RAW, business_name: "New", address1: " \u200b12 Main St" };
  const h = harness({ jobs: [job({ payload })], responses: [json({ data: { Client: RAW } }), json({ result: "successful" }), json({ data: { Client: stored } })] });
  await h.run();
  assert.equal(h.recorded[0].outcome, "done");
});

test("an old outbox row without the Saudi address keys is never written", async () => {
  const h = harness({ jobs: [job({ payload: { business_name: "New", address1: "4416 street" } })], responses: [json({ data: { Client: RAW } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET"]);
  assert.equal(h.recorded[0].outcome, "needs_attention");
  assert.equal(h.recorded[0].errorCode, "DAFTRA_PAYLOAD_STALE");
});

test("a change made in Daftra after the preview stops the job without writing", async () => {
  const h = harness({ responses: [json({ data: { Client: { ...RAW, business_name: "Edited by hand" } } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET"]);
  assert.equal(h.recorded[0].outcome, "needs_attention");
  assert.equal(h.recorded[0].errorCode, "DAFTRA_CHANGED_IN_DAFTRA");
  assert.equal(h.recorded[0].daftraAfter.business_name, "Edited by hand");
  assert.equal(h.recorded[0].expectedVersion, 12);
});

test("a record that already holds the approved values is done without a PUT (recovery after a lost answer)", async () => {
  const h = harness({ responses: [json({ data: { Client: { ...RAW, ...PAYLOAD } } }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET", "GET"]);
  assert.equal(h.recorded[0].outcome, "done");
});

test("verification mismatch is needs_attention, never a resend", async () => {
  const h = harness({ responses: [json({ data: { Client: RAW } }), json({ result: "successful" }), json({ data: { Client: RAW } })] });
  await h.run();
  assert.deepEqual(h.calls, ["GET", "PUT", "GET"]);
  assert.equal(h.recorded[0].errorCode, "DAFTRA_VERIFY_MISMATCH");
});

test("5xx and timeouts retry; 4xx, deleted and suspended clients need attention", async () => {
  const cases = [
    [[json({}, 503)], "retry", "DAFTRA_HTTP_503"],
    [[json({ data: { Client: RAW } }), json({ message: "bad bn2" }, 422)], "needs_attention", "DAFTRA_HTTP_422"],
    [[json({}, 404)], "needs_attention", "DAFTRA_CLIENT_GONE"],
    [[json({ data: { Client: { ...RAW, suspend: "1" } } })], "needs_attention", "DAFTRA_CLIENT_SUSPENDED"],
    [[async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }], "retry", "DAFTRA_TIMEOUT"],
  ];
  for (const [responses, outcome, code] of cases) {
    const h = harness({ responses });
    await h.run();
    assert.equal(h.recorded[0].outcome, outcome, code);
    assert.equal(h.recorded[0].errorCode, code);
  }
});

test("logs never carry names, VAT numbers or the key", async () => {
  const h = harness({ responses: [json({ data: { Client: RAW } }), json({ result: "successful" }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })] });
  await h.run();
  const text = JSON.stringify(h.logs);
  for (const secret of ["New", "Old", "399990000000113", "7010000011", "test-key-not-real"]) assert.ok(!text.includes(secret), secret);
});

test("at most maxJobs jobs per firing, one at a time; nothing when the queue is empty", async () => {
  const many = Array.from({ length: 8 }, (_, i) => job({ id: i + 1 }));
  const responses = many.flatMap(() => [json({ data: { Client: { ...RAW, ...PAYLOAD } } }), json({ data: { Client: { ...RAW, ...PAYLOAD } } })]);
  const h = harness({ jobs: many, responses });
  assert.equal((await h.run()).processed, 5);
  assert.equal((await harness({ jobs: [], responses: [] }).run()).processed, 0);
});

test("scheduleDaftraOutbox runs only on the alert cron with writes on", () => {
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const opts = { getDatabase: () => ({ daftra: { claimOutbox: async () => null } }) };
  assert.equal(scheduleDaftraOutbox({ cron: "0 * * * *" }, ENV, ctx, opts), false);
  assert.equal(scheduleDaftraOutbox({ cron: MONITORING_ALERT_CRON }, { ...ENV, DAFTRA_WRITES_ENABLED: "false" }, ctx, opts), false);
  assert.equal(scheduleDaftraOutbox({ cron: MONITORING_ALERT_CRON }, ENV, ctx, opts), true);
  assert.equal(waits.length, 1);
});

test("fingerprint helper used by the routes matches the runner's comparison", async () => {
  assert.equal(await identityFingerprint(pickDaftraIdentity(RAW)), await identityFingerprint(job().before));
});
