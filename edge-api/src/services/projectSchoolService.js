import {
  SCHOOL_ADMIN_ROLES,
  SCHOOL_MANAGER_ROLES,
  mapCommandResult,
  mapFormOptions,
  mapSchoolDetail,
  parseCreateSchool,
  parseDeactivateSchool,
  parseReactivateSchool,
  parseSetQuantities,
  parseSiteId,
  parseUpdateSchool,
  readIdempotencyKey,
  readSchoolCommandBody,
  schoolErrorResponse,
} from "./projectSchoolContract.js";

function auditActor(actor = {}, request) {
  return {
    name: String(actor.name || ""),
    email: String(actor.email || ""),
    role: String(actor.role || ""),
    ipAddress: String(request.headers.get("cf-connecting-ip") || ""),
    userAgent: String(request.headers.get("user-agent") || "").slice(0, 500),
    requestMetadata: { requestId: String(request.headers.get("x-request-id") || "") },
  };
}

export function createProjectSchoolService({ getDatabase, json, requireRoles } = {}) {
  async function authorize(request, env, projectId, roles) {
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) {
      return { response: json({ message: "Project school access required", code: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403, request, env) };
    }
    const id = Number(projectId);
    if (!/^[1-9]\d{0,15}$/.test(String(projectId ?? "")) || !Number.isSafeInteger(id)) {
      return { response: json({ message: "Valid project id is required", code: "PROJECT_ID_INVALID" }, 400, request, env) };
    }
    const userId = Number(actor.sub || actor.id || 0);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return { response: json({ message: "Project school access required", code: "PROJECT_SCHOOL_ACCESS_DENIED" }, 403, request, env) };
    }
    const store = getDatabase(env)?.projectSchools;
    if (!store) throw new Error("Project school storage is unavailable for the selected database provider");
    return { actor, projectId: id, store, userId };
  }

  async function getFormOptions(request, projectId, env) {
    const access = await authorize(request, env, projectId, SCHOOL_MANAGER_ROLES);
    if (access.response) return access.response;
    return json(mapFormOptions(await access.store.getFormOptions(access.projectId)), 200, request, env);
  }

  async function getSchool(request, projectId, siteId, env) {
    const access = await authorize(request, env, projectId, SCHOOL_MANAGER_ROLES);
    if (access.response) return access.response;
    try {
      const row = await access.store.getSchool(access.projectId, parseSiteId(siteId));
      if (!row) return json({ message: "School not found", code: "PROJECT_SCHOOL_NOT_FOUND" }, 404, request, env);
      return json(mapSchoolDetail(row), 200, request, env);
    } catch (error) {
      return schoolErrorResponse(error, request, env, json);
    }
  }

  async function runCommand(request, projectId, siteId, env, roles, parse) {
    const access = await authorize(request, env, projectId, roles);
    if (access.response) return access.response;
    try {
      const normalizedSiteId = siteId === null ? null : parseSiteId(siteId);
      const idempotencyKey = readIdempotencyKey(request.headers);
      const { command, expectedVersion } = parse(await readSchoolCommandBody(request));
      const result = await access.store.manage({
        p_project_id: access.projectId,
        p_site_id: normalizedSiteId,
        p_command: command,
        p_expected_version: expectedVersion,
        p_actor_user_id: access.userId,
        p_actor_role: access.actor.role,
        p_actor: auditActor(access.actor, request),
        p_idempotency_key: idempotencyKey,
      });
      return json(mapCommandResult(result || {}), 200, request, env);
    } catch (error) {
      return schoolErrorResponse(error, request, env, json);
    }
  }

  return {
    getFormOptions,
    getSchool,
    createSchool: (request, projectId, env) => runCommand(request, projectId, null, env, SCHOOL_ADMIN_ROLES, parseCreateSchool),
    updateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_MANAGER_ROLES, parseUpdateSchool),
    setSchoolQuantities: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseSetQuantities),
    deactivateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseDeactivateSchool),
    reactivateSchool: (request, projectId, siteId, env) => runCommand(request, projectId, siteId, env, SCHOOL_ADMIN_ROLES, parseReactivateSchool),
  };
}
