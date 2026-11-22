import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MONITORING_ALERT_CRON,
  evaluateMonitoringAlert,
  runMonitoringAlert,
} from "../src/services/monitoringAlertService.js";

const T0 = Date.parse("2026-11-21T10:00:00Z");
const MIN = 60_000;

describe("monitoring alert evaluation", () => {
  it("alerts when a critical counter increases and records the new baseline", () => {
    const result = evaluateMonitoringAlert({
      countersToday: { http_5xx: 3, supabase_failed: 0, login_failed: 40 },
      previousState: { day: "2026-11-21", counts: { http_5xx: 1 }, lastAlertAt: 0 },
      now: T0,
    });
    assert.equal(result.shouldAlert, true);
    assert.deepEqual(result.deltas, { http_5xx: 2 });
    assert.deepEqual(result.nextState.counts, { http_5xx: 3, supabase_failed: 0, zamil_sync_failed: 0 });
    assert.equal(result.nextState.lastAlertAt, T0);
  });

  it("ignores non-critical categories such as failed logins", () => {
    const result = evaluateMonitoringAlert({
      countersToday: { login_failed: 99, rate_limit: 5 },
      previousState: null,
      now: T0,
    });
    assert.equal(result.shouldAlert, false);
  });

  it("throttles to one alert per 30 minutes and keeps the old baseline so increases are not lost", () => {
    const previousState = { day: "2026-11-21", counts: { http_5xx: 1 }, lastAlertAt: T0 - 10 * MIN };
    const throttled = evaluateMonitoringAlert({ countersToday: { http_5xx: 4 }, previousState, now: T0 });
    assert.equal(throttled.shouldAlert, false);
    assert.equal(throttled.nextState.counts.http_5xx, 1);

    const later = evaluateMonitoringAlert({ countersToday: { http_5xx: 4 }, previousState: throttled.nextState, now: T0 + 25 * MIN });
    assert.equal(later.shouldAlert, true);
    assert.deepEqual(later.deltas, { http_5xx: 3 });
  });

  it("resets the baseline on a new day", () => {
    const result = evaluateMonitoringAlert({
      countersToday: { supabase_failed: 2 },
      previousState: { day: "2026-11-20", counts: { supabase_failed: 50 }, lastAlertAt: 0 },
      now: T0,
    });
    assert.equal(result.shouldAlert, true);
    assert.deepEqual(result.deltas, { supabase_failed: 2 });
  });

  it("uses a dedicated cron expression", () => {
    assert.equal(MONITORING_ALERT_CRON, "2-59/10 * * * *");
  });
});

describe("monitoring alert run", () => {
  function memoryKv(initial = {}) {
    const store = new Map(Object.entries(initial));
    return {
      store,
      async get(key, options) {
        const value = store.get(key);
        if (value === undefined) return null;
        return options?.type === "json" ? JSON.parse(value) : value;
      },
      async put(key, value) { store.set(key, value); },
    };
  }

  it("notifies admins once and persists state", async () => {
    const kv = memoryKv();
    const sent = [];
    const result = await runMonitoringAlert({ LICENSE_KV: kv, ENVIRONMENT: "staging" }, {
      readSummary: async () => ({ counterAvailable: true, countersToday: { http_5xx: 2 } }),
      notify: async (env, roles, title, message) => sent.push({ roles, title, message }),
      now: () => T0,
    });
    assert.equal(result.alerted, true);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].roles, ["admin"]);
    assert.match(sent[0].message, /staging/);
    assert.match(sent[0].message, /2/);
    assert.equal(JSON.parse(kv.store.get("monitoring:alert:state")).counts.http_5xx, 2);
  });

  it("does nothing when the atomic counter is unavailable", async () => {
    const sent = [];
    const result = await runMonitoringAlert({ LICENSE_KV: memoryKv() }, {
      readSummary: async () => ({ counterAvailable: false, countersToday: { http_5xx: 9 } }),
      notify: async () => sent.push(1),
      now: () => T0,
    });
    assert.equal(result.alerted, false);
    assert.equal(result.reason, "counter_unavailable");
    assert.equal(sent.length, 0);
  });

  it("does not advance the baseline when sending fails, so the next run retries", async () => {
    const kv = memoryKv();
    await assert.rejects(runMonitoringAlert({ LICENSE_KV: kv }, {
      readSummary: async () => ({ counterAvailable: true, countersToday: { http_5xx: 1 } }),
      notify: async () => { throw new Error("push down"); },
      now: () => T0,
    }));
    assert.equal(kv.store.get("monitoring:alert:state"), undefined);
  });
});

describe("monitoring alert cron routing", () => {
  it("handles only the dedicated cron and registers exactly one task", async () => {
    const { handleMonitoringAlertCron } = await import("../src/services/monitoringAlertService.js");
    const tasks = [];
    const ctx = { waitUntil: (p) => tasks.push(p) };
    let runs = 0;
    const run = async () => { runs += 1; };
    assert.equal(handleMonitoringAlertCron({ cron: MONITORING_ALERT_CRON }, {}, ctx, { run }), true);
    await Promise.all(tasks);
    assert.equal(tasks.length, 1);
    assert.equal(runs, 1);
    assert.equal(handleMonitoringAlertCron({ cron: "*/5 * * * *" }, {}, ctx, { run }), false);
    assert.equal(tasks.length, 1);
  });

  it("logs instead of throwing when the alert run fails", async () => {
    const { handleMonitoringAlertCron } = await import("../src/services/monitoringAlertService.js");
    const tasks = [];
    const logged = [];
    handleMonitoringAlertCron({ cron: MONITORING_ALERT_CRON }, {}, { waitUntil: (p) => tasks.push(p) }, {
      run: async () => { throw new Error("boom"); },
      logger: { error: (...args) => logged.push(args) },
    });
    await Promise.all(tasks);
    assert.equal(logged.length, 1);
  });
});
