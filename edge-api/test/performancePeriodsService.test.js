import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createPerformancePeriodsEndpointService } from "../src/services/performancePeriodsService.js";

const json = (data, status) => ({ data, status });
const NOW = new Date("2026-12-03T09:00:00Z"); // Thursday 12:00 Riyadh

function createEndpoint({ role = "operations_manager", read } = {}) {
  const reads = [];
  const roleCalls = [];
  const { getPerformancePeriods } = createPerformancePeriodsEndpointService({
    json,
    requireRoles: async (_request, _env, roles) => {
      roleCalls.push(roles);
      return roles.includes(role) ? { id: 1, role } : null;
    },
    readPeriodSnapshots: read || (async (_env, range) => {
      reads.push(range);
      return { snapshots: [], closes: [] };
    }),
    now: () => NOW,
  });
  const call = (query) => {
    const request = new Request(`https://api.example.test/api/operations/performance-periods${query}`);
    return getPerformancePeriods(request, new URL(request.url), {});
  };
  return { call, reads, roleCalls };
}

describe("performance periods endpoint", () => {
  it("allows operations managers and admins only", async () => {
    for (const role of ["operations_manager", "admin"]) {
      const { call, roleCalls } = createEndpoint({ role });
      assert.equal((await call("?period=week&start=2026-11-29")).status, 200, role);
      assert.deepEqual(roleCalls[0], ["admin", "operations_manager"]);
    }
    for (const role of ["technician", "customer_service", "team_manager", "accountant"]) {
      const { call, reads } = createEndpoint({ role });
      const response = await call("?period=week&start=2026-11-29");
      assert.equal(response.status, 403, role);
      assert.equal(reads.length, 0);
    }
  });

  it("returns 400 on a bad period or start and never reads", async () => {
    for (const query of [
      "",
      "?period=week",
      "?start=2026-11-29",
      "?period=year&start=2026-01-01",
      "?period=week&start=2026-11-30",
      "?period=month&start=2026-12-15",
      "?period=week&start=2026-13-01",
      "?period=week&start=2026-11-29&period=month",
      "?period=week&start=2026-11-29&extra=1",
    ]) {
      const { call, reads } = createEndpoint();
      const response = await call(query);
      assert.equal(response.status, 400, query);
      assert.equal(reads.length, 0, query);
    }
  });

  it("reads one range from the previous period start to the period end and returns the contract shape", async () => {
    const { call, reads } = createEndpoint();
    const response = await call("?period=month&start=2026-12-01");
    assert.equal(response.status, 200);
    assert.deepEqual(reads, [{ fromDate: "2026-11-01", toDate: "2026-12-31" }]);
    const body = response.data;
    assert.equal(body.period, "month");
    assert.equal(body.start, "2026-12-01");
    assert.equal(body.end, "2026-12-31");
    assert.equal(body.today, "2026-12-03");
    assert.equal(body.days.length, 31);
    assert.deepEqual(body.days.slice(0, 4).map((day) => day.status), ["not_closed", "not_closed", "pending", "pending"]);
    for (const key of ["policyVersion", "team", "managers", "dayClose", "previous", "otherPolicyDays"]) assert.ok(key in body, key);
    assert.deepEqual(body.previous, { start: "2026-11-01", end: "2026-11-30", policyVersion: null, teamScore: null, scoredDays: 0, sufficient: false });
  });

  it("counts punctuality for the current period only", async () => {
    const { call } = createEndpoint({
      read: async () => ({
        snapshots: [],
        closes: [
          { operational_date: "2026-11-28", created_at: "2026-11-28T17:00:00Z", created_by_user_id: 5, created_by_role: "operations_manager", created_by_name: "Sara" },
          { operational_date: "2026-11-29", created_at: "2026-11-29T20:00:00Z", created_by_user_id: 5, created_by_role: "operations_manager", created_by_name: "Sara" },
        ],
      }),
    });
    const response = await call("?period=week&start=2026-11-29");
    assert.deepEqual(response.data.dayClose.closers.map((row) => [row.name, row.onTime, row.late]), [["Sara", 0, 1]]);
  });

  it("propagates a failed read instead of returning an empty period", async () => {
    const { call } = createEndpoint({ read: async () => { throw new Error("boom"); } });
    await assert.rejects(() => call("?period=week&start=2026-11-29"), /boom/);
  });
});
