const REFERENCE_ROLES = Object.freeze(["admin", "operations_manager"]);
const MUTATION_ROLES = Object.freeze(["admin"]);
const MAX_AREAS = 50;
const MAX_CITY_ROWS = 500;
const MAX_CODE_LENGTH = 64;
const MAX_BODY_BYTES = 256 * 1024;

const DOMAIN_STATUS = Object.freeze({
  PROJECT_GEOGRAPHY_ACCESS_DENIED: 403,
  PROJECT_NOT_FOUND: 404,
  PROJECT_GEOGRAPHY_VERSION_CONFLICT: 409,
  PROJECT_IDEMPOTENCY_KEY_REUSED: 409,
  PROJECT_GEOGRAPHY_AREAS_INCOMPLETE: 409,
  PROJECT_GEOGRAPHY_PAYLOAD_INVALID: 400,
  PROJECT_GEOGRAPHY_SCOPE_INVALID: 400,
  PROJECT_GEOGRAPHY_REGION_INVALID: 400,
  PROJECT_GEOGRAPHY_AREA_OUTSIDE_SCOPE: 400,
  PROJECT_GEOGRAPHY_CITY_REGION_MISMATCH: 400,
});

class ProjectGeographyContractError extends Error {
  constructor(message, code = "PROJECT_GEOGRAPHY_PAYLOAD_INVALID", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function createProjectGeographyService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function getReferenceData(request, env) {
    const actor = await requireRoles(request, env, REFERENCE_ROLES);
    if (!actor) return forbidden(request, env);
    try {
      const result = await store(env).getReferenceData();
      return json(mapReferenceData(result), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function getProjectGeography(request, projectId, env) {
    const access = await authorizeProject(request, projectId, env, REFERENCE_ROLES);
    if (access.response) return access.response;
    try {
      const result = await store(env).getProjectGeography({ projectId: access.projectId });
      if (!result?.project) return json({ message: "Project not found", code: "PROJECT_NOT_FOUND" }, 404, request, env);
      return json(mapProjectGeography(result), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function save(request, projectId, env) {
    const access = await authorizeProject(request, projectId, env, MUTATION_ROLES);
    if (access.response) return access.response;
    try {
      const idempotencyKey = String(request.headers.get("idempotency-key") || "").trim();
      if (!idempotencyKey) {
        throw new ProjectGeographyContractError("Idempotency-Key is required", "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
      }
      if (idempotencyKey.length > 200) {
        throw new ProjectGeographyContractError("Idempotency-Key is too long");
      }
      const command = normalizeCommand(await readBoundedJson(request, readJson), access.projectId);
      const payload = {
        p_project_id: command.projectId,
        p_expected_version: command.expectedVersion,
        p_scope: command.scope,
        p_areas: command.areas,
        p_actor_user_id: access.actor?.sub ?? access.actor?.id ?? null,
        p_actor_role: String(access.actor?.role || ""),
        p_actor: actorMetadata(access.actor, request),
        p_idempotency_key: idempotencyKey,
        p_command_fingerprint: await commandFingerprint(command),
      };
      const result = await store(env).save(payload);
      return json(result, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function authorizeProject(request, projectId, env, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor) return { response: forbidden(request, env) };
    const normalizedProjectId = positiveInteger(projectId);
    if (!normalizedProjectId) {
      return { response: json({ message: "Valid project id is required", code: "PROJECT_GEOGRAPHY_PAYLOAD_INVALID" }, 400, request, env) };
    }
    return { actor, projectId: normalizedProjectId };
  }

  function store(env) {
    const value = getDatabase(env)?.projectGeography;
    if (!value) throw new Error("Project geography storage is unavailable");
    return value;
  }

  function forbidden(request, env) {
    return json({ message: "Project geography access required" }, 403, request, env);
  }

  function errorResponse(error, request, env) {
    if (error instanceof ProjectGeographyContractError) {
      return json({ message: "Project geography request is invalid", code: error.code }, error.status, request, env);
    }
    const code = domainCode(error);
    if (code) {
      return json({ message: domainMessage(code), code }, DOMAIN_STATUS[code], request, env);
    }
    if (["40001", "PT409"].includes(String(error?.code || ""))) {
      return json({ message: domainMessage("PROJECT_GEOGRAPHY_VERSION_CONFLICT"), code: "PROJECT_GEOGRAPHY_VERSION_CONFLICT" }, 409, request, env);
    }
    return json({ message: "Unable to process project geography", code: "PROJECT_GEOGRAPHY_ERROR" }, 500, request, env);
  }

  return { getProjectGeography, getReferenceData, save };
}

function normalizeCommand(body, projectId) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  const expectedVersion = positiveInteger(body.expectedVersion);
  if (!expectedVersion) throw invalid();

  const scopeType = String(body.scopeType || "").trim().toLowerCase();
  const countryCode = String(body.countryCode || "").trim().toUpperCase();
  const scopeRegionCode = optionalCode(body.scopeRegionCode);
  if (!(["national", "regional"].includes(scopeType)) || !/^[A-Z]{2}$/.test(countryCode)) throw invalid("PROJECT_GEOGRAPHY_SCOPE_INVALID");
  if ((scopeType === "regional" && !scopeRegionCode) || (scopeType === "national" && scopeRegionCode)) {
    throw invalid("PROJECT_GEOGRAPHY_SCOPE_INVALID");
  }

  if (!Array.isArray(body.areas) || body.areas.length > MAX_AREAS) throw invalid();
  let cityCount = 0;
  const areaIds = new Set();
  const areas = body.areas.map((area) => {
    if (!area || typeof area !== "object" || Array.isArray(area)) throw invalid();
    const projectAreaId = positiveInteger(area.projectAreaId);
    const regionCode = requiredCode(area.regionCode);
    if (!projectAreaId || !Array.isArray(area.cityCodes)) throw invalid();
    if (areaIds.has(projectAreaId)) throw invalid();
    areaIds.add(projectAreaId);
    cityCount += area.cityCodes.length;
    if (cityCount > MAX_CITY_ROWS) throw invalid();
    const seenCities = new Set();
    const cityCodes = area.cityCodes.map(requiredCode).sort(compareText);
    for (const cityCode of cityCodes) {
      if (seenCities.has(cityCode)) throw invalid();
      seenCities.add(cityCode);
    }
    return { projectAreaId, regionCode, cityCodes };
  }).sort((left, right) => left.projectAreaId - right.projectAreaId || compareText(left.regionCode, right.regionCode));

  return {
    projectId,
    expectedVersion,
    scope: { scopeType, countryCode, scopeRegionCode },
    areas,
  };
}

async function readBoundedJson(request, fallback) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new ProjectGeographyContractError("Payload is too large", "PROJECT_GEOGRAPHY_PAYLOAD_INVALID", 413);
  }
  const reader = request.body?.getReader?.();
  if (!reader) return fallback(request);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        try { await reader.cancel(); } catch {}
        throw new ProjectGeographyContractError("Payload is too large", "PROJECT_GEOGRAPHY_PAYLOAD_INVALID", 413);
      }
      chunks.push(value);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid();
  }
}

function mapReferenceData(result = {}) {
  const cities = (Array.isArray(result.cities) ? result.cities : [])
    .filter((row) => row?.is_active !== false && row?.isActive !== false)
    .slice(0, MAX_CITY_ROWS)
    .map(mapCanonicalCity)
    .filter((row) => row.code && row.regionCode);
  const citiesByRegion = new Map();
  for (const city of cities) {
    if (!citiesByRegion.has(city.regionCode)) citiesByRegion.set(city.regionCode, []);
    citiesByRegion.get(city.regionCode).push(city);
  }
  return {
    regions: (Array.isArray(result.regions) ? result.regions : [])
      .filter((row) => row?.is_active !== false && row?.isActive !== false)
      .slice(0, MAX_AREAS)
      .map((row) => {
        const code = codeValue(row.code);
        return {
          code,
          nameAr: textValue(row.name_ar ?? row.nameAr, 160),
          nameEn: textValue(row.name_en ?? row.nameEn, 160),
          sortOrder: nonnegativeInteger(row.sort_order ?? row.sortOrder),
          cities: (citiesByRegion.get(code) || []).sort(compareSortOrder),
        };
      })
      .filter((row) => row.code)
      .sort(compareSortOrder),
  };
}

function mapProjectGeography(result = {}) {
  const project = result.project || {};
  const citiesByArea = new Map();
  for (const row of (Array.isArray(result.cities) ? result.cities : []).slice(0, MAX_CITY_ROWS)) {
    const areaId = positiveInteger(row.project_area_id ?? row.projectAreaId);
    if (!areaId) continue;
    const catalog = Array.isArray(row.operational_cities) ? row.operational_cities[0] : row.operational_cities || row.city || {};
    const city = {
      projectAreaCityId: positiveInteger(row.id ?? row.projectAreaCityId),
      cityCode: codeValue(row.city_code ?? row.cityCode ?? catalog.code),
      regionCode: codeValue(catalog.region_code ?? catalog.regionCode),
      nameAr: textValue(catalog.name_ar ?? catalog.nameAr, 160),
      nameEn: textValue(catalog.name_en ?? catalog.nameEn, 160),
      status: textValue(row.status, 20),
      sortOrder: nonnegativeInteger(row.sort_order ?? row.sortOrder),
      version: positiveInteger(row.version) || 1,
      canonicalActive: catalog.is_active !== false && catalog.isActive !== false,
    };
    if (!citiesByArea.has(areaId)) citiesByArea.set(areaId, []);
    citiesByArea.get(areaId).push(city);
  }
  return {
    project: {
      id: positiveInteger(project.id),
      projectCode: textValue(project.project_code ?? project.projectCode, 80),
      name: textValue(project.name, 200),
      scopeType: textValue(project.scope_type ?? project.scopeType, 20),
      countryCode: textValue(project.country_code ?? project.countryCode, 64),
      scopeRegionCode: optionalCode(project.scope_region_code ?? project.scopeRegionCode),
      geographyVersion: positiveInteger(project.geography_version ?? project.geographyVersion) || 1,
    },
    areas: (Array.isArray(result.areas) ? result.areas : []).slice(0, MAX_AREAS).map((row) => {
      const projectAreaId = positiveInteger(row.id ?? row.projectAreaId);
      return {
        projectAreaId,
        code: textValue(row.code, MAX_CODE_LENGTH),
        name: textValue(row.name, 160),
        status: textValue(row.status, 20),
        regionCode: optionalCode(row.region_code ?? row.regionCode),
        sortOrder: nonnegativeInteger(row.sort_order ?? row.sortOrder),
        cities: (citiesByArea.get(projectAreaId) || []).sort(compareSortOrder),
      };
    }).filter((row) => row.projectAreaId).sort(compareSortOrder),
    registrySummary: mapRegistrySummary(result.registrySummary),
    cityBreakdown: (Array.isArray(result.cityBreakdown) ? result.cityBreakdown : [])
      .slice(0, MAX_CITY_ROWS)
      .map(mapCityBreakdown),
    educationOfficeFacets: (Array.isArray(result.educationOfficeFacets) ? result.educationOfficeFacets : [])
      .slice(0, MAX_CITY_ROWS)
      .map((row) => ({
        cityCode: codeValue(row.cityCode ?? row.city_code),
        cityNameAr: textValue(row.cityNameAr ?? row.city_name_ar, 160),
        cityNameEn: textValue(row.cityNameEn ?? row.city_name_en, 160),
        educationOffice: textValue(row.educationOffice ?? row.education_office, 200),
      }))
      .filter((row) => row.cityCode && row.educationOffice),
  };
}

function mapRegistrySummary(summary = {}) {
  return {
    uniqueSchoolCount: nonnegativeInteger(summary.uniqueSchoolCount ?? summary.uniqueSchools),
    windowSchoolCount: nonnegativeInteger(summary.windowSchoolCount ?? summary.windowSchools),
    windowDeviceCount: nonnegativeInteger(summary.windowDeviceCount ?? summary.windowDevices),
    splitSchoolCount: nonnegativeInteger(summary.splitSchoolCount ?? summary.splitSchools),
    splitDeviceCount: nonnegativeInteger(summary.splitDeviceCount ?? summary.splitDevices),
  };
}

function mapCityBreakdown(row = {}) {
  return {
    cityCode: codeValue(row.cityCode ?? row.city_code),
    cityName: textValue(row.cityName ?? row.city_name ?? row.cityNameAr ?? row.city_name_ar, 160),
    ...(textValue(row.cityNameAr ?? row.city_name_ar ?? row.cityName ?? row.city_name, 160) ? { cityNameAr: textValue(row.cityNameAr ?? row.city_name_ar ?? row.cityName ?? row.city_name, 160) } : {}),
    ...(textValue(row.cityNameEn ?? row.city_name_en, 160) ? { cityNameEn: textValue(row.cityNameEn ?? row.city_name_en, 160) } : {}),
    educationOffice: textValue(row.educationOffice ?? row.education_office, 200),
    uniqueSchoolCount: nonnegativeInteger(row.uniqueSchoolCount ?? row.unique_school_count),
    windowSchoolCount: nonnegativeInteger(row.windowSchoolCount ?? row.window_school_count),
    windowDeviceCount: nonnegativeInteger(row.windowDeviceCount ?? row.window_device_count),
    splitSchoolCount: nonnegativeInteger(row.splitSchoolCount ?? row.split_school_count),
    splitDeviceCount: nonnegativeInteger(row.splitDeviceCount ?? row.split_device_count),
  };
}

function mapCanonicalCity(row = {}) {
  return {
    code: codeValue(row.code),
    regionCode: codeValue(row.region_code ?? row.regionCode),
    nameAr: textValue(row.name_ar ?? row.nameAr, 160),
    nameEn: textValue(row.name_en ?? row.nameEn, 160),
    sortOrder: nonnegativeInteger(row.sort_order ?? row.sortOrder),
  };
}

function actorMetadata(actor = {}, request) {
  return {
    name: textValue(actor.name, 200),
    email: textValue(actor.email, 320),
    ipAddress: textValue(request.headers.get("cf-connecting-ip"), 100),
    userAgent: textValue(request.headers.get("user-agent"), 500),
    requestId: textValue(request.headers.get("x-request-id"), 100),
  };
}

async function commandFingerprint(command) {
  const canonical = JSON.stringify({
    projectId: command.projectId,
    expectedVersion: command.expectedVersion,
    scope: command.scope,
    areas: command.areas,
  });
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function requiredCode(value) {
  if (typeof value !== "string") throw invalid();
  const code = codeValue(value);
  if (!code) throw invalid();
  return code;
}

function optionalCode(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  return requiredCode(value);
}

function codeValue(value) {
  const code = String(value || "").trim().toLowerCase();
  return code.length <= MAX_CODE_LENGTH && /^[a-z0-9][a-z0-9_:-]*$/.test(code) ? code : "";
}

function positiveInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function nonnegativeInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function textValue(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function compareText(left, right) {
  const leftValue = String(left);
  const rightValue = String(right);
  return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
}

function compareSortOrder(left, right) {
  return left.sortOrder - right.sortOrder || compareText(left.code ?? left.cityCode ?? left.projectAreaId, right.code ?? right.cityCode ?? right.projectAreaId);
}

function invalid(code = "PROJECT_GEOGRAPHY_PAYLOAD_INVALID") {
  return new ProjectGeographyContractError("Invalid project geography payload", code);
}

function domainCode(error) {
  const direct = String(error?.code || "");
  if (DOMAIN_STATUS[direct]) return direct;
  const found = String(error?.message || "").match(/\bPROJECT_[A-Z0-9_]+\b/)?.[0] || "";
  return DOMAIN_STATUS[found] ? found : "";
}

function domainMessage(code) {
  if (DOMAIN_STATUS[code] === 403) return "Project geography access denied";
  if (DOMAIN_STATUS[code] === 404) return "Project not found";
  if (DOMAIN_STATUS[code] === 409) return "Project geography changed; refresh and retry";
  return "Project geography request is invalid";
}

export const projectGeographyServiceInternals = {
  commandFingerprint,
  mapProjectGeography,
  mapReferenceData,
  normalizeCommand,
};
