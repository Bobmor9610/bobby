import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildDailyHistory, priorOperationalDates } from "../src/services/dailyHistory.js";

describe("buildDailyHistory", () => {
  it("lists the six prior dates oldest first", () => {
    assert.deepEqual(priorOperationalDates("2026-11-29", 6), ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"]);
  });
  it("prefers snapshots, recalculates unclosed days and marks failures", async () => {
    const snapshot = { operational_date: "2026-11-28", report_version: 2, policy_json: { version: 2 },
      performance_json: { managerPerformance: [{ managerKey: "10", managerTechnicianId: 10, score: 70 }] } };
    const readInput = async (date) => {
      if (date === "2026-11-27") throw new Error("timeout");
      return { orders: [{ id: date, managerTechnicianId: 10, scheduledDate: date, status: "completed", completedOnDate: true, technicianId: "7" }] };
    };
    const history = await buildDailyHistory({ operationalDate: "2026-11-29", listSnapshots: async () => [snapshot], readInput });
    const byDate = Object.fromEntries(history.points.map((point) => [point.operationalDate, point]));
    assert.equal(byDate["2026-11-28"].source, "snapshot");
    assert.equal(byDate["2026-11-28"].managers["10"], 70);
    assert.equal(byDate["2026-11-27"].source, "unavailable");
    assert.equal(byDate["2026-11-26"].source, "recalculated");
    assert.equal(byDate["2026-11-26"].policyVersion, 3);
    assert.equal(byDate["2026-11-28"].policyVersion, 2);
    assert.ok(history.flat.every((item) => item.managerTechnicianId === 10));
    // A frozen v2 snapshot keeps its version; recalculated days use the current policy (v3).
    assert.deepEqual([...new Set(history.flat.map((item) => item.policyVersion))].sort(), [2, 3]);
  });
  it("keeps a policy-1 snapshot with its own version", async () => {
    const snapshot = { operational_date: "2026-11-28", report_version: 2, policy_json: { version: 1 }, performance_json: { managerPerformance: [{ managerKey: "10", managerTechnicianId: 10, score: 90 }] } };
    const history = await buildDailyHistory({ operationalDate: "2026-11-29", listSnapshots: async () => [snapshot], readInput: async () => ({ orders: [] }), days: 1 });
    assert.equal(history.points[0].policyVersion, 1);
  });
  it("rejects when the snapshot read fails instead of marking days from nothing", async () => {
    await assert.rejects(
      buildDailyHistory({ operationalDate: "2026-11-29", listSnapshots: async () => { throw new Error("snapshot read failed"); }, readInput: async () => ({ orders: [] }) }),
      { message: "snapshot read failed" },
    );
  });
});
