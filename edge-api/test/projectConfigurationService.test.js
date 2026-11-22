import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createProjectConfigurationService } from "../src/services/projectConfigurationService.js";

function json(data, status) { return { data, status }; }

function draftBody(overrides = {}) {
  return {
    configurationVersionId: 17,
    expectedVersion: 3,
    sourceRevision: 8,
    reason: "Add northern schools",
    impactSummary: "Adds capacity",
    areas: [{ projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetDate: "2026-11-30", teamCount: 4, dailyCapacity: 28, parallelGroupCode: "A", sortOrder: 10 }],
    equipmentTypes: [{ equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 }],
    targets: [{ projectAreaId: 12, equipmentTypeId: 7, targetUnits: 120, targetSchools: 15, unitsPerTeamDay: 7, riskBufferPercent: 10 }],
    siteTargets: [{ projectAreaId: 12, siteId: 91, equipmentTypeId: 7, baselineUnits: 8, sourceRevision: 8, sourceImportId: "7a171c74-20ab-4bf7-8026-27407e4c70e4", sourcePresenceStatus: "present" }],
    ...overrides,
  };
}

function catalogBody(overrides = {}) {
  return {
    expectedCatalogVersion: 1,
    areas: [{ projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetDate: "2026-11-30", teamCount: 4, parallelGroupCode: "A", sortOrder: 10 }],
    equipmentTypes: [{ equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 }],
    ...overrides,
  };
}

function request(body = null, { method = "POST", headers = {}, path = "/api/projects/5/configuration/draft" } = {}) {
  return new Request(`https://api.example.test${path}`, { method, headers: { ...(body === null ? {} : { "content-type": "application/json" }), "x-request-id": "req-configuration-5", "idempotency-key": "opaque-key-5", ...headers }, body: body === null ? undefined : JSON.stringify(body) });
}

function streamingRequest(chunks, { method = "PUT", headers = {}, path = "/api/projects/5/configuration/catalog", closeAfterChunks = true } = {}) {
  let canceled = false;
  let index = 0;
  const stream = new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        if (closeAfterChunks) controller.close();
        return closeAfterChunks ? undefined : new Promise(() => {});
      }
      const chunk = chunks[index++];
      controller.enqueue(typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk);
    },
    cancel() { canceled = true; },
  });
  return {
    request: new Request(`https://api.example.test${path}`, {
      method,
      headers: { "content-type": "application/json", "x-request-id": "req-configuration-5", "idempotency-key": "opaque-key-5", ...headers },
      body: stream,
      duplex: "half",
    }),
    wasCanceled: () => canceled,
  };
}

function createHarness({ actor = { sub: "9", role: "operations_manager", name: "Ops", email: "ops@example.test" }, systemOwner = true, overrides = {} } = {}) {
  const calls = [];
  const store = {
    getConfiguration: async (input) => (calls.push(["getConfiguration", input]), { project: { id: 5, configuration_catalog_version: 3 }, configuration: null, equipmentTypes: [] }),
    getValidationContext: async (input) => (calls.push(["getValidationContext", input]), {
      project: { id: 5, source_revision: 8 },
      areas: [{ id: 12, status: "active" }],
      equipmentTypes: [{ id: 7, status: "active" }],
      sites: [{ id: 91, site_type: "school", project_area_id: 12, status: "active", source_presence_status: "present", source_revision: 8, last_seen_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4", last_seen_import_status: "committed", project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 8, source_import_id: "7a171c74-20ab-4bf7-8026-27407e4c70e4" }] }],
    }),
    saveDraft: async (input) => (calls.push(["saveDraft", input]), { configurationVersionId: 17, status: "draft", version: 4 }),
    adjustBaseline: async (input) => (calls.push(["adjustBaseline", input]), { adjustmentId: 4, sourceRevision: 9, previousBaselineUnits: 8, newBaselineUnits: 9, requiresChangeRequest: false }),
    saveCatalog: async (input) => (calls.push(["saveCatalog", input]), { projectId: 5, catalogVersion: 2, areas: [], equipmentTypes: [] }),
    proposeDraft: async (input) => (calls.push(["proposeDraft", input]), { configurationVersionId: 17, status: "proposed", version: 4 }),
    publishVersion: async (input) => (calls.push(["publishVersion", input]), { configurationVersionId: 17, status: "published", version: 5 }),
    listVersions: async (input) => (calls.push(["listVersions", input]), { results: [], total: 0 }),
    getVersionSnapshot: async (input) => (calls.push(["getVersionSnapshot", input]), { version: { id: input.configurationVersionId } }),
    listChangeRequests: async (input) => (calls.push(["listChangeRequests", input]), { results: [], total: 0 }),
    saveChangeRequest: async (input) => (calls.push(["saveChangeRequest", input]), { changeRequestId: 9, status: "draft", version: 1 }),
    proposeChangeRequest: async (input) => (calls.push(["proposeChangeRequest", input]), { changeRequestId: 9, status: "proposed", version: 2 }),
    decideChangeRequest: async (input) => (calls.push(["decideChangeRequest", input]), { changeRequestId: 9, status: "approved", version: 3 }),
    applyChangeRequest: async (input) => (calls.push(["applyChangeRequest", input]), { changeRequestId: 9, status: "applied", version: 4 }),
    ...overrides,
  };
  let jsonReads = 0;
  const service = createProjectConfigurationService({
    json,
    readJson: async (source) => (jsonReads += 1, source.json()),
    requireRoles: async (_request, _env, roles) => {
      calls.push(["roles", roles]);
      return actor && roles.includes(actor.role) ? actor : null;
    },
    getDatabase: () => ({
      projectConfiguration: store,
      systemAuthority: {
        getActiveGrantForUser: async (userId, authority) => (calls.push(["systemAuthority", { userId, authority }]), systemOwner ? { user_id: Number(userId), authority } : null),
      },
    }),
  });
  return { calls, getJsonReads: () => jsonReads, service };
}

describe("project configuration service", () => {
  it("includes the optimistic catalog version in configuration reads", async () => {
    const { service } = createHarness();
    const response = await service.getConfiguration(request(null, { method: "GET", path: "/api/projects/5/configuration" }), "5", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.project.catalogVersion, 3);
    assert.equal(response.data.project.configuration_catalog_version, undefined);
  });

  it("returns server-owned semantic school labels with configuration site targets", async () => {
    const { service } = createHarness({ overrides: {
      getConfiguration: async () => ({
        project: { id: 5, configuration_catalog_version: 3 },
        configuration: { id: 17, version: 3, status: "draft" },
        equipmentTypes: [], areas: [], targets: [],
        siteTargets: [{ project_area_id: 12, project_site_id: 91, equipment_type_id: 7, baseline_unit_count: 8, source_revision: 8, source_presence_status: "present", project_sites: { site_code: "SCH-091", name: "Central School" } }],
      }),
    } });
    const response = await service.getConfiguration(request(null, { method: "GET", path: "/api/projects/5/configuration" }), "5", {});
    assert.equal(response.status, 200);
    assert.deepEqual(response.data.siteTargets[0], {
      projectAreaId: 12, siteId: 91, equipmentTypeId: 7, baselineUnits: 8, sourceRevision: 8, sourceImportId: null, sourcePresenceStatus: "present", siteCode: "SCH-091", siteName: "Central School",
    });
  });

  it("allows only admin to save a bounded catalog through the exact RPC contract", async () => {
    const operations = createHarness();
    assert.equal((await operations.service.saveCatalog(request(catalogBody(), { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {})).status, 403);
    assert.equal(operations.calls.some(([type]) => type === "saveCatalog"), false);

    const admin = createHarness({ actor: { sub: "1", role: "admin", name: "Admin" } });
    const response = await admin.service.saveCatalog(request(catalogBody(), { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {});
    assert.equal(response.status, 200);
    assert.deepEqual(admin.calls[0], ["roles", ["admin"]]);
    assert.deepEqual(admin.calls.find(([type]) => type === "saveCatalog")[1], {
      p_project_id: 5,
      p_expected_catalog_version: 1,
      p_areas: [{ projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetCompletionDate: "2026-11-30", teamCount: 4, parallelGroupCode: "A", sortOrder: 10 }],
      p_equipment_types: [{ equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 }],
      p_actor_user_id: "1",
      p_actor_role: "admin",
      p_actor: { name: "Admin", email: "", ipAddress: "", userAgent: "", requestId: "req-configuration-5" },
      p_idempotency_key: "opaque-key-5",
      p_command_fingerprint: admin.calls.find(([type]) => type === "saveCatalog")[1].p_command_fingerprint,
    });
    assert.match(admin.calls.find(([type]) => type === "saveCatalog")[1].p_command_fingerprint, /^[0-9a-f]{64}$/);
  });

  it("allows only the active admin system owner to adjust a school baseline", async () => {
    const operations = createHarness();
    const body = { siteId: 91, equipmentTypeId: 7, expectedSourceRevision: 8, expectedBaselineUnits: 8, newBaselineUnits: 9, reason: "Approved quantity correction" };
    assert.equal((await operations.service.adjustBaseline(request(body, { path: "/api/projects/5/configuration/baseline-adjustments" }), "5", {})).status, 403);
    assert.equal(operations.calls.some(([type]) => type === "adjustBaseline"), false);

    const ordinaryAdmin = createHarness({ actor: { sub: "1", role: "admin", name: "Admin" }, systemOwner: false });
    const denied = await ordinaryAdmin.service.adjustBaseline(request(body, { path: "/api/projects/5/configuration/baseline-adjustments" }), "5", {});
    assert.equal(denied.status, 403);
    assert.equal(denied.data.code, "PROJECT_BASELINE_SYSTEM_OWNER_REQUIRED");

    const owner = createHarness({ actor: { sub: "1", role: "admin", name: "Owner" } });
    const response = await owner.service.adjustBaseline(request(body, { path: "/api/projects/5/configuration/baseline-adjustments" }), "5", {});
    assert.equal(response.status, 200);
    assert.deepEqual(owner.calls.find(([type]) => type === "systemAuthority")[1], { userId: "1", authority: "system_owner" });
    const saved = owner.calls.find(([type]) => type === "adjustBaseline")[1];
    assert.deepEqual(saved, {
      p_project_id: 5,
      p_project_site_id: 91,
      p_equipment_type_id: 7,
      p_expected_source_revision: 8,
      p_expected_baseline_unit_count: 8,
      p_new_baseline_unit_count: 9,
      p_reason: "Approved quantity correction",
      p_actor_user_id: "1",
      p_actor_role: "admin",
      p_actor: { name: "Owner", email: "", ipAddress: "", userAgent: "", requestId: "req-configuration-5" },
      p_idempotency_key: "opaque-key-5",
      p_command_fingerprint: saved.p_command_fingerprint,
    });
    assert.match(saved.p_command_fingerprint, /^[0-9a-f]{64}$/);
  });

  it("fingerprints the normalized catalog command rather than raw JSON ordering or whitespace", async () => {
    const { calls, service } = createHarness({ actor: { sub: "1", role: "admin", name: "Admin" } });
    const areas = [
      { projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetDate: "2026-11-30", teamCount: 4, parallelGroupCode: "A", sortOrder: 10 },
      { projectAreaId: 13, code: "south", name: "South", status: "active", startDate: null, targetDate: null, teamCount: 2, parallelGroupCode: "B", sortOrder: 20 },
    ];
    const equipmentTypes = [
      { equipmentTypeId: 7, code: "cassette", nameAr: "كاسيت", nameEn: "Cassette", unitName: "unit", status: "active", sortOrder: 30 },
      { equipmentTypeId: 8, code: "split", nameAr: "سبليت", nameEn: "Split", unitName: "unit", status: "active", sortOrder: 40 },
    ];
    const first = catalogBody({ areas, equipmentTypes });
    const equivalent = catalogBody({
      areas: [...areas].reverse().map((item) => ({ ...item, code: `  ${item.code}  `, name: ` ${item.name} ` })),
      equipmentTypes: [...equipmentTypes].reverse().map((item) => ({ ...item, code: ` ${item.code} `, nameEn: ` ${item.nameEn} ` })),
    });
    const changed = catalogBody({ areas: [{ ...areas[0], teamCount: 5 }, areas[1]], equipmentTypes });

    assert.equal((await service.saveCatalog(request(first, { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {})).status, 200);
    assert.equal((await service.saveCatalog(request(equivalent, { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {})).status, 200);
    assert.equal((await service.saveCatalog(request(changed, { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {})).status, 200);
    const fingerprints = calls.filter(([type]) => type === "saveCatalog").map(([, payload]) => payload.p_command_fingerprint);
    assert.equal(fingerprints[0], fingerprints[1]);
    assert.notEqual(fingerprints[0], fingerprints[2]);
  });

  it("enforces the actual 5 MiB limit for catalog, draft, and validation streams", async () => {
    const limit = 5 * 1024 * 1024;
    const cases = [
      { serviceMethod: "saveCatalog", method: "PUT", path: "/api/projects/5/configuration/catalog", headers: {} },
      { serviceMethod: "saveDraft", method: "PUT", path: "/api/projects/5/configuration/draft", headers: { "content-length": "2" } },
      { serviceMethod: "validateDraft", method: "POST", path: "/api/projects/5/configuration/validate", headers: {} },
    ];
    for (const testCase of cases) {
      const { service } = createHarness({ actor: { sub: "1", role: "admin" } });
      const streamed = streamingRequest([new Uint8Array(limit + 1)], { ...testCase, closeAfterChunks: false });
      const response = await service[testCase.serviceMethod](streamed.request, "5", {});
      assert.equal(response.status, 413);
      assert.equal(streamed.wasCanceled(), true);
    }
  });

  it("accepts an exact-boundary JSON body and an ordinary configuration draft", async () => {
    const limit = 5 * 1024 * 1024;
    const jsonText = JSON.stringify(catalogBody());
    const exact = streamingRequest([jsonText, " ".repeat(limit - Buffer.byteLength(jsonText))]);
    const admin = createHarness({ actor: { sub: "1", role: "admin" } });
    assert.equal((await admin.service.saveCatalog(exact.request, "5", {})).status, 200);

    const operations = createHarness();
    assert.equal((await operations.service.saveDraft(request(draftBody()), "5", {})).status, 200);
  });

  it("returns stable 400 for malformed bounded JSON", async () => {
    const malformed = streamingRequest(["{not-json"]);
    const { service } = createHarness({ actor: { sub: "1", role: "admin" } });
    const response = await service.saveCatalog(malformed.request, "5", {});
    assert.equal(response.status, 400);
    assert.equal(response.data.code, "PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID");
  });

  it("rejects an oversized catalog before JSON parsing and maps catalog domain errors", async () => {
    const oversized = createHarness({ actor: { sub: "1", role: "admin" } });
    const response = await oversized.service.saveCatalog(request({}, { method: "PUT", path: "/api/projects/5/configuration/catalog", headers: { "content-length": String(5 * 1024 * 1024 + 1) } }), "5", {});
    assert.equal(response.status, 413);
    assert.equal(oversized.getJsonReads(), 0);

    for (const [code, status] of [["PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID", 400], ["PROJECT_CONFIGURATION_CATALOG_ITEM_NOT_FOUND", 404], ["PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT", 409], ["PROJECT_CONFIGURATION_CATALOG_INCOMPLETE", 409], ["PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED", 409], ["PROJECT_IDEMPOTENCY_KEY_REUSED", 409]]) {
      const error = Object.assign(new Error(`private database text ${code}`), { code });
      const { service } = createHarness({ actor: { sub: "1", role: "admin" }, overrides: { saveCatalog: async () => { throw error; } } });
      const mapped = await service.saveCatalog(request(catalogBody(), { method: "PUT", path: "/api/projects/5/configuration/catalog" }), "5", {});
      assert.equal(mapped.status, status, code);
      assert.equal(mapped.data.code, code);
      assert.equal(JSON.stringify(mapped.data).includes("private database text"), false);
    }
  });

  it("rejects explicitly invalid configuration version query values instead of falling back to latest", async () => {
    for (const value of ["", "abc", "0", "00", "01", "001", "-1", "+1", " 1", "1.5", "1e2", "9007199254740992"]) {
      const { calls, service } = createHarness();
      const response = await service.getConfiguration(request(null, { method: "GET", path: `/api/projects/5/configuration?configurationVersionId=${encodeURIComponent(value)}` }), "5", {});
      assert.equal(response.status, 400, value);
      assert.equal(calls.some(([type]) => type === "getConfiguration"), false, value);
    }
  });

  it("returns stable 404 when an explicitly requested scoped configuration version is absent", async () => {
    const { service } = createHarness({ overrides: {
      getConfiguration: async () => ({ project: { id: 5 }, configuration: null, equipmentTypes: [], areas: [], targets: [], siteTargets: [] }),
    } });
    const response = await service.getConfiguration(request(null, { method: "GET", path: "/api/projects/5/configuration?configurationVersionId=999" }), "5", {});
    assert.equal(response.status, 404);
    assert.equal(response.data.code, "PROJECT_CONFIGURATION_NOT_FOUND");
  });

  it("permits operations to save a complete draft and passes the bounded RPC context unchanged", async () => {
    const { calls, service } = createHarness();
    const response = await service.saveDraft(request(draftBody({
      targets: [{ ...draftBody().targets[0], targetUnits: 999, targetSchools: 999 }],
      siteTargets: [{ ...draftBody().siteTargets[0], baselineUnits: 999 }],
    })), "5", {});
    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], ["roles", ["admin", "operations_manager"]]);
    const saved = calls.find(([type]) => type === "saveDraft")[1];
    assert.equal(saved.p_expected_version, 3);
    assert.equal(saved.p_actor_user_id, "9");
    assert.equal(saved.p_actor.requestId, "req-configuration-5");
    assert.equal(saved.p_reason, "Add northern schools");
    assert.equal(saved.p_idempotency_key, "opaque-key-5");
    assert.equal(saved.p_approved_change_request_id, undefined);
    assert.deepEqual(saved.p_areas[0], { projectAreaId: 12, code: "north", name: "North", status: "active", startDate: "2026-09-01", targetCompletionDate: "2026-11-30", teamCount: 4, dailyCapacity: 28, parallelGroupCode: "A", sortOrder: 10, changeStatus: "unchanged" });
    assert.equal(saved.p_targets[0].targetUnitCount, 8);
    assert.equal(saved.p_targets[0].targetSchoolCount, 1);
    assert.equal(saved.p_site_targets[0].baselineUnitCount, 8);
  });

  it("rejects a declared configuration draft larger than 5 MiB before reading JSON", async () => {
    const { getJsonReads, service } = createHarness();
    const response = await service.saveDraft(request({}, { headers: { "content-length": String(5 * 1024 * 1024 + 1) } }), "5", {});
    assert.equal(response.status, 413);
    assert.equal(getJsonReads(), 0);
  });

  it("returns 400 for an invalid matrix without calling persistence", async () => {
    const { calls, service } = createHarness();
    const response = await service.validateDraft(request(draftBody({ targets: "not-an-array" })), "5", {});
    assert.equal(response.status, 400);
    assert.equal(calls.some(([type]) => type === "saveDraft"), false);
  });

  it("validates the parsed draft against the bounded current project context", async () => {
    const { calls, service } = createHarness();
    const response = await service.validateDraft(request(draftBody({
      targets: [{ ...draftBody().targets[0], targetUnits: 8, targetSchools: 1 }],
    })), "5", {});
    assert.equal(response.status, 200);
    assert.equal(response.data.valid, true);
    assert.deepEqual(response.data.issues, []);
    assert.deepEqual(calls.find(([type]) => type === "getValidationContext"), ["getValidationContext", { projectId: 5 }]);
  });

  it("uses the same registry-derived aggregates and site rows for validation and save", async () => {
    const { calls, service } = createHarness();
    const body = draftBody({
      targets: [{ ...draftBody().targets[0], targetUnits: 999, targetSchools: 999 }],
      siteTargets: [{ ...draftBody().siteTargets[0], baselineUnits: 999 }],
    });
    const validated = await service.validateDraft(request(body, { path: "/api/projects/5/configuration/validate" }), "5", {});
    const saved = await service.saveDraft(request(body, { method: "PUT", path: "/api/projects/5/configuration/draft" }), "5", {});
    assert.equal(validated.status, 200);
    assert.equal(saved.status, 200);
    const savePayload = calls.find(([type]) => type === "saveDraft")[1];
    assert.deepEqual(validated.data.draft.targets.map(({ projectAreaId, equipmentTypeId, targetUnits, targetSchools }) => ({ projectAreaId, equipmentTypeId, targetUnits, targetSchools })), savePayload.p_targets.map(({ projectAreaId, equipmentTypeId, targetUnitCount, targetSchoolCount }) => ({ projectAreaId, equipmentTypeId, targetUnits: targetUnitCount, targetSchools: targetSchoolCount })));
    assert.deepEqual(validated.data.draft.siteTargets.map(({ projectAreaId, siteId, equipmentTypeId, baselineUnits }) => ({ projectAreaId, siteId, equipmentTypeId, baselineUnits })), savePayload.p_site_targets.map(({ projectAreaId, projectSiteId, equipmentTypeId, baselineUnitCount }) => ({ projectAreaId, siteId: projectSiteId, equipmentTypeId, baselineUnits: baselineUnitCount })));
  });

  it("allows operations to propose configuration and request drafts", async () => {
    const { calls, service } = createHarness();
    assert.equal((await service.proposeDraft(request({ configurationVersionId: 17, expectedVersion: 3 }), "5", {})).status, 200);
    assert.equal((await service.proposeChangeRequest(request({ expectedVersion: 1 }), "5", "9", {})).status, 200);
    assert.equal(calls.some(([type]) => type === "proposeDraft"), true);
    assert.equal(calls.some(([type]) => type === "proposeChangeRequest"), true);
  });

  it("denies operations publish, decision, and apply while admin can perform them", async () => {
    const operations = createHarness();
    assert.equal((await operations.service.publishVersion(request({ configurationVersionId: 17, expectedVersion: 4 }), "5", {})).status, 403);
    assert.equal((await operations.service.decideChangeRequest(request({ expectedVersion: 2, decision: "approved", decisionReason: "Reviewed" }), "5", "9", {})).status, 403);
    assert.equal((await operations.service.applyChangeRequest(request({ expectedVersion: 3, expectedConfigurationVersion: 4 }), "5", "9", {})).status, 403);
    const admin = createHarness({ actor: { sub: "1", role: "admin", name: "Admin" } });
    assert.equal((await admin.service.publishVersion(request({ configurationVersionId: 17, expectedVersion: 4 }), "5", {})).status, 200);
    assert.equal((await admin.service.decideChangeRequest(request({ expectedVersion: 2, decision: "approved", decisionReason: "Reviewed" }), "5", "9", {})).status, 200);
    assert.equal((await admin.service.applyChangeRequest(request({ expectedVersion: 3, expectedConfigurationVersion: 4 }), "5", "9", {})).status, 200);
    assert.equal(admin.calls.find(([type]) => type === "publishVersion")[1].p_approved_change_request_id, null);
  });

  it("requires nonblank idempotency keys for publish, request proposal, decision, and apply", async () => {
    const { service } = createHarness({ actor: { sub: "1", role: "admin" } });
    const options = { headers: { "idempotency-key": "   " } };
    assert.equal((await service.publishVersion(request({ configurationVersionId: 17, expectedVersion: 4 }, options), "5", {})).status, 400);
    assert.equal((await service.proposeChangeRequest(request({ expectedVersion: 1 }, options), "5", "9", {})).status, 400);
    assert.equal((await service.decideChangeRequest(request({ expectedVersion: 2, decision: "approved" }, options), "5", "9", {})).status, 400);
    assert.equal((await service.applyChangeRequest(request({ expectedVersion: 3, expectedConfigurationVersion: 4 }, options), "5", "9", {})).status, 400);
  });

  it("maps bounded database domain codes without exposing database messages", async () => {
    for (const [code, expectedStatus] of [["PROJECT_CONFIGURATION_ACCESS_DENIED", 403], ["PROJECT_NOT_FOUND", 404], ["PROJECT_CONFIGURATION_VERSION_CONFLICT", 409], ["PROJECT_CONFIGURATION_NOT_READY", 422], ["PROJECT_CONFIGURATION_PAYLOAD_INVALID", 400]]) {
      const error = Object.assign(new Error(`Supabase RPC failed: secret database text ${code}`), { code });
      const { service } = createHarness({ overrides: { proposeDraft: async () => { throw error; } } });
      const response = await service.proposeDraft(request({ configurationVersionId: 17, expectedVersion: 3 }), "5", {});
      assert.equal(response.status, expectedStatus, code);
      assert.equal(JSON.stringify(response.data).includes("secret database text"), false, code);
      assert.equal(response.data.code, code);
    }
  });
});
