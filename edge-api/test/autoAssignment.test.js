import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyTechnicianOrderLoadToContext,
  buildImportedAssignmentReason,
  classifyAutomaticAssignmentDecision,
  createEmptyAutoAssignmentContext,
  resolveSmartTechnicianForImportedOrder,
  shouldHoldAutomaticAssignmentForReview,
} from "../src/modules/autoAssignment.js";

const areaClusters = [
  { city: "Dammam", district: "Al Shatea", areaKey: "zone-a", label: "Zone A", arLabel: "المنطقة أ", sortOrder: 1 },
  { city: "Dammam", district: "Al Zuhour", areaKey: "zone-a", label: "Zone A", arLabel: "المنطقة أ", sortOrder: 1 },
  { city: "Dammam", district: "Al Fakhriyah", areaKey: "zone-b", label: "Zone B", arLabel: "المنطقة ب", sortOrder: 2 },
];

const technicians = [
  {
    id: 1,
    numericId: 1,
    name: "Tech Shatea",
    status: "available",
    coverageKeys: ["east"],
    zone: "east",
  },
  {
    id: 2,
    numericId: 2,
    name: "Tech Zuhour",
    status: "available",
    coverageKeys: ["east"],
    zone: "east",
  },
  {
    id: 3,
    numericId: 3,
    name: "Tech City Only",
    status: "available",
    coverageKeys: ["east"],
    zone: "east",
  },
];

const deps = {
  normalizeTechnicianCoverageKey: (value) => String(value || "").trim().toLowerCase(),
  doesTechnicianCoverCity: () => true,
  isRegionalLeadTechnician: () => true,
};

function buildContextWithLoads(loads = []) {
  const context = createEmptyAutoAssignmentContext(technicians, areaClusters);
  for (const load of loads) {
    applyTechnicianOrderLoadToContext(
      context,
      {
        technicianId: load.technicianId,
        city: load.city,
        district: load.district,
      },
      areaClusters,
      deps
    );
  }
  return context;
}

describe("auto assignment helpers", () => {
  it("prefers a technician working in the same district", () => {
    const context = buildContextWithLoads([
      { technicianId: 1, city: "Dammam", district: "Al Shatea" },
      { technicianId: 2, city: "Dammam", district: "Al Zuhour" },
    ]);

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 1);
    assert.equal(result.source, "coverage_exact");
    assert.equal(result.match?.type, "exact_district");
  });

  it("uses assignment priority order when ranking safe candidates", () => {
    const lowCapacityExact = {
      ...technicians[0],
      coverageAvailability: { east: { isAvailable: true, dailyAcCapacity: 1 } },
    };
    const highCapacityCity = {
      ...technicians[1],
      coverageAvailability: { east: { isAvailable: true, dailyAcCapacity: 10 } },
    };
    const context = createEmptyAutoAssignmentContext([lowCapacityExact, highCapacityCity], areaClusters);
    context.assignmentSettings = {
      priorityOrder: ["remaining_capacity", "smart_coverage", "lowest_load"],
      respectDailyCapacity: true,
    };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Shatea" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea", taskDate: "2026-07-18", deviceCount: 1 },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
    assert.equal(result.source, "coverage_city");
  });

  it("assigns nearby cluster technician when exact district is unavailable", () => {
    const context = buildContextWithLoads([{ technicianId: 1, city: "Dammam", district: "Al Shatea" }]);

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Zuhour" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 1);
    assert.equal(result.source, "coverage_nearby");
    assert.equal(result.match?.type, "nearby_cluster");
    assert.equal(result.match?.technicianDistrict, "Al Shatea");
  });

  it("builds a nearby assignment reason mentioning the technician district", () => {
    const reason = buildImportedAssignmentReason(
      { city: "Dammam", district: "Al Zuhour" },
      { id: 1, name: "Tech Shatea" },
      "coverage_nearby",
      {
        type: "nearby_cluster",
        orderCity: "Dammam",
        orderDistrict: "Al Zuhour",
        technicianDistrict: "Al Shatea",
        clusterLabel: "المنطقة أ",
      }
    );

    assert.match(reason, /Tech Shatea/);
    assert.match(reason, /Al Shatea/);
    assert.match(reason, /Al Zuhour/);
    assert.match(reason, /المنطقة أ/);
  });

  it("falls back to city coverage when no district or cluster load exists", () => {
    const context = createEmptyAutoAssignmentContext(technicians, areaClusters);

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Fakhriyah" },
      context,
      deps
    );

    assert.ok(result.technician);
    assert.equal(result.source, "coverage_city");
    assert.equal(result.match?.type, "city_coverage");
  });

  it("only considers technicians whose selected cities cover the order city", () => {
    const cityScopedTechnicians = [
      { ...technicians[0], coverageKeys: ["dammam"] },
      { ...technicians[1], coverageKeys: ["riyadh"] },
    ];
    const context = createEmptyAutoAssignmentContext(cityScopedTechnicians, areaClusters);
    const cityDeps = {
      ...deps,
      doesTechnicianCoverCity: (coverageKeys, city) =>
        (Array.isArray(coverageKeys) ? coverageKeys : [coverageKeys])
          .map((value) => String(value || "").toLowerCase())
          .includes(String(city || "").toLowerCase()),
    };

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      cityDeps
    );

    assert.equal(result.technician?.id, 1);
  });

  it("routes city coverage to the top-level team manager instead of a lower-load member", () => {
    const manager = {
      ...technicians[0],
      id: 36,
      numericId: 36,
      name: "Ali Ali",
      coverageKeys: ["riyadh"],
      zone: "riyadh",
      teamRole: "manager",
      managerTechnicianId: null,
    };
    const member = {
      ...technicians[1],
      id: 70,
      numericId: 70,
      name: "nadeem ahmed",
      coverageKeys: ["riyadh"],
      zone: "riyadh",
      teamRole: "member",
      managerTechnicianId: "36",
    };
    const context = createEmptyAutoAssignmentContext([manager, member], areaClusters);
    const cityDeps = {
      ...deps,
      doesTechnicianCoverCity: () => true,
      isRegionalLeadTechnician: () => false,
    };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 36, city: "Riyadh", district: "Al Olaya" },
      areaClusters,
      cityDeps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Riyadh", district: "Al Malaz" },
      context,
      cityDeps
    );

    assert.equal(result.technician?.id, 36);
    assert.equal(result.technician?.teamRole, "manager");
  });

  it("leaves coverage unassigned when only team members cover the city", () => {
    const member = {
      ...technicians[0],
      teamRole: "member",
      managerTechnicianId: "36",
    };
    const context = createEmptyAutoAssignmentContext([member], areaClusters);

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      { ...deps, isRegionalLeadTechnician: () => false }
    );

    assert.equal(result.technician, null);
    assert.equal(result.source, "");
  });

  it("can disable smart district coverage without disabling city assignment", () => {
    const context = createEmptyAutoAssignmentContext(technicians.slice(0, 2), areaClusters);
    context.assignmentSettings = { smartCoverageEnabled: false, respectTeamAvailability: false };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Shatea" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
    assert.equal(result.source, "coverage_city");
    assert.equal(result.match?.type, "city_coverage");
  });

  it("can use an unavailable lower-load team only when availability enforcement is disabled", () => {
    const unavailableLowLoad = { ...technicians[0], status: "unavailable" };
    const availableHighLoad = { ...technicians[1], status: "available" };
    const context = createEmptyAutoAssignmentContext([unavailableLowLoad, availableHighLoad], areaClusters);
    context.assignmentSettings = { smartCoverageEnabled: false, respectTeamAvailability: false };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Fakhriyah" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 1);
  });

  it("excludes unavailable teams when team availability is respected", () => {
    const unavailableLowLoad = { ...technicians[0], status: "unavailable" };
    const availableHighLoad = { ...technicians[1], status: "available" };
    const context = createEmptyAutoAssignmentContext([unavailableLowLoad, availableHighLoad], areaClusters);
    context.assignmentSettings = { smartCoverageEnabled: false, respectTeamAvailability: true };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Fakhriyah" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
  });

  it("treats an explicitly configured zero daily capacity as full", () => {
    const zeroCapacityTechnician = {
      ...technicians[0],
      coverageAvailability: { east: { isAvailable: true, dailyAcCapacity: 0 } },
    };
    const availableCapacityTechnician = {
      ...technicians[1],
      coverageAvailability: { east: { isAvailable: true, dailyAcCapacity: 3 } },
    };
    const context = createEmptyAutoAssignmentContext(
      [zeroCapacityTechnician, availableCapacityTechnician],
      areaClusters
    );
    context.assignmentSettings = { smartCoverageEnabled: false, respectDailyCapacity: true };

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea", taskDate: "2026-07-18", deviceCount: 1 },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
  });

  it("prefers an area-available technician over an unavailable exact-district technician", () => {
    const unavailableExactTechnician = {
      ...technicians[0],
      coverageAvailability: {
        east: { isAvailable: false, dailyAcCapacity: 10 },
      },
    };
    const availableNearbyTechnician = {
      ...technicians[1],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 10 },
      },
    };
    const context = createEmptyAutoAssignmentContext(
      [unavailableExactTechnician, availableNearbyTechnician],
      areaClusters
    );
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Shatea" },
      areaClusters,
      deps
    );
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Zuhour" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
    assert.equal(result.source, "coverage_nearby");
  });

  it("can ignore area availability when assignment settings allow it", () => {
    const unavailableExactTechnician = {
      ...technicians[0],
      coverageAvailability: {
        east: { isAvailable: false, dailyAcCapacity: 10 },
      },
    };
    const availableNearbyTechnician = {
      ...technicians[1],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 10 },
      },
    };
    const context = createEmptyAutoAssignmentContext(
      [unavailableExactTechnician, availableNearbyTechnician],
      areaClusters
    );
    context.assignmentSettings = { respectAreaAvailability: false };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Shatea" },
      areaClusters,
      deps
    );
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Zuhour" },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea" },
      context,
      deps
    );

    assert.equal(result.technician?.id, 1);
    assert.equal(result.source, "coverage_exact");
  });

  it("prefers a technician with remaining daily device capacity when city matches are otherwise equal", () => {
    const fullTechnician = {
      ...technicians[0],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 3 },
      },
    };
    const technicianWithCapacity = {
      ...technicians[1],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 4 },
      },
    };
    const context = createEmptyAutoAssignmentContext([fullTechnician, technicianWithCapacity], areaClusters);
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Fakhriyah", taskDate: "2026-07-14", deviceCount: 3 },
      areaClusters,
      deps
    );
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Fakhriyah", taskDate: "2026-07-14", deviceCount: 1 },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea", taskDate: "2026-07-14", deviceCount: 1 },
      context,
      deps
    );

    assert.equal(result.technician?.id, 2);
  });

  it("can ignore daily capacity when assignment settings allow it", () => {
    const fullExactTechnician = {
      ...technicians[0],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 1 },
      },
    };
    const nearbyTechnicianWithCapacity = {
      ...technicians[1],
      coverageAvailability: {
        east: { isAvailable: true, dailyAcCapacity: 10 },
      },
    };
    const context = createEmptyAutoAssignmentContext([fullExactTechnician, nearbyTechnicianWithCapacity], areaClusters);
    context.assignmentSettings = { respectDailyCapacity: false };
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 1, city: "Dammam", district: "Al Shatea", taskDate: "2026-07-14", deviceCount: 1 },
      areaClusters,
      deps
    );
    applyTechnicianOrderLoadToContext(
      context,
      { technicianId: 2, city: "Dammam", district: "Al Zuhour", taskDate: "2026-07-14", deviceCount: 1 },
      areaClusters,
      deps
    );

    const result = resolveSmartTechnicianForImportedOrder(
      { city: "Dammam", district: "Al Shatea", taskDate: "2026-07-14", deviceCount: 1 },
      context,
      deps
    );

    assert.equal(result.technician?.id, 1);
    assert.equal(result.source, "coverage_exact");
  });

  it("holds uncertain city coverage matches for review in balanced mode", () => {
    const shouldHold = shouldHoldAutomaticAssignmentForReview(
      { strictness: "balanced", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "coverage_city",
        assignmentMatch: { type: "city_coverage" },
      }
    );

    assert.equal(shouldHold, true);
  });

  it("accepts a selected-city match when smart district coverage is disabled", () => {
    const shouldHold = shouldHoldAutomaticAssignmentForReview(
      { smartCoverageEnabled: false, strictness: "balanced", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "coverage_city",
        assignmentMatch: { type: "city_coverage" },
      }
    );

    assert.equal(shouldHold, false);
  });

  it("allows exact district coverage matches in conservative mode", () => {
    const shouldHold = shouldHoldAutomaticAssignmentForReview(
      { strictness: "conservative", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "coverage_exact",
        assignmentMatch: { type: "exact_district" },
      }
    );

    assert.equal(shouldHold, false);
  });

  it("holds nearby coverage matches in conservative mode", () => {
    const shouldHold = shouldHoldAutomaticAssignmentForReview(
      { strictness: "conservative", reviewUncertainMatches: false },
      {
        technician: { id: 1 },
        source: "coverage_nearby",
        assignmentMatch: { type: "nearby_cluster" },
      }
    );

    assert.equal(shouldHold, true);
  });

  it("allows coverage matches in aggressive mode", () => {
    const shouldHold = shouldHoldAutomaticAssignmentForReview(
      { strictness: "aggressive", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "coverage_city",
        assignmentMatch: { type: "city_coverage" },
      }
    );

    assert.equal(shouldHold, false);
  });

  it("classifies Excel-code matches as assignable", () => {
    const decision = classifyAutomaticAssignmentDecision(
      { strictness: "balanced", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "excel_code",
        assignmentMatch: null,
      }
    );

    assert.deepEqual(decision, {
      outcome: "assignable",
      action: "assign",
      reviewReason: "",
      counter: "excelCodeAssignedCount",
    });
  });

  it("classifies uncertain coverage matches as review", () => {
    const decision = classifyAutomaticAssignmentDecision(
      { strictness: "balanced", reviewUncertainMatches: true },
      {
        technician: { id: 1 },
        source: "coverage_city",
        assignmentMatch: { type: "city_coverage" },
      }
    );

    assert.deepEqual(decision, {
      outcome: "review_uncertain_coverage",
      action: "review",
      reviewReason: "uncertain_coverage",
      counter: "uncertainCoverageReviewCount",
    });
  });

  it("classifies unmatched Excel codes as review", () => {
    const decision = classifyAutomaticAssignmentDecision(
      { strictness: "aggressive", reviewUncertainMatches: false },
      {
        technician: null,
        source: "",
        excelTechnicianCode: "MUB",
        assignmentMatch: null,
      }
    );

    assert.deepEqual(decision, {
      outcome: "review_unmatched_excel_code",
      action: "review",
      reviewReason: "unmatched_excel_code",
      counter: "unmatchedExcelCodeReviewCount",
    });
  });

  it("classifies orders without a safe target as unassigned", () => {
    const decision = classifyAutomaticAssignmentDecision(
      { strictness: "balanced", reviewUncertainMatches: true },
      {
        technician: null,
        source: "",
        excelTechnicianCode: "",
        assignmentMatch: null,
      }
    );

    assert.deepEqual(decision, {
      outcome: "unassigned_no_match",
      action: "unassigned",
      reviewReason: "",
      counter: "unassignedCount",
    });
  });
});
