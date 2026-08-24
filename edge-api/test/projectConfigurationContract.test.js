import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseConfigurationCommand, parseConfigurationDraft } from "../src/services/projectConfigurationContract.js";

function validDraft(overrides = {}) {
  return {
    expectedVersion: 3,
    sourceRevision: 8,
    reason: "Add northern schools",
    areas: [{ projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetDate: "2026-11-30", teamCount: 4, dailyCapacity: 28, parallelGroupCode: "A", sortOrder: 10 }],
    equipmentTypes: [{ equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 }],
    targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 120, targetSchools: 15, unitsPerTeamDay: 7, riskBufferPercent: 10 }],
    siteTargets: [{ siteId: 91, equipmentTypeId: 7, baselineUnits: 8, sourceRevision: 8, sourcePresenceStatus: "present" }],
    ...overrides,
  };
}

describe("project configuration contract", () => {
  it("returns the stable bounded draft shape and accepts explicit zero quantities", () => {
    const parsed = parseConfigurationDraft(validDraft({
      reason: "  Add northern schools  ",
      targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 0, targetSchools: 0, unitsPerTeamDay: 0, riskBufferPercent: 0 }],
      siteTargets: [{ siteId: 91, equipmentTypeId: 7, baselineUnits: 0, sourceRevision: 8, sourcePresenceStatus: "present" }],
    }));
    assert.deepEqual(parsed, validDraft({
      targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 0, targetSchools: 0, unitsPerTeamDay: 0, riskBufferPercent: 0 }],
      siteTargets: [{ siteId: 91, equipmentTypeId: 7, baselineUnits: 0, sourceRevision: 8, sourcePresenceStatus: "present" }],
    }));
  });

  it("trims text to the controller caps", () => {
    const parsed = parseConfigurationDraft(validDraft({
      reason: `  ${"r".repeat(1010)}  `,
      areas: [{ ...validDraft().areas[0], code: `  ${"c".repeat(90)}  `, name: `  ${"n".repeat(170)}  `, parallelGroupCode: `  ${"g".repeat(50)}  ` }],
      equipmentTypes: [{ ...validDraft().equipmentTypes[0], unitName: `  ${"u".repeat(50)}  ` }],
    }));
    assert.equal(parsed.reason.length, 1000);
    assert.equal(parsed.areas[0].code.length, 80);
    assert.equal(parsed.areas[0].name.length, 160);
    assert.equal(parsed.areas[0].parallelGroupCode.length, 40);
    assert.equal(parsed.equipmentTypes[0].unitName.length, 40);
  });

  it("rejects duplicate matrix identities before persistence", () => {
    assert.throws(() => parseConfigurationDraft(validDraft({
      targets: [validDraft().targets[0], { ...validDraft().targets[0], targetUnits: 0 }],
    })), /duplicate.*target/i);
  });

  it("enforces the 200/200/2000/20000 collection caps", () => {
    assert.throws(() => parseConfigurationDraft(validDraft({ areas: Array.from({ length: 201 }, () => validDraft().areas[0]) })), /areas.*200/i);
    assert.throws(() => parseConfigurationDraft(validDraft({ siteTargets: Array.from({ length: 20001 }, () => validDraft().siteTargets[0]) })), /siteTargets.*20000/i);
  });

  it("normalizes bounded command fields without changing versions or snapshots", () => {
    const before = { version: 2 };
    const after = { version: 3 };
    assert.deepEqual(parseConfigurationCommand({ configurationVersionId: 41, changeRequestId: 9, expectedVersion: 3, expectedConfigurationVersion: 4, requestType: " quantity ", baseConfigurationVersionId: 40, proposedConfigurationVersionId: 41, reason: "  Quantity correction  ", expectedImpact: `  ${"i".repeat(2010)}  `, before, after, decision: " approved ", decisionReason: "  Reviewed  " }), {
      configurationVersionId: 41,
      changeRequestId: 9,
      expectedVersion: 3,
      expectedConfigurationVersion: 4,
      requestType: "quantity",
      baseConfigurationVersionId: 40,
      proposedConfigurationVersionId: 41,
      reason: "Quantity correction",
      expectedImpact: "i".repeat(2000),
      before,
      after,
      decision: "approved",
      decisionReason: "Reviewed",
    });
  });
});
