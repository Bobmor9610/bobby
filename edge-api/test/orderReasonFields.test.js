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
  it("the update route validates before reading the order and audits a reason-only update", () => {
    const route = source.slice(source.indexOf("async function updateServiceOrder(request, id, env)"));
    assert.ok(route.indexOf("validateOrderReasonFields(body)") > 0);
    assert.ok(route.indexOf("validateOrderReasonFields(body)") < route.indexOf("FROM service_orders"));
    assert.match(route, /reasonRecordedInBody/);
    assert.match(route, /customerAction === "defer_requested"/);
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
