import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectsService } from "../src/services/projectsService.js";

function json(data, status) {
  return { data, status };
}

function createService({ actor = { sub: "1", role: "admin" }, project = null, areas = [], targets = [], siteCount = 0, uploaderAccess = false } = {}) {
  const calls = [];
  const service = createProjectsService({
    json,
    readJson: async (request) => request.json(),
    requireRoles: async (_request, _env, roles) => {
      calls.push({ type: "roles", roles });
      return actor && roles.includes(actor.role) ? actor : null;
    },
    getDatabase: () => ({
      projects: {
        listRows: async () => ({ results: project ? [project] : [] }),
        listUploaderRows: async (userId) => {
          calls.push({ type: "uploader-list", userId });
          return { results: uploaderAccess && project ? [project] : [] };
        },
        hasUploaderAccess: async ({ projectId, userId }) => {
          calls.push({ type: "uploader-access", projectId, userId });
          return uploaderAccess;
        },
        getById: async () => project,
        listAreaRows: async () => ({ results: areas }),
        listAreaTargetRows: async () => ({ results: targets }),
        countSiteRows: async () => siteCount,
        createWorkspace: async (input) => {
          calls.push({ type: "create", input });
          return { project_id: 7 };
        },
      },
    }),
  });
  return { calls, service };
}

const projectRow = {
  id: 7,
  project_code: "SCHOOL-AC-2026",
  name: "School AC Installation 2026",
  description: "",
  status: "planned",
  source_revision: 2,
  transport_methodology: "Area hubs then scheduled school delivery",
  installation_start_date: "2026-09-01",
  target_completion_date: "2026-12-31",
  created_at: "2026-08-18T00:00:00Z",
  updated_at: "2026-08-18T00:00:00Z",
};

describe("projects service", () => {
  it("restricts project reads to managers and scoped excel uploaders", async () => {
    const { calls, service } = createService({ project: projectRow });
    const response = await service.listProjects(new Request("https://example.test/api/projects"), {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls[0].roles, ["admin", "operations_manager", "excel_uploader"]);
    assert.equal(response.data.projects[0].projectCode, "SCHOOL-AC-2026");
    assert.equal(response.data.projects[0].sourceRevision, 2);
  });

  it("returns 403 without a permitted workspace role", async () => {
    const { service } = createService({ actor: null });
    const response = await service.listProjects(new Request("https://example.test/api/projects"), {});

    assert.equal(response.status, 403);
    assert.deepEqual(response.data, { message: "Project workspace access required" });
  });

  it("lists only linked projects for an excel uploader and returns preview-only capabilities", async () => {
    const { calls, service } = createService({
      actor: { sub: "51", role: "excel_uploader" },
      project: projectRow,
      uploaderAccess: true,
    });

    const listResponse = await service.listProjects(new Request("https://example.test/api/projects"), {});
    const detailResponse = await service.getProjectWorkspace(new Request("https://example.test/api/projects/7"), "7", {});

    assert.equal(listResponse.status, 200);
    assert.equal(listResponse.data.projects.length, 1);
    assert.deepEqual(calls.find((call) => call.type === "uploader-list"), { type: "uploader-list", userId: 51 });
    assert.deepEqual(detailResponse.data.capabilities, {
      canPreviewSiteImport: true,
      canCommitSiteImport: false,
      canBrowseRegistry: false,
      canManageUploaderAccess: false,
      canReadProjectAudit: false,
      canManageSchools: false,
      canEditSchoolDetails: false,
    });
  });

  it("grants manual school management to admins and detail edits to operations managers", async () => {
    const expectations = [
      ["admin", { canManageSchools: true, canEditSchoolDetails: true }],
      ["operations_manager", { canManageSchools: false, canEditSchoolDetails: true }],
    ];
    for (const [role, expected] of expectations) {
      const { service } = createService({ actor: { sub: "7", role }, project: projectRow });
      const response = await service.getProjectWorkspace(new Request("https://example.test/api/projects/7"), "7", {});
      assert.equal(response.status, 200, role);
      assert.equal(response.data.capabilities.canManageSchools, expected.canManageSchools, role);
      assert.equal(response.data.capabilities.canEditSchoolDetails, expected.canEditSchoolDetails, role);
    }
  });

  it("hides unlinked projects from an excel uploader before reading project details", async () => {
    const { service } = createService({
      actor: { sub: "51", role: "excel_uploader" },
      project: projectRow,
      uploaderAccess: false,
    });

    const response = await service.getProjectWorkspace(new Request("https://example.test/api/projects/7"), "7", {});

    assert.equal(response.status, 403);
  });

  it("reports planned school totals separately from registered school records", async () => {
    const areas = [
      {
        id: 11,
        project_id: 7,
        code: "JED",
        name: "Jeddah",
        status: "planned",
        allocated_team_count: 4,
        parallel_group_code: "WAVE-1",
        sort_order: 1,
      },
      {
        id: 12,
        project_id: 7,
        code: "TAI",
        name: "Taif",
        status: "planned",
        allocated_team_count: 3,
        parallel_group_code: "WAVE-1",
        sort_order: 2,
      },
    ];
    const targets = [
      { id: 1, project_area_id: 11, equipment_type_code: "window", equipment_type_name: "شباك", unit_count: 800, site_allocation_count: 95 },
      { id: 2, project_area_id: 11, equipment_type_code: "split", equipment_type_name: "إسبليت", unit_count: 1200, site_allocation_count: 195 },
      { id: 3, project_area_id: 12, equipment_type_code: "window", equipment_type_name: "شباك", unit_count: 150, site_allocation_count: 48 },
      { id: 4, project_area_id: 12, equipment_type_code: "split", equipment_type_name: "إسبليت", unit_count: 700, site_allocation_count: 120 },
    ];
    const { service } = createService({ project: projectRow, areas, targets, siteCount: 175 });

    const response = await service.getProjectWorkspace(
      new Request("https://example.test/api/projects/7"),
      "7",
      {}
    );

    assert.equal(response.status, 200);
    assert.deepEqual(response.data.summary, {
      areaCount: 2,
      targetUnitCount: 2850,
      siteAllocationCount: 458,
      registeredSiteCount: 175,
      allocatedTeamCount: 7,
      parallelGroupCount: 1,
    });
    assert.equal(response.data.areas[0].targetUnitCount, 2000);
    assert.equal(response.data.project.sourceRevision, 2);
  });

  it("preserves the supplied 6,899-unit and 1,426-school distribution totals", async () => {
    const source = [
      ["JED", "Jeddah", 800, 95, 1200, 195],
      ["TAI", "Taif", 150, 48, 700, 120],
      ["MED", "Madinah", 788, 287, 1034, 167],
      ["YNB", "Yanbu", 101, 53, 149, 45],
      ["MHD", "Mahd", 114, 62, 17, 5],
      ["ULA", "AlUla", 10, 6, 26, 6],
      ["MAK", "Makkah", 360, 62, 550, 99],
      ["QNF", "Al Qunfudhah", 35, 4, 534, 103],
      ["LTH", "Al Lith", 55, 9, 276, 60],
    ];
    const areas = source.map(([code, name], index) => ({
      id: index + 1,
      project_id: 7,
      code,
      name,
      status: "planned",
      allocated_team_count: 0,
      parallel_group_code: "",
      sort_order: index + 1,
    }));
    const targets = source.flatMap(([, , windowUnits, windowSchools, splitUnits, splitSchools], index) => [
      {
        id: index * 2 + 1,
        project_area_id: index + 1,
        equipment_type_code: "window",
        equipment_type_name: "شباك",
        unit_count: windowUnits,
        site_allocation_count: windowSchools,
      },
      {
        id: index * 2 + 2,
        project_area_id: index + 1,
        equipment_type_code: "split",
        equipment_type_name: "إسبليت",
        unit_count: splitUnits,
        site_allocation_count: splitSchools,
      },
    ]);
    const { service } = createService({ project: projectRow, areas, targets, siteCount: 0 });

    const response = await service.getProjectWorkspace(
      new Request("https://example.test/api/projects/7"),
      "7",
      {}
    );

    assert.equal(response.data.summary.targetUnitCount, 6899);
    assert.equal(response.data.summary.siteAllocationCount, 1426);
    assert.equal(response.data.summary.registeredSiteCount, 0);
  });

  it("rejects invalid identifiers and reports missing projects", async () => {
    const invalid = createService({ project: projectRow }).service;
    const missing = createService({ project: null }).service;

    assert.equal((await invalid.getProjectWorkspace(new Request("https://example.test"), "abc", {})).status, 400);
    assert.equal((await missing.getProjectWorkspace(new Request("https://example.test"), "77", {})).status, 404);
  });

  it("creates a validated project plan through one atomic store operation", async () => {
    const areas = [
      {
        code: "JED",
        name: "جدة",
        regionCode: "eastern",
        allocatedTeamCount: 3,
        parallelGroupCode: "WAVE-1",
        plannedStartDate: "2026-09-01",
        targetCompletionDate: "2026-09-30",
        targets: [
          { equipmentTypeCode: "window", equipmentTypeName: "شباك", unitCount: 0, siteAllocationCount: 0 },
          { equipmentTypeCode: "split", equipmentTypeName: "إسبليت", unitCount: 0, siteAllocationCount: 0 },
        ],
      },
    ];
    const { calls, service } = createService();
    const request = new Request("https://example.test/api/projects", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "Idempotency-Key": "create-school-1",
        "x-request-id": "request-1",
        "cf-connecting-ip": "192.0.2.10",
        "user-agent": "project-test",
      },
      body: JSON.stringify({
        projectCode: "SCHOOL-AC-2026",
        name: "مشروع مكيفات المدارس",
        status: "planned",
        installationStartDate: "2026-09-01",
        targetCompletionDate: "2026-12-31",
        transportMethodology: "التسليم عبر مستودعات المناطق.",
        scopeType: "regional",
        countryCode: "SA",
        scopeRegionCode: "eastern",
        areas,
      }),
    });

    const response = await service.createProjectWorkspace(request, {});

    assert.equal(response.status, 201);
    assert.equal(response.data.projectId, 7);
    const createCall = calls.find((call) => call.type === "create");
    assert.equal(createCall.input.createdByUserId, 1);
    assert.deepEqual(createCall.input.project, {
      projectCode: "SCHOOL-AC-2026",
      name: "مشروع مكيفات المدارس",
      description: "",
      status: "planned",
      transportMethodology: "التسليم عبر مستودعات المناطق.",
      installationStartDate: "2026-09-01",
      targetCompletionDate: "2026-12-31",
      scopeType: "regional",
      countryCode: "SA",
      scopeRegionCode: "eastern",
    });
    assert.equal(createCall.input.areas[0].targets.length, 2);
    assert.equal(createCall.input.areas[0].allocatedTeamCount, 3);
    assert.equal(createCall.input.areas[0].regionCode, "eastern");
    assert.equal(createCall.input.idempotencyKey, "create-school-1");
    assert.match(createCall.input.commandFingerprint, /^[0-9a-f]{64}$/);
    assert.deepEqual(createCall.input.actorMetadata, {
      name: "",
      email: "",
      ipAddress: "192.0.2.10",
      userAgent: "project-test",
      requestId: "request-1",
    });
  });

  it("defaults creation to national SA and rejects legacy nonzero planning quantities", async () => {
    const { calls, service } = createService();
    const response = await service.createProjectWorkspace(new Request("https://example.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "create-national-1" },
      body: JSON.stringify({
        projectCode: "NATIONAL-1",
        name: "National project",
        areas: [{
          code: "RIYADH",
          name: "Riyadh Region",
          regionCode: "riyadh",
          targets: [
            { equipmentTypeCode: "window", equipmentTypeName: "Window", unitCount: 1, siteAllocationCount: 0 },
          ],
        }],
      }),
    }), {});
    assert.equal(response.status, 400);
    assert.ok(response.data.errors.some((error) => /unitCount.*zero/i.test(error)));
    assert.equal(calls.some((call) => call.type === "create"), false);
  });

  it("requires exactly the selected region for regional creation", async () => {
    const { calls, service } = createService();
    const response = await service.createProjectWorkspace(new Request("https://example.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "create-regional-1" },
      body: JSON.stringify({
        projectCode: "REGIONAL-1",
        name: "Regional project",
        scopeType: "regional",
        countryCode: "SA",
        scopeRegionCode: "eastern",
        areas: [{ code: "RIYADH", name: "Riyadh", regionCode: "riyadh", targets: [
          { equipmentTypeCode: "window", equipmentTypeName: "Window", unitCount: 0, siteAllocationCount: 0 },
        ] }],
      }),
    }), {});
    assert.equal(response.status, 400);
    assert.ok(response.data.errors.some((error) => /scopeRegionCode|regionCode.*scope/i.test(error)));
    assert.equal(calls.some((call) => call.type === "create"), false);
  });

  it("requires an idempotency key before reading or mutating a create request", async () => {
    const { calls, service } = createService();
    const response = await service.createProjectWorkspace(new Request("https://example.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ projectCode: "P-1", name: "Project", areas: [] }),
    }), {});
    assert.equal(response.status, 400);
    assert.equal(response.data.code, "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
    assert.equal(calls.some((call) => call.type === "create"), false);
  });

  it("rejects an oversized create body before JSON parsing", async () => {
    const { calls, service } = createService();
    const response = await service.createProjectWorkspace(new Request("https://example.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(300 * 1024), "Idempotency-Key": "create-large-1" },
      body: "{}",
    }), {});
    assert.equal(response.status, 413);
    assert.equal(calls.some((call) => call.type === "create"), false);
  });

  it("rejects null, arrays, and scalar JSON bodies before normalization", async () => {
    for (const body of [null, [], "project", 42, true]) {
      const { calls, service } = createService();
      const response = await service.createProjectWorkspace(new Request("https://example.test/api/projects", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": `invalid-body-${String(body)}` },
        body: JSON.stringify(body),
      }), {});
      assert.equal(response.status, 400, `body ${JSON.stringify(body)} should be rejected`);
      assert.equal(response.data.code, "PROJECT_CREATION_PAYLOAD_INVALID");
      assert.equal(calls.some((call) => call.type === "create"), false);
    }
  });

  it("rejects incomplete, duplicate, and inconsistent project plans before storage", async () => {
    const { calls, service } = createService();
    const request = new Request("https://example.test/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json", "Idempotency-Key": "create-invalid-1" },
      body: JSON.stringify({
        projectCode: "SCHOOL-AC-2026",
        name: "مشروع مكيفات المدارس",
        installationStartDate: "2026-12-31",
        targetCompletionDate: "2026-09-01",
        areas: [
          { code: "JED", name: "جدة", allocatedTeamCount: -1, targets: [] },
          { code: "jed", name: "جدة 2", targets: [] },
        ],
      }),
    });

    const response = await service.createProjectWorkspace(request, {});

    assert.equal(response.status, 400);
    assert.ok(response.data.errors.length >= 3);
    assert.equal(calls.some((call) => call.type === "create"), false);
  });
});
