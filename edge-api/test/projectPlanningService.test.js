import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectPlanningService } from "../src/services/projectPlanningService.js";

function json(data, status) {
  return { data, status };
}

function request(body = null, url = "https://example.test/api/projects/7/planning-profile") {
  return new Request(url, body === null ? {} : {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

const project = {
  id: 7,
  project_code: "SCHOOL-2026",
  name: "School rollout",
  source_revision: 2,
  installation_start_date: "2026-09-01",
  target_completion_date: "2026-09-30",
};

const profile = {
  project_id: 7,
  window_units_per_team_day: 7,
  split_units_per_team_day: 4,
  working_iso_weekdays: [7, 1, 2, 3, 4],
  non_working_dates: [],
  mobilization_working_days: 1,
  risk_buffer_percent: 15,
  available_team_count: 2,
  plan_start_date: "2026-09-01",
  required_completion_date: "2026-09-30",
  productivity_change_reason: "",
  version: 1,
};

const context = {
  project,
  latestImport: {
    id: "d31b6a45-2e6f-46a8-9923-bc48efea6091",
    project_id: 7,
    status: "committed",
    source_revision: 2,
    unique_school_count: 2,
    window_unit_count: 14,
    split_unit_count: 8,
  },
  areas: [
    { id: 11, project_id: 7, code: "JED", name: "Jeddah", sort_order: 1, parallel_group_code: "" },
  ],
  sites: [
    {
      id: 101,
      project_area_id: 11,
      source_presence_status: "present",
      project_site_equipment_targets: [
        { equipment_type_code: "window", planned_unit_count: 14 },
        { equipment_type_code: "split", planned_unit_count: 8 },
      ],
    },
  ],
};

function createHarness({ actor = { sub: "9", role: "admin", name: "Admin" }, overrides = {} } = {}) {
  const calls = [];
  const store = {
    getProfile: async () => profile,
    saveProfile: async (input) => {
      calls.push({ type: "saveProfile", input });
      return { ...profile, ...input.row };
    },
    getContext: async () => structuredClone(context),
    createProposal: async (input) => {
      calls.push({ type: "createProposal", input });
      return { planVersionId: 31, versionNumber: 1, status: "proposed", sourceRevision: 2, profileVersion: 1 };
    },
    listVersions: async () => ({ results: [], total: 0 }),
    listVersionItems: async () => ({ results: [] }),
    approve: async (input) => {
      calls.push({ type: "approve", input });
      return { planVersionId: 31, versionNumber: 1, status: "approved", sourceRevision: 2 };
    },
    ...overrides,
  };
  const service = createProjectPlanningService({
    json,
    readJson: (source) => source.json(),
    requireRoles: async (_request, _env, roles) => {
      calls.push({ type: "roles", roles });
      return actor;
    },
    getDatabase: () => ({ projectPlanning: store }),
  });
  return { calls, service, store };
}

describe("project planning service", () => {
  it("permits only admin and operations manager roles", async () => {
    const { calls, service } = createHarness();
    const response = await service.getProfile(request(), "7", {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], { type: "roles", roles: ["admin", "operations_manager"] });
  });

  it("returns 403 when project planning access is absent", async () => {
    const { service } = createHarness({ actor: null });
    const response = await service.getProfile(request(), "7", {});

    assert.equal(response.status, 403);
    assert.equal(response.data.message, "Project planning access required");
  });

  it("requires a substantial reason when committed productivity is raised", async () => {
    const { calls, service } = createHarness();
    const response = await service.updateProfile(request({
      expectedVersion: 1,
      windowUnitsPerTeamDay: 8,
      splitUnitsPerTeamDay: 5,
      workingIsoWeekdays: [7, 1, 2, 3, 4],
      nonWorkingDates: [],
      mobilizationWorkingDays: 1,
      riskBufferPercent: 15,
      availableTeamCount: 2,
      planStartDate: "2026-09-01",
      requiredCompletionDate: "2026-09-30",
      productivityChangeReason: "short",
    }), "7", {});

    assert.equal(response.status, 400);
    assert.ok(response.data.errors.includes("productivityChangeReason must contain at least 10 characters"));
    assert.equal(calls.some((call) => call.type === "saveProfile"), false);
  });

  it("returns 409 when a versioned profile save loses the race", async () => {
    const { service } = createHarness({ overrides: { saveProfile: async () => null } });
    const response = await service.updateProfile(request({
      expectedVersion: 1,
      windowUnitsPerTeamDay: 7,
      splitUnitsPerTeamDay: 4,
      workingIsoWeekdays: [7, 1, 2, 3, 4],
      nonWorkingDates: [],
      mobilizationWorkingDays: 1,
      riskBufferPercent: 15,
      availableTeamCount: 2,
      planStartDate: "2026-09-01",
      requiredCompletionDate: "2026-09-30",
      productivityChangeReason: "",
    }), "7", {});

    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PROJECT_PROFILE_VERSION_CONFLICT");
  });

  it("blocks proposal generation when the committed source is missing", async () => {
    const { service } = createHarness({
      overrides: {
        getContext: async () => ({ ...structuredClone(context), project: { ...project, source_revision: 0 }, latestImport: null }),
      },
    });
    const response = await service.createProposal(request({}), "7", {});

    assert.equal(response.status, 422);
    assert.deepEqual(response.data.reasonCodes, ["missing_source"]);
  });

  it("persists a proposal with exact source and profile snapshots", async () => {
    const { calls, service } = createHarness();
    const response = await service.createProposal(request({}), "7", {});

    assert.equal(response.status, 201);
    assert.equal(response.data.planVersionId, 31);
    assert.equal(response.data.plan.summary.sourceRevision, 2);
    assert.equal(response.data.plan.areaItems[0].windowUnits, 14);
    const saved = calls.find((call) => call.type === "createProposal").input;
    assert.equal(saved.p_expected_source_revision, 2);
    assert.equal(saved.p_expected_profile_version, 1);
    assert.equal(saved.p_source_import_id, context.latestImport.id);
    assert.equal(saved.p_area_items[0].projectAreaId, 11);
  });

  it("maps stale-source approval to a conflict", async () => {
    const stale = new Error("PLAN_SOURCE_STALE");
    stale.code = "40001";
    const { service } = createHarness({ overrides: { approve: async () => { throw stale; } } });
    const response = await service.approveVersion(request({
      planVersionId: 31,
      expectedSourceRevision: 2,
      overrides: [],
      approvalReason: "",
    }), "7", {});

    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PLAN_SOURCE_STALE");
  });

  it("maps stale-profile approval to a conflict", async () => {
    const stale = new Error("PLAN_PROFILE_STALE");
    stale.code = "40001";
    const { service } = createHarness({ overrides: { approve: async () => { throw stale; } } });
    const response = await service.approveVersion(request({
      planVersionId: 31,
      expectedSourceRevision: 2,
      overrides: [],
      approvalReason: "",
    }), "7", {});

    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PLAN_PROFILE_STALE");
  });

  it("maps plan-version rollback approval to a conflict", async () => {
    const stale = new Error("PLAN_VERSION_STALE");
    stale.code = "40001";
    const { service } = createHarness({ overrides: { approve: async () => { throw stale; } } });
    const response = await service.approveVersion(request({
      planVersionId: 31,
      expectedSourceRevision: 2,
      overrides: [],
      approvalReason: "",
    }), "7", {});

    assert.equal(response.status, 409);
    assert.equal(response.data.code, "PLAN_VERSION_STALE");
  });

  it("returns a truthful no-plan command center without percentages", async () => {
    const { service } = createHarness();
    const response = await service.getCommandCenter(request(), "7", new URL("https://example.test/api/projects/7/command-center"), {});

    assert.equal(response.status, 200);
    assert.equal(response.data.approvedPlan, null);
    assert.equal(response.data.latestProposal, null);
    assert.ok(response.data.decisions.some((decision) => decision.code === "plan_approval_required"));
    assert.equal("completionPercentage" in response.data, false);
  });
});
