import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

const KEY_A = "11111111-2222-4333-8444-555555555555";
const KEY_B = "66666666-7777-4888-9999-aaaaaaaaaaaa";

function harness({ status = "scheduled", technicianUserId = 42, raceWith = null, extra = {} } = {}) {
  let row = {
    id: 12, status, technician_id: 7, technician_user_id: technicianUserId, request_number: "E2E-1",
    updated_at: "2026-11-08T08:00:00.000Z", audit_log_json: [], ...extra,
  };
  const writes = [];
  const notifications = [];
  let opsioCalls = 0;
  let clock = 0;
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", roles: ["technician"], sub: "42" }),
    readJson: async (request) => request.json(),
    json: (data, status) => ({ data, status }),
    parseJsonArray: (value) => (Array.isArray(value) ? value : JSON.parse(value || "[]")),
    normalizeAuditLogEntries: (entries) => entries.filter(Boolean).map((entry) => ({ id: entry.id || `audit-${entries.indexOf(entry)}`, type: entry.type, message: entry.message })),
    mapOrderStatusLabel: (value) => value,
    readInternalAreaClusters: async () => [],
    notifyUsersByRoles: async (...args) => notifications.push(args[2]),
    notifyOperationsManagersAboutStatusChange: async (...args) => notifications.push(args[1]),
    writeAuditLog: async () => {},
    readServiceTimeStandards: async () => [],
    mapTechnician: (value) => value,
    readImportedTechnicianAssignment: () => ({ techId: "", techCode: "" }),
    readServiceOrderReferenceIds: () => ({}),
    extractImportReferenceValue: () => "",
    extractExcelStatusFromNotes: () => "",
    deriveOrderAssignmentPresentation: () => ({}),
    resolveInternalAreaCluster: () => null,
    resolveOrderRegionFields: () => ({}),
    normalizeDeliveryType: (value) => value,
    normalizeServiceItems: () => [],
    parseStoredServiceItems: () => [],
    getDatabase: () => ({
      provider: "supabase",
      operations: {
        // The schema-mismatched writer must never be reached for these commands.
        updateOrderStatus: async () => { opsioCalls += 1; throw new Error("orders table missing"); },
        getOrderStatusContext: async () => { opsioCalls += 1; throw new Error("orders table missing"); },
        getTechnicianRowForUser: async () => ({ id: 7, user_id: "42" }),
        listServiceOrderPhotoRows: async () => ({ results: [] }),
      },
      serviceOrders: {
        getById: async () => ({ ...row }),
        updateById: async (_id, patch, options = {}) => {
          if (raceWith) { row = { ...row, ...raceWith }; raceWith = null; }
          const expect = options.expect || {};
          if (Object.entries(expect).some(([column, value]) => String(row[column] ?? "") !== String(value ?? ""))) return null;
          clock += 1;
          row = { ...row, ...patch, updated_at: `2026-11-08T08:00:0${clock}.000Z` };
          writes.push(patch);
          return { ...row };
        },
      },
      serviceOrderPhotos: { listByOrderIds: async () => ({ results: [] }) },
    }),
  });
  const send = (body, key) => service.updateServiceOrderStatus(new Request("https://api.example.test/api/operations/orders/12/status", {
    method: "PUT",
    headers: { "content-type": "application/json", ...(key ? { "idempotency-key": key } : {}) },
    body: JSON.stringify(body),
  }), "12", {});
  return { send, writes, notifications, row: () => row, opsioCalls: () => opsioCalls };
}

describe("technician start and reschedule on service_orders", () => {
  it("starts a customer-paid order before any payment: cash is collected on arrival", async () => {
    // As cpo_create_order leaves it: scheduled, with nothing collected yet.
    const h = harness({ extra: { order_source_code: "customer_paid", source: "customer_paid", closure_policy: "internal_direct" } });
    const response = await h.send({ status: "in_transit" }, KEY_A);
    assert.equal(response.status, 200);
    assert.equal(h.row().status, "in_transit");
  });

  it("starts a scheduled order once and never touches the missing Opsio tables", async () => {
    const h = harness();
    const response = await h.send({ status: "in_transit" }, KEY_A);
    assert.equal(response.status, 200);
    assert.equal(response.data.applied, true);
    assert.equal(h.row().status, "in_transit");
    assert.equal(h.writes.length, 1);
    assert.equal(h.opsioCalls(), 0);
    assert.ok(h.row().audit_log_json.some((entry) => entry.id === `cmd:${KEY_A}:in_transit`));
  });

  it("replays the same command without a second write or notification", async () => {
    const h = harness();
    await h.send({ status: "in_transit" }, KEY_A);
    const notified = h.notifications.length;
    const replay = await h.send({ status: "in_transit" }, KEY_A);
    assert.equal(replay.status, 200);
    assert.equal(replay.data.replayed, true);
    assert.equal(h.writes.length, 1);
    assert.equal(h.notifications.length, notified);
  });

  it("refuses a reschedule even when it reuses a key already applied", async () => {
    const h = harness();
    await h.send({ status: "in_transit" }, KEY_A);
    const reused = await h.send({ status: "rescheduled", suspensionReason: "Customer absent" }, KEY_A);
    assert.equal(reused.status, 403);
    assert.equal(reused.data.code, "TECHNICIAN_RESCHEDULE_FORBIDDEN");
    assert.equal(h.writes.length, 1);
  });

  it("reports a state conflict with the current order instead of applying again", async () => {
    const h = harness({ status: "in_transit" });
    const response = await h.send({ status: "in_transit" }, KEY_B);
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ORDER_STATUS_CONFLICT");
    assert.equal(response.data.currentStatus, "in_transit");
    assert.equal(h.writes.length, 0);
  });

  it("detects a concurrent change between read and write", async () => {
    const h = harness({ raceWith: { status: "canceled", updated_at: "2026-11-08T09:00:00.000Z" } });
    const response = await h.send({ status: "in_transit" }, KEY_A);
    assert.equal(response.status, 409);
    assert.equal(response.data.code, "ORDER_STATUS_CONFLICT");
    assert.equal(response.data.currentStatus, "canceled");
    assert.equal(h.writes.length, 0);
  });

  it("refuses technician rescheduling from every state, with or without a reason (owner decision 2026-11-12)", async () => {
    for (const status of ["scheduled", "in_transit", "suspended", "pending"]) {
      for (const body of [
        { status: "rescheduled" },
        { status: "rescheduled", suspensionReason: "Customer absent", suspensionNote: "Synthetic" },
        { status: "Rescheduled", suspensionReason: "Customer absent" },
      ]) {
        const h = harness({ status });
        const response = await h.send(body, KEY_B);
        assert.equal(response.status, 403, `${status} -> ${body.status}`);
        assert.equal(response.data.code, "TECHNICIAN_RESCHEDULE_FORBIDDEN");
        assert.equal(h.writes.length, 0);
        assert.equal(h.notifications.length, 0);
        assert.equal(h.row().status, status);
      }
    }
  });

  it("refuses transitions outside the technician table", async () => {
    for (const [status, body] of [["suspended", { status: "in_transit" }], ["completed", { status: "rescheduled", suspensionReason: "x" }], ["scheduled", { status: "scheduled" }], ["scheduled", { status: "pending" }], ["scheduled", { status: "suspended", suspensionReason: "x" }]]) {
      const h = harness({ status });
      const response = await h.send(body, KEY_A);
      assert.ok([400, 403, 409].includes(response.status), `${status} -> ${body.status}: ${response.status}`);
      assert.equal(h.writes.length, 0);
    }
  });

  it("refuses an order assigned to someone else and a malformed key", async () => {
    const other = harness({ technicianUserId: 99 });
    assert.equal((await other.send({ status: "in_transit" }, KEY_A)).status, 403);
    assert.equal(other.writes.length, 0);
    const bad = harness();
    assert.equal((await bad.send({ status: "in_transit" }, "short")).status, 400);
    assert.equal(bad.writes.length, 0);
  });
});
