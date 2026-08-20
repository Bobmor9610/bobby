import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addWorkingDays,
  buildProjectPlan,
  calculateAreaLoad,
  isWorkingDate,
} from "../src/services/projectPlanningEngine.js";

function baseProfile(overrides = {}) {
  return {
    windowUnitsPerTeamDay: 7,
    splitUnitsPerTeamDay: 4,
    workingIsoWeekdays: [1, 2, 3, 4, 5, 6, 7],
    nonWorkingDates: [],
    mobilizationWorkingDays: 0,
    riskBufferPercent: 0,
    availableTeamCount: 2,
    planStartDate: "2026-09-01",
    requiredCompletionDate: "2026-09-30",
    ...overrides,
  };
}

function area(id, overrides = {}) {
  return {
    id,
    code: `A-${id}`,
    sortOrder: id,
    windowUnits: 7,
    splitUnits: 4,
    readiness: "ready",
    parallelGroupCode: "",
    ...overrides,
  };
}

describe("project planning engine", () => {
  it("uses 7 and 4 for official load while keeping 8 and 5 opportunity-only", () => {
    const official = calculateAreaLoad(area(11, { windowUnits: 14, splitUnits: 8 }), baseProfile());
    const plan = buildProjectPlan({
      profile: baseProfile(),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [area(11, { windowUnits: 14, splitUnits: 8 })],
    });

    assert.deepEqual(official, {
      windowTeamDays: 2,
      splitTeamDays: 2,
      rawTeamDays: 4,
      bufferedTeamDays: 4,
    });
    assert.equal(plan.areaItems[0].windowTeamDays, 2);
    assert.equal(plan.areaItems[0].splitTeamDays, 2);
    assert.equal(plan.areaItems[0].bufferedTeamDays, 4);
    assert.deepEqual(plan.summary.assumptions.committedRates, { window: 7, split: 4 });
    assert.deepEqual(plan.summary.assumptions.opportunityRates, { window: 8, split: 5 });
  });

  it("uses ISO weekdays and excludes configured leap-day holidays", () => {
    const profile = baseProfile({
      workingIsoWeekdays: [7, 1, 2, 3, 4],
      nonWorkingDates: ["2028-02-29"],
    });

    assert.equal(isWorkingDate("2028-02-27", profile), true);
    assert.equal(isWorkingDate("2028-02-29", profile), false);
    assert.equal(isWorkingDate("2028-03-03", profile), false);
    assert.equal(addWorkingDays("2028-02-28", 1, profile), "2028-03-01");
  });

  it("packs parallel areas without exceeding available teams", () => {
    const plan = buildProjectPlan({
      profile: baseProfile({ availableTeamCount: 3, requiredCompletionDate: "2026-09-02" }),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [
        area(1, { windowUnits: 7, splitUnits: 0 }),
        area(2, { windowUnits: 7, splitUnits: 0 }),
        area(3, { windowUnits: 7, splitUnits: 0 }),
        area(4, { windowUnits: 7, splitUnits: 0 }),
      ],
    });

    const totals = new Map();
    for (const item of plan.areaItems) {
      totals.set(item.parallelWave, (totals.get(item.parallelWave) || 0) + item.recommendedTeamCount);
    }
    assert.deepEqual([...totals.values()], [3, 1]);
    assert.ok([...totals.values()].every((count) => count <= 3));
  });

  it("keeps explicit parallel groups together when capacity allows", () => {
    const plan = buildProjectPlan({
      profile: baseProfile({ availableTeamCount: 2, requiredCompletionDate: "2026-09-02" }),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [
        area(1, { parallelGroupCode: "WEST" }),
        area(2, { parallelGroupCode: "WEST" }),
      ],
    });

    assert.equal(plan.areaItems[0].parallelWave, plan.areaItems[1].parallelWave);
    assert.ok(plan.areaItems.every((item) => item.reasonCodes.includes("manual_parallel_constraint")));
  });

  it("marks deadline misses red with stable reason codes", () => {
    const plan = buildProjectPlan({
      profile: baseProfile({ availableTeamCount: 1, requiredCompletionDate: "2026-09-01" }),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [area(1, { windowUnits: 21, splitUnits: 0 })],
    });

    assert.equal(plan.summary.riskLevel, "red");
    assert.ok(plan.summary.reasonCodes.includes("deadline_miss"));
    assert.ok(plan.summary.reasonCodes.includes("team_shortage"));
  });

  it("marks a plan amber when only the mobilization-sized deadline buffer remains", () => {
    const plan = buildProjectPlan({
      profile: baseProfile({
        availableTeamCount: 1,
        mobilizationWorkingDays: 1,
        planStartDate: "2026-09-01",
        requiredCompletionDate: "2026-09-03",
      }),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [area(1, { windowUnits: 7, splitUnits: 0 })],
    });

    assert.equal(plan.summary.expectedCompletionDate, "2026-09-02");
    assert.equal(plan.summary.riskLevel, "amber");
    assert.deepEqual(plan.summary.reasonCodes, ["deadline_buffer_thin"]);
  });

  it("returns blocked readiness instead of inventing a plan without source or productivity", () => {
    const missingSource = buildProjectPlan({ profile: baseProfile(), sourceRevision: 0, sourceImportId: "", areas: [] });
    const missingProductivity = buildProjectPlan({
      profile: baseProfile({ windowUnitsPerTeamDay: 0 }),
      sourceRevision: 1,
      sourceImportId: "import-1",
      areas: [area(1)],
    });

    assert.equal(missingSource.summary.riskLevel, "blocked");
    assert.deepEqual(missingSource.summary.reasonCodes, ["missing_source"]);
    assert.equal(missingProductivity.summary.riskLevel, "blocked");
    assert.deepEqual(missingProductivity.summary.reasonCodes, ["missing_productivity"]);
  });

  it("produces byte-for-byte stable data for the same input", () => {
    const input = {
      profile: baseProfile({ availableTeamCount: 2, riskBufferPercent: 15 }),
      sourceRevision: 3,
      sourceImportId: "import-3",
      areas: [area(2, { windowUnits: 13 }), area(1, { splitUnits: 11 })],
    };

    assert.deepEqual(buildProjectPlan(input), buildProjectPlan(structuredClone(input)));
  });
});
