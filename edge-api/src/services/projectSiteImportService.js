import { parseProjectSiteWorkbook } from "./projectSiteImportParser.js";

const PREVIEW_ROLES = Object.freeze(["admin", "operations_manager", "excel_uploader"]);
const COMMIT_ROLES = Object.freeze(["admin", "operations_manager"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_REQUEST_BYTES = MAX_FILE_BYTES + 256 * 1024;
const MAX_PAGE = 100000;
const MAX_PAGE_SIZE = 200;
const DEFAULT_PAGE_SIZE = 50;
const IMPORT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_PRESENCE_VALUES = new Set(["present", "missing_from_latest"]);

export function createProjectSiteImportService(deps = {}) {
  const {
    getDatabase,
    json,
    readJson,
    requireRoles,
    parseWorkbook = parseProjectSiteWorkbook,
  } = deps;

  async function previewImport(request, projectId, env) {
    const actor = await requireRoles(request, env, PREVIEW_ROLES);
    if (!actor) return forbidden(request, env);

    const id = normalizeProjectId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    if (!(await canPreviewProject(actor, id, env))) return forbidden(request, env);

    const contentLength = Number(request?.headers?.get?.("content-length") || 0);
    if (contentLength > MAX_MULTIPART_REQUEST_BYTES) return fileTooLarge(request, env);

    let form;
    try {
      form = await request.formData();
    } catch {
      return json({ message: "A multipart project site file is required" }, 400, request, env);
    }
    const file = form?.get?.("file");
    if (!isXlsxFile(file)) {
      return json({ message: "An .xlsx project site file is required" }, 400, request, env);
    }

    let bytes;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      return json({ message: "The project site file could not be read" }, 400, request, env);
    }
    if (Number(bytes?.byteLength || 0) > MAX_FILE_BYTES) return fileTooLarge(request, env);

    const store = getProjectImportStore(env);
    const context = await store.getContext(id);
    if (!context?.project) return json({ message: "Project not found" }, 404, request, env);

    let parsed;
    try {
      parsed = await parseWorkbook({
        arrayBuffer: bytes,
        areas: Array.isArray(context.areas) ? context.areas : [],
        projectCities: Array.isArray(context.projectCities) ? context.projectCities : [],
        existingSites: Array.isArray(context.existingSites) ? context.existingSites : (Array.isArray(context.sites) ? context.sites : []),
      });
    } catch (error) {
      const response = mapParserError(error, request, env);
      if (response) return response;
      throw error;
    }

    const rows = Array.isArray(parsed?.rows) ? parsed.rows : [];
    const issues = (Array.isArray(parsed?.issues) ? parsed.issues : []).map(mapIssueDto);
    const importId = crypto.randomUUID();
    const metadata = {
      importId,
      projectId: id,
      fileName: String(file.name || "").trim(),
      contentSha256: await sha256Hex(bytes),
      rowCount: nonNegativeInteger(parsed?.summary?.rowCount),
      previewedByUserId: actorUserId(actor),
    };

    let persisted;
    try {
      persisted = rpcBody(await store.createPreview({
        p_metadata: metadata,
        p_rows: rows,
        p_issues: issues,
      }));
    } catch (error) {
      const response = mapPersistenceError(error, request, env, json);
      if (response) return response;
      throw error;
    }
    const summary = mapPreviewSummary(parsed?.summary, persisted);

    return json(
      {
        importId: String(persisted?.importId || importId),
        projectId: Number(persisted?.projectId || id),
        status: String(persisted?.status || "preview"),
        sourceRevision: nonNegativeInteger(
          persisted?.sourceRevision ?? context.project.source_revision ?? context.project.sourceRevision,
        ),
        hasBlockingErrors: summary.errorCount > 0,
        requiresVarianceReason: Boolean(persisted?.requiresVarianceReason),
        summary,
        areaReconciliation: (Array.isArray(persisted?.areaReconciliation)
          ? persisted.areaReconciliation
          : []).map(mapAreaReconciliationDto),
        issues,
      },
      200,
      request,
      env,
    );
  }

  async function commitImport(request, projectId, env) {
    const actor = await requireRoles(request, env, COMMIT_ROLES);
    if (!actor) return forbidden(request, env);

    const id = normalizeProjectId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);

    const body = await safeReadJson(request, readJson);
    const importId = String(body?.importId || "").trim();
    const expectedSourceRevision = Number(body?.expectedSourceRevision);
    const varianceReason = String(body?.varianceReason || "").trim();
    if (!IMPORT_ID_PATTERN.test(importId)) {
      return json({ message: "Valid import id is required" }, 400, request, env);
    }
    if (!Number.isInteger(expectedSourceRevision) || expectedSourceRevision < 0) {
      return json({ message: "Valid expected source revision is required" }, 400, request, env);
    }
    if (varianceReason.length > 2000) {
      return json({ message: "Variance reason must not exceed 2000 characters" }, 400, request, env);
    }
    if (varianceReason.length > 0 && varianceReason.length < 10) {
      return json({ message: "Variance reason must contain at least 10 characters" }, 422, request, env);
    }

    let committed;
    try {
      committed = rpcBody(await getProjectImportStore(env).commit({
        p_project_id: id,
        p_import_id: importId,
        p_committed_by_user_id: actorUserId(actor),
        p_variance_reason: varianceReason,
        p_expected_source_revision: expectedSourceRevision,
        p_actor: requestActorContext(actor, request),
      }));
    } catch (error) {
      const response = mapPersistenceError(error, request, env, json);
      if (response) return response;
      throw error;
    }

    return json(mapCommittedImportDto(committed, { importId, projectId: id }), 200, request, env);
  }

  async function listSites(request, projectId, url, env) {
    const actor = await requireRoles(request, env, COMMIT_ROLES);
    if (!actor) return forbidden(request, env);

    const id = normalizeProjectId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    const parsedUrl = normalizeUrl(url, request);
    const pagination = readPagination(parsedUrl);
    const areaIdText = String(parsedUrl.searchParams.get("areaId") || "").trim();
    const areaId = areaIdText ? normalizeProjectId(areaIdText) : null;
    if (areaIdText && !areaId) {
      return json({ message: "Valid project area id is required" }, 400, request, env);
    }
    const presence = String(parsedUrl.searchParams.get("presence") || "").trim();
    if (presence && !SOURCE_PRESENCE_VALUES.has(presence)) {
      return json({ message: "Source presence must be present or missing_from_latest" }, 400, request, env);
    }
    const status = String(parsedUrl.searchParams.get("status") || "").trim();
    if (status && !new Set(["active", "inactive"]).has(status)) {
      return json({ message: "Site status must be active or inactive" }, 400, request, env);
    }
    const cityCode = String(parsedUrl.searchParams.get("cityCode") || "").trim().toLowerCase();
    if (cityCode && !/^[a-z0-9][a-z0-9_:-]{0,63}$/.test(cityCode)) {
      return json({ message: "City code is invalid" }, 400, request, env);
    }
    const educationOffice = String(parsedUrl.searchParams.get("educationOffice") || "").trim();
    if (educationOffice.length > 200) {
      return json({ message: "Education office filter is too long" }, 400, request, env);
    }
    const query = String(parsedUrl.searchParams.get("q") || "").trim().slice(0, 200);
    const result = normalizeListResult(await getProjectImportStore(env).listSites({
      projectId: id,
      limit: pagination.pageSize,
      offset: pagination.offset,
      areaId,
      presence,
      status,
      query,
      cityCode,
      educationOffice,
    }));
    const sites = result.results.map(mapSiteDto);
    return json(pageDto("sites", sites, pagination, result.total), 200, request, env);
  }

  async function listImports(request, projectId, url, env) {
    const actor = await requireRoles(request, env, COMMIT_ROLES);
    if (!actor) return forbidden(request, env);

    const id = normalizeProjectId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    const pagination = readPagination(normalizeUrl(url, request));
    const result = normalizeListResult(await getProjectImportStore(env).listImports({
      projectId: id,
      limit: pagination.pageSize,
      offset: pagination.offset,
    }));
    const imports = result.results.map(mapImportHistoryDto);
    return json(pageDto("imports", imports, pagination, result.total), 200, request, env);
  }

  async function listImportIssues(request, projectId, url, env) {
    const actor = await requireRoles(request, env, PREVIEW_ROLES);
    if (!actor) return forbidden(request, env);

    const id = normalizeProjectId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    if (!(await canPreviewProject(actor, id, env))) return forbidden(request, env);
    const parsedUrl = normalizeUrl(url, request);
    const importId = String(parsedUrl.searchParams.get("importId") || "").trim();
    if (!IMPORT_ID_PATTERN.test(importId)) {
      return json({ message: "Valid import id is required" }, 400, request, env);
    }
    const pagination = readPagination(parsedUrl);
    const result = normalizeListResult(await getProjectImportStore(env).listImportIssues({
      projectId: id,
      importId,
      limit: pagination.pageSize,
      offset: pagination.offset,
    }));
    const issues = result.results.map(mapIssueDto);
    return json(pageDto("issues", issues, pagination, result.total), 200, request, env);
  }

  function forbidden(request, env) {
    return json({ message: "Project workspace access required" }, 403, request, env);
  }

  function fileTooLarge(request, env) {
    return json({ message: "Project site file is too large" }, 413, request, env);
  }

  function getProjectImportStore(env) {
    const store = getDatabase(env)?.projectImports;
    if (!store) {
      throw new Error("Project site import storage is unavailable for the selected database provider");
    }
    return store;
  }

  async function canPreviewProject(actor, projectId, env) {
    if (String(actor?.role || "").trim() !== "excel_uploader") return true;
    return Boolean(await getProjectImportStore(env).hasUploaderAccess({
      projectId,
      userId: actorUserId(actor),
    }));
  }

  function mapParserError(error, request, env) {
    const code = String(error?.code || error?.message || "");
    if (code.includes("file_size_exceeded")) return fileTooLarge(request, env);
    if (code.includes("row_limit_exceeded")) {
      return json({ message: "Project site workbook exceeds the 5,000-row limit" }, 413, request, env);
    }
    if (code.includes("single_sheet_required")) {
      return json({ message: "Project site workbook must contain exactly one sheet" }, 400, request, env);
    }
    if (Number(error?.status) === 400 || Number(error?.status) === 413) {
      return json({ message: "Project site workbook is invalid" }, Number(error.status), request, env);
    }
    return null;
  }

  return { previewImport, commitImport, listSites, listImports, listImportIssues };
}

async function safeReadJson(request, readJson) {
  try {
    const body = typeof readJson === "function" ? await readJson(request) : await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? body : {};
  } catch {
    return {};
  }
}

function normalizeProjectId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function normalizeUrl(url, request) {
  if (url instanceof URL) return url;
  return new URL(String(url || request?.url || "https://invalid.local/"));
}

function readPagination(url) {
  const requestedPage = Number.parseInt(url.searchParams.get("page") || "1", 10);
  const requestedPageSize = Number.parseInt(
    url.searchParams.get("pageSize") || url.searchParams.get("limit") || String(DEFAULT_PAGE_SIZE),
    10,
  );
  const page = Math.max(1, Math.min(MAX_PAGE, Number.isFinite(requestedPage) ? requestedPage : 1));
  const pageSize = Math.max(
    1,
    Math.min(MAX_PAGE_SIZE, Number.isFinite(requestedPageSize) ? requestedPageSize : DEFAULT_PAGE_SIZE),
  );
  return { page, pageSize, offset: (page - 1) * pageSize };
}

function pageDto(key, values, pagination, total) {
  const normalizedTotal = nonNegativeInteger(total);
  return {
    [key]: values,
    page: pagination.page,
    pageSize: pagination.pageSize,
    total: normalizedTotal,
    totalPages: Math.ceil(normalizedTotal / pagination.pageSize),
  };
}

function isXlsxFile(file) {
  return Boolean(
    file
      && typeof file.name === "string"
      && file.name.trim().toLowerCase().endsWith(".xlsx")
      && typeof file.arrayBuffer === "function",
  );
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function actorUserId(actor) {
  const id = Number(actor?.sub || actor?.id || 0);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function requestActorContext(actor, request) {
  const forwardedFor = String(request?.headers?.get?.("x-forwarded-for") || "").split(",")[0].trim();
  return {
    name: boundedText(actor?.name, 200),
    email: boundedText(actor?.email, 320),
    role: boundedText(actor?.role, 80),
    ipAddress: boundedText(request?.headers?.get?.("cf-connecting-ip") || forwardedFor, 120),
    userAgent: boundedText(request?.headers?.get?.("user-agent"), 500),
    requestId: boundedText(
      request?.headers?.get?.("x-request-id") || request?.headers?.get?.("cf-ray"),
      100,
    ),
  };
}

function boundedText(value, maximum) {
  return String(value || "").trim().slice(0, maximum);
}

function mapPreviewSummary(parsed = {}, persisted = {}) {
  return {
    rowCount: nonNegativeInteger(persisted.rowCount ?? parsed.rowCount),
    validRowCount: nonNegativeInteger(persisted.validRowCount),
    errorCount: nonNegativeInteger(persisted.errorCount),
    warningCount: nonNegativeInteger(persisted.warningCount),
    addedCount: nonNegativeInteger(persisted.addedCount),
    updatedCount: nonNegativeInteger(persisted.updatedCount),
    unchangedCount: nonNegativeInteger(persisted.unchangedCount),
    missingCount: nonNegativeInteger(persisted.missingCount),
    uniqueSchoolCount: nonNegativeInteger(persisted.uniqueSchoolCount),
    windowUnitCount: nonNegativeInteger(persisted.windowUnitCount),
    splitUnitCount: nonNegativeInteger(persisted.splitUnitCount),
  };
}

function mapAreaReconciliationDto(area = {}) {
  return {
    projectAreaId: Number(area.projectAreaId || 0) || null,
    areaCode: String(area.areaCode || ""),
    areaName: String(area.areaName || ""),
    importedWindowUnitCount: nonNegativeInteger(area.importedWindowUnitCount),
    importedSplitUnitCount: nonNegativeInteger(area.importedSplitUnitCount),
    plannedWindowUnitCount: nonNegativeInteger(area.plannedWindowUnitCount),
    plannedSplitUnitCount: nonNegativeInteger(area.plannedSplitUnitCount),
    windowUnitDelta: integer(area.windowUnitDelta),
    splitUnitDelta: integer(area.splitUnitDelta),
    status: String(area.status || "match"),
  };
}

function mapCommittedImportDto(row = {}, fallback = {}) {
  return {
    importId: String(row.importId || fallback.importId || ""),
    projectId: Number(row.projectId || fallback.projectId || 0),
    status: String(row.status || "committed"),
    sourceRevision: nonNegativeInteger(row.sourceRevision),
    addedCount: nonNegativeInteger(row.addedCount),
    updatedCount: nonNegativeInteger(row.updatedCount),
    unchangedCount: nonNegativeInteger(row.unchangedCount),
    missingCount: nonNegativeInteger(row.missingCount),
    uniqueSchoolCount: nonNegativeInteger(row.uniqueSchoolCount),
    windowUnitCount: nonNegativeInteger(row.windowUnitCount),
    splitUnitCount: nonNegativeInteger(row.splitUnitCount),
  };
}

function mapSiteDto(row = {}) {
  const cityRelation = Array.isArray(row.project_area_cities)
    ? row.project_area_cities[0]
    : row.project_area_cities || {};
  const canonicalCity = Array.isArray(cityRelation.operational_cities)
    ? cityRelation.operational_cities[0]
    : cityRelation.operational_cities || {};
  const targets = (Array.isArray(row.project_site_equipment_targets)
    ? row.project_site_equipment_targets
    : []).map((target) => ({
    equipmentTypeId: Number(target?.equipment_type_id || 0),
    equipmentTypeCode: String(target?.equipment_type_code || ""),
    plannedUnitCount: nonNegativeInteger(target?.planned_unit_count),
    baselineUnitCount: nonNegativeInteger(target?.baseline_unit_count),
    sourceImportId: target?.source_import_id || null,
    sourcePresenceStatus: String(target?.source_presence_status || ""),
  }));
  const targetCount = (code) => targets.find((target) => target.equipmentTypeCode === code)?.plannedUnitCount || 0;
  return {
    id: Number(row.id || 0),
    projectId: Number(row.project_id || 0),
    projectAreaId: Number(row.project_area_id || 0),
    projectAreaCityId: Number(row.project_area_city_id || 0) || null,
    cityCode: String(row.city_code || cityRelation.city_code || canonicalCity.code || ""),
    cityName: String(row.city_name || canonicalCity.name_ar || ""),
    ...(String(row.city_name_ar || canonicalCity.name_ar || row.city_name || "") ? { cityNameAr: String(row.city_name_ar || canonicalCity.name_ar || row.city_name || "") } : {}),
    ...(String(row.city_name_en || canonicalCity.name_en || "") ? { cityNameEn: String(row.city_name_en || canonicalCity.name_en || "") } : {}),
    educationOffice: String(row.education_office || ""),
    siteCode: String(row.site_code || ""),
    siteCodeProvisional: row.site_code_provisional === true,
    version: Number(row.version || 1),
    name: String(row.name || ""),
    status: String(row.status || ""),
    sourcePresenceStatus: String(row.source_presence_status || ""),
    sourceRevision: nonNegativeInteger(row.source_revision),
    lastSeenImportId: row.last_seen_import_id || null,
    equipmentTargets: targets,
    windowUnitCount: targetCount("window"),
    splitUnitCount: targetCount("split"),
  };
}

function mapImportHistoryDto(row = {}) {
  return {
    id: String(row.id || ""),
    projectId: Number(row.project_id || 0),
    fileName: String(row.file_name || ""),
    status: String(row.status || ""),
    sourceRevision: row.source_revision === null ? null : nonNegativeInteger(row.source_revision),
    rowCount: nonNegativeInteger(row.row_count),
    validRowCount: nonNegativeInteger(row.valid_row_count),
    errorCount: nonNegativeInteger(row.error_count),
    warningCount: nonNegativeInteger(row.warning_count),
    addedCount: nonNegativeInteger(row.added_count),
    updatedCount: nonNegativeInteger(row.updated_count),
    unchangedCount: nonNegativeInteger(row.unchanged_count),
    missingCount: nonNegativeInteger(row.missing_count),
    uniqueSchoolCount: nonNegativeInteger(row.unique_school_count),
    windowUnitCount: nonNegativeInteger(row.window_unit_count),
    splitUnitCount: nonNegativeInteger(row.split_unit_count),
    previewedAt: row.previewed_at || null,
    expiresAt: row.expires_at || null,
    committedAt: row.committed_at || null,
  };
}

function mapIssueDto(row = {}) {
  return {
    ...(row.id === undefined ? {} : { id: Number(row.id) }),
    ...(row.import_id === undefined ? {} : { importId: String(row.import_id || "") }),
    rowNumber: row.rowNumber ?? row.row_number ?? null,
    severity: String(row.severity || "error"),
    code: String(row.code || ""),
    fieldName: String(row.fieldName ?? row.field_name ?? ""),
    message: String(row.message || ""),
    safeValue: String(row.safeValue ?? row.safe_value ?? ""),
  };
}

function normalizeListResult(result = {}) {
  const results = Array.isArray(result.results)
    ? result.results
    : Array.isArray(result.body)
      ? result.body
      : [];
  return {
    results,
    total: result.total === undefined ? results.length : nonNegativeInteger(result.total),
  };
}

function rpcBody(result) {
  const body = result?.body === undefined ? result : result.body;
  return Array.isArray(body) ? body[0] || {} : body || {};
}

function nonNegativeInteger(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) && number >= 0 ? number : 0;
}

function integer(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? number : 0;
}

function mapPersistenceError(error, request, env, json) {
  const code = String(error?.code || "");
  const message = String(error?.message || "");
  if (code === "40001" || code === "PT409" || message.includes("PROJECT_SOURCE_REVISION_CONFLICT")) {
    return json(
      { message: "Project source revision changed; refresh and preview again" },
      409,
      request,
      env,
    );
  }
  if (message.includes("PROJECT_SITE_IMPORT_VARIANCE_REASON_REQUIRED")) {
    return json(
      { message: "A variance reason is required before committing this import" },
      422,
      request,
      env,
    );
  }
  if (message.includes("PROJECT_SITE_IMPORT_HASH_ALREADY_COMMITTED")) {
    return json({ message: "This project site file has already been committed" }, 409, request, env);
  }
  if (code === "23505") {
    return json({ message: "This project site file already has an active preview" }, 409, request, env);
  }
  if (message.includes("PROJECT_SITE_IMPORT_HAS_ERRORS")) {
    return json({ message: "Project site import has blocking errors" }, 422, request, env);
  }
  if (message.includes("PROJECT_SITE_IMPORT_EXPIRED")) {
    return json({ message: "Project site import preview has expired" }, 409, request, env);
  }
  if (message.includes("PROJECT_SITE_IMPORT_NOT_PREVIEW")) {
    return json({ message: "Project site import is no longer awaiting commit" }, 409, request, env);
  }
  if (code === "P0002" || message.includes("PROJECT_NOT_FOUND") || message.includes("PROJECT_SITE_IMPORT_NOT_FOUND")) {
    return json({ message: "Project or import preview not found" }, 404, request, env);
  }
  if (code === "23503" || code === "22023" || code === "22000") {
    return json({ message: "Project site import validation failed" }, 400, request, env);
  }
  return null;
}

export const projectSiteImportServiceInternals = {
  MAX_FILE_BYTES,
  mapImportHistoryDto,
  mapIssueDto,
  mapSiteDto,
  readPagination,
};
