import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";
import {
  ZAMIL_STALE_AFTER_MINUTES,
  evaluateZamilSyncStale,
  runZamilSyncStaleAlert,
  scheduleZamilSyncStaleAlert,
} from "../src/services/zamilSyncStaleAlert.js";

const T0 = Date.parse("2026-12-31T10:00:00Z");
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();

function memoryKv(initial = null) {
  const store = new Map(initial ? [["monitoring:zamil-stale:state", JSON.stringify(initial)]] : []);
  return {
    store,
    async get(key, opts) {
      const value = store.get(key);
      if (value == null) return null;
      return opts?.type === "json" ? JSON.parse(value) : value;
    },
    async put(key, value) {
      store.set(key, value);
    },
  };
}

describe("zamil sync stale evaluation", () => {
  it("does nothing while the last successful run is recent", () => {
    const result = evaluateZamilSyncStale({ lastSuccessAt: iso(T0 - 10 * MIN), previousState: null, now: T0 });
    assert.equal(result.action, "none");
    assert.equal(result.nextState.alerting, false);
  });

  it("alerts once the last successful run is older than the threshold", () => {
    const result = evaluateZamilSyncStale({
      lastSuccessAt: iso(T0 - (ZAMIL_STALE_AFTER_MINUTES + 1) * MIN),
      previousState: null,
      now: T0,
    });
    assert.equal(result.action, "alert");
    assert.equal(result.minutesSinceSuccess, ZAMIL_STALE_AFTER_MINUTES + 1);
    assert.deepEqual(result.nextState, { alerting: true, lastSentAt: T0 });
  });

  it("alerts when there is no successful run at all", () => {
    const result = evaluateZamilSyncStale({ lastSuccessAt: null, previousState: null, now: T0 });
    assert.equal(result.action, "alert");
    assert.equal(result.minutesSinceSuccess, null);
  });

  it("repeats the alert at most once an hour while still stale", () => {
    const stale = iso(T0 - 5 * 60 * MIN);
    const quiet = evaluateZamilSyncStale({ lastSuccessAt: stale, previousState: { alerting: true, lastSentAt: T0 - 30 * MIN }, now: T0 });
    assert.equal(quiet.action, "none");
    assert.deepEqual(quiet.nextState, { alerting: true, lastSentAt: T0 - 30 * MIN });

    const repeat = evaluateZamilSyncStale({ lastSuccessAt: stale, previousState: { alerting: true, lastSentAt: T0 - 60 * MIN }, now: T0 });
    assert.equal(repeat.action, "alert");
    assert.equal(repeat.nextState.lastSentAt, T0);
  });

  it("sends a recovery notice once after an alert when runs resume", () => {
    const result = evaluateZamilSyncStale({ lastSuccessAt: iso(T0 - 2 * MIN), previousState: { alerting: true, lastSentAt: T0 - 90 * MIN }, now: T0 });
    assert.equal(result.action, "recovered");
    assert.deepEqual(result.nextState, { alerting: false, lastSentAt: T0 });
  });

  it("treats an unparseable timestamp like a missing run", () => {
    const result = evaluateZamilSyncStale({ lastSuccessAt: "not-a-date", previousState: null, now: T0 });
    assert.equal(result.action, "alert");
  });
});

describe("zamil sync stale run", () => {
  it("sends the alert by email and to admins, then stores the state", async () => {
    const kv = memoryKv();
    const sent = [];
    const notified = [];
    const result = await runZamilSyncStaleAlert(
      { MONITORING_KV: kv, ENVIRONMENT: "staging" },
      {
        readLastSuccessAt: async () => iso(T0 - 120 * MIN),
        sendEmail: async (env, subject, text) => sent.push({ subject, text }),
        notify: async (env, roles, title, message) => notified.push({ roles, title, message }),
        now: () => T0,
      }
    );
    assert.equal(result.action, "alert");
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /staging/);
    assert.match(sent[0].text, /120/);
    assert.deepEqual(notified[0].roles, ["admin"]);
    assert.deepEqual(JSON.parse(kv.store.get("monitoring:zamil-stale:state")), { alerting: true, lastSentAt: T0 });
  });

  it("keeps the old state when every channel fails so the next firing retries", async () => {
    const kv = memoryKv();
    await assert.rejects(
      runZamilSyncStaleAlert(
        { MONITORING_KV: kv },
        {
          readLastSuccessAt: async () => null,
          sendEmail: async () => { throw new Error("email down"); },
          notify: async () => { throw new Error("notify down"); },
          now: () => T0,
        }
      ),
      /no alert channel succeeded/
    );
    assert.equal(kv.store.has("monitoring:zamil-stale:state"), false);
  });

  it("stores the state when one channel succeeds", async () => {
    const kv = memoryKv();
    const result = await runZamilSyncStaleAlert(
      { MONITORING_KV: kv },
      {
        readLastSuccessAt: async () => null,
        sendEmail: async () => { throw new Error("email down"); },
        notify: async () => {},
        now: () => T0,
      }
    );
    assert.equal(result.action, "alert");
    assert.deepEqual(result.failedChannels, ["email"]);
    assert.equal(JSON.parse(kv.store.get("monitoring:zamil-stale:state")).alerting, true);
  });

  it("does not alert when the database cannot be read", async () => {
    const kv = memoryKv();
    let sent = 0;
    const result = await runZamilSyncStaleAlert(
      { MONITORING_KV: kv },
      {
        readLastSuccessAt: async () => { throw new Error("db down"); },
        sendEmail: async () => { sent += 1; },
        notify: async () => { sent += 1; },
        now: () => T0,
      }
    );
    assert.equal(result.action, "none");
    assert.equal(result.reason, "read_failed");
    assert.equal(sent, 0);
  });

  it("skips without KV state", async () => {
    const result = await runZamilSyncStaleAlert({}, { readLastSuccessAt: async () => null, sendEmail: async () => {}, notify: async () => {} });
    assert.equal(result.reason, "state_unavailable");
  });
});

describe("zamil sync stale schedule", () => {
  const ctx = () => {
    const tasks = [];
    return { tasks, waitUntil: (promise) => tasks.push(promise) };
  };

  it("runs only on the alert cron with the flag exactly true", async () => {
    const run = async () => ({ action: "none" });
    const c1 = ctx();
    assert.equal(scheduleZamilSyncStaleAlert({ cron: "*/5 * * * *" }, { SYNC_STALE_ALERT_ENABLED: "true" }, c1, { run }), false);
    const c2 = ctx();
    assert.equal(scheduleZamilSyncStaleAlert({ cron: MONITORING_ALERT_CRON }, { SYNC_STALE_ALERT_ENABLED: "1" }, c2, { run }), false);
    const c3 = ctx();
    assert.equal(scheduleZamilSyncStaleAlert({ cron: MONITORING_ALERT_CRON }, { SYNC_STALE_ALERT_ENABLED: "true" }, c3, { run }), true);
    assert.equal(c3.tasks.length, 1);
    await Promise.all(c3.tasks);
  });

  it("never rejects into the scheduled handler", async () => {
    const c = ctx();
    const errors = [];
    scheduleZamilSyncStaleAlert({ cron: MONITORING_ALERT_CRON }, { SYNC_STALE_ALERT_ENABLED: "true" }, c, {
      run: async () => { throw new Error("boom"); },
      logger: { error: (...args) => errors.push(args), info() {} },
    });
    await Promise.all(c.tasks);
    assert.equal(errors.length, 1);
  });
});
