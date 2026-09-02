import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

function createRequest(reason = "Approved test-order cancellation") {
  return new Request("https://api.example.test/api/operations/orders/14098/cancel", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

describe("service-order cancellation audit", () => {
  it("persists cancellation fields and both audit trails through the system route", async () => {
    const writes = [];
    const centralAudits = [];
    let readCount = 0;
    const existing = {
      id: 14098,
      request_number: "CS-260826-110237-PTG",
      customer_name: "Zamil Food Industries Co",
      status: "scheduled",
      notes: "Manual customer-service order",
      audit_log_json: JSON.stringify([{ type: "created" }]),
    };
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "admin", sub: "7", name: "Owner" }),
      readJson: async () => ({ reason: "Approved test-order cancellation" }),
      json: (data, status) => ({ data, status }),
      parseJsonArray: (value) => JSON.parse(value || "[]"),
      normalizeAuditLogEntries: (entries) => entries,
      readInternalAreaClusters: async () => [],
      mapServiceOrderRow: (row) => row,
      notifyOperationsManagersAboutStatusChange: async () => {},
      writeAuditLog: async (_env, _request, entry) => centralAudits.push(entry),
      getDatabase: () => ({
        operations: { listServiceOrderPhotoRows: async () => ({ results: [] }) },
        serviceOrders: {
          getById: async () => (++readCount === 1 ? existing : null),
          updateById: async (_id, patch) => { writes.push(patch); },
        },
      }),
    });

    const response = await service.cancelServiceOrder(createRequest(), "14098", {});

    assert.equal(response.status, 200);
    assert.equal(writes.length, 1);
    assert.equal(writes[0].status, "canceled");
    assert.equal(writes[0].cancellation_reason, "Approved test-order cancellation");
    assert.ok(writes[0].canceled_at);
    assert.equal(writes[0].audit_log_json.at(-1).status, "canceled");
    assert.equal(writes[0].audit_log_json.at(-1).reason, "Approved test-order cancellation");
    assert.equal(centralAudits.length, 1);
    assert.equal(centralAudits[0].targetId, "14098");
    assert.deepEqual(centralAudits[0].before, { status: "scheduled" });
    assert.deepEqual(centralAudits[0].after, { status: "canceled" });
  });

  it("rejects a missing reason and never mutates the order", async () => {
    let wrote = false;
    const service = createServiceOrdersService({
      requireRoles: async () => ({ role: "admin", sub: "7" }),
      readJson: async () => ({ reason: "" }),
      json: (data, status) => ({ data, status }),
      getDatabase: () => ({ serviceOrders: {
        getById: async () => ({ id: 14098, status: "scheduled" }),
        updateById: async () => { wrote = true; },
      } }),
    });

    const response = await service.cancelServiceOrder(createRequest(""), "14098", {});
    assert.equal(response.status, 422);
    assert.equal(wrote, false);
  });

  it("allows customer service to use the dedicated cancellation command", async () => {
    let requiredRoles;
    let readCount = 0;
    const service = createServiceOrdersService({
      requireRoles: async (_request, _env, roles) => {
        requiredRoles = roles;
        return { role: "customer_service", sub: "9" };
      },
      readJson: async () => ({ reason: "Customer confirmed cancellation" }),
      json: (data, status) => ({ data, status }),
      parseJsonArray: () => [],
      normalizeAuditLogEntries: (entries) => entries,
      readInternalAreaClusters: async () => [],
      mapServiceOrderRow: (row) => row,
      notifyOperationsManagersAboutStatusChange: async () => {},
      writeAuditLog: async () => {},
      getDatabase: () => ({
        operations: { listServiceOrderPhotoRows: async () => ({ results: [] }) },
        serviceOrders: {
          getById: async () => (++readCount === 1 ? { id: 14098, request_number: "CS-1", status: "scheduled", audit_log_json: [] } : null),
          updateById: async () => {},
        },
      }),
    });

    assert.equal((await service.cancelServiceOrder(createRequest(), "14098", {})).status, 200);
    assert.deepEqual(requiredRoles, ["admin", "customer_service", "technician"]);
  });
});
