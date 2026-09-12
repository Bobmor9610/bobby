import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  deriveConfigurationFromRegistry,
  parseConfigurationCatalog,
  parseConfigurationCommand,
  parseConfigurationDraft,
  validateConfigurationDraftReadiness,
} from "../src/services/projectConfigurationContract.js";

function validCatalog(overrides = {}) {
  return {
    expectedCatalogVersion: 1,
    areas: [
      { projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetDate: "2026-11-30", teamCount: 4, parallelGroupCode: "A", sortOrder: 10 },
      { code: "south", name: "South", status: "canceled", startDate: null, targetDate: null, teamCount: 0, parallelGroupCode: "", sortOrder: 20 },
    ],
    equipmentTypes: [
      { equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 },
      { code: "split", nameAr: "سبليت", nameEn: "Split", unitName: "unit", status: "inactive", sortOrder: 40 },
    ],
    ...overrides,
  };
}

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

function completeMatrix() {
  const sourceImportId = "7a171c74-20ab-4bf7-8026-27407e4c70e4";
  return parseConfigurationDraft(validDraft({
    equipmentTypes: [
      validDraft().equipmentTypes[0],
      { equipmentTypeId: 8, code: "split", nameAr: "سبليت", nameEn: "Split", unitName: "unit", status: "active", sortOrder: 40 },
    ],
    targets: [
      { ...validDraft().targets[0], targetUnits: 10, targetSchools: 2 },
      { ...validDraft().targets[0], equipmentTypeId: 8, targetUnits: 3, targetSchools: 1 },
    ],
    siteTargets: [
      { projectAreaId: 12, siteId: 91, equipmentTypeId: 7, baselineUnits: 8, sourceRevision: 8, sourceImportId, sourcePresenceStatus: "present" },
      { projectAreaId: 12, siteId: 91, equipmentTypeId: 8, baselineUnits: 0, sourceRevision: 8, sourceImportId, sourcePresenceStatus: "present" },
      { projectAreaId: 12, siteId: 92, equipmentTypeId: 7, baselineUnits: 2, sourceRevision: 8, sourceImportId, sourcePresenceStatus: "present" },
      { projectAreaId: 12, siteId: 92, equipmentTypeId: 8, baselineUnits: 3, sourceRevision: 8, sourceImportId, sourcePresenceStatus: "present" },
    ],
  }));
}

function validationContext() {
  return {
    project: { id: 5, source_revision: 8 },
    areas: [{ id: 12, status: "active" }],
    equipmentTypes: [{ id: 7, status: "active" }, { id: 8, status: "active" }],
    sites: [
      { id: 91, site_type: "school", project_area_id: 12, status: "active", source_presence_status: "present", last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4", last_seen_import_status: "committed" },
      { id: 92, site_type: "school", project_area_id: 12, status: "active", source_presence_status: "present", last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4", last_seen_import_status: "committed" },
    ],
  };
}

describe("project configuration contract", () => {
  it("derives unique and equipment-specific quantities from committed registry rows", () => {
    const draft = parseConfigurationDraft(validDraft({
      equipmentTypes: [
        { ...validDraft().equipmentTypes[0], code: "window" },
        { equipmentTypeId: 8, code: "split", nameAr: "سبليت", nameEn: "Split", unitName: "unit", status: "active", sortOrder: 40 },
      ],
      targets: [
        { ...validDraft().targets[0], targetUnits: 999, targetSchools: 999, unitsPerTeamDay: 7, riskBufferPercent: 12, scheduleConstraints: { weekdays: [0, 1] } },
        { ...validDraft().targets[0], equipmentTypeId: 8, targetUnits: 999, targetSchools: 999, unitsPerTeamDay: 4, riskBufferPercent: 8, scheduleConstraints: { wave: "B" } },
      ],
      siteTargets: [
        { projectAreaId: 12, siteId: 91, equipmentTypeId: 7, baselineUnits: 999, sourceRevision: 8, sourceImportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", sourcePresenceStatus: "present" },
      ],
    }));
    const derived = deriveConfigurationFromRegistry(draft, {
      project: { id: 5, source_revision: 8 },
      areas: [{ id: 12, status: "active" }],
      equipmentTypes: [{ id: 7, status: "active" }, { id: 8, status: "active" }],
      sites: [
        {
          id: 91,
          site_type: "school",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_status: "committed",
          last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4",
          project_site_equipment_targets: [
            { equipment_type_id: 7, baseline_unit_count: 2, source_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4" },
            { equipment_type_id: 8, baseline_unit_count: 1, source_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4" },
          ],
        },
        {
          id: 92,
          site_type: "school",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_status: "committed",
          last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4",
          project_site_equipment_targets: [
            { equipment_type_id: 8, baseline_unit_count: 4, source_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4" },
          ],
        },
        {
          id: 93,
          site_type: "school",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_id: null,
          last_seen_import_status: null,
          project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 100 }],
        },
        {
          id: 94,
          site_type: "school",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          last_seen_import_status: "preview",
          project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 100 }],
        },
        {
          id: 95,
          site_type: "warehouse",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4",
          last_seen_import_status: "committed",
          project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 100 }],
        },
        {
          id: 96,
          site_type: "school",
          project_area_id: 12,
          status: "active",
          source_presence_status: "present",
          source_revision: 8,
          last_seen_import_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          last_seen_import_status: "committed",
          project_site_imports: [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", status: "preview" }],
          project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 100 }],
        },
      ],
    });

    assert.deepEqual(derived.targets.map(({ projectAreaId, equipmentTypeId, targetUnits, targetSchools }) => ({ projectAreaId, equipmentTypeId, targetUnits, targetSchools })), [
      { projectAreaId: 12, equipmentTypeId: 7, targetUnits: 2, targetSchools: 1 },
      { projectAreaId: 12, equipmentTypeId: 8, targetUnits: 5, targetSchools: 2 },
    ]);
    assert.equal(derived.registrySummary.uniqueSchoolCount, 2);
    assert.equal(derived.registrySummary.windowSchoolCount, 1);
    assert.equal(derived.registrySummary.splitSchoolCount, 2);
    assert.equal(derived.registrySummary.totalDeviceCount, 7);
    assert.deepEqual(derived.siteTargets.map(({ siteId, equipmentTypeId, baselineUnits }) => ({ siteId, equipmentTypeId, baselineUnits })), [
      { siteId: 91, equipmentTypeId: 7, baselineUnits: 2 },
      { siteId: 91, equipmentTypeId: 8, baselineUnits: 1 },
      { siteId: 92, equipmentTypeId: 7, baselineUnits: 0 },
      { siteId: 92, equipmentTypeId: 8, baselineUnits: 4 },
    ]);
    assert.deepEqual(derived.targets[0].scheduleConstraints, { weekdays: [0, 1] });
    assert.deepEqual(derived.targets[1].scheduleConstraints, { wave: "B" });
  });

  it("derives zero quantities before a committed registry import exists", () => {
    const draft = parseConfigurationDraft(validDraft({
      equipmentTypes: [
        { ...validDraft().equipmentTypes[0], code: "window" },
        { equipmentTypeId: 8, code: "split", nameAr: "سبليت", nameEn: "Split", unitName: "unit", status: "active", sortOrder: 40 },
      ],
      targets: [
        { ...validDraft().targets[0], targetUnits: 999, targetSchools: 999 },
        { ...validDraft().targets[0], equipmentTypeId: 8, targetUnits: 999, targetSchools: 999 },
      ],
    }));
    const derived = deriveConfigurationFromRegistry(draft, {
      ...validationContext(),
      sites: [{
        id: 91,
        site_type: "school",
        project_area_id: 12,
        status: "active",
        source_presence_status: "present",
        last_seen_import_id: null,
        project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 100 }],
      }],
    });

    assert.deepEqual(derived.targets.map(({ targetUnits, targetSchools }) => ({ targetUnits, targetSchools })), [
      { targetUnits: 0, targetSchools: 0 },
      { targetUnits: 0, targetSchools: 0 },
    ]);
    assert.deepEqual(derived.siteTargets, []);
    assert.equal(derived.registrySummary.uniqueSchoolCount, 0);
  });

  it("parses a complete catalog with stable existing IDs and null IDs for new items", () => {
    const parsed = parseConfigurationCatalog(validCatalog({
      areas: [validCatalog().areas[0], { ...validCatalog().areas[1], projectAreaId: null }],
      equipmentTypes: [validCatalog().equipmentTypes[0], { ...validCatalog().equipmentTypes[1], equipmentTypeId: null }],
    }));

    assert.equal(parsed.expectedCatalogVersion, 1);
    assert.equal(parsed.areas[0].projectAreaId, 12);
    assert.equal(parsed.areas[1].projectAreaId, null);
    assert.equal(parsed.equipmentTypes[0].equipmentTypeId, 7);
    assert.equal(parsed.equipmentTypes[1].equipmentTypeId, null);
  });

  it("strictly validates catalog version, text, status, date, number, and collection caps", () => {
    for (const value of [undefined, null, "", "1", true, false, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      const body = validCatalog();
      if (value === undefined) delete body.expectedCatalogVersion;
      else body.expectedCatalogVersion = value;
      assert.throws(() => parseConfigurationCatalog(body), /expectedCatalogVersion.*integer/i, String(value));
    }
    assert.throws(() => parseConfigurationCatalog(validCatalog({ areas: Array.from({ length: 201 }, () => validCatalog().areas[0]) })), /areas.*200/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ equipmentTypes: Array.from({ length: 201 }, () => validCatalog().equipmentTypes[0]) })), /equipmentTypes.*200/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ areas: [{ ...validCatalog().areas[0], code: "x".repeat(81) }] })), /code.*80/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ areas: [{ ...validCatalog().areas[0], status: "inactive" }] })), /status/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ areas: [{ ...validCatalog().areas[0], startDate: "2026-02-30" }] })), /date/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ equipmentTypes: [{ ...validCatalog().equipmentTypes[0], sortOrder: -1 }] })), /sortOrder.*integer/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({ equipmentTypes: [{ ...validCatalog().equipmentTypes[0], metadata: { meaning: "changed" } }] })), /metadata.*not mutable/i);
  });

  it("rejects duplicate catalog identities before persistence", () => {
    assert.throws(() => parseConfigurationCatalog(validCatalog({
      areas: [validCatalog().areas[0], { ...validCatalog().areas[1], projectAreaId: 12 }],
    })), /duplicate area id/i);
    assert.throws(() => parseConfigurationCatalog(validCatalog({
      equipmentTypes: [validCatalog().equipmentTypes[0], { ...validCatalog().equipmentTypes[1], code: "CASSETTE" }],
    })), /duplicate equipment type code/i);
  });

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

  it("requires expectedVersion to be an explicitly supplied safe nonnegative JSON integer", () => {
    for (const value of [undefined, null, "", "3", true, false, -1, Number.MAX_SAFE_INTEGER + 1]) {
      const body = validDraft();
      if (value === undefined) delete body.expectedVersion;
      else body.expectedVersion = value;
      assert.throws(() => parseConfigurationDraft(body), /expectedVersion.*integer/i, String(value));
    }
    assert.equal(parseConfigurationDraft(validDraft({ expectedVersion: 0 })).expectedVersion, 0);
  });

  it("reports omitted sites and equipment combinations as repairable readiness issues", () => {
    const draft = completeMatrix();
    const omittedSite = { ...draft, siteTargets: draft.siteTargets.filter((item) => item.siteId !== 92) };
    const omittedType = { ...draft, siteTargets: draft.siteTargets.filter((item) => !(item.siteId === 91 && item.equipmentTypeId === 8)) };
    const omittedAggregate = { ...draft, targets: draft.targets.filter((item) => item.equipmentTypeId !== 8) };

    assert.equal(validateConfigurationDraftReadiness(omittedSite, validationContext()).some((issue) => issue.code === "site_missing"), true);
    assert.equal(validateConfigurationDraftReadiness(omittedType, validationContext()).some((issue) => issue.code === "site_equipment_target_missing"), true);
    assert.equal(validateConfigurationDraftReadiness(omittedAggregate, validationContext()).some((issue) => issue.code === "area_equipment_target_missing"), true);
  });

  it("reports a stale project or site source revision before proposal", () => {
    const draft = completeMatrix();
    const stale = { ...draft, sourceRevision: 7, siteTargets: draft.siteTargets.map((item) => ({ ...item, sourceRevision: 7 })) };
    const codes = validateConfigurationDraftReadiness(stale, validationContext()).map((issue) => issue.code);
    assert.equal(codes.includes("source_revision_stale"), true);
    assert.equal(codes.includes("site_source_revision_stale"), true);
  });

  it("reports authoritative area and import identity gaps for active present site targets", () => {
    const draft = completeMatrix();
    const withoutArea = { ...draft, siteTargets: draft.siteTargets.map((item, index) => index === 0 ? (({ projectAreaId: _removed, ...rest }) => rest)(item) : item) };
    const wrongArea = { ...draft, siteTargets: draft.siteTargets.map((item, index) => index === 0 ? { ...item, projectAreaId: 13 } : item) };
    const withoutImport = { ...draft, siteTargets: draft.siteTargets.map((item, index) => index === 0 ? { ...item, sourceImportId: null } : item) };
    const wrongImport = { ...draft, siteTargets: draft.siteTargets.map((item, index) => index === 0 ? { ...item, sourceImportId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" } : item) };

    assert.equal(validateConfigurationDraftReadiness(withoutArea, validationContext()).some((issue) => issue.code === "site_project_area_required"), true);
    assert.equal(validateConfigurationDraftReadiness(wrongArea, validationContext()).some((issue) => issue.code === "site_project_area_mismatch"), true);
    assert.equal(validateConfigurationDraftReadiness(withoutImport, validationContext()).some((issue) => issue.code === "site_source_import_required"), true);
    assert.equal(validateConfigurationDraftReadiness(wrongImport, validationContext()).some((issue) => issue.code === "site_source_import_mismatch"), true);
  });

  it("never accepts an overflow-truncated authoritative area or equipment context", () => {
    const draft = completeMatrix();
    const context = { ...validationContext(), areas: [], equipmentTypes: [], sites: [], areasOverflow: true, equipmentTypesOverflow: true };
    const codes = validateConfigurationDraftReadiness(draft, context).map((issue) => issue.code);
    assert.equal(codes.includes("area_context_exceeds_limit"), true);
    assert.equal(codes.includes("equipment_type_context_exceeds_limit"), true);
  });

  it("reconciles aggregate units and schools with the included site baselines", () => {
    const draft = completeMatrix();
    const mismatched = { ...draft, targets: draft.targets.map((item) => item.equipmentTypeId === 7 ? { ...item, targetUnits: 11, targetSchools: 1 } : item) };
    const codes = validateConfigurationDraftReadiness(mismatched, validationContext()).map((issue) => issue.code);
    assert.equal(codes.includes("aggregate_units_mismatch"), true);
    assert.equal(codes.includes("aggregate_schools_mismatch"), true);
  });

  it("accepts a complete current matrix including explicit zero site quantities", () => {
    assert.deepEqual(validateConfigurationDraftReadiness(completeMatrix(), validationContext()), []);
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
