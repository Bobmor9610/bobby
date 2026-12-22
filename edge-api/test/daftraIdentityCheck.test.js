// edge-api/test/daftraIdentityCheck.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { isIdentityCheckWindow, runDaftraIdentityCheck, scheduleDaftraIdentityCheck } from "../src/services/daftraIdentityCheck.js";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

const ENV = { DAFTRA_SYNC_ENABLED: "true", DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const PAYLOAD = { business_name: "شركة", bn1: "399990000000113", bn2: "7010000011", building_no: "4416", address1: "شارع 11",
  address2: "7590", short_address: "EDGA4416", state: "الحي", city: "الدمام", postal_code: "32234", country_code: "SA" };
// Daftra stores addresses with a leading space + zero-width space; that is not a difference.
const STORED = { ...PAYLOAD, id: 5, address1: " \u200bشارع 11", email: "keep@x.test", notes: "anything" };
const target = (over = {}) => ({ customerAccountId: 6, identityVersionId: 11, daftraClientId: 5, payload: PAYLOAD, ...over });
// 04:02 Riyadh = 01:02 UTC.
const AT_0402 = Date.UTC(2026, 11, 23, 1, 2);

function harness({ targets = [target()], responses, recordResult = (args) => ({ result: args.result, episode: "none" }) }) {
  const recorded = [];
  const methods = [];
  const db = { daftra: { identityCheckTargets: async () => targets,
    identityCheckRecord: async (args) => { recorded.push(args); return recordResult(args); } } };
  const fetchImpl = async (_url, init) => { methods.push(init.method); return responses.shift(); };
  const logs = [];
  const logger = { info: (...a) => logs.push(["info", ...a]), warn: (...a) => logs.push(["warn", ...a]), error: (...a) => logs.push(["error", ...a]) };
  return { recorded, methods, logs, run: () => runDaftraIdentityCheck(ENV, { getDatabase: () => db, fetchImpl, logger }) };
}

test("the window is exactly the 04:02 Riyadh firing", () => {
  assert.equal(isIdentityCheckWindow(AT_0402), true);
  assert.equal(isIdentityCheckWindow(Date.UTC(2026, 11, 23, 0, 52)), false);
  assert.equal(isIdentityCheckWindow(Date.UTC(2026, 11, 23, 1, 12)), false);
  assert.equal(isIdentityCheckWindow(Date.UTC(2026, 11, 23, 0, 2)), false);
});

test("a client that still holds what was written is a match; only GET is sent", async () => {
  const h = harness({ responses: [json({ data: { Client: STORED } })] });
  const result = await h.run();
  assert.deepEqual(h.methods, ["GET"]);
  assert.deepEqual(h.recorded, [{ customerAccountId: 6, identityVersionId: 11, daftraClientId: 5, result: "match", fields: [] }]);
  assert.equal(result.match, 1);
});

test("a hand edit in Daftra is a drift with the changed keys; other fields are ignored", async () => {
  const h = harness({ responses: [json({ data: { Client: { ...STORED, address1: "شارع آخر", building_no: "", email: "other@x.test" } } })],
    recordResult: () => ({ result: "drift", episode: "new" }) });
  const result = await h.run();
  assert.deepEqual(h.recorded[0].fields, ["building_no", "address1"]);
  assert.equal(h.recorded[0].result, "drift");
  assert.deepEqual({ drift: result.drift, newDrift: result.newDrift }, { drift: 1, newDrift: 1 });
  const warn = h.logs.find(([level, message]) => level === "warn" && message === "Daftra identity drift");
  assert.deepEqual(warn[2], { customerAccountId: 6, daftraClientId: 5, fields: "building_no,address1", episode: "new" });
  assert.doesNotMatch(JSON.stringify(h.logs), /شارع|399990000000113|other@x\.test/);
});

test("an unreadable client is not recorded and the run goes on to the next one", async () => {
  const h = harness({ targets: [target(), target({ customerAccountId: 7, daftraClientId: 8 })],
    responses: [json({ message: "busy" }, 503), json({ data: { Client: { ...STORED, id: 8 } } })] });
  const result = await h.run();
  assert.equal(h.recorded.length, 1);
  assert.equal(h.recorded[0].customerAccountId, 7);
  assert.deepEqual({ unreadable: result.unreadable, match: result.match }, { unreadable: 1, match: 1 });
});

test("a target that changed since it was handed out counts as stale", async () => {
  const h = harness({ responses: [json({ data: { Client: STORED } })], recordResult: () => ({ result: "stale" }) });
  const result = await h.run();
  assert.deepEqual({ stale: result.stale, match: result.match }, { stale: 1, match: 0 });
});

test("scheduled only on the alert cron, in the window, with the sync switch and key", () => {
  const run = (event, env) => {
    const waits = [];
    const scheduled = scheduleDaftraIdentityCheck(event, env, { waitUntil: (p) => waits.push(p) },
      { getDatabase: () => ({ daftra: { identityCheckTargets: async () => [] } }), logger: { info() {}, warn() {}, error() {} } });
    return { scheduled, waits: waits.length };
  };
  assert.deepEqual(run({ cron: MONITORING_ALERT_CRON, scheduledTime: AT_0402 }, ENV), { scheduled: true, waits: 1 });
  assert.deepEqual(run({ cron: "0 * * * *", scheduledTime: AT_0402 }, ENV), { scheduled: false, waits: 0 });
  assert.deepEqual(run({ cron: MONITORING_ALERT_CRON, scheduledTime: AT_0402 + 10 * 60_000 }, ENV), { scheduled: false, waits: 0 });
  assert.deepEqual(run({ cron: MONITORING_ALERT_CRON, scheduledTime: AT_0402 }, { ...ENV, DAFTRA_SYNC_ENABLED: "false" }), { scheduled: false, waits: 0 });
  assert.deepEqual(run({ cron: MONITORING_ALERT_CRON, scheduledTime: AT_0402 }, { ...ENV, DAFTRA_API_KEY: "" }), { scheduled: false, waits: 0 });
});

test("a database failure is logged by code and never rejects the scheduled promise", async () => {
  const waits = [];
  const logs = [];
  scheduleDaftraIdentityCheck({ cron: MONITORING_ALERT_CRON, scheduledTime: AT_0402 }, ENV, { waitUntil: (p) => waits.push(p) },
    { getDatabase: () => ({ daftra: { identityCheckTargets: async () => { throw Object.assign(new Error("x"), { code: "57014" }); } } }),
      logger: { info() {}, warn() {}, error: (...a) => logs.push(a) } });
  await waits[0];
  assert.deepEqual(logs, [["Daftra identity check failed", { code: "57014", status: 0 }]]);
});
