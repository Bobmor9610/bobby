import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTechnicianTeamSummaryService } from "../src/services/technicianTeamSummaryService.js";

function createService({ user = { id: 42, sub: 42 }, technician, members = [] } = {}) {
  const calls = [];
  const service = createTechnicianTeamSummaryService({
    json: (data, status) => ({ data, status }),
    requireRoles: async () => user,
    getDatabase: () => ({ operations: {
      getTechnicianRowForUser: async (id) => (calls.push(["profile", id]), technician),
      getTechnicianManagerTeamSummary: async (id) => (calls.push(["summary", id]), { results: members }),
    } }),
  });
  return { service, calls };
}

describe("technician manager team summary service", () => {
  it("returns at most 100 normalized rows for a top-level manager", async () => {
    const members = Array.from({ length: 105 }, (_, index) => ({
      technician_id: index + 1, user_id: 100 + index, technician_name: `Tech ${index}`,
      technician_status: "available", coverage_json: ["riyadh"], active_order_count: "2",
      follow_up_order_count: "1", project_site_count: "3",
    }));
    const { service, calls } = createService({
      technician: { id: 10, user_id: 42, team_role: "manager", manager_technician_id: null }, members,
    });
    const response = await service.getTechnicianTeamSummary(new Request("https://example.test/api/technician/team-summary"), {});
    assert.equal(response.status, 200);
    assert.equal(response.data.members.length, 100);
    assert.deepEqual(response.data.members[0], {
      technicianId: 1, userId: 100, name: "Tech 0", status: "available", teamRole: "", email: "", phone: "", notes: "", coverageKeys: ["riyadh"],
      activeOrderCount: 2, followUpOrderCount: 1, projectSiteCount: 3,
    });
    assert.deepEqual(calls, [["profile", 42], ["summary", 42]]);
  });

  it("rejects ordinary and subordinate manager profiles", async () => {
    for (const technician of [
      { id: 11, team_role: "member", manager_technician_id: 10 },
      { id: 12, team_role: "manager", manager_technician_id: 10 },
    ]) {
      const { service, calls } = createService({ technician });
      const response = await service.getTechnicianTeamSummary(new Request("https://example.test/api/technician/team-summary"), {});
      assert.equal(response.status, 403);
      assert.equal(calls.some(([type]) => type === "summary"), false);
    }
  });
});
