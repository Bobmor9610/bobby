import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { ORDER_REASON_LIMITS, isDedicatedSchedulingUpdate, validateLegacyOrderUpdateKeys, validateOrderReasonFields } from "../src/services/orderControlPolicy.js";

const source = readFileSync(new URL("../src/services/applicationService.js", import.meta.url), "utf8");

describe("order reason fields on the order update route", () => {
  it("are not protected legacy fields, so operations may send them without a dedicated command", () => {
    const body = { delayReason: "Parts late", delayNote: "n", customerAction: "defer_requested" };
    assert.deepEqual(validateLegacyOrderUpdateKeys(Object.keys(body)).rejectedKeys, []);
    assert.equal(isDedicatedSchedulingUpdate(body), false);
  });
  it("accept text within the limits and absent fields", () => {
    assert.equal(validateOrderReasonFields({}), null);
    assert.equal(validateOrderReasonFields({ delayReason: "x".repeat(ORDER_REASON_LIMITS.delayReason) }), null);
    assert.equal(validateOrderReasonFields({ delayReason: "", delayNote: null }), null);
  });
  it("refuse over-long and non-string reasons", () => {
    const long = validateOrderReasonFields({ delayReason: "x".repeat(501) });
    assert.equal(long.code, "ORDER_REASON_TOO_LONG");
    assert.equal(long.field, "delayReason");
    assert.equal(validateOrderReasonFields({ delayNote: "x".repeat(1001) }).code, "ORDER_REASON_TOO_LONG");
    assert.equal(validateOrderReasonFields({ rescheduleReason: "x".repeat(1001) }).code, "ORDER_REASON_TOO_LONG");
    assert.equal(validateOrderReasonFields({ delayReason: { a: 1 } }).code, "ORDER_REASON_INVALID");
  });
});

describe("scheduling update with a reason for the change", () => {
  it("stays a dedicated scheduling update when rescheduleReason is sent with the appointment", () => {
    assert.equal(isDedicatedSchedulingUpdate({ scheduledDate: "2026-12-01", scheduledTime: "10:00", coordinationNote: "n", status: "scheduled", customerAction: "none", rescheduleReason: "Customer asked" }), true);
  });
  it("still rejects other fields next to the appointment", () => {
    assert.equal(isDedicatedSchedulingUpdate({ scheduledDate: "2026-12-01", rescheduleReason: "x", delayReason: "y" }), false);
  });
  it("audits the reason for the change", async () => {
    const { buildOrderScheduleAudit } = await import("../src/services/orderControlPolicy.js");
    const audit = buildOrderScheduleAudit({ scheduled_date: "2026-11-30" }, { scheduledDate: "2026-12-01", scheduledTime: "", coordinationNote: "", rescheduleReason: " Customer asked " });
    assert.equal(audit.rescheduleReason, "Customer asked");
    assert.equal("rescheduleReason" in buildOrderScheduleAudit({}, { scheduledDate: "2026-12-01" }), false);
  });
});

// Behavioural: the reason-only path against a fake DB.
import { tryRecordOrderReason, isReasonOnlyUpdate } from "../src/services/orderReasonUpdate.js";

function fixture(row) {
  const state = { row: { ...row }, writes: [], audits: [], selects: 0 };
  const env = { DB: { prepare: (sql) => ({ bind: (...args) => ({
    first: async () => { state.selects += 1; return state.row; },
    run: async () => {
      assert.match(sql, /^UPDATE service_orders\s+SET delay_reason = \?, delay_note = \?, customer_action = \?, reschedule_reason = \?, audit_log_json = \?/);
      state.writes.push(args);
      Object.assign(state.row, { delay_reason: args[0], delay_note: args[1], customer_action: args[2], reschedule_reason: args[3], audit_log_json: args[4] });
    },
  }) }) } };
  const call = (body, isOperationsManager = true) => tryRecordOrderReason({
    isOperationsManager, env, request: {}, actor: { role: "operations_manager", sub: "1" }, orderId: 5, body,
    json: (data, status) => ({ data, status }),
    writeAuditLog: async (_e, _r, entry) => { state.audits.push(entry); },
    normalizeAuditLogEntries: (entries) => entries, parseJsonArray: (v) => JSON.parse(v || "[]"),
    readOrder: async () => ({ id: 5, ...state.row }),
  });
  return { state, call };
}
// Unscheduled, incomplete awaiting order: no scheduled date, map link or AC type.
const incomplete = { id: 5, status: "pending", request_number: "R-5", delay_reason: "", delay_note: "", customer_action: "none", reschedule_reason: "", audit_log_json: "[]" };

describe("reason-only update (behavioural)", () => {
  it("records a reason on an unscheduled, incomplete order and writes only reason columns", async () => {
    const f = fixture(incomplete);
    const res = await f.call({ delayReason: "Parts late", delayNote: "call Sunday" });
    assert.equal(res.status, 200);
    assert.equal(f.state.row.delay_reason, "Parts late");
    assert.equal(f.state.row.delay_note, "call Sunday");
    assert.equal(f.state.row.customer_action, "none");
    assert.equal(f.state.audits.length, 1);
    assert.deepEqual(f.state.audits[0].metadata.fields, ["delayReason", "delayNote"]);
    const log = JSON.parse(f.state.row.audit_log_json);
    assert.match(log[0].message, /السبب: Parts late/);
    assert.match(log[0].message, /الملاحظة: call Sunday/);
  });
  it("records a deferral and the unreachable token", async () => {
    const f = fixture(incomplete);
    assert.equal((await f.call({ customerAction: "defer_requested" })).status, 200);
    assert.equal(f.state.row.customer_action, "defer_requested");
    assert.match(JSON.parse(f.state.row.audit_log_json)[0].message, /طلب التأجيل/);
    assert.doesNotMatch(JSON.parse(f.state.row.audit_log_json)[0].message, /السبب/);
    const g = fixture(incomplete);
    await g.call({ delayReason: "[unreachable]" });
    assert.equal(g.state.row.delay_reason, "[unreachable]");
  });
  it("describes a note-only update as a note, not a reason", async () => {
    const f = fixture({ ...incomplete, delay_reason: "Parts late" });
    await f.call({ delayNote: "new note" });
    const message = JSON.parse(f.state.row.audit_log_json)[0].message;
    assert.match(message, /الملاحظة: new note/);
    assert.doesNotMatch(message, /السبب/);
  });
  it("refuses over-long reasons with 422 and writes nothing; 404 for a missing order", async () => {
    const f = fixture(incomplete);
    const res = await f.call({ delayReason: "x".repeat(501) });
    assert.equal(res.status, 422);
    assert.equal(f.state.writes.length, 0);
    f.state.row = null;
    assert.equal((await f.call({ delayReason: "ok" })).status, 404);
  });
  it("is not taken by other roles or by mixed bodies, which keep the full update route", async () => {
    const f = fixture(incomplete);
    assert.equal(await f.call({ delayReason: "x" }, false), null);
    assert.equal(await f.call({ delayReason: "x", scheduledDate: "2026-12-01" }), null);
    assert.equal(await f.call({ delayReason: "x", status: "canceled" }), null);
    assert.equal(await f.call({ customerAction: "cancel_requested" }), null);
    assert.equal(f.state.selects, 0);
    assert.equal(f.state.writes.length, 0);
    assert.equal(isReasonOnlyUpdate({}), false);
  });
});

it("the order update route hands reason-only updates to the narrow path with the operations gate", () => {
  assert.match(source, /tryRecordOrderReason\(\{\s*isOperationsManager,/);
});
