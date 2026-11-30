import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { createServiceOrdersService, isCancellationReasonMissing } from "../src/services/ordersService.js";

// Spec 4.5: operations users must give a reason to cancel an order through the status route,
// and admin / operations manager must give a reason to request a reschedule (customer service
// already had to). Missing reason is 422 ORDER_REASON_REQUIRED and nothing is written.

function canonicalFixture(role, body) {
  const row = { id: 12, status: "scheduled", closure_policy: "internal_direct",
    scheduled_date: "2026-11-13", technician_id: 7, audit_log_json: "[]" };
  let reads = 0;
  const writes = [];
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role, sub: "42" }),
    readJson: (request) => request.json(), json: (data, status) => ({ data, status }),
    readInternalAreaClusters: async () => [], parseJsonArray: JSON.parse, deriveOrderAssignmentPresentation: () => ({}), buildServiceOrderImportMeta: () => ({}),
    normalizeAuditLogEntries: (entries) => entries, mapOrderStatusLabel: (status) => status,
    notifyUsersByRoles: async () => {}, notifyOperationsManagersAboutStatusChange: async () => {},
    getDatabase: () => ({ provider: "supabase", operations: {}, serviceOrders: {
      getById: async () => ++reads === 1 ? row : null,
      updateById: async (_id, change) => { writes.push(change); return { ...row, ...change }; },
    } }),
  });
  return { writes, call: () => service.updateServiceOrderStatus(new Request("https://local.test/api/operations/orders/12/status", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), "12", {}) };
}

function writerFixture(role, body) {
  const calls = [];
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role, sub: "42" }),
    readJson: (request) => request.json(), json: (data, status) => ({ data, status }),
    readInternalAreaClusters: async () => [],
    getDatabase: () => ({ provider: "supabase", operations: {
      updateOrderStatus: async (...args) => { calls.push(args); return { id: 12, status: "canceled", audit_log_json: "[]" }; },
    } }),
  });
  return { calls, call: () => service.updateServiceOrderStatus(new Request("https://local.test/api/operations/orders/12/status", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), "12", {}) };
}

describe("canonical status route: cancel needs a reason", () => {
  for (const role of ["admin", "operations_manager"]) {
    it(`refuses a ${role} cancel without a reason and writes nothing`, async () => {
      const f = canonicalFixture(role, { status: "canceled" });
      const response = await f.call();
      assert.equal(response.status, 422);
      assert.equal(response.data.code, "ORDER_REASON_REQUIRED");
      assert.equal(f.writes.length, 0);
    });
  }
  it("refuses a blank and an over-long reason", async () => {
    for (const reason of ["   ", "x".repeat(1001)]) {
      const f = canonicalFixture("operations_manager", { status: "canceled", reason });
      assert.equal((await f.call()).status, 422);
      assert.equal(f.writes.length, 0);
    }
  });
  it("stores the reason and the cancel time", async () => {
    const f = canonicalFixture("operations_manager", { status: "canceled", reason: "  Customer withdrew  " });
    assert.equal((await f.call()).status, 200);
    assert.equal(f.writes[0].status, "canceled");
    assert.equal(f.writes[0].cancellation_reason, "Customer withdrew");
    assert.ok(f.writes[0].canceled_at);
  });
  it("does not ask for a reason on other statuses", async () => {
    const f = canonicalFixture("operations_manager", { status: "in_transit" });
    assert.equal((await f.call()).status, 200);
  });
});

describe("Supabase writer status route: cancel needs a reason", () => {
  it("refuses a cancel without a reason and writes nothing", async () => {
    const f = writerFixture("operations_manager", { status: "canceled" });
    const response = await f.call();
    assert.equal(response.status, 422);
    assert.equal(response.data.code, "ORDER_REASON_REQUIRED");
    assert.equal(f.calls.length, 0);
  });
  it("stores the reason when given", async () => {
    const f = writerFixture("customer_service", { status: "canceled", reason: "Customer withdrew" });
    // The row mapper after the write needs many unrelated helpers; only the write is under test.
    await f.call().catch(() => {});
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0][2].cancellation_reason, "Customer withdrew");
  });
});

describe("order update route: reschedule needs a reason from operations too", () => {
  it("checks every operations role before any write, with the shared code", async () => {
    const source = await readFile(new URL("../src/services/applicationService.js", import.meta.url), "utf8");
    const start = source.indexOf("async function updateServiceOrder(");
    const route = source.slice(start, source.indexOf("function isComplaintWorkflowPatch(", start + 1));
    const check = route.indexOf('body.customerAction === "reschedule_requested" && !rescheduleReason');
    assert.ok(check > 0, "the reschedule reason check exists");
    const line = route.slice(check - 120, check + 400);
    assert.match(line, /isCustomerService \|\| isOperationsManager/);
    assert.match(line, /ORDER_REASON_REQUIRED/);
    assert.match(line, /422/);
    const write = route.indexOf("UPDATE service_orders", check);
    assert.ok(write === -1 || write > check, "the check runs before the write");
  });
});

describe("order update route: cancel needs a reason from every operations role", () => {
  it("requires a reason when an operations manager or admin sets status canceled", () => {
    // isOperationsManager is true for admin too (applicationService: role === "operations_manager" || isAdmin).
    assert.equal(isCancellationReasonMissing({ isOperationsManager: true, statusInBody: true, status: "canceled", cancellationReason: "" }), true);
    assert.equal(isCancellationReasonMissing({ isOperationsManager: true, statusInBody: true, status: "canceled", cancellationReason: "   " }), true);
    assert.equal(isCancellationReasonMissing({ isOperationsManager: true, statusInBody: true, status: "canceled", cancellationReason: "Customer withdrew" }), false);
    assert.equal(isCancellationReasonMissing({ isOperationsManager: true, statusInBody: true, status: "scheduled", cancellationReason: "" }), false);
    // An unrelated edit of an order that is already canceled is not blocked.
    assert.equal(isCancellationReasonMissing({ isOperationsManager: true, statusInBody: false, status: "canceled", cancellationReason: "" }), false);
  });

  it("keeps the customer service rule and leaves technicians to their own rules", () => {
    assert.equal(isCancellationReasonMissing({ isCustomerService: true, statusInBody: false, status: "canceled", cancellationReason: "" }), true);
    assert.equal(isCancellationReasonMissing({ isCustomerService: true, statusInBody: true, status: "canceled", cancellationReason: "No longer needed" }), false);
    assert.equal(isCancellationReasonMissing({ statusInBody: true, status: "canceled", cancellationReason: "" }), false);
  });

  it("refuses with 422 ORDER_REASON_REQUIRED before any write", async () => {
    const source = await readFile(new URL("../src/services/applicationService.js", import.meta.url), "utf8");
    const start = source.indexOf("async function updateServiceOrder(");
    const route = source.slice(start, source.indexOf("function isComplaintWorkflowPatch(", start + 1));
    const check = route.indexOf("isCancellationReasonMissing({ isCustomerService, isOperationsManager, statusInBody: body.status !== undefined, status, cancellationReason })");
    assert.ok(check > 0, "the cancel reason check uses every operations role");
    const line = route.slice(check, check + 300);
    assert.match(line, /422/);
    assert.match(line, /ORDER_REASON_REQUIRED/);
    assert.doesNotMatch(route, /Cancellation reason is required/);
    // The general update write (the path a status change takes) comes after the check.
    const write = route.indexOf("UPDATE service_orders", check);
    assert.ok(write > check, "the order update write runs after the cancel reason check");
  });
});
