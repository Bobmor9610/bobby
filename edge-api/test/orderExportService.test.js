import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createOrderExportService } from "../src/services/orderExportService.js";

function createHarness({
  actor = { sub: 8, name: "Field user", role: "technician" },
  orderContext = { currentTechnicianId: 22 },
  teamRows = [],
  technician = { id: 22, user_id: 8, team_role: "member", manager_technician_id: 5 },
} = {}) {
  const calls = [];
  const operations = {
    getTechnicianRowForUser: async () => technician,
    getOrderStatusContext: async () => orderContext,
    listTeamTechnicianRows: async () => ({ results: teamRows }),
    recordServiceOrderExport: async (payload) => {
      calls.push(payload);
      return {
        export_count: 2,
        last_exported_at: "2026-08-04T10:00:00.000Z",
        last_exported_by_name: payload.actorName,
        last_export_format: payload.format,
        last_export_tab_key: payload.tabKey,
        last_export_tab_position: payload.tabPosition,
      };
    },
  };
  const service = createOrderExportService({
    getDatabase: () => ({ provider: "supabase", operations }),
    json: (data, status) => ({ data, status }),
    readJson: async () => ({ format: "pdf", tabKey: "today", tabPosition: 3 }),
    requireRoles: async () => actor,
  });
  return { calls, service };
}

const request = new Request("https://api.example.test/api/operations/orders/17/exports", {
  method: "POST",
});

describe("service order export tracking", () => {
  it("records an assigned technician export with its view context", async () => {
    const { calls, service } = createHarness();
    const response = await service.recordServiceOrderExport(request, "ORD-17", {});

    assert.equal(response.status, 201);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      orderId: 17,
      actorUserId: 8,
      actorName: "Field user",
      actorRole: "technician",
      format: "pdf",
      tabKey: "today",
      tabPosition: 3,
    });
    assert.equal(response.data.exportSummary.exportCount, 2);
    assert.equal(response.data.exportSummary.lastExportTabPosition, 3);
  });

  it("allows a regional manager to record an export for a team order", async () => {
    const { calls, service } = createHarness({
      actor: { sub: 8, name: "Regional manager", role: "technician" },
      technician: { id: 22, user_id: 8, team_role: "manager", manager_technician_id: null },
      teamRows: [{ id: 33, manager_technician_id: 22 }],
      orderContext: { currentTechnicianId: 33 },
    });

    const response = await service.recordServiceOrderExport(request, "17", {});
    assert.equal(response.status, 201);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].actorRole, "regional_manager");
  });

  it("rejects export tracking for an order outside the technician team", async () => {
    const { calls, service } = createHarness({
      orderContext: { currentTechnicianId: 99 },
    });

    const response = await service.recordServiceOrderExport(request, "17", {});
    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  });
});
