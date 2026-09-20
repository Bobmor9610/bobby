import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectExecutionService } from "../src/services/projectExecutionService.js";

const json = (data, status) => ({ data, status });

function requestJson(body, url = "https://example.test/api/projects/7/execution") {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function transitionRequest(fields = {}, files = []) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, String(value));
  for (const file of files) body.append("evidence", file);
  return new Request("https://example.test/api/projects/7/execution/transition", { method: "POST", body });
}

function actionRequest(fields = {}, files = []) {
  const body = new FormData();
  const values = {
    siteId: 102,
    expectedVersion: 3,
    action: "record_installation",
    quantities: JSON.stringify([{ equipmentTypeId: 8, deliveredUnits: 2, installedUnits: 2 }]),
    reason: "Installed and photographed",
    evidenceCategory: "installation",
    ...fields,
  };
  for (const [key, value] of Object.entries(values)) {
    if (value !== null) body.set(key, String(value));
  }
  for (const file of files) body.append("evidence", file);
  return new Request("https://example.test/api/projects/7/execution/actions", {
    method: "POST",
    headers: { "idempotency-key": "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084" },
    body,
  });
}

function addEvidenceRequest(fields = {}, files = []) {
  const body = new FormData();
  const values = { siteId: 102, evidenceCategory: "installation", ...fields };
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined) body.set(key, String(value));
  }
  for (const file of files) body.append("evidence", file);
  return new Request("https://example.test/api/projects/7/execution/evidence", {
    method: "POST",
    headers: { "idempotency-key": "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084" },
    body,
  });
}

function createHarness({ actor = { sub: "9", role: "admin", name: "Admin" }, overrides = {}, storageOverrides = {} } = {}) {
  const calls = [];
  const storedKeys = new Set();
  const store = {
    getDashboard: async (input) => {
      calls.push({ type: "dashboard", input });
      return {
        project: { id: 7, name: "Schools" },
        totalSites: 3,
        teams: [{ id: 20, project_id: 7, name: "Team A", status: "active", version: 1 }],
        sites: [
          { id: 101, project_area_id: 11, site_code: "A", name: "A", execution: null },
          { id: 102, project_area_id: 11, site_code: "B", name: "B", execution: { id: 30, team_id: 20, stage: "installed", version: 3 } },
          { id: 103, project_area_id: 12, site_code: "C", name: "C", execution: { id: 31, team_id: 20, stage: "closed", version: 5 } },
        ],
        events: [],
      };
    },
    listTeamIdsForUser: async () => [20],
    getTechnicianManagerContext: async () => ({
      technicianId: 4,
      userId: 14,
      isManager: true,
      memberUserIds: [14, 15],
    }),
    listManagedProjects: async () => ([
      { id: 7, project_code: "SCH-7", name: "Schools", status: "active", teamIds: [20] },
    ]),
    isUserAssignedToSite: async () => true,
    getSiteActionScope: async () => ({
      executionId: 30,
      teamId: 20,
      assignedUserId: 15,
      stage: "delivered",
      version: 3,
      membershipRole: "member",
    }),
    listTechnicianTasks: async (input) => {
      calls.push({ type: "projectTasks", input });
      return { results: [{ siteId: 102, execution: { stage: "delivered" } }], total: 1 };
    },
    upsertTeam: async (input) => { calls.push({ type: "upsertTeam", input }); return { teamId: 20, version: 1 }; },
    assignSites: async (input) => { calls.push({ type: "assignSites", input }); return { assignments: input.p_assignments }; },
    assignSiteTechnician: async (input) => {
      calls.push({ type: "assignSiteTechnician", input });
      return { siteId: 101, assignedUserId: input.p_assigned_user_id, version: 2 };
    },
    transitionSite: async (input) => { calls.push({ type: "transitionSite", input }); return { siteId: 102, stage: input.p_next_stage, version: 4 }; },
    executeAction: async (input) => {
      calls.push({ type: "executeAction", input });
      return { siteId: 102, action: input.p_action, stage: "installed", version: 4 };
    },
    getEvidenceById: async () => ({ id: 88, project_id: 7, project_site_id: 102, object_key: "project-execution/7/102/proof.png", file_name: "proof.png", content_type: "image/png" }),
    addSiteEvidence: async (input) => {
      calls.push({ type: "addSiteEvidence", input });
      return { siteId: input.p_project_site_id, stage: "delivered", version: 3 };
    },
    ...overrides,
  };
  const storage = {
    fileExists: async (key) => storedKeys.has(key),
    uploadFile: async (_bytes, key, contentType) => { storedKeys.add(key); calls.push({ type: "upload", key, contentType }); return { fileName: key }; },
    deleteFile: async (key) => { storedKeys.delete(key); calls.push({ type: "delete", key }); },
    getFileResponse: async (key) => { calls.push({ type: "readFile", key }); return new Response("proof", { headers: { "content-type": "image/png" } }); },
    ...storageOverrides,
  };
  const service = createProjectExecutionService({
    json,
    readJson: (source) => source.json(),
    requireRoles: async (_request, _env, roles) => { calls.push({ type: "roles", roles }); return actor; },
    getDatabase: () => ({ projectExecution: store }),
    createStorage: () => storage,
    randomUUID: () => "00000000-0000-4000-8000-000000000001",
  });
  return { calls, service, store };
}

describe("project execution service", () => {
  it("calculates truthful stage totals with absent execution rows counted as unassigned", async () => {
    const { service } = createHarness();
    const response = await service.getExecution(new Request("https://example.test/api/projects/7/execution"), "7", new URL("https://example.test/api/projects/7/execution"), {});

    assert.equal(response.status, 200);
    assert.deepEqual(response.data.summary, {
      total: 3, unassigned: 1, assigned: 0, delivered: 0, installed: 1, correction_required: 0, inspected: 0, closed: 1,
      completionPercentage: 33,
    });
    assert.deepEqual(response.data.sites[1].capabilities.actions, ["admin_override"]);
  });

  it("surfaces the store's installed-today count on the execution dashboard", async () => {
    const { service } = createHarness({
      overrides: {
        getDashboard: async () => ({
          project: { id: 7, name: "Schools" },
          totalSites: 1,
          teams: [],
          sites: [{ id: 101, project_area_id: 11, site_code: "A", name: "A", execution: null }],
          events: [],
          installedToday: 4,
        }),
      },
    });
    const response = await service.getExecution(new Request("https://example.test/api/projects/7/execution"), "7", new URL("https://example.test/api/projects/7/execution"), {});

    assert.equal(response.status, 200);
    assert.equal(response.data.installedToday, 4);
  });

  it("returns server-owned inspection capabilities and supports an exact school detail filter", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician" } });
    const url = new URL("https://example.test/api/projects/7/execution?siteId=102");

    const response = await service.getExecution(new Request(url), "7", url, {});

    assert.equal(response.status, 200);
    assert.equal(calls.find((call) => call.type === "dashboard").input.siteId, 102);
    assert.deepEqual(response.data.sites[1].capabilities.actions, ["require_correction", "approve_inspection"]);
  });

  it("scopes a linked top-level manager read to project teams and linked technicians", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician" } });
    const response = await service.getExecution(new Request("https://example.test/api/projects/7/execution"), "7", new URL("https://example.test/api/projects/7/execution"), {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls.find((call) => call.type === "dashboard").input, {
      projectId: 7,
      teamIds: [20],
      eligibleUserIds: [14, 15],
      assignedUserId: null,
      includeEligibleTechnicians: true,
      siteId: null,
      areaId: null,
      teamId: null,
      stage: "",
      query: "",
      limit: 50,
      offset: 0,
    });
  });

  it("scopes an ordinary technician execution read to their own assigned sites without leaking team identities", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: {
        getTechnicianManagerContext: async () => ({
          technicianId: 5,
          userId: 15,
          isManager: false,
          memberUserIds: [15],
        }),
        getDashboard: async (input) => {
          calls.push({ type: "dashboard", input });
          return {
            project: { id: 7, name: "Schools" },
            totalSites: 1,
            teams: [],
            sites: [{ id: 101, project_area_id: 11, site_code: "A", name: "A", execution: { assigned_user_id: 15, stage: "assigned" } }],
            events: [],
            installedToday: 0,
          };
        },
      },
    });

    const response = await service.getExecution(
      new Request("https://example.test/api/projects/7/execution"),
      "7",
      new URL("https://example.test/api/projects/7/execution"),
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(calls.find((call) => call.type === "dashboard").input, {
      projectId: 7,
      teamIds: null,
      eligibleUserIds: null,
      assignedUserId: 15,
      includeEligibleTechnicians: false,
      siteId: null,
      areaId: null,
      teamId: null,
      stage: "",
      query: "",
      limit: 50,
      offset: 0,
    });
    assert.equal(response.data.isTechnicianManager, false);
    assert.doesNotMatch(JSON.stringify(response.data), /technicianId|memberUserIds/i);
  });

  it("rejects a top-level manager who is not a lead on the requested project", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { listManagedProjects: async () => [] },
    });

    const response = await service.getExecution(
      new Request("https://example.test/api/projects/8/execution"),
      "8",
      new URL("https://example.test/api/projects/8/execution"),
      {},
    );

    assert.equal(response.status, 403);
    assert.equal(calls.some((call) => call.type === "dashboard"), false);
  });

  it("caps execution pages at 100 rows before calling storage", async () => {
    const { calls, service } = createHarness();
    const url = new URL("https://example.test/api/projects/7/execution?limit=500&offset=25");

    const response = await service.getExecution(new Request(url), "7", url, {});

    assert.equal(response.status, 200);
    const input = calls.find((call) => call.type === "dashboard").input;
    assert.equal(input.limit, 100);
    assert.equal(input.offset, 25);
  });

  it("passes a bounded canonical city filter before pagination and projects city office labels", async () => {
    const { calls, service } = createHarness({
      overrides: {
        getDashboard: async (input) => {
          calls.push({ type: "dashboard", input });
          return {
            project: { id: 7, name: "Schools" }, totalSites: 1, stageCounts: { unassigned: 0, assigned: 1 },
            sites: [{ id: 101, name: "East school", execution: { stage: "assigned" }, project_area_cities: { city_code: "dammam", operational_cities: { code: "dammam", name_ar: "الدمام", name_en: "Dammam" } }, education_office: "شرق الدمام" }],
          };
        },
      },
    });
    const url = new URL("https://example.test/api/projects/7/execution?cityCode=DAMMAM&limit=100");
    const response = await service.getExecution(new Request(url), "7", url, {});
    const input = calls.find((call) => call.type === "dashboard").input;
    assert.equal(input.cityCode, "dammam");
    assert.equal(input.limit, 100);
    assert.deepEqual(response.data.sites[0].city, { code: "dammam", nameAr: "الدمام", nameEn: "Dammam" });
    assert.equal(response.data.sites[0].educationOffice, "شرق الدمام");
    assert.equal("project_area_cities" in response.data.sites[0], false);
  });

  it("lists only projects led by the authenticated technician manager", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician" } });
    const response = await service.listManagedProjects(
      new Request("https://example.test/api/technician/projects"),
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(response.data.projects.map((project) => project.id), [7]);
    assert.deepEqual(calls.find((call) => call.type === "roles").roles, ["technician"]);
  });

  it("rejects project discovery for an ordinary technician member", async () => {
    const { service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: {
        getTechnicianManagerContext: async () => ({
          technicianId: 5,
          userId: 15,
          isManager: false,
          memberUserIds: [15],
        }),
      },
    });
    const response = await service.listManagedProjects(
      new Request("https://example.test/api/technician/projects"),
      {},
    );

    assert.equal(response.status, 403);
  });

  it("rejects a customer from the operational execution API", async () => {
    const { service } = createHarness({ actor: null });
    const response = await service.getExecution(new Request("https://example.test/api/projects/7/execution"), "7", new URL("https://example.test/api/projects/7/execution"), {});

    assert.equal(response.status, 403);
  });

  it("allows only managers to assign schools and preserves expected versions", async () => {
    const { calls, service } = createHarness();
    const response = await service.assignSites(requestJson({
      teamId: 20,
      scheduledInstallationDate: '2026-09-25',
      assignments: [{ siteId: 101, expectedVersion: 0 }, { siteId: 102, expectedVersion: 3 }],
    }), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "assignSites").input;
    assert.deepEqual(saved.p_assignments, [{ siteId: 101, expectedVersion: 0, scheduledInstallationDate: '2026-09-25' }, { siteId: 102, expectedVersion: 3, scheduledInstallationDate: '2026-09-25' }]);
  });

  it("lets a technician manager distribute an assigned school to a linked team member", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician", name: "Lead" } });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
    }), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "assignSiteTechnician").input;
    assert.deepEqual(saved, {
      p_project_id: 7,
      p_project_site_id: 101,
      p_expected_version: 1,
      p_manager_user_id: 14,
      p_assigned_user_id: 15,
      p_actor_user_id: 14,
      p_actor: saved.p_actor,
      p_scheduled_installation_date: null,
    });
  });

  it("forwards a scheduled installation date when the manager provides one", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician", name: "Lead" } });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
      scheduledInstallationDate: "2026-09-20",
    }), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "assignSiteTechnician").input;
    assert.equal(saved.p_scheduled_installation_date, "2026-09-20");
  });

  it("rejects a malformed scheduled installation date", async () => {
    const { service } = createHarness({ actor: { sub: "14", role: "technician", name: "Lead" } });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
      scheduledInstallationDate: "not-a-date",
    }), "7", {});

    assert.equal(response.status, 400);
  });

  it("rejects a nonexistent scheduled installation calendar date", async () => {
    const { service } = createHarness({ actor: { sub: "14", role: "technician", name: "Lead" } });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
      scheduledInstallationDate: "2026-02-30",
    }), "7", {});

    assert.equal(response.status, 400);
  });

  it("blocks an ordinary technician from distributing project schools", async () => {
    const { service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: { getTechnicianManagerContext: async () => ({ isManager: false, memberUserIds: [15] }) },
    });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
    }), "7", {});

    assert.equal(response.status, 403);
  });

  it("returns forbidden when the atomic assignment rejects a cross-team technician", async () => {
    const forbidden = Object.assign(new Error("TECHNICIAN_OUTSIDE_MANAGER_TEAM"), { code: "42501" });
    const { service } = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { assignSiteTechnician: async () => { throw forbidden; } },
    });
    const response = await service.assignTechnician(requestJson({
      siteId: 101,
      technicianUserId: 15,
      expectedVersion: 1,
    }), "7", {});

    assert.equal(response.status, 403);
  });

  it("requires evidence before a stage transition", async () => {
    const { service } = createHarness();
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected",
    }), "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "EXECUTION_EVIDENCE_REQUIRED");
  });

  it("uploads valid evidence and sends private metadata to the atomic transition", async () => {
    const { calls, service } = createHarness();
    const file = new File([new Uint8Array([137, 80, 78, 71])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected", visibility: "client", evidenceCategory: "installation",
    }, [file]), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "transitionSite").input;
    assert.equal(saved.p_evidence.length, 1);
    assert.equal(saved.p_evidence[0].visibility, "client");
    assert.equal(saved.p_evidence[0].evidenceCategory, "installation");
    assert.match(saved.p_evidence[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(saved.p_evidence[0].sizeBytes, 4);
  });

  it("rejects an invalid evidence category on a transition upload", async () => {
    const { service } = createHarness();
    const file = new File([new Uint8Array([1])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected", evidenceCategory: "not_a_category",
    }, [file]), "7", {});

    assert.equal(response.status, 400);
  });

  it("deletes uploaded objects if the database transition loses its optimistic race", async () => {
    const conflict = Object.assign(new Error("EXECUTION_VERSION_CONFLICT"), { code: "40001" });
    const { calls, service } = createHarness({ overrides: { transitionSite: async () => { throw conflict; } } });
    const file = new File([new Uint8Array([1, 2, 3])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected", evidenceCategory: "installation",
    }, [file]), "7", {});

    assert.equal(response.status, 409);
    assert.equal(calls.filter((call) => call.type === "delete").length, 1);
  });

  it("blocks a technician who is not assigned to the school", async () => {
    const { service } = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { isUserAssignedToSite: async () => false },
    });
    const file = new File([new Uint8Array([1])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected",
    }, [file]), "7", {});

    assert.equal(response.status, 403);
  });

  it("allows an ordinary technician to transition only a school assigned individually to that user", async () => {
    const authorizationChecks = [];
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: {
        isUserAssignedToSite: async (...args) => {
          authorizationChecks.push(args);
          return true;
        },
      },
    });
    const file = new File([new Uint8Array([1])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected", evidenceCategory: "installation",
    }, [file]), "7", {});

    assert.equal(response.status, 200);
    assert.deepEqual(authorizationChecks, [[7, 102, 15]]);
    assert.equal(calls.some((call) => call.type === "transitionSite"), true);
  });

  it("blocks ordinary-technician evidence when the school has no individual assignment", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: { isUserAssignedToSite: async () => false },
    });
    const response = await service.getEvidence(
      new Request("https://example.test/api/projects/7/execution/evidence?evidenceId=88"),
      "7",
      new URL("https://example.test/api/projects/7/execution/evidence?evidenceId=88"),
      {},
    );

    assert.equal(response.status, 403);
    assert.equal(calls.some((call) => call.type === "readFile"), false);
  });

  it("executes an assigned technician action with normalized quantities and private evidence", async () => {
    const { calls, service } = createHarness({ actor: { sub: "15", role: "technician", name: "Field" } });
    const file = new File([new Uint8Array([1, 2, 3])], "install.jpg", { type: "image/jpeg" });

    const response = await service.executeSiteAction(actionRequest({}, [file]), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "executeAction").input;
    assert.equal(saved.p_action, "record_installation");
    assert.equal(saved.p_actor_role, "technician");
    assert.equal(saved.p_idempotency_key, "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084");
    assert.deepEqual(saved.p_quantities, [{
      equipmentTypeId: 8,
      deliveredUnitCount: 2,
      installedUnitCount: 2,
    }]);
    assert.equal(saved.p_evidence[0].evidenceKind, "stage_proof");
    assert.equal(saved.p_evidence[0].evidenceCategory, "installation");
    assert.match(saved.p_evidence[0].objectKey, /^project-execution\/7\/102\//);
  });

  it("rejects an invalid evidence category on an action upload", async () => {
    const { service } = createHarness({ actor: { sub: "15", role: "technician" } });
    const file = new File([new Uint8Array([1, 2, 3])], "install.jpg", { type: "image/jpeg" });

    const response = await service.executeSiteAction(actionRequest({ evidenceCategory: "not_a_category" }, [file]), "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "PROJECT_EXECUTION_EVIDENCE_CATEGORY_INVALID");
  });

  it("lets a manager add standalone evidence outside of a stage action", async () => {
    const { calls, service } = createHarness();
    const file = new File([new Uint8Array([1, 2, 3])], "serial.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "serial_number", visibility: "client" }, [file]), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "addSiteEvidence").input;
    assert.equal(saved.p_evidence.length, 1);
    assert.equal(saved.p_evidence[0].evidenceCategory, "serial_number");
    assert.equal(saved.p_evidence[0].visibility, "client");
    assert.match(saved.p_evidence[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(saved.p_idempotency_key, "4d8e1d20-3ad4-4ae2-a46d-39ff251ba084");
    assert.equal(saved.p_actor_role, "admin");
    assert.equal(saved.p_actor_user_id, 9);
  });

  for (const actor of [
    { sub: "21", role: "operations_manager", name: "Operations manager" },
    { sub: "22", role: "admin", name: "System owner admin" },
  ]) {
    it(`lets ${actor.name} add evidence without a site assignment check`, async () => {
      let assignmentChecked = false;
      const { calls, service } = createHarness({
        actor,
        overrides: { isUserAssignedToSite: async () => { assignmentChecked = true; return false; } },
      });
      const file = new File([new Uint8Array([1])], "issue.jpg", { type: "image/jpeg" });

      const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "issues_extra_work" }, [file]), "7", {});

      assert.equal(response.status, 200);
      assert.equal(assignmentChecked, false);
      assert.equal(calls.find((call) => call.type === "addSiteEvidence").input.p_actor_role, actor.role);
    });
  }

  it("lets an assigned technician add standalone evidence to their own school", async () => {
    const { calls, service } = createHarness({ actor: { sub: "15", role: "technician" } });
    const file = new File([new Uint8Array([1])], "old.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "old_unit" }, [file]), "7", {});

    assert.equal(response.status, 200);
    assert.equal(calls.some((call) => call.type === "addSiteEvidence"), true);
  });

  it("lets an active team lead add issues and extra work evidence for their team school", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "14", role: "technician", name: "Team lead" },
      overrides: { isUserAssignedToSite: async () => true },
    });
    const file = new File([new Uint8Array([1])], "issue.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "issues_extra_work" }, [file]), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "addSiteEvidence").input;
    assert.equal(saved.p_actor_role, "technician");
    assert.equal(saved.p_evidence[0].evidenceCategory, "issues_extra_work");
  });

  it("blocks a technician who is not assigned to the school from adding evidence", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { isUserAssignedToSite: async () => false },
    });
    const file = new File([new Uint8Array([1])], "old.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "old_unit" }, [file]), "7", {});

    assert.equal(response.status, 403);
    assert.equal(calls.some((call) => call.type === "addSiteEvidence"), false);
  });

  it("requires evidence for a standalone evidence upload", async () => {
    const { service } = createHarness();
    const response = await service.addSiteEvidence(addEvidenceRequest(), "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "PROJECT_EXECUTION_EVIDENCE_REQUIRED");
  });

  it("requires a valid evidence category for a standalone evidence upload", async () => {
    const { service } = createHarness();
    const file = new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "not_a_category" }, [file]), "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "PROJECT_EXECUTION_EVIDENCE_CATEGORY_INVALID");
  });

  it("requires a UUID idempotency key for a standalone evidence upload", async () => {
    const { service } = createHarness();
    const file = new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" });
    const body = new FormData();
    body.set("siteId", "102");
    body.set("evidenceCategory", "installation");
    body.append("evidence", file);
    const request = new Request("https://example.test/api/projects/7/execution/evidence", { method: "POST", body });

    const response = await service.addSiteEvidence(request, "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
  });

  it("cleans up newly uploaded objects if the standalone evidence RPC fails", async () => {
    const notFound = Object.assign(new Error("PROJECT_SITE_EXECUTION_NOT_FOUND"), { code: "P0002" });
    const { calls, service } = createHarness({ overrides: { addSiteEvidence: async () => { throw notFound; } } });
    const file = new File([new Uint8Array([1])], "photo.jpg", { type: "image/jpeg" });

    const response = await service.addSiteEvidence(addEvidenceRequest({ evidenceCategory: "installation" }, [file]), "7", {});

    assert.equal(response.status, 404);
    assert.equal(calls.filter((call) => call.type === "delete").length, 1);
  });

  it("rejects missing required action evidence before persistence", async () => {
    const { calls, service } = createHarness({ actor: { sub: "15", role: "technician" } });
    const response = await service.executeSiteAction(actionRequest(), "7", {});

    assert.equal(response.status, 422);
    assert.equal(response.data.code, "PROJECT_EXECUTION_EVIDENCE_REQUIRED");
    assert.equal(calls.some((call) => call.type === "executeAction"), false);
  });

  it("rejects a declared oversized request before parsing multipart data", async () => {
    const { calls, service } = createHarness({ actor: { sub: "15", role: "technician" } });
    const request = {
      headers: new Headers({ "content-length": String(81 * 1024 * 1024) }),
      formData: async () => { throw new Error("multipart must not be parsed"); },
    };

    const response = await service.executeSiteAction(request, "7", {});

    assert.equal(response.status, 413);
    assert.equal(response.data.code, "PROJECT_EXECUTION_REQUEST_TOO_LARGE");
    assert.equal(calls.some((call) => call.type === "executeAction"), false);
  });

  it("reuses a content-addressed evidence key for an exact idempotent retry", async () => {
    const { calls, service } = createHarness({ actor: { sub: "15", role: "technician" } });
    const makeRequest = () => actionRequest({}, [
      new File([new Uint8Array([1, 2, 3])], "install.jpg", { type: "image/jpeg" }),
    ]);

    assert.equal((await service.executeSiteAction(makeRequest(), "7", {})).status, 200);
    assert.equal((await service.executeSiteAction(makeRequest(), "7", {})).status, 200);

    const uploads = calls.filter((call) => call.type === "upload");
    assert.equal(uploads.length, 1);
    assert.match(uploads[0].key, /4d8e1d20-3ad4-4ae2-a46d-39ff251ba084\/0-[0-9a-f]{64}-install\.jpg$/);
    assert.equal(calls.filter((call) => call.type === "delete").length, 0);
  });

  it("cleans only the new content-addressed object when an idempotency key is reused", async () => {
    let attempts = 0;
    const conflict = Object.assign(new Error("PROJECT_IDEMPOTENCY_KEY_REUSED"), { code: "P0001" });
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: { executeAction: async () => { attempts += 1; if (attempts === 2) throw conflict; return { stage: "installed" }; } },
    });
    const makeRequest = (bytes) => actionRequest({}, [
      new File([new Uint8Array(bytes)], "install.jpg", { type: "image/jpeg" }),
    ]);

    assert.equal((await service.executeSiteAction(makeRequest([1]), "7", {})).status, 200);
    assert.equal((await service.executeSiteAction(makeRequest([2]), "7", {})).status, 409);

    const uploadKeys = calls.filter((call) => call.type === "upload").map((call) => call.key);
    const deletedKeys = calls.filter((call) => call.type === "delete").map((call) => call.key);
    assert.equal(uploadKeys.length, 2);
    assert.notEqual(uploadKeys[0], uploadKeys[1]);
    assert.deepEqual(deletedKeys, [uploadKeys[1]]);
  });

  it("never deletes prior evidence when the same key reuses a file with different command fields", async () => {
    let attempts = 0;
    const conflict = Object.assign(new Error("PROJECT_IDEMPOTENCY_KEY_REUSED"), { code: "P0001" });
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: {
        executeAction: async () => {
          attempts += 1;
          if (attempts === 2) throw conflict;
          return { stage: "installed" };
        },
      },
    });
    const evidence = () => new File([new Uint8Array([1, 2, 3])], "install.jpg", { type: "image/jpeg" });

    assert.equal((await service.executeSiteAction(actionRequest({ reason: "Initial installation" }, [evidence()]), "7", {})).status, 200);
    assert.equal((await service.executeSiteAction(actionRequest({ reason: "Changed installation details" }, [evidence()]), "7", {})).status, 409);

    assert.equal(calls.filter((call) => call.type === "upload").length, 1);
    assert.equal(calls.filter((call) => call.type === "delete").length, 0);
  });

  it("prevents an ordinary technician from inspecting or closing a school", async () => {
    for (const action of ["approve_inspection", "close_site"]) {
      const { calls, service } = createHarness({ actor: { sub: "15", role: "technician" } });
      const file = new File([new Uint8Array([1])], "proof.pdf", { type: "application/pdf" });
      const response = await service.executeSiteAction(actionRequest({ action }, [file]), "7", {});

      assert.equal(response.status, 403);
      assert.equal(calls.some((call) => call.type === "upload"), false);
      assert.equal(calls.some((call) => call.type === "executeAction"), false);
    }
  });

  it("allows a top-level team lead to inspect its team and rejects another team", async () => {
    const file = new File([new Uint8Array([1])], "inspection.pdf", { type: "application/pdf" });
    const allowed = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: {
        getSiteActionScope: async () => ({ teamId: 20, assignedUserId: 15, membershipRole: "lead", stage: "installed", version: 3 }),
      },
    });
    const accepted = await allowed.service.executeSiteAction(actionRequest({ action: "approve_inspection" }, [file]), "7", {});
    assert.equal(accepted.status, 200);

    const denied = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: {
        getSiteActionScope: async () => ({ teamId: 99, assignedUserId: 18, membershipRole: null, stage: "installed", version: 3 }),
      },
    });
    const rejected = await denied.service.executeSiteAction(actionRequest({ action: "approve_inspection" }, [file]), "7", {});
    assert.equal(rejected.status, 403);
    assert.equal(denied.calls.some((call) => call.type === "executeAction"), false);
  });

  it("keeps inspection duties away from operations managers while letting a project's technician manager close its own schools", async () => {
    const file = new File([new Uint8Array([1])], "proof.pdf", { type: "application/pdf" });
    const operations = createHarness({ actor: { sub: "19", role: "operations_manager" } });
    assert.equal(
      (await operations.service.executeSiteAction(actionRequest({ action: "approve_inspection" }, [file]), "7", {})).status,
      403,
    );

    const manager = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { getSiteActionScope: async () => ({ teamId: 20, membershipRole: "lead", stage: "inspected" }) },
    });
    assert.equal(
      (await manager.service.executeSiteAction(actionRequest({ action: "close_site" }, [file]), "7", {})).status,
      200,
    );

    const outsideManager = createHarness({
      actor: { sub: "14", role: "technician" },
      overrides: { getSiteActionScope: async () => ({ teamId: 99, membershipRole: "lead", stage: "inspected" }) },
    });
    assert.equal(
      (await outsideManager.service.executeSiteAction(actionRequest({ action: "close_site" }, [file]), "7", {})).status,
      403,
    );
  });

  it("maps database action failures and deletes every newly uploaded object", async () => {
    const cases = [
      [Object.assign(new Error("PROJECT_ACTION_ROLE_DENIED"), { code: "42501" }), 403],
      [Object.assign(new Error("EXECUTION_VERSION_CONFLICT"), { code: "40001" }), 409],
      [Object.assign(new Error("PROJECT_INSPECTION_EVIDENCE_REQUIRED"), { code: "23514" }), 422],
    ];
    for (const [failure, expectedStatus] of cases) {
      const { calls, service } = createHarness({
        actor: { sub: "14", role: "technician" },
        overrides: {
          getSiteActionScope: async () => ({ teamId: 20, membershipRole: "lead", stage: "installed" }),
          executeAction: async () => { throw failure; },
        },
      });
      const file = new File([new Uint8Array([1])], "inspection.pdf", { type: "application/pdf" });
      const response = await service.executeSiteAction(actionRequest({ action: "approve_inspection" }, [file]), "7", {});
      assert.equal(response.status, expectedStatus);
      assert.equal(calls.filter((call) => call.type === "delete").length, 1);
    }
  });

  it("returns only assigned tasks to an ordinary technician and team tasks to a manager", async () => {
    const ordinary = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: { getTechnicianManagerContext: async () => ({ isManager: false, memberUserIds: [15] }) },
    });
    const ordinaryUrl = new URL("https://example.test/api/technician/project-tasks?stage=delivered");
    const ordinaryResponse = await ordinary.service.getTechnicianTasks(new Request(ordinaryUrl), ordinaryUrl, {});
    assert.equal(ordinaryResponse.status, 200);
    assert.equal(ordinary.calls.find((call) => call.type === "projectTasks").input.assignedUserId, 15);
    assert.equal(ordinary.calls.find((call) => call.type === "projectTasks").input.teamIds, null);
    assert.deepEqual(ordinaryResponse.data.tasks[0].capabilities.actions, ["record_installation"]);
    assert.equal("teams" in ordinaryResponse.data, false);
    assert.equal("members" in ordinaryResponse.data, false);

    const manager = createHarness({ actor: { sub: "14", role: "technician" } });
    const managerUrl = new URL("https://example.test/api/technician/project-tasks");
    const managerResponse = await manager.service.getTechnicianTasks(new Request(managerUrl), managerUrl, {});
    assert.equal(managerResponse.status, 200);
    assert.deepEqual(manager.calls.find((call) => call.type === "projectTasks").input.teamIds, [20]);
    assert.equal(manager.calls.find((call) => call.type === "projectTasks").input.assignedUserId, null);
    assert.deepEqual(managerResponse.data.tasks[0].capabilities.actions, []);
  });

  it("streams an authorized private evidence object without exposing its R2 key", async () => {
    const { service } = createHarness();
    const response = await service.getEvidence(new Request("https://example.test/api/projects/7/execution/evidence?evidenceId=88"), "7", new URL("https://example.test/api/projects/7/execution/evidence?evidenceId=88"), {});

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-disposition"), 'inline; filename="proof.png"');
    assert.equal(response.headers.has("x-r2-object-key"), false);
  });

  it("lets a manager correct an evidence file's visibility and writes an audit-shaped call", async () => {
    const { calls, service } = createHarness({
      overrides: {
        setEvidenceVisibility: async (input) => {
          calls.push({ type: "setEvidenceVisibility", input });
          return { id: input.p_evidence_id, visibility: input.p_visibility };
        },
      },
    });
    const response = await service.setEvidenceVisibility(
      new Request("https://example.test/api/projects/7/execution/evidence/88/visibility", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visibility: "client" }),
      }),
      "7",
      "88",
      {},
    );
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, { id: 88, visibility: "client" });
    const call = calls.find((entry) => entry.type === "setEvidenceVisibility");
    assert.equal(call.input.p_project_id, 7);
    assert.equal(call.input.p_evidence_id, 88);
    assert.equal(call.input.p_visibility, "client");
    assert.equal(call.input.p_actor_role, "admin");
    assert.deepEqual(calls.find((entry) => entry.type === "roles").roles, ["admin", "operations_manager"]);
  });

  it("rejects an invalid visibility value before calling the store", async () => {
    const { calls, service } = createHarness();
    const response = await service.setEvidenceVisibility(
      new Request("https://example.test/api/projects/7/execution/evidence/88/visibility", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visibility: "public" }),
      }),
      "7",
      "88",
      {},
    );
    assert.equal(response.status, 400);
    assert.equal(calls.some((entry) => entry.type === "setEvidenceVisibility"), false);
  });

  it("maps a not-found evidence row to 404", async () => {
    const { service } = createHarness({
      overrides: {
        setEvidenceVisibility: async () => { throw new Error("EVIDENCE_NOT_FOUND"); },
      },
    });
    const response = await service.setEvidenceVisibility(
      new Request("https://example.test/api/projects/7/execution/evidence/999/visibility", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ visibility: "client" }),
      }),
      "7",
      "999",
      {},
    );
    assert.equal(response.status, 404);
  });
});
