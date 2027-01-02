import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";
import {
  ZAMIL_FULL_OVERDUE_AFTER_HOURS,
  ZAMIL_FULL_OVERDUE_REPEAT_HOURS,
  buildZamilFullOverdueMessage,
  evaluateZamilFullSyncOverdue,
  runZamilFullSyncOverdueAlert,
  scheduleZamilSyncStaleAlert,
} from "../src/services/zamilSyncStaleAlert.js";

const T0 = Date.parse("2027-01-02T10:00:00Z");
const HOUR = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const STATE_KEY = "monitoring:zamil-full-overdue:state";

function memoryKv(initial = null) {
  const store = new Map(initial ? [[STATE_KEY, JSON.stringify(initial)]] : []);
  return {
    store,
    async get(key, opts) {
      const value = store.get(key);
      if (value == null) return null;
      return opts?.type === "json" ? JSON.parse(value) : value;
    },
    async put(key, value) { store.set(key, value); },
  };
}

describe("zamil full sync overdue evaluation", () => {
  it("is quiet while the last completed Full audit is recent", () => {
    const result = evaluateZamilFullSyncOverdue({ lastFullSuccessAt: iso(T0 - 20 * HOUR), now: T0 });
    assert.equal(result.action, "none");
  });

  it("alerts once the last completed Full audit is older than the threshold, or missing", () => {
    const late = evaluateZamilFullSyncOverdue({ lastFullSuccessAt: iso(T0 - (ZAMIL_FULL_OVERDUE_AFTER_HOURS + 1) * HOUR), now: T0 });
    assert.equal(late.action, "alert");
    assert.equal(late.hoursSinceSuccess, ZAMIL_FULL_OVERDUE_AFTER_HOURS + 1);
    assert.equal(evaluateZamilFullSyncOverdue({ lastFullSuccessAt: null, now: T0 }).action, "alert");
  });

  it("repeats at most every few hours and reports recovery once", () => {
    const old = iso(T0 - 40 * HOUR);
    const soon = { alerting: true, lastSentAt: T0 - (ZAMIL_FULL_OVERDUE_REPEAT_HOURS - 1) * HOUR };
    assert.equal(evaluateZamilFullSyncOverdue({ lastFullSuccessAt: old, previousState: soon, now: T0 }).action, "none");
    const due = { alerting: true, lastSentAt: T0 - ZAMIL_FULL_OVERDUE_REPEAT_HOURS * HOUR };
    assert.equal(evaluateZamilFullSyncOverdue({ lastFullSuccessAt: old, previousState: due, now: T0 }).action, "alert");
    const back = evaluateZamilFullSyncOverdue({ lastFullSuccessAt: iso(T0 - HOUR), previousState: due, now: T0 });
    assert.equal(back.action, "recovered");
    assert.equal(back.nextState.alerting, false);
  });

  it("names the last completed audit in both languages", () => {
    const message = buildZamilFullOverdueMessage({ action: "alert", hoursSinceSuccess: 900, lastFullSuccessAt: "2026-11-25T22:01:17Z" }, "production");
    assert.match(message.subject, /\[production\] Zamil full sync overdue/);
    assert.match(message.text, /2026-11-25T22:01:17/);
    assert.match(message.title, /المزامنة الكاملة/);
  });
});

describe("zamil full sync overdue run", () => {
  it("alerts by email and in the app, then stores the state", async () => {
    const kv = memoryKv();
    const sent = [];
    const result = await runZamilFullSyncOverdueAlert({ LICENSE_KV: kv, ENVIRONMENT: "production" }, {
      readLastFullSuccessAt: async () => "2026-11-25T22:01:17Z",
      sendEmail: async (_env, subject) => sent.push(["email", subject]),
      notify: async (_env, roles, title) => sent.push(["app", roles.join(","), title]),
      now: () => T0,
    });
    assert.equal(result.action, "alert");
    assert.equal(sent.length, 2);
    assert.equal(JSON.parse(kv.store.get(STATE_KEY)).alerting, true);
  });

  it("does not alert when the database read fails", async () => {
    const kv = memoryKv();
    const result = await runZamilFullSyncOverdueAlert({ LICENSE_KV: kv }, {
      readLastFullSuccessAt: async () => { throw new Error("down"); },
      sendEmail: async () => assert.fail("no email"),
      notify: async () => assert.fail("no notify"),
      now: () => T0,
      logger: { error() {} },
    });
    assert.equal(result.reason, "read_failed");
    assert.equal(kv.store.size, 0);
  });

  it("keeps the old state when every channel fails, so the next run retries", async () => {
    const kv = memoryKv();
    await assert.rejects(runZamilFullSyncOverdueAlert({ LICENSE_KV: kv }, {
      readLastFullSuccessAt: async () => null,
      sendEmail: async () => { throw new Error("x"); },
      notify: async () => { throw new Error("y"); },
      now: () => T0,
    }), /no alert channel succeeded/);
    assert.equal(kv.store.size, 0);
  });
});

describe("zamil full sync overdue schedule", () => {
  it("runs the Full check on the alert cron with the flag on, next to the stale check", async () => {
    const calls = [];
    const waits = [];
    const ctx = { waitUntil: (promise) => waits.push(promise) };
    const env = { SYNC_STALE_ALERT_ENABLED: "true" };
    const scheduled = scheduleZamilSyncStaleAlert({ cron: MONITORING_ALERT_CRON }, env, ctx, {
      run: async () => { calls.push("stale"); return { action: "none" }; },
      runFull: async () => { calls.push("full"); return { action: "none" }; },
      logger: { info() {}, error() {} },
    });
    assert.equal(scheduled, true);
    await Promise.all(waits);
    assert.deepEqual(calls.sort(), ["full", "stale"]);
  });

  it("does nothing without the flag", () => {
    const ctx = { waitUntil: () => assert.fail("no work") };
    assert.equal(scheduleZamilSyncStaleAlert({ cron: MONITORING_ALERT_CRON }, {}, ctx, { runFull: async () => assert.fail("no run") }), false);
  });
});
