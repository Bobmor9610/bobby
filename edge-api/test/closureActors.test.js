import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServiceOrdersService } from "../src/services/ordersService.js";

const TODAY = "2026-10-02";
const NOW = () => new Date("2026-10-02T09:00:00.000Z");
// Technicians: 10 = top-level manager (user 42), 11 = member of 10 (user 43),
// 20 = another top-level manager (user 52), 21 = member of 20 (user 53).
const TECHNICIANS = {
  42: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null, status: "available" },
  43: { id: 11, user_id: 43, team_role: "member", manager_technician_id: 10, status: "available" },
  52: { id: 20, user_id: 52, team_role: "manager", manager_technician_id: null, status: "available" },
  53: { id: 21, user_id: 53, team_role: "member", manager_technician_id: 20, status: "available" },
};
const TEAMS = { 10: [TECHNICIANS[43]], 20: [TECHNICIANS[53]] };

function harness({ actorUserId, order, providerStatus = "scheduled" }) {
  let row = { id: 12, status: "scheduled", photo_count: 0, audit_log_json: "[]", zamil_closure_status: "idle",
    scheduled_date: TODAY, work_started_at: "2020-01-01T00:00:00.000Z", standard_duration_minutes: 1, ...order };
  const internalCalls = [];
  const writes = [];
  const service = createServiceOrdersService({
    requireRoles: async () => ({ role: "technician", roles: ["technician"], sub: String(actorUserId) }),
    readJson: async () => ({ otpCode: "246813" }),
    readInternalAreaClusters: async () => [],
    parseJsonArray: (value) => (Array.isArray(value) ? value : JSON.parse(value || "[]")),
    normalizeAuditLogEntries: (entries) => entries.filter(Boolean),
    json: (data, status) => ({ data, status }),
    now: NOW,
    readServiceTimeStandards: async () => [], mapTechnician: (value) => value, mapOrderStatusLabel: (value) => value,
    readImportedTechnicianAssignment: () => ({ techId: "", techCode: "" }), readServiceOrderReferenceIds: () => ({}),
    extractImportReferenceValue: () => "", extractExcelStatusFromNotes: () => "", deriveOrderAssignmentPresentation: () => ({}),
    resolveInternalAreaCluster: () => null, resolveOrderRegionFields: () => ({}), normalizeDeliveryType: (value) => value,
    normalizeServiceItems: () => [], parseStoredServiceItems: () => [],
    requestProvider: async (_env, path, options) => {
      if (options.method === "GET") return { body: { workOrder: { selectedInstallationDate: TODAY, status: providerStatus } } };
      if (path.endsWith("/change-status")) providerStatus = "installed";
      return {};
    },
    getDatabase: () => ({
      operations: {
        getTechnicianRowForUser: async (userId) => TECHNICIANS[Number(userId)] || null,
        listServiceOrderPhotoRows: async () => ({ results: [] }),
        listTeamTechnicianRows: async (managerId) => ({ results: TEAMS[Number(managerId)] || [] }),
        completeInternalOrder: async (input) => {
          internalCalls.push(input);
          return { outcome: "completed", order: { ...row, status: "completed" } };
        },
      },
      serviceOrderPhotos: { listByOrderIds: async () => ({ results: [] }) },
      serviceOrders: {
        getById: async () => ({ ...row }),
        updateById: async (_id, patch) => { writes.push(patch); row = { ...row, ...patch }; return row; },
      },
    }),
  });
  const post = (path) => new Request(`https://api.example.test${path}`, { method: "POST" });
  return {
    request: () => service.requestServiceOrderClosure(post("/api/operations/orders/12/close-request"), "12", {}),
    submit: () => service.submitServiceOrderClosureOtp(post("/api/operations/orders/12/close-otp"), "12", {}),
    internal: () => service.completeInternalServiceOrder(post("/api/operations/orders/12/complete-internal"), "12", {}),
    internalCalls, writes, row: () => row,
  };
}

const provider = (technicianId, technicianUserId) => ({
  technician_id: technicianId, technician_user_id: technicianUserId, closure_policy: "provider_otp", external_work_order_id: "990000000001",
});
const internal = (technicianId, technicianUserId, extra = {}) => ({
  technician_id: technicianId, technician_user_id: technicianUserId, closure_policy: "internal_direct", ...extra,
});

describe("who may close an order", () => {
  it("lets the assigned technician request the provider code", async () => {
    const h = harness({ actorUserId: 43, order: provider(11, 43) });
    assert.equal((await h.request()).status, 200);
    assert.equal(h.row().zamil_closure_status, "requested");
  });

  it("lets the top-level manager close a direct member's order and records the role", async () => {
    const h = harness({ actorUserId: 42, order: provider(11, 43) });
    assert.equal((await h.request()).status, 200);
    const last = h.row().audit_log_json.at(-1);
    assert.equal(last.actor, "technician_manager");
    const submitted = await h.submit();
    assert.equal(submitted.status, 200);
    assert.equal(h.row().status, "completed");
    assert.equal(h.row().audit_log_json.at(-1).actor, "technician_manager");
  });

  it("refuses another team's manager and a member acting on someone else's order", async () => {
    for (const [actorUserId, order] of [[52, provider(11, 43)], [43, provider(10, 42)], [53, provider(11, 43)]]) {
      const h = harness({ actorUserId, order });
      assert.equal((await h.request()).status, 403, `actor ${actorUserId}`);
      assert.equal((await h.submit()).status, 403, `actor ${actorUserId}`);
      assert.equal(h.writes.length, 0);
    }
  });

  it("checks the appointment day for every internal completion, including the manager's", async () => {
    for (const actorUserId of [43, 42]) {
      const h = harness({ actorUserId, order: internal(11, 43, { scheduled_date: "2026-10-03" }) });
      const response = await h.internal();
      assert.equal(response.data.code, "ORDER_SCHEDULE_DATE_NOT_TODAY", `actor ${actorUserId}`);
      assert.equal(h.internalCalls.length, 0);
    }
  });

  it("passes the acting technician to the atomic completion and refuses outsiders before it", async () => {
    const member = harness({ actorUserId: 43, order: internal(11, 43) });
    assert.equal((await member.internal()).status, 200);
    assert.deepEqual(member.internalCalls.map((c) => [c.actorUserId, c.actorTechnicianId]), [[43, 11]]);

    const manager = harness({ actorUserId: 42, order: internal(11, 43) });
    assert.equal((await manager.internal()).status, 200);
    assert.deepEqual(manager.internalCalls.map((c) => [c.actorUserId, c.actorTechnicianId]), [[42, 10]]);

    const outsider = harness({ actorUserId: 52, order: internal(11, 43) });
    assert.equal((await outsider.internal()).status, 403);
    assert.equal(outsider.internalCalls.length, 0);
  });
});
