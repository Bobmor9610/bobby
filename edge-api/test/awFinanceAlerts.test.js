import assert from "node:assert/strict";
import test from "node:test";
import {
  AW_FINANCE_ALERT_LIMIT,
  isAwFinanceAlertsEnabled,
  isFinanceFileCleanupEnabled,
  isInvariantWindow,
  runAwFinanceAlerts,
  scheduleAwFinanceAlerts,
} from "../src/services/awFinanceAlerts.js";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

const ON = { AW_V2_HTTP_ENABLED: "true", AW_V2_WRITES_ENABLED: "true", FINANCE_HTTP_ENABLED: "true" };
const NOON = Date.parse("2026-12-09T09:02:00Z"); // 12:02 Riyadh
const NIGHT = Date.parse("2026-12-09T00:02:00Z"); // 03:02 Riyadh

function recordingLogger() {
  const lines = [];
  return { lines, warn: (...args) => lines.push(["warn", ...args]), error: (...args) => lines.push(["error", ...args]), info: (...args) => lines.push(["info", ...args]) };
}

function fakeFinance({ claim = async () => ({ claimed: 2, notified: 4 }), invariants = async () => ({ ok: true }), knownFileKeys = async () => ({ keys: [] }) } = {}) {
  const calls = [];
  const finance = {
    claimAlerts: async (args) => { calls.push(["claim", args]); return claim(args); },
    invariants: async (args) => { calls.push(["invariants", args]); return invariants(args); },
    knownFileKeys: async (args) => { calls.push(["knownFileKeys", args]); return knownFileKeys(args); },
  };
  return { calls, getDatabase: () => ({ finance }) };
}

function sqlError(code, message = "Supabase rpc/fin_claim_accountant_alerts read failed: canceling statement due to lock timeout") {
  return Object.assign(new Error(message), { code, status: 500 });
}

test("the sweep is on only when AW HTTP, AW writes and finance HTTP are all exactly \"true\"", () => {
  const names = ["AW_V2_HTTP_ENABLED", "AW_V2_WRITES_ENABLED", "FINANCE_HTTP_ENABLED"];
  for (let mask = 0; mask < 8; mask += 1) {
    const env = Object.fromEntries(names.map((name, bit) => [name, mask & (1 << bit) ? "true" : "false"]));
    assert.equal(isAwFinanceAlertsEnabled(env), mask === 7, JSON.stringify(env));
  }
  assert.equal(isAwFinanceAlertsEnabled({}), false);
  assert.equal(isAwFinanceAlertsEnabled(), false);
  assert.equal(isAwFinanceAlertsEnabled({ ...ON, FINANCE_HTTP_ENABLED: "TRUE" }), false);
  assert.equal(isAwFinanceAlertsEnabled({ ...ON, AW_V2_WRITES_ENABLED: "1" }), false);
  // Finance writes are not part of the switch (same as the accounting screens).
  assert.equal(isAwFinanceAlertsEnabled({ ...ON, FINANCE_WRITES_ENABLED: "false" }), true);
});

test("only the monitoring alert cron schedules the sweep, and only with the flags on", async () => {
  const cases = [
    [{ cron: "*/5 * * * *", scheduledTime: NOON }, ON, false],
    [{ cron: "*/5 * * * *", scheduledTime: NIGHT }, ON, false],
    [{ cron: "0 3 * * *", scheduledTime: NOON }, ON, false],
    [{ scheduledTime: NOON }, ON, false],
    [{ cron: MONITORING_ALERT_CRON, scheduledTime: NOON }, {}, false],
    [{ cron: MONITORING_ALERT_CRON, scheduledTime: NOON }, { ...ON, AW_V2_WRITES_ENABLED: "false" }, false],
    [{ cron: MONITORING_ALERT_CRON, scheduledTime: NOON }, ON, true],
  ];
  for (const [event, env, expected] of cases) {
    const waits = [];
    let databaseCalls = 0;
    let prepared = 0;
    const scheduled = scheduleAwFinanceAlerts(event, env, { waitUntil: (promise) => waits.push(promise) }, {
      getDatabase: () => { databaseCalls += 1; return fakeFinance().getDatabase(); },
      prepareEnv: (value) => { prepared += 1; return value; },
      logger: recordingLogger(),
    });
    await Promise.all(waits);
    assert.equal(scheduled, expected, `${event.cron} ${JSON.stringify(env)}`);
    assert.equal(waits.length, expected ? 1 : 0);
    assert.equal(databaseCalls, expected ? 1 : 0);
    assert.equal(prepared, expected ? 1 : 0);
  }
});

test("each run claims with limit 50 and passes the claim result through", async () => {
  assert.equal(AW_FINANCE_ALERT_LIMIT, 50);
  const { calls, getDatabase } = fakeFinance();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NOON, logger: recordingLogger() });
  assert.deepEqual(calls, [["claim", { limit: 50 }]]);
  assert.deepEqual(result, { claimed: 2, notified: 4, skipped: "", invariants: "not_due", files: "not_due" });
});

test("the invariant window is 03:00-03:09 Riyadh", () => {
  assert.equal(isInvariantWindow(NIGHT), true);
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T00:00:00Z")), true);
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T00:09:59Z")), true);
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T00:10:00Z")), false);
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T00:12:00Z")), false);
  assert.equal(isInvariantWindow(Date.parse("2026-12-08T23:52:00Z")), false); // 02:52 Riyadh
  assert.equal(isInvariantWindow(Date.parse("2026-12-08T23:59:59Z")), false); // UTC day boundary, 02:59 Riyadh
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T21:02:00Z")), false); // 00:02 Riyadh, Riyadh day boundary
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T03:02:00Z")), false); // 03:02 UTC is 06:02 Riyadh
  assert.equal(isInvariantWindow(Date.parse("2026-12-09T12:02:00Z")), false); // 15:02 Riyadh (no 12-hour clock)
});

test("on the alert cron the invariant window opens exactly once per Riyadh day, at 03:02", () => {
  // Every firing of "2-59/10 * * * *" from 00:02 UTC on 2026-12-08 for four whole days, month end included.
  const hits = [];
  for (let t = Date.parse("2026-12-08T00:02:00Z"); t < Date.parse("2026-12-12T00:00:00Z"); t += 10 * 60 * 1000) {
    if (isInvariantWindow(t)) hits.push(new Date(t).toISOString());
  }
  assert.deepEqual(hits, ["2026-12-08T00:02:00.000Z", "2026-12-09T00:02:00.000Z", "2026-12-10T00:02:00.000Z", "2026-12-11T00:02:00.000Z"]);
  const yearEnd = [];
  for (let t = Date.parse("2026-12-31T00:02:00Z"); t < Date.parse("2027-01-02T00:00:00Z"); t += 10 * 60 * 1000) {
    if (isInvariantWindow(t)) yearEnd.push(new Date(t).toISOString());
  }
  assert.deepEqual(yearEnd, ["2026-12-31T00:02:00.000Z", "2027-01-01T00:02:00.000Z"]);
});

test("the 03:02 run also reads the invariants; a passing check logs only the run summary", async () => {
  const { calls, getDatabase } = fakeFinance();
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
  assert.deepEqual(calls, [["claim", { limit: 50 }], ["invariants", {}]]);
  assert.equal(result.invariants, "ok");
  // Finding 5 of the PR 6 final review: one summary line with counts and status words only.
  assert.deepEqual(logger.lines, [["info", "AW finance alerts", { claimed: 2, notified: 4, skipped: "", invariants: "ok", files: "disabled" }]]);
});

test("a failing invariant check is logged with the check ids only", async () => {
  const breach = { ok: false, custodyNegative: [7], allocationsExceedSource: [], allocationsExceedInvoice: [], refundsExceedPaid: [], payableAboveBasis: [3, 4], closedWithoutReferences: [] };
  const { getDatabase } = fakeFinance({ invariants: async () => breach });
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
  assert.equal(result.invariants, "failed");
  assert.equal(logger.lines.length, 2);
  assert.deepEqual(logger.lines[1], ["info", "AW finance alerts", { claimed: 2, notified: 4, skipped: "", invariants: "failed", files: "disabled" }]);
  const [level, message, detail] = logger.lines[0];
  assert.equal(level, "error");
  assert.equal(message, "AW finance invariants failed");
  assert.deepEqual(JSON.parse(detail.invariants), breach);
});

test("an oversized invariant result is cut to 1000 characters in the log", async () => {
  const breach = { ok: false, custodyNegative: Array.from({ length: 500 }, (_, i) => i + 1) };
  const { getDatabase } = fakeFinance({ invariants: async () => breach });
  const logger = recordingLogger();
  await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
  assert.equal(logger.lines[0][2].invariants.length, 1000);
});

for (const code of ["55P03", "40P01"]) {
  test(`a ${code} from the claim is skipped with only the SQLSTATE logged`, async () => {
    const { calls, getDatabase } = fakeFinance({ claim: async () => { throw sqlError(code, "Supabase rpc/fin_claim_accountant_alerts read failed: detail with secret-ish text"); } });
    const logger = recordingLogger();
    const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
    assert.deepEqual(result, { claimed: 0, notified: 0, skipped: code, invariants: "ok", files: "disabled" });
    // The invariants still run in the 03:02 window.
    assert.deepEqual(calls.map(([name]) => name), ["claim", "invariants"]);
    assert.deepEqual(logger.lines, [["warn", "AW finance alert claim skipped", { code }],
      ["info", "AW finance alerts", { claimed: 0, notified: 0, skipped: code, invariants: "ok", files: "disabled" }]]);
    assert.doesNotMatch(JSON.stringify(logger.lines), /secret-ish|read failed/);
  });
}

test("any other claim error is logged by SQLSTATE without its message, and never rejects", async () => {
  const { calls, getDatabase } = fakeFinance({ claim: async () => { throw sqlError("22P02", "invalid input syntax: 0555 user text"); } });
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
  assert.equal(result.claimed, 0);
  assert.equal(result.invariants, "ok");
  assert.deepEqual(calls.map(([name]) => name), ["claim", "invariants"]);
  assert.deepEqual(logger.lines, [["error", "AW finance alert claim failed", { code: "22P02", status: 500, error: "" }],
    ["info", "AW finance alerts", { claimed: 0, notified: 0, skipped: "", invariants: "ok", files: "disabled" }]]);
});

test("a non-database claim error keeps its message so it can be diagnosed", async () => {
  const { getDatabase } = fakeFinance({ claim: async () => { throw new TypeError("fetch failed"); } });
  const logger = recordingLogger();
  await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NOON, logger });
  assert.deepEqual(logger.lines, [["error", "AW finance alert claim failed", { code: "", status: 0, error: "fetch failed" }]]);
});

test("an invariants read error is logged and swallowed", async () => {
  const { getDatabase } = fakeFinance({ invariants: async () => { throw sqlError("57014", "canceling statement due to statement timeout"); } });
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NIGHT, logger });
  assert.equal(result.invariants, "error");
  assert.deepEqual(logger.lines, [["error", "AW finance invariants read failed", { code: "57014", status: 500, error: "" }],
    ["info", "AW finance alerts", { claimed: 2, notified: 4, skipped: "", invariants: "error", files: "disabled" }]]);
});

test("a failure before the claim (no database) is caught by the scheduler, so waitUntil never rejects", async () => {
  const waits = [];
  const logger = recordingLogger();
  const scheduled = scheduleAwFinanceAlerts({ cron: MONITORING_ALERT_CRON, scheduledTime: NOON }, ON, { waitUntil: (promise) => waits.push(promise) }, {
    getDatabase: () => { throw new Error("Supabase database adapter is gated"); },
    logger,
  });
  assert.equal(scheduled, true);
  const settled = await Promise.allSettled(waits);
  assert.deepEqual(settled.map((entry) => entry.status), ["fulfilled"]);
  assert.deepEqual(logger.lines, [["error", "AW finance alerts failed", { code: "", status: 0, error: "Supabase database adapter is gated" }]]);
});

test("the scheduler passes the event time, so the 03:02 firing reads the invariants", async () => {
  const { calls, getDatabase } = fakeFinance();
  const waits = [];
  scheduleAwFinanceAlerts({ cron: MONITORING_ALERT_CRON, scheduledTime: NIGHT }, ON, { waitUntil: (promise) => waits.push(promise) }, { getDatabase, logger: recordingLogger() });
  await Promise.all(waits);
  assert.deepEqual(calls.map(([name]) => name), ["claim", "invariants"]);
});

// Orphan finance-file cleanup (Task 39c): only in the 03:02 Riyadh firing, after the invariants, and only with its
// own FINANCE_FILE_CLEANUP_ENABLED switch on as well.
const CLEANUP = { FINANCE_FILE_CLEANUP_ENABLED: "true" };
const ORPHAN = `finance/bank_proof/12/00000000-0000-4000-8000-000000000001/${"a".repeat(64)}.pdf`;
function orphanBucket({ fail = false } = {}) {
  const calls = [];
  const object = { key: ORPHAN, etag: "e1", uploaded: new Date(NIGHT - 2 * 24 * 60 * 60 * 1000) };
  const bucket = {
    list: async (options) => { calls.push(["list", options]); if (fail) throw new Error("R2 list failed"); return { objects: [{ ...object }], truncated: false }; },
    head: async (key) => { calls.push(["head", key]); return { ...object }; },
    delete: async (key) => { calls.push(["delete", key]); },
    put: async () => {}, get: async () => null,
  };
  return { bucket, calls };
}

test("the 03:02 run cleans orphan finance files after the invariants; other runs never touch R2", async () => {
  const noon = orphanBucket();
  const daytime = fakeFinance();
  const day = await runAwFinanceAlerts({ FILES_BUCKET: noon.bucket, ...CLEANUP }, { getDatabase: daytime.getDatabase, scheduledTime: NOON, logger: recordingLogger() });
  assert.deepEqual(noon.calls, []);
  assert.equal(day.files, "not_due");
  assert.deepEqual(daytime.calls.map(([name]) => name), ["claim"]);

  const night = orphanBucket();
  const { calls, getDatabase } = fakeFinance();
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({ FILES_BUCKET: night.bucket, ...CLEANUP }, { getDatabase, scheduledTime: NIGHT, logger });
  assert.deepEqual(calls, [["claim", { limit: 50 }], ["invariants", {}], ["knownFileKeys", { keys: [ORPHAN] }]]);
  assert.deepEqual(night.calls.map(([op]) => op), ["list", "head", "delete"]);
  assert.equal(result.files, "done");
  assert.deepEqual(logger.lines, [["info", "AW finance file cleanup", { status: "done", listed: 1, candidates: 1, known: 0, deleted: 1, skipped: 0, truncated: false, capped: false, brake: false }],
    ["info", "AW finance alerts", { claimed: 2, notified: 4, skipped: "", invariants: "ok", files: "done" }]]);
});

test("a known-keys error or an R2 error in the cleanup is logged, deletes nothing and never rejects", async () => {
  const sqlFails = orphanBucket();
  const failing = fakeFinance({ knownFileKeys: async () => { throw sqlError("57014", "Supabase rpc/fin_read_known_file_keys read failed: finance/bank_proof/12"); } });
  const one = await runAwFinanceAlerts({ FILES_BUCKET: sqlFails.bucket, ...CLEANUP }, { getDatabase: failing.getDatabase, scheduledTime: NIGHT, logger: recordingLogger() });
  assert.equal(one.files, "known_keys_error");
  assert.equal(one.invariants, "ok");
  assert.deepEqual(sqlFails.calls.map(([op]) => op), ["list"]);

  const r2Fails = orphanBucket({ fail: true });
  const two = await runAwFinanceAlerts({ FILES_BUCKET: r2Fails.bucket, ...CLEANUP }, { getDatabase: fakeFinance().getDatabase, scheduledTime: NIGHT, logger: recordingLogger() });
  assert.equal(two.files, "r2_error");
});

test("an unexpected throw inside the cleanup is caught and reported as an error", async () => {
  const { getDatabase } = fakeFinance();
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({ ...CLEANUP, get FILES_BUCKET() { throw new Error("binding access failed"); } }, { getDatabase, scheduledTime: NIGHT, logger });
  assert.equal(result.files, "error");
  assert.deepEqual(logger.lines, [["error", "AW finance file cleanup failed", { code: "", status: 0, error: "binding access failed" }],
    ["info", "AW finance alerts", { claimed: 2, notified: 4, skipped: "", invariants: "ok", files: "error" }]]);
});

test("without FINANCE_FILE_CLEANUP_ENABLED exactly \"true\" the 03:02 run never touches R2", async () => {
  assert.equal(isFinanceFileCleanupEnabled(CLEANUP), true);
  for (const value of [undefined, "", "false", "TRUE", "1", true]) {
    const touched = [];
    const bucket = new Proxy({}, { get: (_, key) => { touched.push(String(key)); return async () => null; } });
    const { calls, getDatabase } = fakeFinance();
    const env = { FILES_BUCKET: bucket, ...(value === undefined ? {} : { FINANCE_FILE_CLEANUP_ENABLED: value }) };
    assert.equal(isFinanceFileCleanupEnabled(env), false, String(value));
    const result = await runAwFinanceAlerts(env, { getDatabase, scheduledTime: NIGHT, logger: recordingLogger() });
    assert.equal(result.files, "disabled", String(value));
    assert.deepEqual(touched, [], String(value));
    assert.deepEqual(calls.map(([name]) => name), ["claim", "invariants"]);
  }
});

// Finding 1 of the PR 6 final review: with no active accountant the SQL claims nothing and reports recipients 0.
test("no active accountant: one warning with counts only, and no summary line when nothing was claimed", async () => {
  const { getDatabase } = fakeFinance({ claim: async () => ({ claimed: 0, notified: 0, recipients: 0 }) });
  const logger = recordingLogger();
  const result = await runAwFinanceAlerts({}, { getDatabase, scheduledTime: NOON, logger });
  assert.deepEqual(result, { claimed: 0, notified: 0, skipped: "", invariants: "not_due", files: "not_due" });
  assert.deepEqual(logger.lines, [["warn", "AW finance alerts: no active accountant", { claimed: 0, recipients: 0 }]]);
});

test("a daytime run that claims logs one summary; a daytime run with nothing to claim logs nothing", async () => {
  const busy = recordingLogger();
  await runAwFinanceAlerts({}, { getDatabase: fakeFinance({ claim: async () => ({ claimed: 3, notified: 6, recipients: 2 }) }).getDatabase, scheduledTime: NOON, logger: busy });
  assert.deepEqual(busy.lines, [["info", "AW finance alerts", { claimed: 3, notified: 6, skipped: "", invariants: "not_due", files: "not_due" }]]);
  const quiet = recordingLogger();
  await runAwFinanceAlerts({}, { getDatabase: fakeFinance({ claim: async () => ({ claimed: 0, notified: 0, recipients: 2 }) }).getDatabase, scheduledTime: NOON, logger: quiet });
  assert.deepEqual(quiet.lines, []);
});
