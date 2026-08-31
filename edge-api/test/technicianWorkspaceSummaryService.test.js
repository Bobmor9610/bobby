import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTechnicianWorkspaceSummaryService } from "../src/services/technicianWorkspaceSummaryService.js";

function createService({ user = { id: 42 }, result = {} } = {}) {
  const calls = [];
  const service = createTechnicianWorkspaceSummaryService({
    json: (data, status) => ({ data, status }),
    requireRoles: async (_request, _env, roles) => (calls.push(["roles", roles]), user),
    getDatabase: () => ({ operations: {
      getTechnicianWorkspaceSummary: async (options) => (calls.push(["summary", options]), result),
    } }),
  });
  return { calls, service };
}

describe("technician workspace summary service", () => {
  it("returns normalized exact scoped counts for a valid operational date", async () => {
    const { calls, service } = createService({
      result: {
        operationalDate: "2026-08-28", isRegionalLead: true, activeOrders: "21",
        todayOrders: 7, todayDevices: "12", tomorrowOrders: 4, weekOrders: 18,
        followUpOrders: 3, openReturns: 2, completedOrders: 90,
        warehouseNotReceived: 5, pendingDistribution: 6,
      },
    });
    const request = new Request("https://example.test/api/technician/workspace-summary?operationalDate=2026-08-28");
    const response = await service.getTechnicianWorkspaceSummary(request, {});

    assert.equal(response.status, 200);
    assert.deepEqual(response.data.summary, {
      operationalDate: "2026-08-28", isRegionalLead: true, activeOrders: 21,
      todayOrders: 7, todayDevices: 12, tomorrowOrders: 4, weekOrders: 18,
      followUpOrders: 3, openReturns: 2, completedOrders: 90,
      warehouseNotReceived: 5, pendingDistribution: 6,
    });
    assert.deepEqual(calls, [
      ["roles", ["technician"]],
      ["summary", { userId: 42, operationalDate: "2026-08-28" }],
    ]);
  });

  it("rejects malformed dates without calling the database", async () => {
    const { calls, service } = createService();
    const response = await service.getTechnicianWorkspaceSummary(
      new Request("https://example.test/api/technician/workspace-summary?operationalDate=2026-02-31"),
      {}
    );
    assert.equal(response.status, 400);
    assert.equal(calls.some(([type]) => type === "summary"), false);
  });
});
