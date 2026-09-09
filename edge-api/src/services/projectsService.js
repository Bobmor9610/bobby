const PROJECT_MANAGER_ROLES = Object.freeze(["admin", "operations_manager"]);
const PROJECT_READ_ROLES = Object.freeze(["admin", "operations_manager", "excel_uploader"]);
const MAX_CREATE_BODY_BYTES = 256 * 1024;

class ProjectCreationContractError extends Error {
  constructor(message, code = "PROJECT_CREATION_PAYLOAD_INVALID", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function createProjectsService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function createProjectWorkspace(request, env) {
    const actor = await requireRoles(request, env, PROJECT_MANAGER_ROLES);
    if (!actor) {
      return json({ message: "Project workspace access required" }, 403, request, env);
    }

    try {
      const idempotencyKey = String(request.headers.get("idempotency-key") || "").trim();
      if (!idempotencyKey) throw new ProjectCreationContractError("Idempotency-Key is required", "PROJECT_IDEMPOTENCY_KEY_REQUIRED");
      if (idempotencyKey.length > 200) throw new ProjectCreationContractError("Idempotency-Key is too long");
      const body = await readBoundedJson(request, readJson);
      if (!isPlainObject(body)) {
        throw new ProjectCreationContractError("Project creation body must be a JSON object");
      }
      const normalized = normalizeProjectWorkspaceInput(body);
      if (normalized.errors.length) {
        return json(
          { message: "Project plan validation failed", errors: normalized.errors },
          400,
          request,
          env
        );
      }
      const commandFingerprint = await projectCreationFingerprint(normalized.value);
      const result = await getProjectStore(env).createWorkspace({
        ...normalized.value,
        createdByUserId: Number(actor.sub || actor.id || 0) || null,
        actor,
        actorMetadata: projectActorMetadata(actor, request),
        idempotencyKey,
        commandFingerprint,
      });
      const projectId = Number(result?.project_id || result?.projectId || 0);
      if (!projectId) throw new Error("Project creation did not return an identifier");
      return json({ projectId }, 201, request, env);
    } catch (error) {
      if (error instanceof ProjectCreationContractError) {
        return json({ message: "Project creation request is invalid", code: error.code }, error.status, request, env);
      }
      const domainCode = String(error?.message || "").match(/PROJECT_(?:CREATION|IDEMPOTENCY)_[A-Z_]+/)?.[0];
      if (String(error?.code || "") === "PROJECT_IDEMPOTENCY_KEY_REUSED" || domainCode === "PROJECT_IDEMPOTENCY_KEY_REUSED") {
        return json({ message: "Project creation idempotency key was already used with a different request", code: "PROJECT_IDEMPOTENCY_KEY_REUSED" }, 409, request, env);
      }
      if (domainCode) {
        return json({ message: "Project creation request is invalid", code: domainCode }, 400, request, env);
      }
      if (String(error?.code || "") === "23505" || /duplicate key|already exists/i.test(String(error?.message || ""))) {
        return json({ message: "Project code already exists" }, 409, request, env);
      }
      throw error;
    }
  }

  async function listProjects(request, env) {
    const actor = await requireRoles(request, env, PROJECT_READ_ROLES);
    if (!actor) {
      return json({ message: "Project workspace access required" }, 403, request, env);
    }

    const projects = getProjectStore(env);
    const { results = [] } = actorRole(actor) === "excel_uploader"
      ? await projects.listUploaderRows(actorId(actor))
      : await projects.listRows({ limit: 100 });
    return json({ projects: results.map(mapProjectRow) }, 200, request, env);
  }

  async function getProjectWorkspace(request, projectId, env) {
    const actor = await requireRoles(request, env, PROJECT_READ_ROLES);
    if (!actor) {
      return json({ message: "Project workspace access required" }, 403, request, env);
    }

    const normalizedProjectId = Number(projectId);
    if (!Number.isInteger(normalizedProjectId) || normalizedProjectId <= 0) {
      return json({ message: "Valid project id is required" }, 400, request, env);
    }

    const projects = getProjectStore(env);
    if (actorRole(actor) === "excel_uploader" && !(await projects.hasUploaderAccess({
      projectId: normalizedProjectId,
      userId: actorId(actor),
    }))) {
      return json({ message: "Project workspace access required" }, 403, request, env);
    }
    const projectRow = await projects.getById(normalizedProjectId);
    if (!projectRow) {
      return json({ message: "Project not found" }, 404, request, env);
    }

    const [areaResult, targetResult, siteCount] = await Promise.all([
      projects.listAreaRows(normalizedProjectId),
      projects.listAreaTargetRows(normalizedProjectId),
      projects.countSiteRows(normalizedProjectId),
    ]);
    const targetsByAreaId = groupTargetsByArea(targetResult?.results || []);
    const areas = (areaResult?.results || []).map((row) => mapProjectAreaRow(row, targetsByAreaId));

    return json(
      {
        project: mapProjectRow(projectRow),
        areas,
        summary: buildProjectSummary(areas, siteCount),
        capabilities: projectCapabilities(actorRole(actor)),
      },
      200,
      request,
      env
    );
  }

  function getProjectStore(env) {
    const store = getDatabase(env)?.projects;
    if (!store) {
      throw new Error("Project workspace storage is unavailable for the selected database provider");
    }
    return store;
  }

  return { createProjectWorkspace, getProjectWorkspace, listProjects };
}

async function readBoundedJson(request, fallback) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_CREATE_BODY_BYTES) {
    throw new ProjectCreationContractError("Payload is too large", "PROJECT_CREATION_PAYLOAD_INVALID", 413);
  }
  const reader = request.body?.getReader?.();
  if (!reader) return fallback(request);
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      size += chunk.byteLength;
      if (size > MAX_CREATE_BODY_BYTES) {
        try { await reader.cancel(); } catch {}
        throw new ProjectCreationContractError("Payload is too large", "PROJECT_CREATION_PAYLOAD_INVALID", 413);
      }
      chunks.push(chunk);
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ProjectCreationContractError("Project creation body must be valid JSON");
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

async function projectCreationFingerprint(command) {
  const canonical = JSON.stringify({
    project: command.project,
    areas: command.areas,
  });
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function projectActorMetadata(actor = {}, request) {
  return {
    name: String(actor.name || "").trim().slice(0, 200),
    email: String(actor.email || "").trim().slice(0, 320),
    ipAddress: String(request.headers.get("cf-connecting-ip") || "").trim().slice(0, 100),
    userAgent: String(request.headers.get("user-agent") || "").trim().slice(0, 500),
    requestId: String(request.headers.get("x-request-id") || "").trim().slice(0, 100),
  };
}

function actorId(actor = {}) {
  const id = Number(actor.sub || actor.id || 0);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function actorRole(actor = {}) {
  return String(actor.role || "").trim();
}

function projectCapabilities(role) {
  const isAdmin = role === "admin";
  const isManager = isAdmin || role === "operations_manager";
  return {
    canPreviewSiteImport: isManager || role === "excel_uploader",
    canCommitSiteImport: isManager,
    canBrowseRegistry: isManager,
    canManageUploaderAccess: isAdmin,
    canReadProjectAudit: isAdmin,
  };
}

function normalizeProjectWorkspaceInput(body = {}) {
  const errors = [];
  const projectCode = requiredText(body.projectCode, "projectCode", 80, errors);
  const name = requiredText(body.name, "name", 200, errors);
  const description = optionalText(body.description, "description", 2000, errors);
  const transportMethodology = optionalText(
    body.transportMethodology,
    "transportMethodology",
    10000,
    errors
  );
  const status = String(body.status || "draft").trim();
  if (!["draft", "planned"].includes(status)) errors.push("status must be draft or planned");
  const installationStartDate = normalizeDate(body.installationStartDate, "installationStartDate", errors);
  const targetCompletionDate = normalizeDate(body.targetCompletionDate, "targetCompletionDate", errors);
  if (installationStartDate && targetCompletionDate && targetCompletionDate < installationStartDate) {
    errors.push("targetCompletionDate must be on or after installationStartDate");
  }

  const scopeType = String(body.scopeType || "national").trim().toLowerCase();
  const countryCode = String(body.countryCode || "SA").trim().toUpperCase();
  const scopeRegionCode = optionalCode(body.scopeRegionCode);
  if (body.scopeRegionCode !== null && body.scopeRegionCode !== undefined
      && String(body.scopeRegionCode).trim() && !scopeRegionCode) {
    errors.push("scopeRegionCode must be a canonical region code");
  }
  if (!["national", "regional"].includes(scopeType)) errors.push("scopeType must be national or regional");
  if (!/^[A-Z]{2}$/.test(countryCode)) errors.push("countryCode must be a two-letter uppercase code");
  if (scopeType === "regional" && !scopeRegionCode) errors.push("scopeRegionCode is required for regional projects");
  if (scopeType === "national" && scopeRegionCode) errors.push("scopeRegionCode must be empty for national projects");

  const sourceAreas = Array.isArray(body.areas) ? body.areas : [];
  if (!sourceAreas.length || sourceAreas.length > 50) errors.push("areas must contain between 1 and 50 entries");
  const areaCodes = new Set();
  const areaNames = new Set();
  const areas = sourceAreas.slice(0, 50).map((area, areaIndex) => {
    const prefix = `areas[${areaIndex}]`;
    const code = requiredText(area?.code, `${prefix}.code`, 40, errors);
    const areaName = requiredText(area?.name, `${prefix}.name`, 160, errors);
    const regionCode = requiredCode(area?.regionCode, `${prefix}.regionCode`, errors);
    if (scopeType === "regional" && regionCode && regionCode !== scopeRegionCode) {
      errors.push(`${prefix}.regionCode must match scopeRegionCode`);
    }
    registerUnique(code, areaCodes, `${prefix}.code`, errors);
    registerUnique(areaName, areaNames, `${prefix}.name`, errors);
    const allocatedTeamCount = boundedInteger(
      area?.allocatedTeamCount,
      `${prefix}.allocatedTeamCount`,
      0,
      1000,
      errors
    );
    const parallelGroupCode = optionalText(area?.parallelGroupCode, `${prefix}.parallelGroupCode`, 80, errors);
    const plannedStartDate = normalizeDate(area?.plannedStartDate, `${prefix}.plannedStartDate`, errors);
    const areaCompletionDate = normalizeDate(
      area?.targetCompletionDate,
      `${prefix}.targetCompletionDate`,
      errors
    );
    if (plannedStartDate && areaCompletionDate && areaCompletionDate < plannedStartDate) {
      errors.push(`${prefix}.targetCompletionDate must be on or after plannedStartDate`);
    }

    const sourceTargets = Array.isArray(area?.targets) ? area.targets : [];
    if (!sourceTargets.length || sourceTargets.length > 20) {
      errors.push(`${prefix}.targets must contain between 1 and 20 entries`);
    }
    const targetCodes = new Set();
    const targets = sourceTargets.slice(0, 20).map((target, targetIndex) => {
      const targetPrefix = `${prefix}.targets[${targetIndex}]`;
      const equipmentTypeCode = requiredText(
        target?.equipmentTypeCode,
        `${targetPrefix}.equipmentTypeCode`,
        60,
        errors
      );
      registerUnique(equipmentTypeCode, targetCodes, `${targetPrefix}.equipmentTypeCode`, errors);
      const unitCount = boundedInteger(target?.unitCount, `${targetPrefix}.unitCount`, 0, 1000000, errors);
      const siteAllocationCount = boundedInteger(
        target?.siteAllocationCount,
        `${targetPrefix}.siteAllocationCount`,
        0,
        1000000,
        errors
      );
      if (unitCount !== 0) errors.push(`${targetPrefix}.unitCount must be zero until a source import is committed`);
      if (siteAllocationCount !== 0) errors.push(`${targetPrefix}.siteAllocationCount must be zero until a source import is committed`);
      return {
        equipmentTypeCode,
        equipmentTypeName: requiredText(
          target?.equipmentTypeName,
          `${targetPrefix}.equipmentTypeName`,
          120,
          errors
        ),
        unitCount,
        siteAllocationCount,
      };
    });

    return {
      code,
      name: areaName,
      regionCode,
      status: "planned",
      plannedStartDate,
      targetCompletionDate: areaCompletionDate,
      allocatedTeamCount,
      parallelGroupCode,
      sortOrder: areaIndex + 1,
      targets,
    };
  });

  return {
    errors,
    value: {
      project: {
        projectCode,
        name,
        description,
        status,
        transportMethodology,
        installationStartDate,
        targetCompletionDate,
        scopeType,
        countryCode,
        scopeRegionCode,
      },
      areas,
    },
  };
}

function optionalCode(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const normalized = String(value).trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_:-]{0,63}$/.test(normalized) ? normalized : null;
}

function requiredCode(value, field, errors) {
  const normalized = optionalCode(value);
  if (!normalized) errors.push(`${field} must be a canonical region code`);
  return normalized || "";
}

function requiredText(value, field, maxLength, errors) {
  const normalized = String(value || "").trim();
  if (!normalized) errors.push(`${field} is required`);
  if (normalized.length > maxLength) errors.push(`${field} must not exceed ${maxLength} characters`);
  return normalized.slice(0, maxLength);
}

function optionalText(value, field, maxLength, errors) {
  const normalized = String(value || "").trim();
  if (normalized.length > maxLength) errors.push(`${field} must not exceed ${maxLength} characters`);
  return normalized.slice(0, maxLength);
}

function boundedInteger(value, field, minimum, maximum, errors) {
  const normalized = Number(value ?? 0);
  if (!Number.isInteger(normalized) || normalized < minimum || normalized > maximum) {
    errors.push(`${field} must be an integer between ${minimum} and ${maximum}`);
    return minimum;
  }
  return normalized;
}

function normalizeDate(value, field, errors) {
  const normalized = String(value || "").trim();
  if (!normalized) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    errors.push(`${field} must use YYYY-MM-DD`);
    return null;
  }
  const parsed = new Date(`${normalized}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized) {
    errors.push(`${field} must be a valid date`);
    return null;
  }
  return normalized;
}

function registerUnique(value, values, field, errors) {
  if (!value) return;
  const key = value.toLocaleLowerCase("en-US");
  if (values.has(key)) errors.push(`${field} must be unique`);
  values.add(key);
}

function mapProjectRow(row = {}) {
  return {
    id: Number(row.id),
    projectCode: String(row.project_code || ""),
    name: String(row.name || ""),
    description: String(row.description || ""),
    status: String(row.status || "draft"),
    sourceRevision: Math.max(0, Number(row.source_revision || 0)),
    transportMethodology: String(row.transport_methodology || ""),
    installationStartDate: row.installation_start_date || null,
    targetCompletionDate: row.target_completion_date || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function mapProjectAreaRow(row = {}, targetsByAreaId = new Map()) {
  const targets = (targetsByAreaId.get(String(row.id)) || []).map((target) => ({
    id: Number(target.id),
    equipmentTypeCode: String(target.equipment_type_code || ""),
    equipmentTypeName: String(target.equipment_type_name || target.equipment_type_code || ""),
    unitCount: Math.max(0, Number(target.unit_count || 0)),
    siteAllocationCount: Math.max(0, Number(target.site_allocation_count || 0)),
  }));

  return {
    id: Number(row.id),
    projectId: Number(row.project_id),
    code: String(row.code || ""),
    name: String(row.name || ""),
    status: String(row.status || "planned"),
    plannedStartDate: row.planned_start_date || null,
    targetCompletionDate: row.target_completion_date || null,
    allocatedTeamCount: Math.max(0, Number(row.allocated_team_count || 0)),
    parallelGroupCode: String(row.parallel_group_code || ""),
    sortOrder: Math.max(0, Number(row.sort_order || 0)),
    targets,
    targetUnitCount: targets.reduce((total, target) => total + target.unitCount, 0),
    siteAllocationCount: targets.reduce((total, target) => total + target.siteAllocationCount, 0),
  };
}

function groupTargetsByArea(rows = []) {
  const grouped = new Map();
  for (const row of rows) {
    const key = String(row.project_area_id || "");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return grouped;
}

function buildProjectSummary(areas = [], siteCount = 0) {
  const parallelGroups = new Set(
    areas.map((area) => area.parallelGroupCode.trim()).filter(Boolean)
  );
  return {
    areaCount: areas.length,
    targetUnitCount: areas.reduce((total, area) => total + area.targetUnitCount, 0),
    siteAllocationCount: areas.reduce((total, area) => total + area.siteAllocationCount, 0),
    registeredSiteCount: Math.max(0, Number(siteCount || 0)),
    allocatedTeamCount: areas.reduce((total, area) => total + area.allocatedTeamCount, 0),
    parallelGroupCount: parallelGroups.size,
  };
}

export const projectsServiceInternals = {
  buildProjectSummary,
  groupTargetsByArea,
  mapProjectAreaRow,
  mapProjectRow,
  normalizeProjectWorkspaceInput,
};
