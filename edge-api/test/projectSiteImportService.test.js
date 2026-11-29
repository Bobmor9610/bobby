import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { createProjectSiteImportService } from "../src/services/projectSiteImportService.js";

const IMPORT_ID = "123e4567-e89b-42d3-a456-426614174000";
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_REQUEST_BYTES = MAX_FILE_BYTES + 256 * 1024;

function json(data, status) {
  return { data, status };
}

function jsonRequest(body, headers = {}) {
  return new Request("https://example.test/api/projects/7/site-imports/commit", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function fileRequest(file, headers = {}) {
  return {
    headers: new Headers(headers),
    url: "https://example.test/api/projects/7/site-imports/preview",
    formData: async () => ({ get: (name) => (name === "file" ? file : null) }),
  };
}

function workbookFile({ name = "schools.xlsx", bytes = new Uint8Array([1, 2, 3]), onRead } = {}) {
  return {
    name,
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    arrayBuffer: async () => {
      onRead?.();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    },
  };
}

function parsedPreview(overrides = {}) {
  return {
    rows: [
      {
        rowNumber: 2,
        schoolCode: "SCH-001",
        schoolName: "School One",
        projectAreaId: 11,
        areaCode: "JED",
        windowUnits: 8,
        splitUnits: 5,
        address: "",
        latitude: null,
        longitude: null,
        contactName: "",
        contactPhone: "",
        notes: "",
        rowFingerprint: "a".repeat(64),
      },
    ],
    issues: [],
    summary: {
      rowCount: 1,
      validRowCount: 1,
      errorCount: 0,
      warningCount: 0,
      uniqueSchoolCount: 1,
      windowUnitCount: 8,
      splitUnitCount: 5,
      addedCount: 1,
      updatedCount: 0,
      unchangedCount: 0,
    },
    areaReconciliation: [
      {
        projectAreaId: 11,
        areaCode: "JED",
        areaName: "Jeddah",
        windowUnitCount: 8,
        splitUnitCount: 5,
      },
    ],
    ...overrides,
  };
}

function committedDataForService() {
  return {
    importId: IMPORT_ID,
    projectId: 7,
    status: "committed",
    sourceRevision: 3,
    addedCount: 1,
    updatedCount: 0,
    unchangedCount: 0,
    missingCount: 0,
    uniqueSchoolCount: 1,
    windowUnitCount: 8,
    splitUnitCount: 5,
  };
}

function createService({
  actor = { sub: "41", role: "admin", name: "Admin", email: "admin@example.test" },
  storeOverrides = {},
  parseWorkbook = async () => parsedPreview(),
  requireRoles,
  getDatabase,
} = {}) {
  const calls = [];
  const store = {
    getContext: async () => ({
      project: { id: 7, source_revision: 2 },
      areas: [{ id: 11, code: "JED", name: "Jeddah" }],
      sites: [],
    }),
    createPreview: async (payload) => {
      calls.push({ type: "preview", payload });
      return {
        body: {
          importId: payload.p_metadata.importId,
          projectId: 7,
          status: "preview",
          sourceRevision: 2,
          validRowCount: payload.p_rows.length,
          errorCount: payload.p_issues.filter((issue) => issue.severity === "error").length,
          warningCount: payload.p_issues.filter((issue) => issue.severity === "warning").length,
          addedCount: payload.p_rows.length,
          updatedCount: 0,
          unchangedCount: 0,
          missingCount: 0,
          uniqueSchoolCount: payload.p_rows.length,
          windowUnitCount: payload.p_rows.reduce((total, row) => total + row.windowUnits, 0),
          splitUnitCount: payload.p_rows.reduce((total, row) => total + row.splitUnits, 0),
          requiresVarianceReason: false,
          areaReconciliation: [],
        },
      };
    },
    commit: async () => ({
      body: {
        importId: IMPORT_ID,
        projectId: 7,
        status: "committed",
        sourceRevision: 3,
        addedCount: 1,
        updatedCount: 0,
        unchangedCount: 0,
        missingCount: 0,
        uniqueSchoolCount: 1,
        windowUnitCount: 8,
        splitUnitCount: 5,
      },
    }),
    listSites: async () => ({ results: [], total: 0 }),
    listImports: async () => ({ results: [], total: 0 }),
    listImportIssues: async () => ({ results: [], total: 0 }),
    ...storeOverrides,
  };
  const service = createProjectSiteImportService({
    json,
    readJson: async (request) => request.json(),
    parseWorkbook,
    requireRoles: requireRoles || (async (_request, _env, roles) => {
      calls.push({ type: "roles", roles });
      return actor;
    }),
    getDatabase: getDatabase || (() => ({ projectImports: store })),
  });
  return { calls, service, store };
}

describe("project site import service", () => {
  it("rejects unauthorized preview before reading the file or opening storage", async () => {
    let fileRead = false;
    const { service } = createService({
      requireRoles: async () => null,
      getDatabase: () => {
        throw new Error("must not open database");
      },
    });

    const response = await service.previewImport(
      fileRequest(workbookFile({ onRead: () => { fileRead = true; } })),
      "7",
      {},
    );

    assert.equal(response.status, 403);
    assert.deepEqual(response.data, { message: "Project workspace access required" });
    assert.equal(fileRead, false);
  });

  it("accepts admin and operations manager and requests no broader roles", async () => {
    for (const role of ["admin", "operations_manager"]) {
      let requestedRoles = null;
      const { service } = createService({
        requireRoles: async (_request, _env, roles) => {
          requestedRoles = roles;
          return roles.includes(role) ? { sub: "41", role } : null;
        },
      });
      const response = await service.listImports(
        new Request("https://example.test/api/projects/7/site-imports"),
        "7",
        new URL("https://example.test/api/projects/7/site-imports"),
        {},
      );

      assert.equal(response.status, 200);
      assert.deepEqual(requestedRoles, ["admin", "operations_manager"]);
    }
  });

  it("lets a linked excel uploader preview only the granted project before reading multipart bytes", async () => {
    let fileRead = false;
    const { service, calls } = createService({
      actor: { sub: "51", role: "excel_uploader" },
      storeOverrides: {
        hasUploaderAccess: async ({ projectId, userId }) => {
          calls.push({ type: "uploader-access", projectId, userId });
          return projectId === 7 && userId === 51;
        },
      },
    });

    const response = await service.previewImport(
      fileRequest(workbookFile({ onRead: () => { fileRead = true; } })),
      "7",
      {},
    );

    assert.equal(response.status, 200);
    assert.equal(fileRead, true);
    assert.deepEqual(calls.find((call) => call.type === "roles")?.roles, [
      "admin",
      "operations_manager",
      "excel_uploader",
    ]);
    assert.deepEqual(calls.find((call) => call.type === "uploader-access"), {
      type: "uploader-access",
      projectId: 7,
      userId: 51,
    });
  });

  it("passes active project cities and existing site fingerprints into the parser", async () => {
    let parserInput = null;
    const { service } = createService({
      parseWorkbook: async (input) => {
        parserInput = input;
        return parsedPreview();
      },
      storeOverrides: {
        getContext: async () => ({
          project: { id: 7, source_revision: 2 },
          areas: [{ id: 11, code: "EST", name: "Eastern" }],
          projectCities: [{ id: 81, project_area_id: 11, city_code: "dammam", status: "active" }],
          existingSites: [{ site_code: "SCH-OLD", source_fingerprint: "b".repeat(64) }],
        }),
      },
    });
    const response = await service.previewImport(fileRequest(workbookFile()), "7", {});
    assert.equal(response.status, 200);
    assert.deepEqual(parserInput.projectCities, [{ id: 81, project_area_id: 11, city_code: "dammam", status: "active" }]);
    assert.deepEqual(parserInput.existingSites, [{ site_code: "SCH-OLD", source_fingerprint: "b".repeat(64) }]);
  });

  it("rejects an excel uploader outside the granted project before reading multipart bytes", async () => {
    let fileRead = false;
    const { service } = createService({
      actor: { sub: "51", role: "excel_uploader" },
      storeOverrides: { hasUploaderAccess: async () => false },
    });

    const response = await service.previewImport(
      fileRequest(workbookFile({ onRead: () => { fileRead = true; } })),
      "6",
      {},
    );

    assert.equal(response.status, 403);
    assert.equal(fileRead, false);
  });

  it("allows a linked excel uploader to read preview issues but never commit", async () => {
    const { service, calls } = createService({
      actor: { sub: "51", role: "excel_uploader" },
      requireRoles: async (_request, _env, roles) => {
        calls.push({ type: "roles", roles });
        return roles.includes("excel_uploader")
          ? { sub: "51", role: "excel_uploader" }
          : null;
      },
      storeOverrides: {
        hasUploaderAccess: async ({ projectId, userId }) => projectId === 7 && userId === 51,
      },
    });
    const issuesUrl = new URL(`https://example.test/api/projects/7/site-import-issues?importId=${IMPORT_ID}`);

    const issuesResponse = await service.listImportIssues(
      new Request(issuesUrl),
      "7",
      issuesUrl,
      {},
    );
    const commitResponse = await service.commitImport(
      jsonRequest({ importId: IMPORT_ID, expectedSourceRevision: 2 }),
      "7",
      {},
    );

    assert.equal(issuesResponse.status, 200);
    assert.equal(commitResponse.status, 403);
    assert.deepEqual(calls.filter((call) => call.type === "roles").map((call) => call.roles), [
      ["admin", "operations_manager", "excel_uploader"],
      ["admin", "operations_manager"],
    ]);
  });

  it("allows bounded multipart overhead beyond the 5 MiB file ceiling", async () => {
    const { service } = createService();
    const response = await service.previewImport(
      fileRequest(workbookFile(), { "content-length": String(MAX_MULTIPART_REQUEST_BYTES) }),
      "7",
      {},
    );

    assert.equal(response.status, 200);
  });

  it("enforces the separate multipart request ceiling before reading multipart data", async () => {
    let fileRead = false;
    const { service } = createService({
      getDatabase: () => {
        throw new Error("must not open database");
      },
    });
    const response = await service.previewImport(
      fileRequest(
        workbookFile({ onRead: () => { fileRead = true; } }),
        { "content-length": String(MAX_MULTIPART_REQUEST_BYTES + 1) },
      ),
      "7",
      {},
    );

    assert.equal(response.status, 413);
    assert.deepEqual(response.data, { message: "Project site file is too large" });
    assert.equal(fileRead, false);
  });

  it("enforces 5 MiB again on the file bytes before opening storage", async () => {
    const { service } = createService({
      getDatabase: () => {
        throw new Error("must not open database");
      },
    });
    const response = await service.previewImport(
      fileRequest(workbookFile({ bytes: new Uint8Array(MAX_FILE_BYTES + 1) })),
      "7",
      {},
    );

    assert.equal(response.status, 413);
    assert.deepEqual(response.data, { message: "Project site file is too large" });
  });

  it("allows a file of exactly 5 MiB after multipart parsing", async () => {
    const { service } = createService();
    const response = await service.previewImport(
      fileRequest(workbookFile({ bytes: new Uint8Array(MAX_FILE_BYTES) })),
      "7",
      {},
    );

    assert.equal(response.status, 200);
  });

  it("rejects files that are not xlsx before reading their bytes", async () => {
    let fileRead = false;
    const { service } = createService();
    const response = await service.previewImport(
      fileRequest(workbookFile({ name: "schools.xls", onRead: () => { fileRead = true; } })),
      "7",
      {},
    );

    assert.equal(response.status, 400);
    assert.deepEqual(response.data, { message: "An .xlsx project site file is required" });
    assert.equal(fileRead, false);
  });

  it("maps malformed xlsx bytes from the real parser to 400", async () => {
    const service = createProjectSiteImportService({
      json,
      readJson: async (request) => request.json(),
      requireRoles: async () => ({ sub: "41", role: "admin" }),
      getDatabase: () => ({
        projectImports: {
          getContext: async () => ({
            project: { id: 7, source_revision: 2 },
            areas: [{ id: 11, code: "JED", name: "Jeddah" }],
          }),
        },
      }),
    });

    const response = await service.previewImport(
      fileRequest(workbookFile({ bytes: new Uint8Array([1, 2, 3]) })),
      "7",
      {},
    );

    assert.equal(response.status, 400);
    assert.deepEqual(response.data, { message: "Project site workbook is invalid" });
  });

  it("leaves unrelated parser failures on the Worker 500 path", async () => {
    const implementationError = new Error("unexpected implementation failure");
    const { service } = createService({
      parseWorkbook: async () => {
        throw implementationError;
      },
    });

    await assert.rejects(
      service.previewImport(fileRequest(workbookFile()), "7", {}),
      (error) => error === implementationError,
    );
  });

  it("persists and returns a safe error-bearing preview without exposing normalized rows", async () => {
    const issue = {
      rowNumber: 2,
      severity: "error",
      code: "required_field",
      fieldName: "schoolName",
      message: "schoolName is required",
      safeValue: "",
    };
    const { calls, service } = createService({
      parseWorkbook: async () => parsedPreview({
        rows: [],
        issues: [issue],
        summary: {
          rowCount: 1,
          validRowCount: 0,
          errorCount: 1,
          warningCount: 0,
          uniqueSchoolCount: 0,
          windowUnitCount: 0,
          splitUnitCount: 0,
          addedCount: 0,
          updatedCount: 0,
          unchangedCount: 0,
        },
        areaReconciliation: [],
      }),
      storeOverrides: {
        getContext: async () => ({
          project: { id: 7, source_revision: 2 },
          areas: [{ id: 11, code: "JED", name: "Jeddah" }],
        }),
        createPreview: async (payload) => {
          calls.push({ type: "preview", payload });
          return {
            body: {
              importId: payload.p_metadata.importId,
              projectId: 7,
              status: "preview",
              sourceRevision: 2,
              validRowCount: 0,
              errorCount: 1,
              warningCount: 0,
              addedCount: 0,
              updatedCount: 0,
              unchangedCount: 0,
              missingCount: 1,
              uniqueSchoolCount: 0,
              windowUnitCount: 0,
              splitUnitCount: 0,
              requiresVarianceReason: true,
              areaReconciliation: [{
                projectAreaId: 11,
                areaCode: "JED",
                areaName: "Jeddah",
                importedWindowUnitCount: 0,
                importedSplitUnitCount: 0,
                plannedWindowUnitCount: 8,
                plannedSplitUnitCount: 5,
                windowUnitDelta: -8,
                splitUnitDelta: -5,
                status: "mismatch",
              }],
            },
          };
        },
      },
    });

    const response = await service.previewImport(fileRequest(workbookFile()), "7", {});

    assert.equal(response.status, 200);
    assert.equal(response.data.hasBlockingErrors, true);
    assert.equal(response.data.summary.errorCount, 1);
    assert.equal(response.data.summary.missingCount, 1);
    assert.equal(response.data.requiresVarianceReason, true);
    assert.equal(response.data.areaReconciliation[0].plannedWindowUnitCount, 8);
    assert.equal(response.data.areaReconciliation[0].windowUnitDelta, -8);
    assert.deepEqual(response.data.issues, [issue]);
    assert.equal("rows" in response.data, false);
    const previewCall = calls.find((call) => call.type === "preview");
    assert.equal(previewCall.payload.p_metadata.projectId, 7);
    assert.equal(previewCall.payload.p_metadata.fileName, "schools.xlsx");
    assert.equal(previewCall.payload.p_metadata.previewedByUserId, 41);
    assert.match(previewCall.payload.p_metadata.importId, /^[0-9a-f-]{36}$/i);
    assert.match(previewCall.payload.p_metadata.contentSha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(previewCall.payload.p_rows, []);
    assert.deepEqual(previewCall.payload.p_issues, [issue]);
  });

  it("uses authoritative preview classifications and reconciliation returned by the RPC", async () => {
    const authoritativeAreas = [
      {
        projectAreaId: 11,
        areaCode: "JED",
        areaName: "Jeddah",
        importedWindowUnitCount: 8,
        importedSplitUnitCount: 5,
        plannedWindowUnitCount: 8,
        plannedSplitUnitCount: 5,
        windowUnitDelta: 0,
        splitUnitDelta: 0,
        status: "match",
      },
      {
        projectAreaId: 12,
        areaCode: "MED",
        areaName: "Madinah",
        importedWindowUnitCount: 0,
        importedSplitUnitCount: 0,
        plannedWindowUnitCount: 4,
        plannedSplitUnitCount: 0,
        windowUnitDelta: -4,
        splitUnitDelta: 0,
        status: "mismatch",
      },
    ];
    const { service } = createService({
      storeOverrides: {
        createPreview: async (payload) => ({
          body: {
            importId: payload.p_metadata.importId,
            projectId: 7,
            status: "preview",
            sourceRevision: 2,
            validRowCount: 1,
            errorCount: 0,
            warningCount: 0,
            addedCount: 0,
            updatedCount: 0,
            unchangedCount: 1,
            missingCount: 5001,
            uniqueSchoolCount: 1,
            windowUnitCount: 8,
            splitUnitCount: 5,
            requiresVarianceReason: true,
            areaReconciliation: authoritativeAreas,
          },
        }),
      },
      parseWorkbook: async () => parsedPreview({
        summary: {
          ...parsedPreview().summary,
          addedCount: 1,
          unchangedCount: 0,
        },
        areaReconciliation: [],
      }),
    });

    const response = await service.previewImport(fileRequest(workbookFile()), "7", {});

    assert.equal(response.status, 200);
    assert.equal(response.data.summary.addedCount, 0);
    assert.equal(response.data.summary.unchangedCount, 1);
    assert.equal(response.data.summary.missingCount, 5001);
    assert.equal(response.data.requiresVarianceReason, true);
    assert.deepEqual(response.data.areaReconciliation, authoritativeAreas);
  });

  it("maps legacy and nonretryable stale source revision codes to 409", async () => {
    for (const code of ["40001", "PT409"]) {
      const { service } = createService({
        storeOverrides: {
          commit: async () => {
            throw Object.assign(new Error("PROJECT_SOURCE_REVISION_CONFLICT"), { code });
          },
        },
      });

      const response = await service.commitImport(
        jsonRequest({ importId: IMPORT_ID, expectedSourceRevision: 2, varianceReason: "" }),
        "7",
        {},
      );

      assert.equal(response.status, 409);
      assert.deepEqual(response.data, { message: "Project source revision changed; refresh and preview again" });
    }
  });

  it("maps a required variance reason to 422 and duplicate content to 409", async () => {
    const varianceService = createService({
      storeOverrides: {
        commit: async () => {
          throw Object.assign(new Error("PROJECT_SITE_IMPORT_VARIANCE_REASON_REQUIRED"), { code: "22023" });
        },
      },
    }).service;
    const duplicateService = createService({
      storeOverrides: {
        commit: async () => {
          throw Object.assign(new Error("PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED"), { code: "23505" });
        },
      },
    }).service;
    const requestBody = { importId: IMPORT_ID, expectedSourceRevision: 2, varianceReason: "" };

    const variance = await varianceService.commitImport(jsonRequest(requestBody), "7", {});
    const duplicate = await duplicateService.commitImport(jsonRequest(requestBody), "7", {});

    assert.equal(variance.status, 422);
    assert.deepEqual(variance.data, { message: "A variance reason is required before committing this import" });
    assert.equal(duplicate.status, 409);
    assert.deepEqual(duplicate.data, { message: "This project site file has already been committed" });
  });

  it("rejects a trimmed nine-character variance reason and accepts ten characters", async () => {
    let committedReason = null;
    const { service } = createService({
      storeOverrides: {
        commit: async (payload) => {
          committedReason = payload.p_variance_reason;
          return { body: committedDataForService() };
        },
      },
    });

    const short = await service.commitImport(
      jsonRequest({ importId: IMPORT_ID, expectedSourceRevision: 2, varianceReason: " 123456789 " }),
      "7",
      {},
    );
    assert.equal(short.status, 422);
    assert.deepEqual(short.data, { message: "Variance reason must contain at least 10 characters" });

    const accepted = await service.commitImport(
      jsonRequest({ importId: IMPORT_ID, expectedSourceRevision: 2, varianceReason: " 1234567890 " }),
      "7",
      {},
    );
    assert.equal(accepted.status, 200);
    assert.equal(committedReason, "1234567890");
  });

  it("sends actor and request audit context to commit and returns counts without preview rows", async () => {
    let commitPayload = null;
    const { service } = createService({
      storeOverrides: {
        commit: async (payload) => {
          commitPayload = payload;
          return {
            body: {
              importId: IMPORT_ID,
              projectId: 7,
              status: "committed",
              sourceRevision: 3,
              addedCount: 1,
              updatedCount: 2,
              unchangedCount: 3,
              missingCount: 4,
              uniqueSchoolCount: 6,
              windowUnitCount: 8,
              splitUnitCount: 5,
              rows: [{ contactPhone: "must-not-leak" }],
            },
          };
        },
      },
    });
    const request = jsonRequest(
      { importId: IMPORT_ID, expectedSourceRevision: 2, varianceReason: " Approved source variance " },
      {
        "cf-connecting-ip": "203.0.113.9",
        "user-agent": "Project import test",
        "x-request-id": "req-project-7",
      },
    );

    const response = await service.commitImport(request, "7", {});

    assert.equal(response.status, 200);
    assert.deepEqual(commitPayload, {
      p_project_id: 7,
      p_import_id: IMPORT_ID,
      p_committed_by_user_id: 41,
      p_variance_reason: "Approved source variance",
      p_expected_source_revision: 2,
      p_actor: {
        name: "Admin",
        email: "admin@example.test",
        role: "admin",
        ipAddress: "203.0.113.9",
        userAgent: "Project import test",
        requestId: "req-project-7",
      },
    });
    assert.deepEqual(response.data, {
      importId: IMPORT_ID,
      projectId: 7,
      status: "committed",
      sourceRevision: 3,
      addedCount: 1,
      updatedCount: 2,
      unchangedCount: 3,
      missingCount: 4,
      uniqueSchoolCount: 6,
      windowUnitCount: 8,
      splitUnitCount: 5,
    });
  });

  it("bounds site pagination and maps nested equipment targets to camelCase", async () => {
    let listInput = null;
    const { service } = createService({
      storeOverrides: {
        listSites: async (input) => {
          listInput = input;
          return {
            total: 1426,
            results: [{
              id: 51,
              project_id: 7,
              project_area_id: 11,
              site_code: "SCH-001",
              name: "School One",
              status: "active",
              source_presence_status: "present",
              source_revision: 2,
              last_seen_import_id: "00000000-0000-0000-0000-000000000002",
              project_site_equipment_targets: [
                { equipment_type_id: 71, equipment_type_code: "window", planned_unit_count: 8, baseline_unit_count: 8, source_import_id: "00000000-0000-0000-0000-000000000002", source_presence_status: "present" },
                { equipment_type_id: 72, equipment_type_code: "split", planned_unit_count: 5, baseline_unit_count: 5, source_import_id: "00000000-0000-0000-0000-000000000002", source_presence_status: "present" },
              ],
            }],
          };
        },
      },
    });
    const url = new URL(
      "https://example.test/api/projects/7/sites?page=0&pageSize=999&areaId=11&presence=present&status=active&q=School",
    );

    const response = await service.listSites(new Request(url), "7", url, {});

    assert.deepEqual(listInput, {
      projectId: 7,
      limit: 200,
      offset: 0,
      areaId: 11,
      presence: "present",
      status: "active",
      query: "School",
      cityCode: "",
      educationOffice: "",
    });
    assert.equal(response.status, 200);
    assert.equal(response.data.page, 1);
    assert.equal(response.data.pageSize, 200);
    assert.equal(response.data.total, 1426);
    assert.equal(response.data.totalPages, 8);
    assert.deepEqual(response.data.sites[0], {
      id: 51,
      projectId: 7,
      projectAreaId: 11,
      projectAreaCityId: null,
      cityCode: "",
      cityName: "",
      educationOffice: "",
      siteCode: "SCH-001",
      name: "School One",
      status: "active",
      sourcePresenceStatus: "present",
      sourceRevision: 2,
      lastSeenImportId: "00000000-0000-0000-0000-000000000002",
      equipmentTargets: [
        { equipmentTypeId: 71, equipmentTypeCode: "window", plannedUnitCount: 8, baselineUnitCount: 8, sourceImportId: "00000000-0000-0000-0000-000000000002", sourcePresenceStatus: "present" },
        { equipmentTypeId: 72, equipmentTypeCode: "split", plannedUnitCount: 5, baselineUnitCount: 5, sourceImportId: "00000000-0000-0000-0000-000000000002", sourcePresenceStatus: "present" },
      ],
      windowUnitCount: 8,
      splitUnitCount: 5,
    });
  });

  it("passes bounded city and education office filters to storage before pagination", async () => {
    let listInput = null;
    const { service } = createService({
      storeOverrides: { listSites: async (input) => (listInput = input, { total: 1, results: [] }) },
    });
    const url = new URL("https://example.test/api/projects/7/sites?page=2&pageSize=20&cityCode=DAMMAM&educationOffice=%D8%B4%D8%B1%D9%82%20%D8%A7%D9%84%D8%AF%D9%85%D8%A7%D9%85");
    const response = await service.listSites(new Request(url), "7", url, {});
    assert.equal(response.status, 200);
    assert.deepEqual(listInput, { projectId: 7, limit: 20, offset: 20, areaId: null, presence: "", status: "", query: "", cityCode: "dammam", educationOffice: "شرق الدمام" });
  });

  it("paginates project import history and returns camelCase DTOs", async () => {
    let listInput = null;
    const { service } = createService({
      storeOverrides: {
        listImports: async (input) => {
          listInput = input;
          return {
            total: 51,
            results: [{
              id: IMPORT_ID,
              project_id: 7,
              file_name: "schools.xlsx",
              status: "committed",
              source_revision: 3,
              row_count: 1,
              valid_row_count: 1,
              error_count: 0,
              warning_count: 0,
              added_count: 1,
              updated_count: 0,
              unchanged_count: 0,
              missing_count: 0,
              unique_school_count: 1,
              window_unit_count: 8,
              split_unit_count: 5,
              previewed_at: "2026-08-18T00:00:00Z",
              expires_at: "2026-08-19T00:00:00Z",
              committed_at: "2026-08-18T00:01:00Z",
            }],
          };
        },
      },
    });
    const url = new URL("https://example.test/api/projects/7/site-imports?page=3&pageSize=25");

    const response = await service.listImports(new Request(url), "7", url, {});

    assert.deepEqual(listInput, { projectId: 7, limit: 25, offset: 50 });
    assert.equal(response.data.total, 51);
    assert.equal(response.data.totalPages, 3);
    assert.equal(response.data.imports[0].fileName, "schools.xlsx");
    assert.equal(response.data.imports[0].sourceRevision, 3);
    assert.equal(response.data.imports[0].uniqueSchoolCount, 1);
    assert.equal("file_name" in response.data.imports[0], false);
  });

  it("scopes issue history through the import join and returns only safe issue fields", async () => {
    let listInput = null;
    const { service } = createService({
      storeOverrides: {
        listImportIssues: async (input) => {
          listInput = input;
          return {
            total: 1,
            results: [{
              id: 91,
              import_id: IMPORT_ID,
              row_number: 2,
              severity: "error",
              code: "required_field",
              field_name: "schoolName",
              message: "schoolName is required",
              safe_value: "SCH-001",
              contact_phone: "must-not-leak",
              project_site_imports: { project_id: 7 },
            }],
          };
        },
      },
    });
    const url = new URL(
      `https://example.test/api/projects/7/site-import-issues?importId=${IMPORT_ID}&page=2&pageSize=20`,
    );

    const response = await service.listImportIssues(new Request(url), "7", url, {});

    assert.deepEqual(listInput, { projectId: 7, importId: IMPORT_ID, limit: 20, offset: 20 });
    assert.deepEqual(response.data.issues, [{
      id: 91,
      importId: IMPORT_ID,
      rowNumber: 2,
      severity: "error",
      code: "required_field",
      fieldName: "schoolName",
      message: "schoolName is required",
      safeValue: "SCH-001",
    }]);
  });
});

describe("project import Supabase adapter", () => {
  it("checks uploader access through an exact project-user-status predicate", async () => {
    let captured;
    globalThis.fetch = async (input) => {
      captured = new URL(String(input));
      return Response.json([{ id: 3 }]);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    assert.equal(await adapter.projectImports.hasUploaderAccess({ projectId: 7, userId: 51 }), true);
    assert.equal(captured.pathname, "/rest/v1/project_uploader_access");
    assert.equal(captured.searchParams.get("project_id"), "eq.7");
    assert.equal(captured.searchParams.get("user_id"), "eq.51");
    assert.equal(captured.searchParams.get("status"), "eq.active");
    assert.equal(captured.searchParams.get("limit"), "1");
  });
  it("loads project areas, active project cities, and existing site fingerprints for parser context", async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/projects")) {
        return new Response(JSON.stringify([{ id: 7, source_revision: 2 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/project_areas")) {
        return new Response(JSON.stringify([{ id: 11, code: "JED", name: "Jeddah" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/project_area_cities")) {
        return new Response(JSON.stringify([{ id: 81, project_id: 7, project_area_id: 11, city_code: "dammam", status: "active" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/project_sites")) {
        return new Response(JSON.stringify([{ id: 51, project_id: 7, project_area_id: 11, site_code: "SCH-001", source_fingerprint: "a".repeat(64) }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected context request: ${url.pathname}`);
    };
    try {
      const adapter = createSupabaseDatabaseAdapter({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "secret",
      });

      const context = await adapter.projectImports.getContext(7);

      assert.equal(requests.length, 4);
      assert.equal(requests.some((url) => url.pathname.endsWith("/project_sites")), true);
      assert.equal(context.project.source_revision, 2);
      assert.equal(context.areas[0].code, "JED");
      assert.equal(context.projectCities[0].city_code, "dammam");
      assert.equal(context.existingSites[0].source_fingerprint, "a".repeat(64));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("uses project-scoped PostgREST filters, safe search syntax, and exact totals", async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ id: 51, project_id: 7 }]), {
        status: 200,
        headers: { "content-type": "application/json", "content-range": "0-0/1426" },
      });
    };
    try {
      const adapter = createSupabaseDatabaseAdapter({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "secret",
      });

      const result = await adapter.projectImports.listSites({
        projectId: 7,
        limit: 50,
        offset: 100,
        areaId: 11,
        presence: "present",
        status: "active",
        query: "School, unsafe(*)",
      });

      assert.equal(requests.length, 1);
      assert.equal(requests[0].url.pathname, "/rest/v1/project_sites");
      assert.equal(requests[0].url.searchParams.get("project_id"), "eq.7");
      assert.equal(requests[0].url.searchParams.get("project_area_id"), "eq.11");
      assert.equal(requests[0].url.searchParams.get("source_presence_status"), "eq.present");
      assert.equal(requests[0].url.searchParams.get("status"), "eq.active");
      assert.match(requests[0].url.searchParams.get("select"), /last_seen_import_id/);
      assert.match(requests[0].url.searchParams.get("select"), /equipment_type_id/);
      assert.match(requests[0].url.searchParams.get("select"), /baseline_unit_count/);
      assert.match(requests[0].url.searchParams.get("select"), /source_import_id/);
      assert.equal(
        requests[0].url.searchParams.get("or"),
        "(site_code.ilike.*School  unsafe*,name.ilike.*School  unsafe*)",
      );
      assert.equal(requests[0].url.searchParams.get("limit"), "50");
      assert.equal(requests[0].url.searchParams.get("offset"), "100");
      assert.equal(requests[0].init.headers.Prefer, "count=exact");
      assert.equal(result.total, 1426);
      assert.equal(result.results[0].id, 51);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("applies city and education-office predicates in PostgREST before limit and offset", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-range": "*/0" } });
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    await adapter.projectImports.listSites({ projectId: 7, limit: 20, offset: 40, cityCode: "dammam", educationOffice: "شرق الدمام" });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.searchParams.get("project_area_cities.city_code"), "eq.dammam");
    assert.equal(requests[0].url.searchParams.get("education_office"), "eq.شرق الدمام");
    assert.equal(requests[0].url.searchParams.get("limit"), "20");
    assert.equal(requests[0].url.searchParams.get("offset"), "40");
    assert.match(requests[0].url.searchParams.get("select"), /project_area_cities!inner/);
  });

  it("scopes import and issue history and parses each Content-Range total", async () => {
    const originalFetch = globalThis.fetch;
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ id: 1 }]), {
        status: 200,
        headers: { "content-type": "application/json", "content-range": "0-0/17" },
      });
    };
    try {
      const adapter = createSupabaseDatabaseAdapter({
        SUPABASE_URL: "https://example.supabase.co",
        SUPABASE_SECRET_KEY: "secret",
      });

      const imports = await adapter.projectImports.listImports({ projectId: 7, limit: 20, offset: 0 });
      const issues = await adapter.projectImports.listImportIssues({
        projectId: 7,
        importId: IMPORT_ID,
        limit: 20,
        offset: 0,
      });

      assert.equal(requests[0].url.pathname, "/rest/v1/project_site_imports");
      assert.equal(requests[0].url.searchParams.get("project_id"), "eq.7");
      assert.equal(requests[1].url.pathname, "/rest/v1/project_site_import_issues");
      assert.equal(requests[1].url.searchParams.get("import_id"), `eq.${IMPORT_ID}`);
      assert.equal(requests[1].url.searchParams.get("project_site_imports.project_id"), "eq.7");
      assert.match(requests[1].url.searchParams.get("select") || "", /safe_value/);
      assert.doesNotMatch(requests[1].url.searchParams.get("select") || "", /contact_phone/);
      assert.equal(requests[0].init.headers.Prefer, "count=exact");
      assert.equal(requests[1].init.headers.Prefer, "count=exact");
      assert.equal(imports.total, 17);
      assert.equal(issues.total, 17);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
