import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function fixture(overrides = {}) {
  const row = { id: 12, status: "scheduled", closure_policy: "internal_direct",
    scheduled_date: "2026-11-13", technician_id: 7, audit_log_json: "[]", ...overrides };
  let reads = 0;
  const writes = [];
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "operations_manager", sub: "42" }),
    readJson: (request) => request.json(), json: (data, status) => ({ data, status }),
    readInternalAreaClusters: async () => [], parseJsonArray: JSON.parse,
    normalizeAuditLogEntries: (entries) => entries, mapOrderStatusLabel: (status) => status,
    notifyUsersByRoles: async () => {}, notifyOperationsManagersAboutStatusChange: async () => {},
    now: () => new Date("2026-11-13T09:00:00Z"),
    getDatabase: () => ({ provider: "supabase", operations: {
      updateOrderStatus: async () => { throw new Error("Legacy orders/order_status tables do not exist"); },
    }, serviceOrders: {
      getById: async () => ++reads === 1 ? row : null,
      updateById: async (_id, change) => { writes.push(change); return { ...row, ...change }; },
    } }),
  });
  return { writes, call: (status) => service.updateServiceOrderStatus(new Request("https://local.test/api/operations/orders/12/status", {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ status }),
  }), "12", {}) };
}

describe("canonical service_orders status writer", () => {
  it("updates the operational table even when the adapter exposes the legacy writer", async () => {
    const f = fixture();
    assert.equal((await f.call("in_transit")).status, 200);
    assert.equal(f.writes[0].status, "in_transit");
  });
  it("does not reopen a completed order through the general status route", async () => {
    const f = fixture({ status: "completed" });
    assert.equal((await f.call("scheduled")).status, 409);
    assert.equal(f.writes.length, 0);
  });
  it("does not close a provider order through the general status route", async () => {
    const f = fixture({ closure_policy: "provider_otp" });
    assert.equal((await f.call("completed")).status, 409);
    assert.equal(f.writes.length, 0);
  });
  it("replays an unchanged open status without another write", async () => {
    const f = fixture({ status: "in_transit" });
    assert.equal((await f.call("in_transit")).status, 200);
    assert.equal(f.writes.length, 0);
  });
});
