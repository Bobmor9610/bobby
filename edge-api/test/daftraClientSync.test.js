// edge-api/test/daftraClientSync.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { isDaftraPullDue, isDaftraSyncEnabled, runDaftraClientPull, scheduleDaftraClientPull } from "../src/services/daftraClientSync.js";
import { MONITORING_ALERT_CRON } from "../src/services/monitoringAlertService.js";

const ENV = { DAFTRA_SYNC_ENABLED: "true", DAFTRA_SUBDOMAIN: "trkeebpro", DAFTRA_API_KEY: "test-key-not-real" };
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const quiet = () => { const lines = []; return { lines, info: (...a) => lines.push(["info", ...a]), warn: (...a) => lines.push(["warn", ...a]), error: (...a) => lines.push(["error", ...a]) }; };

function store(overrides = {}) {
  const calls = [];
  const daftra = {
    startPull: async (args) => (calls.push(["startPull", args]), { runId: 5 }),
    ingestClients: async (args) => (calls.push(["ingestClients", args]), { inserted: args.rows.length }),
    finishPull: async (args) => (calls.push(["finishPull", args]), { status: args.complete ? "complete" : "incomplete" }),
    applyMatching: async (args) => (calls.push(["applyMatching", args]), { linked: 2, suggested: 1, needsReview: 0, conflicts: 0, conflictsCleared: 0 }),
    ...overrides,
  };
  return { calls, getDatabase: () => ({ daftra }) };
}
const pages = (count, perPage = 2) => async (url) => {
  const page = Number(new URL(url).searchParams.get("page"));
  return json({ data: Array.from({ length: perPage }, (_, i) => ({ Client: { id: page * 100 + i, type: 3, business_name: "شركة", bn1: "300465784610003" } })), pagination: { page, page_count: count } });
};

test("isDaftraSyncEnabled needs the exact switch and the connection settings", () => {
  assert.equal(isDaftraSyncEnabled(ENV), true);
  assert.equal(isDaftraSyncEnabled({ ...ENV, DAFTRA_SYNC_ENABLED: "1" }), false);
  assert.equal(isDaftraSyncEnabled({ ...ENV, DAFTRA_API_KEY: "" }), false);
  assert.equal(isDaftraSyncEnabled({}), false);
});

test("isDaftraPullDue fires once in each 6-hour Riyadh window on the alert cron", () => {
  const at = (iso) => isDaftraPullDue(Date.parse(iso));
  assert.equal(at("2026-12-16T21:02:00Z"), true); // 00:02 Riyadh
  assert.equal(at("2026-12-17T03:02:00Z"), true); // 06:02
  assert.equal(at("2026-12-17T09:02:00Z"), true); // 12:02
  assert.equal(at("2026-12-17T15:02:00Z"), true); // 18:02
  assert.equal(at("2026-12-17T03:12:00Z"), false);
  assert.equal(at("2026-12-17T04:02:00Z"), false);
  let due = 0;
  for (let minute = 2; minute < 24 * 60; minute += 10) if (isDaftraPullDue(Date.parse("2026-12-17T00:00:00Z") + minute * 60000)) due += 1;
  assert.equal(due, 4);
});

test("a full pull reads every page, ingests each, closes complete and matches", async () => {
  const { calls, getDatabase } = store();
  const logger = quiet();
  const result = await runDaftraClientPull(ENV, { getDatabase, fetchImpl: pages(3), logger });
  assert.deepEqual(calls.map((c) => c[0]), ["startPull", "ingestClients", "ingestClients", "ingestClients", "finishPull", "applyMatching"]);
  assert.deepEqual(calls.find((c) => c[0] === "finishPull")[1], { runId: 5, complete: true, errorCode: "" });
  assert.equal(calls[1][1].runId, 5);
  assert.equal(calls[1][1].rows[0].vatNumber, "300465784610003");
  assert.equal(result.complete, true);
  assert.equal(result.seen, 6);
  assert.equal(logger.lines[0][0], "info");
  // Logs carry counts only: no VAT numbers, names or the key.
  const text = JSON.stringify(logger.lines);
  assert.equal(text.includes("300465784610003"), false);
  assert.equal(text.includes("test-key-not-real"), false);
  assert.equal(text.includes("شركة"), false);
});

test("a failed page closes the run incomplete (never complete) and still matches what was seen", async () => {
  const { calls, getDatabase } = store();
  const logger = quiet();
  let n = 0;
  const fetchImpl = async (url) => (++n === 2 ? new Response("x", { status: 500 }) : pages(3)(url));
  const result = await runDaftraClientPull(ENV, { getDatabase, fetchImpl, logger });
  assert.deepEqual(calls.find((c) => c[0] === "finishPull")[1], { runId: 5, complete: false, errorCode: "DAFTRA_HTTP_500" });
  assert.equal(calls.filter((c) => c[0] === "ingestClients").length, 1);
  assert.equal(calls.at(-1)[0], "applyMatching");
  assert.equal(result.complete, false);
  assert.equal(logger.lines[0][0], "warn");
});

test("an ingest failure is DAFTRA_INGEST_FAILED and the page cap is DAFTRA_TOO_MANY_PAGES", async () => {
  const failing = store({ ingestClients: async () => { throw new Error("db down"); } });
  const one = await runDaftraClientPull(ENV, { getDatabase: failing.getDatabase, fetchImpl: pages(1), logger: quiet() });
  assert.equal(one.errorCode, "DAFTRA_INGEST_FAILED");
  assert.equal(failing.calls.find((c) => c[0] === "finishPull")[1].complete, false);
  const endless = store();
  const many = await runDaftraClientPull(ENV, { getDatabase: endless.getDatabase, fetchImpl: pages(999, 1), logger: quiet() });
  assert.equal(many.errorCode, "DAFTRA_TOO_MANY_PAGES");
  assert.equal(many.pages, 50);
  assert.equal(endless.calls.find((c) => c[0] === "finishPull")[1].complete, false);
});

test("a run already open is skipped without reading Daftra; an existing runId is not reopened", async () => {
  const busy = store({ startPull: async () => { throw Object.assign(new Error("running"), { code: "PT409" }); } });
  let fetched = 0;
  const skipped = await runDaftraClientPull(ENV, { getDatabase: busy.getDatabase, fetchImpl: async () => (fetched += 1, json({ data: [] })), logger: quiet() });
  assert.equal(skipped.skipped, "DAFTRA_PULL_RUNNING");
  assert.equal(fetched, 0);
  assert.deepEqual(busy.calls, []);
  const other = store({ startPull: async () => { throw Object.assign(new Error("x"), { code: "XX000" }); } });
  await assert.rejects(runDaftraClientPull(ENV, { getDatabase: other.getDatabase, fetchImpl: pages(1), logger: quiet() }));
  const given = store();
  await runDaftraClientPull(ENV, { getDatabase: given.getDatabase, fetchImpl: pages(1), logger: quiet(), runId: 9 });
  assert.equal(given.calls.some((c) => c[0] === "startPull"), false);
  assert.equal(given.calls.find((c) => c[0] === "finishPull")[1].runId, 9);
});

test("the scheduler runs only on the alert cron, in the window, with the switch on, and never throws", async () => {
  const due = Date.parse("2026-12-17T03:02:00Z");
  const waits = [];
  const ctx = { waitUntil: (p) => waits.push(p) };
  const { calls, getDatabase } = store();
  const run = (event, env = ENV) => scheduleDaftraClientPull(event, env, ctx, { getDatabase, fetchImpl: pages(1), logger: quiet() });
  assert.equal(run({ cron: "*/5 * * * *", scheduledTime: due }), false);
  assert.equal(run({ cron: MONITORING_ALERT_CRON, scheduledTime: due + 10 * 60000 }), false);
  assert.equal(run({ cron: MONITORING_ALERT_CRON, scheduledTime: due }, { ...ENV, DAFTRA_SYNC_ENABLED: "false" }), false);
  assert.equal(waits.length, 0);
  assert.equal(run({ cron: MONITORING_ALERT_CRON, scheduledTime: due }), true);
  await Promise.all(waits);
  assert.equal(calls.at(-1)[0], "applyMatching");
  const logger = quiet();
  const broken = store({ startPull: async () => { throw Object.assign(new Error("x"), { code: "XX000" }); } });
  scheduleDaftraClientPull({ cron: MONITORING_ALERT_CRON, scheduledTime: due }, ENV, ctx, { getDatabase: broken.getDatabase, fetchImpl: pages(1), logger });
  await Promise.all(waits);
  assert.equal(logger.lines[0][0], "error");
});
