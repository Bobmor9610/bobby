import {
  ProjectConfigurationContractError,
  deriveConfigurationFromRegistry,
  parseConfigurationCatalog,
  parseConfigurationCommand,
  parseConfigurationDraft,
  validateConfigurationDraftReadiness,
} from "./projectConfigurationContract.js";

const CONFIGURATION_ROLES = Object.freeze(["admin", "operations_manager"]);
const ADMIN_ROLES = Object.freeze(["admin"]);
const MAX_DRAFT_BYTES = 5 * 1024 * 1024;

class ProjectConfigurationPayloadTooLargeError extends Error {
  constructor(resource) {
    super(`Project configuration ${resource} exceeds the 5 MiB limit`);
    this.resource = resource;
  }
}

const DOMAIN_STATUS = Object.freeze({
  PROJECT_CONFIGURATION_ACCESS_DENIED: 403,
  PROJECT_NOT_FOUND: 404,
  PROJECT_CONFIGURATION_NOT_FOUND: 404,
  PROJECT_CONFIGURATION_CATALOG_ITEM_NOT_FOUND: 404,
  PROJECT_CHANGE_REQUEST_NOT_FOUND: 404,
  PROJECT_BASELINE_SITE_NOT_FOUND: 404,
  PROJECT_BASELINE_EQUIPMENT_NOT_FOUND: 404,
  PROJECT_BASELINE_TARGET_NOT_FOUND: 404,
  PROJECT_CONFIGURATION_VERSION_CONFLICT: 409,
  PROJECT_BASELINE_VERSION_CONFLICT: 409,
  PROJECT_CONFIGURATION_CATALOG_VERSION_CONFLICT: 409,
  PROJECT_CONFIGURATION_CATALOG_INCOMPLETE: 409,
  PROJECT_CONFIGURATION_CATALOG_ITEM_REFERENCED: 409,
  PROJECT_IDEMPOTENCY_KEY_REUSED: 409,
  PROJECT_SOURCE_REVISION_CONFLICT: 409,
  PROJECT_CHANGE_REQUEST_VERSION_CONFLICT: 409,
  PROJECT_CONFIGURATION_NOT_DRAFT: 409,
  PROJECT_CONFIGURATION_NOT_PROPOSED: 409,
  PROJECT_CHANGE_REQUEST_NOT_DRAFT: 409,
  PROJECT_CHANGE_REQUEST_NOT_PROPOSED: 409,
  PROJECT_CHANGE_REQUEST_NOT_APPROVED: 409,
  PROJECT_CHANGE_REQUEST_APPLY_REQUIRED: 409,
  PROJECT_CONFIGURATION_NOT_READY: 422,
  PROJECT_CHANGE_REQUEST_REQUIRED: 422,
  PROJECT_CHANGE_REQUEST_DRAFT_REQUIRED: 422,
  PROJECT_CHANGE_REQUEST_CONFIGURATION_INVALID: 422,
  PROJECT_CHANGE_REQUEST_NOT_READY: 422,
  PROJECT_BASELINE_BELOW_EXECUTED_QUANTITY: 422,
  PROJECT_BASELINE_MANAGED_BY_SCHOOL_OPERATIONS: 422,
  PROJECT_CONFIGURATION_PAYLOAD_INVALID: 400,
  PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID: 400,
  PROJECT_CHANGE_REQUEST_INVALID: 400,
  PROJECT_CHANGE_REQUEST_DECISION_INVALID: 400,
  PROJECT_BASELINE_ADJUSTMENT_INVALID: 400,
  PROJECT_BASELINE_ADJUSTMENT_NO_CHANGE: 400,
  PROJECT_BASELINE_SYSTEM_OWNER_REQUIRED: 403,
  PROJECT_IDEMPOTENCY_KEY_REQUIRED: 400,
});

export function createProjectConfigurationService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function getConfiguration(request, projectId, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const url = new URL(request.url);
      const hasExplicitVersion = url.searchParams.has("configurationVersionId");
      const versionId = hasExplicitVersion
        ? requirePositiveIntegerQuery(url.searchParams.get("configurationVersionId"), "configurationVersionId")
        : null;
      const result = await store(env).getConfiguration({ projectId: access.projectId, configurationVersionId: versionId });
      if (!result?.project) return json({ message: "Project not found", code: "PROJECT_NOT_FOUND" }, 404, request, env);
      if (hasExplicitVersion && !result.configuration) {
        return json({ message: "Configuration version not found", code: "PROJECT_CONFIGURATION_NOT_FOUND" }, 404, request, env);
      }
      return json(mapConfiguration(result), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function saveDraft(request, projectId, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const body = await readBoundedJson(request, "draft");
      const draft = parseConfigurationDraft(body);
      const context = await store(env).getValidationContext({ projectId: access.projectId });
      if (!context?.project) return json({ message: "Project not found", code: "PROJECT_NOT_FOUND" }, 404, request, env);
      rejectContextOverflow(context);
      const derived = deriveConfigurationFromRegistry(draft, context);
      const configurationVersionId = body.configurationVersionId == null
        ? null
        : requirePositiveInteger(body.configurationVersionId, "configurationVersionId");
      const result = await store(env).saveDraft({
        p_project_id: access.projectId,
        p_configuration_version_id: configurationVersionId,
        p_expected_version: draft.expectedVersion,
        p_expected_source_revision: draft.sourceRevision,
        p_reason: draft.reason,
        p_impact_summary: boundedText(body.impactSummary, 2000),
        p_areas: derived.areas.map(toAreaSnapshot),
        p_targets: derived.targets.map(toTargetSnapshot),
        p_site_targets: derived.siteTargets.map(toSiteTargetSnapshot),
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function saveCatalog(request, projectId, env) {
    const access = await authorize(request, projectId, env, ADMIN_ROLES);
    if (access.response) return access.response;
    try {
      const catalog = parseConfigurationCatalog(await readBoundedJson(request, "catalog"));
      const areas = catalog.areas.map(toCatalogArea);
      const equipmentTypes = catalog.equipmentTypes.map(toCatalogEquipmentType);
      const result = await store(env).saveCatalog({
        p_project_id: access.projectId,
        p_expected_catalog_version: catalog.expectedCatalogVersion,
        p_areas: areas,
        p_equipment_types: equipmentTypes,
        p_command_fingerprint: await catalogCommandFingerprint({
          projectId: access.projectId,
          expectedCatalogVersion: catalog.expectedCatalogVersion,
          areas,
          equipmentTypes,
        }),
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function adjustBaseline(request, projectId, env) {
    const access = await authorize(request, projectId, env, ADMIN_ROLES);
    if (access.response) return access.response;
    const actorId = access.actor?.sub ?? access.actor?.id;
    const ownerGrant = await getDatabase(env)?.systemAuthority?.getActiveGrantForUser?.(actorId, "system_owner");
    if (!ownerGrant) {
      return json({ message: "System owner access required", code: "PROJECT_BASELINE_SYSTEM_OWNER_REQUIRED" }, 403, request, env);
    }
    try {
      requireIdempotencyKey(request);
      const body = await readBoundedJson(request, "baseline adjustment");
      const command = {
        projectId: access.projectId,
        siteId: requirePositiveInteger(body?.siteId, "siteId"),
        equipmentTypeId: requirePositiveInteger(body?.equipmentTypeId, "equipmentTypeId"),
        expectedSourceRevision: requireNonnegativeInteger(body?.expectedSourceRevision, "expectedSourceRevision"),
        expectedBaselineUnits: requireNonnegativeInteger(body?.expectedBaselineUnits, "expectedBaselineUnits"),
        newBaselineUnits: requireNonnegativeInteger(body?.newBaselineUnits, "newBaselineUnits"),
        reason: boundedText(body?.reason, 1000),
      };
      if (command.reason.length < 10) throw contractError("reason must contain at least 10 characters", "PROJECT_BASELINE_ADJUSTMENT_INVALID");
      const result = await store(env).adjustBaseline({
        p_project_id: access.projectId,
        p_project_site_id: command.siteId,
        p_equipment_type_id: command.equipmentTypeId,
        p_expected_source_revision: command.expectedSourceRevision,
        p_expected_baseline_unit_count: command.expectedBaselineUnits,
        p_new_baseline_unit_count: command.newBaselineUnits,
        p_reason: command.reason,
        ...commandContext(access.actor, request),
        p_command_fingerprint: await baselineCommandFingerprint(command),
      });
      return json(result, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function validateDraft(request, projectId, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const draft = parseConfigurationDraft(await readBoundedJson(request, "draft"));
      const context = await store(env).getValidationContext({ projectId: access.projectId });
      if (!context?.project) return json({ message: "Project not found", code: "PROJECT_NOT_FOUND" }, 404, request, env);
      const derived = deriveConfigurationFromRegistry(draft, context);
      const issues = validateConfigurationDraftReadiness(derived, context);
      return json({ valid: issues.length === 0, issues, draft: derived }, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function proposeDraft(request, projectId, env) {
    return command(request, projectId, env, CONFIGURATION_ROLES, async (access, body) => {
      const parsed = parseConfigurationCommand(body);
      const result = await store(env).proposeDraft({
        p_project_id: access.projectId,
        p_configuration_version_id: required(parsed.configurationVersionId, "configurationVersionId"),
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        p_change_request_type: null,
        p_change_reason: "",
        p_expected_impact: "",
        p_before: {},
        p_after: {},
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    });
  }

  async function publishVersion(request, projectId, env) {
    return command(request, projectId, env, ADMIN_ROLES, async (access, body) => {
      requireIdempotencyKey(request);
      const parsed = parseConfigurationCommand(body);
      const result = await store(env).publishVersion({
        p_project_id: access.projectId,
        p_configuration_version_id: required(parsed.configurationVersionId, "configurationVersionId"),
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        p_approved_change_request_id: null,
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    });
  }

  async function listVersions(request, projectId, url, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const pagination = readPagination(url, 50, 100);
      const result = await store(env).listVersions({ projectId: access.projectId, ...pagination });
      return json({ versions: result?.results || [], pagination: responsePagination(result, pagination) }, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function compareVersions(request, projectId, url, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const baseVersionId = requirePositiveInteger(url.searchParams.get("baseVersionId"), "baseVersionId");
      const targetVersionId = requirePositiveInteger(url.searchParams.get("targetVersionId"), "targetVersionId");
      const [before, after] = await Promise.all([
        store(env).getVersionSnapshot({ projectId: access.projectId, configurationVersionId: baseVersionId }),
        store(env).getVersionSnapshot({ projectId: access.projectId, configurationVersionId: targetVersionId }),
      ]);
      if (!before?.version || !after?.version) return json({ message: "Configuration version not found", code: "PROJECT_CONFIGURATION_NOT_FOUND" }, 404, request, env);
      return json({ before: mapSnapshot(before), after: mapSnapshot(after) }, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function listChangeRequests(request, projectId, url, env) {
    const access = await authorize(request, projectId, env, CONFIGURATION_ROLES);
    if (access.response) return access.response;
    try {
      const pagination = readPagination(url, 50, 100);
      const status = boundedText(url.searchParams.get("status"), 40).toLowerCase();
      const result = await store(env).listChangeRequests({ projectId: access.projectId, status, ...pagination });
      return json({ changeRequests: result?.results || [], pagination: responsePagination(result, pagination) }, 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function saveChangeRequest(request, projectId, env) {
    return command(request, projectId, env, CONFIGURATION_ROLES, async (access, body) => {
      const parsed = parseConfigurationCommand(body);
      const result = await store(env).saveChangeRequest({
        p_project_id: access.projectId,
        p_change_request_id: parsed.changeRequestId ?? null,
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        p_request_type: requiredText(parsed.requestType, "requestType"),
        p_base_configuration_version_id: required(parsed.baseConfigurationVersionId, "baseConfigurationVersionId"),
        p_proposed_configuration_version_id: required(parsed.proposedConfigurationVersionId, "proposedConfigurationVersionId"),
        p_reason: requiredText(parsed.reason, "reason"),
        p_expected_impact: parsed.expectedImpact || "",
        p_before: parsed.before || {},
        p_after: parsed.after || {},
        ...commandContext(access.actor, request),
      });
      return json(result, parsed.changeRequestId ? 200 : 201, request, env);
    });
  }

  async function proposeChangeRequest(request, projectId, changeRequestId, env) {
    return command(request, projectId, env, CONFIGURATION_ROLES, async (access, body) => {
      requireIdempotencyKey(request);
      const parsed = parseConfigurationCommand(body);
      const result = await store(env).proposeChangeRequest({
        p_project_id: access.projectId,
        p_change_request_id: requirePositiveInteger(changeRequestId, "changeRequestId"),
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    });
  }

  async function decideChangeRequest(request, projectId, changeRequestId, env) {
    return command(request, projectId, env, ADMIN_ROLES, async (access, body) => {
      requireIdempotencyKey(request);
      const parsed = parseConfigurationCommand(body);
      if (!["approved", "rejected"].includes(parsed.decision) || (parsed.decision === "rejected" && !parsed.decisionReason)) {
        throw contractError("A valid decision and rejection reason are required");
      }
      const result = await store(env).decideChangeRequest({
        p_project_id: access.projectId,
        p_change_request_id: requirePositiveInteger(changeRequestId, "changeRequestId"),
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        p_decision: parsed.decision,
        p_decision_reason: parsed.decisionReason || "",
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    });
  }

  async function applyChangeRequest(request, projectId, changeRequestId, env) {
    return command(request, projectId, env, ADMIN_ROLES, async (access, body) => {
      requireIdempotencyKey(request);
      const parsed = parseConfigurationCommand(body);
      const result = await store(env).applyChangeRequest({
        p_project_id: access.projectId,
        p_change_request_id: requirePositiveInteger(changeRequestId, "changeRequestId"),
        p_expected_version: required(parsed.expectedVersion, "expectedVersion"),
        p_expected_configuration_version: required(parsed.expectedConfigurationVersion, "expectedConfigurationVersion"),
        ...commandContext(access.actor, request),
      });
      return json(result, 200, request, env);
    });
  }

  async function command(request, projectId, env, roles, operation) {
    const access = await authorize(request, projectId, env, roles);
    if (access.response) return access.response;
    try {
      return await operation(access, await readJson(request));
    } catch (error) {
      return errorResponse(error, request, env);
    }
  }

  async function authorize(request, projectId, env, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor) return { response: json({ message: "Project configuration access required" }, 403, request, env) };
    try {
      return { actor, projectId: requirePositiveInteger(projectId, "projectId") };
    } catch (error) {
      return { response: errorResponse(error, request, env) };
    }
  }

  async function readBoundedJson(request, resource) {
    const declaredHeader = request.headers.get("content-length");
    const declared = declaredHeader === null ? null : Number(declaredHeader);
    if (Number.isFinite(declared) && declared > MAX_DRAFT_BYTES) {
      throw new ProjectConfigurationPayloadTooLargeError(resource);
    }

    const reader = request.body?.getReader?.();
    if (!reader) throw contractError(`Project configuration ${resource} body must be valid JSON`, payloadCode(resource));
    const chunks = [];
    let byteLength = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        byteLength += chunk.byteLength;
        if (byteLength > MAX_DRAFT_BYTES) {
          try { await reader.cancel(); } catch {}
          throw new ProjectConfigurationPayloadTooLargeError(resource);
        }
        chunks.push(chunk);
      }
    } finally {
      try { reader.releaseLock(); } catch {}
    }

    const bytes = new Uint8Array(byteLength);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw contractError(`Project configuration ${resource} body must be valid JSON`, payloadCode(resource));
    }
  }

  function store(env) {
    const value = getDatabase(env)?.projectConfiguration;
    if (!value) throw new Error("Project configuration storage is unavailable");
    return value;
  }

  function rejectContextOverflow(context) {
    if (context.areasOverflow || context.equipmentTypesOverflow || context.sitesOverflow) {
      throw contractError("Authoritative project configuration context exceeds its safety bounds");
    }
  }

  function errorResponse(error, request, env) {
    if (error instanceof ProjectConfigurationPayloadTooLargeError) {
      return json({ message: error.message }, 413, request, env);
    }
    if (error instanceof ProjectConfigurationContractError) {
      return json({ message: "Project configuration request is invalid", code: error.code }, 400, request, env);
    }
    const code = domainCode(error);
    if (code) return json({ message: publicMessage(code), code }, DOMAIN_STATUS[code], request, env);
    if (["40001", "PT409"].includes(String(error?.code || ""))) {
      return json({ message: "Project configuration changed concurrently", code: "PROJECT_CONFIGURATION_VERSION_CONFLICT" }, 409, request, env);
    }
    return json({ message: "Unable to process project configuration", code: "PROJECT_CONFIGURATION_ERROR" }, 500, request, env);
  }

  return { adjustBaseline, applyChangeRequest, compareVersions, decideChangeRequest, getConfiguration, listChangeRequests, listVersions, proposeChangeRequest, proposeDraft, publishVersion, saveCatalog, saveChangeRequest, saveDraft, validateDraft };
}

function commandContext(actor, request) {
  return {
    p_actor_user_id: actor?.sub ?? actor?.id ?? null,
    p_actor_role: String(actor?.role || ""),
    p_actor: {
      name: String(actor?.name || ""),
      email: String(actor?.email || ""),
      ipAddress: String(request.headers.get("cf-connecting-ip") || ""),
      userAgent: boundedText(request.headers.get("user-agent"), 500),
      requestId: boundedText(request.headers.get("x-request-id"), 100),
    },
    p_idempotency_key: request.headers.get("idempotency-key") || "",
  };
}

async function catalogCommandFingerprint(command) {
  const canonical = {
    projectId: command.projectId,
    expectedCatalogVersion: command.expectedCatalogVersion,
    areas: canonicalRows(command.areas),
    equipmentTypes: canonicalRows(command.equipmentTypes),
  };
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function baselineCommandFingerprint(command) {
  const canonical = {
    projectId: command.projectId,
    siteId: command.siteId,
    equipmentTypeId: command.equipmentTypeId,
    expectedSourceRevision: command.expectedSourceRevision,
    expectedBaselineUnits: command.expectedBaselineUnits,
    newBaselineUnits: command.newBaselineUnits,
    reason: command.reason,
  };
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(canonical)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function canonicalRows(rows) {
  return [...rows].sort((left, right) => {
    const leftValue = JSON.stringify(left);
    const rightValue = JSON.stringify(right);
    return leftValue < rightValue ? -1 : leftValue > rightValue ? 1 : 0;
  });
}

function payloadCode(resource) {
  return resource === "catalog" ? "PROJECT_CONFIGURATION_CATALOG_PAYLOAD_INVALID" : "PROJECT_CONFIGURATION_PAYLOAD_INVALID";
}

function toAreaSnapshot(item) {
  return { projectAreaId: item.projectAreaId, code: item.code, name: item.name, status: item.status, startDate: item.startDate || null, targetCompletionDate: item.targetDate || null, teamCount: item.teamCount, dailyCapacity: item.dailyCapacity, parallelGroupCode: item.parallelGroupCode, sortOrder: item.sortOrder, changeStatus: item.changeStatus || "unchanged" };
}

function toCatalogArea(item) {
  return { projectAreaId: item.projectAreaId, code: item.code, name: item.name, status: item.status, startDate: item.startDate || null, targetCompletionDate: item.targetDate || null, teamCount: item.teamCount, parallelGroupCode: item.parallelGroupCode, sortOrder: item.sortOrder };
}

function toCatalogEquipmentType(item) {
  return { equipmentTypeId: item.equipmentTypeId, code: item.code, nameAr: item.nameAr, nameEn: item.nameEn, unitName: item.unitName, status: item.status, sortOrder: item.sortOrder };
}

function toTargetSnapshot(item) {
  return { projectAreaId: item.projectAreaId, equipmentTypeId: item.equipmentTypeId, targetUnitCount: item.targetUnits, targetSchoolCount: item.targetSchools, unitsPerTeamDay: item.unitsPerTeamDay, riskBufferPercent: item.riskBufferPercent, scheduleConstraints: item.scheduleConstraints || {} };
}

function toSiteTargetSnapshot(item) {
  return { projectAreaId: item.projectAreaId, projectSiteId: item.siteId, equipmentTypeId: item.equipmentTypeId, baselineUnitCount: item.baselineUnits, sourceRevision: item.sourceRevision, sourceImportId: item.sourceImportId || null, sourcePresenceStatus: item.sourcePresenceStatus };
}

function mapConfiguration(result) {
  const { configuration_catalog_version: catalogVersion = 1, ...project } = result.project || {};
  return { project: { ...project, catalogVersion: Number(catalogVersion) }, equipmentTypes: (result.equipmentTypes || []).map(mapEquipment), configuration: result.configuration ? mapVersion(result.configuration) : null, areas: (result.areas || []).map(mapArea), targets: (result.targets || []).map(mapTarget), siteTargets: (result.siteTargets || []).map(mapSiteTarget) };
}

function mapSnapshot(snapshot) {
  return { version: mapVersion(snapshot.version), areas: (snapshot.areas || []).map(mapArea), targets: (snapshot.targets || []).map(mapTarget), siteTargets: (snapshot.siteTargets || []).map(mapSiteTarget) };
}

function mapVersion(row) { return { id: Number(row.id), projectId: Number(row.project_id), versionNumber: Number(row.version_number), sourceRevision: Number(row.source_revision), status: String(row.status || ""), reason: String(row.reason || ""), impactSummary: String(row.impact_summary || ""), version: Number(row.version), createdAt: row.created_at || null, proposedAt: row.proposed_at || null, publishedAt: row.published_at || null, rejectedAt: row.rejected_at || null }; }
function mapEquipment(row) { return { equipmentTypeId: Number(row.id), code: String(row.code || ""), nameAr: String(row.name_ar || ""), nameEn: String(row.name_en || ""), unitName: String(row.unit_name || ""), status: String(row.status || ""), sortOrder: Number(row.sort_order || 0) }; }
function mapArea(row) { return { projectAreaId: Number(row.project_area_id), code: String(row.code || ""), name: String(row.name || ""), status: String(row.status || ""), startDate: row.start_date || null, targetDate: row.target_completion_date || null, teamCount: Number(row.team_count || 0), dailyCapacity: Number(row.daily_capacity || 0), parallelGroupCode: String(row.parallel_group_code || ""), sortOrder: Number(row.sort_order || 0), changeStatus: String(row.change_status || "") }; }
function mapTarget(row) { return { projectAreaId: Number(row.project_area_id), equipmentTypeId: Number(row.equipment_type_id), targetUnits: Number(row.target_unit_count || 0), targetSchools: Number(row.target_school_count || 0), unitsPerTeamDay: Number(row.units_per_team_day || 0), riskBufferPercent: Number(row.risk_buffer_percent || 0), scheduleConstraints: row.schedule_constraints_json || {} }; }
function mapSiteTarget(row) {
  const site = Array.isArray(row.project_sites) ? row.project_sites[0] : row.project_sites || {};
  const siteCode = String(row.site_code || site.site_code || "").trim();
  const siteName = String(row.site_name || site.name || "").trim();
  return {
    projectAreaId: Number(row.project_area_id), siteId: Number(row.project_site_id), equipmentTypeId: Number(row.equipment_type_id), baselineUnits: Number(row.baseline_unit_count || 0), sourceRevision: Number(row.source_revision || 0), sourceImportId: row.source_import_id || null, sourcePresenceStatus: String(row.source_presence_status || ""),
    ...(siteCode ? { siteCode } : {}), ...(siteName ? { siteName } : {}),
  };
}

function readPagination(url, defaultPageSize, maxPageSize) {
  const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const pageSize = Math.max(1, Math.min(maxPageSize, Number.parseInt(url.searchParams.get("pageSize") || url.searchParams.get("limit") || String(defaultPageSize), 10) || defaultPageSize));
  return { page, pageSize, limit: pageSize, offset: (page - 1) * pageSize };
}

function responsePagination(result, pagination) {
  const total = Number(result?.total || 0);
  return { page: pagination.page, pageSize: pagination.pageSize, total, totalPages: Math.ceil(total / pagination.pageSize) };
}

function requireIdempotencyKey(request) {
  if (!String(request.headers.get("idempotency-key") || "").trim()) throw contractError("Idempotency-Key is required", "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
}

function required(value, name) {
  if (value === undefined || value === null) throw contractError(`${name} is required`);
  return value;
}

function requiredText(value, name) {
  if (!String(value || "").trim()) throw contractError(`${name} is required`);
  return value;
}

function requirePositiveInteger(value, name) {
  const parsed = optionalPositiveInteger(value);
  if (!parsed) throw contractError(`${name} must be a positive integer`);
  return parsed;
}

function requireNonnegativeInteger(value, name) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 2_147_483_647) {
    throw contractError(`${name} must be a nonnegative integer`, "PROJECT_BASELINE_ADJUSTMENT_INVALID");
  }
  return parsed;
}

function optionalPositiveInteger(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function requirePositiveIntegerQuery(value, name) {
  const normalized = String(value ?? "");
  if (!/^[1-9]\d*$/.test(normalized)) throw contractError(`${name} must be a positive integer`);
  const parsed = Number(normalized);
  if (!Number.isSafeInteger(parsed)) throw contractError(`${name} must be a positive integer`);
  return parsed;
}

function contractError(message, code = "PROJECT_CONFIGURATION_PAYLOAD_INVALID") {
  const error = new ProjectConfigurationContractError(message);
  error.code = code;
  return error;
}

function domainCode(error) {
  const direct = String(error?.code || "");
  if (DOMAIN_STATUS[direct]) return direct;
  const found = String(error?.message || "").match(/\bPROJECT_[A-Z0-9_]+\b/)?.[0] || "";
  return DOMAIN_STATUS[found] ? found : "";
}

function publicMessage(code) {
  if (DOMAIN_STATUS[code] === 403) return "Project configuration access denied";
  if (DOMAIN_STATUS[code] === 404) return "Project configuration resource not found";
  if (DOMAIN_STATUS[code] === 409) return "Project configuration state changed; refresh and retry";
  if (DOMAIN_STATUS[code] === 422) return "Project configuration is not ready for this operation";
  return "Project configuration request is invalid";
}

function boundedText(value, cap) { return String(value || "").trim().slice(0, cap); }
