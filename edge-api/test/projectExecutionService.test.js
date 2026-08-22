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

function createHarness({ actor = { sub: "9", role: "admin", name: "Admin" }, overrides = {} } = {}) {
  const calls = [];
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
    upsertTeam: async (input) => { calls.push({ type: "upsertTeam", input }); return { teamId: 20, version: 1 }; },
    assignSites: async (input) => { calls.push({ type: "assignSites", input }); return { assignments: input.p_assignments }; },
    assignSiteTechnician: async (input) => {
      calls.push({ type: "assignSiteTechnician", input });
      return { siteId: 101, assignedUserId: input.p_assigned_user_id, version: 2 };
    },
    transitionSite: async (input) => { calls.push({ type: "transitionSite", input }); return { siteId: 102, stage: input.p_next_stage, version: 4 }; },
    getEvidenceById: async () => ({ id: 88, project_id: 7, project_site_id: 102, object_key: "project-execution/7/102/proof.png", file_name: "proof.png", content_type: "image/png" }),
    ...overrides,
  };
  const storage = {
    uploadFile: async (_bytes, key, contentType) => { calls.push({ type: "upload", key, contentType }); return { fileName: key }; },
    deleteFile: async (key) => { calls.push({ type: "delete", key }); },
    getFileResponse: async (key) => { calls.push({ type: "readFile", key }); return new Response("proof", { headers: { "content-type": "image/png" } }); },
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
      total: 3, unassigned: 1, assigned: 0, delivered: 0, installed: 1, inspected: 0, closed: 1,
      completionPercentage: 33,
    });
  });

  it("scopes a linked top-level manager read to project teams and linked technicians", async () => {
    const { calls, service } = createHarness({ actor: { sub: "14", role: "technician" } });
    const response = await service.getExecution(new Request("https://example.test/api/projects/7/execution"), "7", new URL("https://example.test/api/projects/7/execution"), {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls.find((call) => call.type === "dashboard").input, {
      projectId: 7,
      teamIds: [20],
      eligibleUserIds: [14, 15],
      includeEligibleTechnicians: true,
      areaId: null,
      teamId: null,
      stage: "",
      query: "",
      limit: 50,
      offset: 0,
    });
  });

  it("rejects an ordinary technician execution read without leaking team identities", async () => {
    const { calls, service } = createHarness({
      actor: { sub: "15", role: "technician" },
      overrides: {
        getTechnicianManagerContext: async () => ({
          technicianId: 5,
          userId: 15,
          isManager: false,
          memberUserIds: [15],
        }),
        getDashboard: async () => {
          throw new Error("dashboard must not be read for an ordinary technician");
        },
      },
    });

    const response = await service.getExecution(
      new Request("https://example.test/api/projects/7/execution"),
      "7",
      new URL("https://example.test/api/projects/7/execution"),
      {},
    );

    assert.equal(response.status, 403);
    assert.equal(calls.some((call) => call.type === "dashboard"), false);
    assert.doesNotMatch(JSON.stringify(response.data), /name|email|technicianId|memberUserIds/i);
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
      assignments: [{ siteId: 101, expectedVersion: 0 }, { siteId: 102, expectedVersion: 3 }],
    }), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "assignSites").input;
    assert.deepEqual(saved.p_assignments, [{ siteId: 101, expectedVersion: 0 }, { siteId: 102, expectedVersion: 3 }]);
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
    });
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
      siteId: 102, expectedVersion: 3, nextStage: "inspected", visibility: "client",
    }, [file]), "7", {});

    assert.equal(response.status, 200);
    const saved = calls.find((call) => call.type === "transitionSite").input;
    assert.equal(saved.p_evidence.length, 1);
    assert.equal(saved.p_evidence[0].visibility, "client");
    assert.match(saved.p_evidence[0].sha256, /^[0-9a-f]{64}$/);
    assert.equal(saved.p_evidence[0].sizeBytes, 4);
  });

  it("deletes uploaded objects if the database transition loses its optimistic race", async () => {
    const conflict = Object.assign(new Error("EXECUTION_VERSION_CONFLICT"), { code: "40001" });
    const { calls, service } = createHarness({ overrides: { transitionSite: async () => { throw conflict; } } });
    const file = new File([new Uint8Array([1, 2, 3])], "proof.png", { type: "image/png" });
    const response = await service.transitionSite(transitionRequest({
      siteId: 102, expectedVersion: 3, nextStage: "inspected",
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
      siteId: 102, expectedVersion: 3, nextStage: "inspected",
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

  it("streams an authorized private evidence object without exposing its R2 key", async () => {
    const { service } = createHarness();
    const response = await service.getEvidence(new Request("https://example.test/api/projects/7/execution/evidence?evidenceId=88"), "7", new URL("https://example.test/api/projects/7/execution/evidence?evidenceId=88"), {});

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-disposition"), 'inline; filename="proof.png"');
    assert.equal(response.headers.has("x-r2-object-key"), false);
  });
});
