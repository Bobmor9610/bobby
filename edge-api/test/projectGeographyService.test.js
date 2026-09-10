import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";
import { createProjectGeographyService } from "../src/services/projectGeographyService.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function json(data, status) {
  return { data, status };
}

function geographyBody(overrides = {}) {
  return {
    expectedVersion: 2,
    scopeType: "regional",
    countryCode: "SA",
    scopeRegionCode: "eastern",
    areas: [
      { projectAreaId: 12, regionCode: "eastern", cityCodes: ["khobar", "dammam"] },
    ],
    ...overrides,
  };
}

function request(body = null, { method = "GET", headers = {}, path = "/api/projects/7/geography" } = {}) {
  return new Request(`https://example.test${path}`, {
    method,
    headers: {
      ...(body === null ? {} : { "content-type": "application/json" }),
      "idempotency-key": "geo-1",
      "x-request-id": "request-7",
      "cf-connecting-ip": "192.0.2.7",
      "user-agent": "project-geography-test",
      ...headers,
    },
    body: body === null ? undefined : JSON.stringify(body),
  });
}

function streamingRequest(chunks, { headers = {}, closeAfterChunks = true } = {}) {
  let canceled = false;
  let index = 0;
  const body = new ReadableStream({
    pull(controller) {
      if (index >= chunks.length) {
        if (closeAfterChunks) controller.close();
        return closeAfterChunks ? undefined : new Promise(() => {});
      }
      controller.enqueue(chunks[index++]);
    },
    cancel() {
      canceled = true;
    },
  });
  return {
    request: new Request("https://example.test/api/projects/7/geography", {
      method: "PUT",
      headers: { "idempotency-key": "geo-stream-1", ...headers },
      body,
      duplex: "half",
    }),
    wasCanceled: () => canceled,
  };
}

function createHarness({ actor = { sub: "9", role: "operations_manager", name: "Ops", email: "ops@example.test" }, overrides = {} } = {}) {
  const calls = [];
  const projectGeography = {
    getReferenceData: async () => ({
      regions: [
        { code: "eastern", name_ar: "المنطقة الشرقية", name_en: "Eastern Region", sort_order: 40 },
      ],
      cities: [
        { code: "dammam", region_code: "eastern", name_ar: "الدمام", name_en: "Dammam", sort_order: 40 },
      ],
    }),
    getProjectGeography: async (input) => (calls.push(["getProjectGeography", input]), {
      project: {
        id: 7,
        project_code: "SCHOOL-AC-2026",
        name: "Schools",
        scope_type: "regional",
        country_code: "SA",
        scope_region_code: "eastern",
        geography_version: 2,
      },
      areas: [{ id: 12, project_id: 7, code: "EST", name: "Eastern", status: "active", region_code: "eastern", sort_order: 1 }],
      cities: [{ id: 81, project_id: 7, project_area_id: 12, city_code: "dammam", status: "active", sort_order: 1, version: 1,
        operational_cities: { code: "dammam", region_code: "eastern", name_ar: "الدمام", name_en: "Dammam", is_active: true } }],
      registrySummary: { uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 2, splitDeviceCount: 5 },
      cityBreakdown: [{ cityCode: "dammam", cityName: "الدمام", educationOffice: "شرق الدمام", uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 2, splitDeviceCount: 5 }],
    }),
    save: async (input) => (calls.push(["save", input]), {
      projectId: 7,
      geographyVersion: 3,
      scopeType: "regional",
      countryCode: "SA",
      scopeRegionCode: "eastern",
      areas: [],
    }),
    ...overrides,
  };
  const service = createProjectGeographyService({
    getDatabase: () => ({ projectGeography }),
    json,
    readJson: (source) => source.json(),
    requireRoles: async (_request, _env, roles) => {
      calls.push(["roles", roles]);
      return actor && roles.includes(actor.role) ? actor : null;
    },
  });
  return { calls, service };
}

describe("project geography service", () => {
  it("returns active canonical regions with their cities to project readers", async () => {
    const { calls, service } = createHarness();
    const response = await service.getReferenceData(request(null, { path: "/api/projects/geography/reference-data" }), {});

    assert.equal(response.status, 200);
    assert.deepEqual(calls[0], ["roles", ["admin", "operations_manager"]]);
    assert.deepEqual(response.data, {
      regions: [{
        code: "eastern",
        nameAr: "المنطقة الشرقية",
        nameEn: "Eastern Region",
        sortOrder: 40,
        cities: [{ code: "dammam", regionCode: "eastern", nameAr: "الدمام", nameEn: "Dammam", sortOrder: 40 }],
      }],
    });
  });

  it("allows admin and operations manager reads but denies unrelated roles", async () => {
    for (const role of ["admin", "operations_manager"]) {
      const { service } = createHarness({ actor: { sub: "1", role } });
      const response = await service.getProjectGeography(request(), "7", {});
      assert.equal(response.status, 200, role);
      assert.equal(response.data.project.geographyVersion, 2);
      assert.equal(response.data.areas[0].cities[0].cityCode, "dammam");
      assert.deepEqual(response.data.registrySummary, { uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 2, splitDeviceCount: 5 });
      assert.equal(response.data.cityBreakdown[0].educationOffice, "شرق الدمام");
    }

    const denied = createHarness({ actor: { sub: "3", role: "excel_uploader" } });
    assert.equal((await denied.service.getProjectGeography(request(), "7", {})).status, 403);
    assert.equal(denied.calls.some(([type]) => type === "getProjectGeography"), false);
  });

  it("allows only admin mutation and requires an idempotency key", async () => {
    const operations = createHarness();
    assert.equal((await operations.service.save(request(geographyBody(), { method: "PUT" }), "7", {})).status, 403);
    assert.equal(operations.calls.some(([type]) => type === "save"), false);

    const admin = createHarness({ actor: { sub: "1", role: "admin" } });
    const withoutKey = request(geographyBody(), { method: "PUT", headers: { "idempotency-key": " " } });
    const response = await admin.service.save(withoutKey, "7", {});
    assert.equal(response.status, 400);
    assert.equal(response.data.code, "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
    assert.equal(admin.calls.some(([type]) => type === "save"), false);
  });

  it("normalizes and fingerprints a bounded geography command with actor request metadata", async () => {
    const { calls, service } = createHarness({ actor: { sub: "1", role: "admin", name: "Admin", email: "admin@example.test" } });
    const response = await service.save(request(geographyBody({
      scopeType: " REGIONAL ",
      countryCode: " sa ",
      scopeRegionCode: " EASTERN ",
      areas: [
        { projectAreaId: 13, regionCode: " EASTERN ", cityCodes: [" QATIF "] },
        { projectAreaId: 12, regionCode: " eastern ", cityCodes: [" KHOBAR ", "dammam"] },
      ],
    }), { method: "PUT" }), "7", {});

    assert.equal(response.status, 200);
    const payload = calls.find(([type]) => type === "save")[1];
    assert.deepEqual(payload, {
      p_project_id: 7,
      p_expected_version: 2,
      p_scope: { scopeType: "regional", countryCode: "SA", scopeRegionCode: "eastern" },
      p_areas: [
        { projectAreaId: 12, regionCode: "eastern", cityCodes: ["dammam", "khobar"] },
        { projectAreaId: 13, regionCode: "eastern", cityCodes: ["qatif"] },
      ],
      p_actor_user_id: "1",
      p_actor_role: "admin",
      p_actor: {
        name: "Admin",
        email: "admin@example.test",
        ipAddress: "192.0.2.7",
        userAgent: "project-geography-test",
        requestId: "request-7",
      },
      p_idempotency_key: "geo-1",
      p_command_fingerprint: payload.p_command_fingerprint,
    });
    assert.match(payload.p_command_fingerprint, /^[0-9a-f]{64}$/);
  });

  it("uses the same fingerprint for equivalent normalized array ordering", async () => {
    const { calls, service } = createHarness({ actor: { sub: "1", role: "admin" } });
    const first = geographyBody({
      areas: [
        { projectAreaId: 13, regionCode: "eastern", cityCodes: ["qatif"] },
        { projectAreaId: 12, regionCode: "eastern", cityCodes: ["khobar", "dammam"] },
      ],
    });
    const equivalent = geographyBody({
      areas: [
        { projectAreaId: 12, regionCode: " EASTERN ", cityCodes: [" DAMMAM ", "khobar"] },
        { projectAreaId: 13, regionCode: "eastern", cityCodes: [" QATIF "] },
      ],
    });
    await service.save(request(first, { method: "PUT" }), "7", {});
    await service.save(request(equivalent, { method: "PUT" }), "7", {});
    const fingerprints = calls.filter(([type]) => type === "save").map(([, payload]) => payload.p_command_fingerprint);
    assert.equal(fingerprints[0], fingerprints[1]);
  });

  it("rejects empty regional scope, oversized collections, and overlong codes before storage", async () => {
    const cases = [
      geographyBody({ scopeRegionCode: "" }),
      geographyBody({ areas: Array.from({ length: 51 }, (_, index) => ({ projectAreaId: index + 1, regionCode: "eastern", cityCodes: [] })) }),
      geographyBody({ areas: [{ projectAreaId: 12, regionCode: "eastern", cityCodes: Array.from({ length: 501 }, (_, index) => `city_${index}`) }] }),
      geographyBody({ areas: [{ projectAreaId: 12, regionCode: "x".repeat(65), cityCodes: [] }] }),
      geographyBody({ areas: [{ projectAreaId: 12, regionCode: "eastern", cityCodes: ["x".repeat(65)] }] }),
      geographyBody({ areas: [{ projectAreaId: 12, regionCode: 123, cityCodes: [] }] }),
      geographyBody({ areas: [{ projectAreaId: 12, regionCode: "eastern", cityCodes: [123] }] }),
    ];
    for (const body of cases) {
      const { calls, service } = createHarness({ actor: { sub: "1", role: "admin" } });
      const response = await service.save(request(body, { method: "PUT" }), "7", {});
      assert.equal(response.status, 400);
      assert.equal(calls.some(([type]) => type === "save"), false);
    }
  });

  it("rejects an actual body over 256 KiB with 413 before any storage call", async () => {
    const { calls, service } = createHarness({ actor: { sub: "1", role: "admin" } });
    const streamed = streamingRequest([new Uint8Array(256 * 1024 + 1)], { closeAfterChunks: false });

    const response = await service.save(streamed.request, "7", {});

    assert.equal(response.status, 413);
    assert.equal(response.data.code, "PROJECT_GEOGRAPHY_PAYLOAD_INVALID");
    assert.equal(streamed.wasCanceled(), true);
    assert.equal(calls.some(([type]) => type === "save"), false);
  });

  it("maps geography conflicts and unknown provider failures without leaking details", async () => {
    const cases = [
      {
        error: Object.assign(new Error("private version detail"), { code: "PROJECT_GEOGRAPHY_VERSION_CONFLICT" }),
        status: 409,
        code: "PROJECT_GEOGRAPHY_VERSION_CONFLICT",
      },
      {
        error: new Error("database says PROJECT_IDEMPOTENCY_KEY_REUSED with private detail"),
        status: 409,
        code: "PROJECT_IDEMPOTENCY_KEY_REUSED",
      },
      {
        error: new Error("database connection detail must stay private"),
        status: 500,
        code: "PROJECT_GEOGRAPHY_ERROR",
      },
    ];

    for (const testCase of cases) {
      const { service } = createHarness({
        actor: { sub: "1", role: "admin" },
        overrides: { save: async () => { throw testCase.error; } },
      });
      const response = await service.save(request(geographyBody(), { method: "PUT" }), "7", {});
      assert.equal(response.status, testCase.status);
      assert.equal(response.data.code, testCase.code);
      assert.equal(JSON.stringify(response.data).includes(testCase.error.message), false);
    }
  });
});

describe("project geography Supabase adapter", () => {
  it("reads only active, bounded canonical geography reference rows", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);
      if (url.pathname.endsWith("/operational_regions")) {
        return Response.json([{ code: "eastern", name_ar: "المنطقة الشرقية", name_en: "Eastern Region", sort_order: 40 }]);
      }
      if (url.pathname.endsWith("/operational_cities")) {
        return Response.json([{ code: "dammam", region_code: "eastern", name_ar: "الدمام", name_en: "Dammam", sort_order: 40 }]);
      }
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.projectGeography.getReferenceData();

    assert.equal(result.regions[0].code, "eastern");
    assert.equal(result.cities[0].code, "dammam");
    assert.equal(requests.length, 2);
    assert(requests.every((url) => url.searchParams.get("is_active") === "eq.true"));
    assert.equal(requests.find((url) => url.pathname.endsWith("/operational_regions")).searchParams.get("limit"), "50");
    assert.equal(requests.find((url) => url.pathname.endsWith("/operational_cities")).searchParams.get("limit"), "500");
  });

  it("bounds project geography reads and saves only through save_project_geography", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, method: init.method || "GET", body: init.body ? JSON.parse(init.body) : null });
      if (url.pathname.endsWith("/projects")) return Response.json([{ id: 7, geography_version: 2 }]);
      if (url.pathname.endsWith("/project_areas")) return Response.json([{ id: 12, project_id: 7 }]);
      if (url.pathname.endsWith("/project_area_cities")) return Response.json([{ id: 81, project_id: 7, project_area_id: 12, city_code: "dammam" }]);
      if (url.pathname.endsWith("/project_sites")) return Response.json([]);
      if (url.pathname.endsWith("/rpc/save_project_geography")) return Response.json({ projectId: 7, geographyVersion: 3 });
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const read = await adapter.projectGeography.getProjectGeography({ projectId: 7 });
    const command = { p_project_id: 7, p_expected_version: 2, p_scope: {}, p_areas: [] };
    const saved = await adapter.projectGeography.save(command);

    assert.equal(read.project.id, 7);
    assert.equal(read.areas.length, 1);
    assert.equal(read.cities.length, 1);
    assert.equal(saved.geographyVersion, 3);
    const areaRequest = requests.find(({ url }) => url.pathname.endsWith("/project_areas")).url;
    assert.equal(areaRequest.searchParams.get("limit"), "50");
    assert.equal(areaRequest.searchParams.get("status"), "neq.canceled");
    assert.equal(requests.find(({ url }) => url.pathname.endsWith("/project_area_cities")).url.searchParams.get("limit"), "500");
    const registrySiteRequest = requests.find(({ url }) => url.pathname.endsWith("/project_sites") && url.searchParams.get("last_seen_import_id") === "not.is.null");
    assert.equal(registrySiteRequest.url.searchParams.get("site_type"), "eq.school");
    assert.equal(registrySiteRequest.url.searchParams.get("status"), "eq.active");
    assert.equal(registrySiteRequest.url.searchParams.get("source_presence_status"), "eq.present");
    assert.equal(registrySiteRequest.url.searchParams.get("project_areas.status"), "in.(planned,active,on_hold)");
    assert.equal(registrySiteRequest.url.searchParams.get("project_site_imports.status"), "eq.committed");
    assert.equal(registrySiteRequest.url.searchParams.get("project_site_imports.project_id"), "eq.7");
    assert.match(registrySiteRequest.url.searchParams.get("select"), /project_site_imports!inner/);
    assert.match(registrySiteRequest.url.searchParams.get("select"), /project_site_imports!inner\(id,project_id,status\)/);
    const officeFacetRequest = requests.find(({ url }) => url.pathname.endsWith("/project_sites") && !url.searchParams.get("select").includes("project_site_equipment_targets"));
    assert.equal(officeFacetRequest.url.searchParams.get("status"), "in.(active,inactive)");
    assert.equal(officeFacetRequest.url.searchParams.get("last_seen_import_id"), "not.is.null");
    assert.equal(officeFacetRequest.url.searchParams.get("project_site_imports.status"), "eq.committed");
    assert.equal(officeFacetRequest.url.searchParams.get("project_site_imports.project_id"), "eq.7");
    assert.match(officeFacetRequest.url.searchParams.get("select"), /project_site_imports!inner\(id,project_id,status\)/);
    const write = requests.find(({ method }) => method === "POST");
    assert.equal(write.url.pathname, "/rest/v1/rpc/save_project_geography");
    assert.deepEqual(write.body, command);
  });

  it("computes exact registry aggregates from current committed targets", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/projects")) return Response.json([{ id: 7 }]);
      if (url.pathname.endsWith("/project_areas")) return Response.json([]);
      if (url.pathname.endsWith("/project_area_cities")) return Response.json([]);
      if (url.pathname.endsWith("/project_sites")) return Response.json([
        { id: 1, project_area_id: 12, project_area_city_id: 81, education_office: "شرق الدمام", source_presence_status: "present", project_area_cities: { city_code: "dammam", operational_cities: { code: "dammam", name_ar: "الدمام" } }, project_site_equipment_targets: [{ equipment_type_code: "window", planned_unit_count: 8 }, { equipment_type_code: "split", planned_unit_count: 2 }] },
        { id: 2, project_area_id: 12, project_area_city_id: 81, education_office: "شرق الدمام", source_presence_status: "present", project_area_cities: { city_code: "dammam", operational_cities: { code: "dammam", name_ar: "الدمام" } }, project_site_equipment_targets: [{ equipment_type_code: "split", planned_unit_count: 3 }] },
      ]);
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });
    const result = await adapter.projectGeography.getProjectGeography({ projectId: 7 });
    assert.deepEqual(result.registrySummary, { uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 2, splitDeviceCount: 5 });
    assert.deepEqual(result.cityBreakdown, [{ cityCode: "dammam", cityName: "الدمام", cityNameAr: "الدمام", educationOffice: "شرق الدمام", uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 2, splitDeviceCount: 5 }]);
  });

  it("excludes stale, canceled, non-school, and non-positive registry rows while retaining missing-site office facets", async () => {
    const city = { city_code: "dammam", operational_cities: { code: "dammam", region_code: "eastern", name_ar: "الدمام", name_en: "Dammam" } };
    const valid = { id: 1, project_area_id: 12, project_area_city_id: 81, site_type: "school", status: "active", last_seen_import_id: "import-1", last_seen_import_status: "committed", project_area_status: "active", education_office: "East Dammam", source_presence_status: "present", project_area_cities: city, project_site_equipment_targets: [{ equipment_type_code: "window", planned_unit_count: 8, source_presence_status: "present" }] };
    const missing = { id: 2, project_area_id: 12, project_area_city_id: 81, site_type: "school", status: "active", last_seen_import_id: "import-1", last_seen_import_status: "committed", project_area_status: "active", education_office: "West Dammam", source_presence_status: "missing_from_latest", project_area_cities: city, project_site_equipment_targets: [{ equipment_type_code: "split", planned_unit_count: 3, source_presence_status: "present" }] };
    const rejected = [
      { ...valid, id: 3, site_type: "warehouse", education_office: "warehouse" },
      { ...valid, id: 4, status: "inactive", education_office: "inactive" },
      { ...valid, id: 5, last_seen_import_id: null, education_office: "stale" },
      { ...valid, id: 6, last_seen_import_status: "preview", education_office: "preview" },
      { ...valid, id: 7, project_area_status: "canceled", education_office: "canceled" },
      { ...valid, id: 8, education_office: "zero", project_site_equipment_targets: [{ equipment_type_code: "window", planned_unit_count: 0, source_presence_status: "present" }] },
      { ...valid, id: 9, last_seen_import_project_id: 99, education_office: "cross-project" },
    ];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/projects")) return Response.json([{ id: 7 }]);
      if (url.pathname.endsWith("/project_areas") || url.pathname.endsWith("/project_area_cities")) return Response.json([]);
      if (url.pathname.endsWith("/project_sites")) return Response.json([valid, missing, ...rejected]);
      throw new Error(`Unexpected request ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "secret" });

    const result = await adapter.projectGeography.getProjectGeography({ projectId: 7 });

    assert.deepEqual(result.registrySummary, { uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 0, splitDeviceCount: 0 });
    assert.deepEqual(result.cityBreakdown, [
      { cityCode: "dammam", cityName: "الدمام", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "East Dammam", uniqueSchoolCount: 1, windowSchoolCount: 1, windowDeviceCount: 8, splitSchoolCount: 0, splitDeviceCount: 0 },
      { cityCode: "dammam", cityName: "الدمام", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "zero", uniqueSchoolCount: 1, windowSchoolCount: 0, windowDeviceCount: 0, splitSchoolCount: 0, splitDeviceCount: 0 },
    ]);
    assert.deepEqual(result.educationOfficeFacets, [
      { cityCode: "dammam", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "East Dammam" },
      { cityCode: "dammam", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "West Dammam" },
      { cityCode: "dammam", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "inactive" },
      { cityCode: "dammam", cityNameAr: "الدمام", cityNameEn: "Dammam", educationOffice: "zero" },
    ]);
  });
});
