const ADMIN_ROLES = Object.freeze(["admin"]);
const ACCESS_STATUSES = new Set(["active", "revoked"]);
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;

export function createProjectAccessService(deps = {}) {
  const { getDatabase, json, readJson, requireRoles } = deps;

  async function listUploaderAccess(request, projectId, env) {
    const actor = await requireRoles(request, env, ADMIN_ROLES);
    if (!actor) return forbidden(request, env);
    const id = normalizeId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    return json(await storeFor(env).listUploaderAccess(id), 200, request, env);
  }

  async function setUploaderAccess(request, projectId, env) {
    const actor = await requireRoles(request, env, ADMIN_ROLES);
    if (!actor) return forbidden(request, env);
    const id = normalizeId(projectId);
    let body = {};
    try {
      body = await readJson(request);
    } catch {
      body = {};
    }
    const userId = normalizeId(body?.userId);
    const status = String(body?.status || "").trim().toLowerCase();
    const expectedVersion = Number(body?.expectedVersion);
    if (!id || !userId || !ACCESS_STATUSES.has(status)
      || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
      return json({ message: "Valid project, uploader account, status, and expected version are required" }, 400, request, env);
    }

    try {
      const result = await storeFor(env).setUploaderAccess({
        p_project_id: id,
        p_user_id: userId,
        p_status: status,
        p_expected_version: expectedVersion,
        p_actor_user_id: actorId(actor),
        p_actor_role: "admin",
        p_actor: auditActor(actor, request),
      });
      return json({ access: rpcBody(result) }, 200, request, env);
    } catch (error) {
      const message = String(error?.message || "");
      if (message.includes("PROJECT_UPLOADER_ACCESS_VERSION_CONFLICT")) {
        return json({ message: "Project uploader access changed; refresh and try again" }, 409, request, env);
      }
      if (message.includes("PROJECT_UPLOADER_ACCESS_DENIED")) {
        return json({ message: "An active excel uploader account is required" }, 403, request, env);
      }
      throw error;
    }
  }

  async function listProjectAudit(request, projectId, url, env) {
    const actor = await requireRoles(request, env, ADMIN_ROLES);
    if (!actor) return forbidden(request, env);
    const id = normalizeId(projectId);
    if (!id) return json({ message: "Valid project id is required" }, 400, request, env);
    const parsedUrl = url instanceof URL ? url : new URL(request.url);
    const requestedPage = Number.parseInt(parsedUrl.searchParams.get("page") || "1", 10);
    const requestedPageSize = Number.parseInt(parsedUrl.searchParams.get("pageSize") || String(DEFAULT_PAGE_SIZE), 10);
    const page = Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1);
    const pageSize = Math.max(1, Math.min(MAX_PAGE_SIZE,
      Number.isFinite(requestedPageSize) ? requestedPageSize : DEFAULT_PAGE_SIZE));
    const action = String(parsedUrl.searchParams.get("action") || "").trim().slice(0, 120);
    const result = await storeFor(env).listProjectAudit({
      projectId: id,
      action,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    const auditEntries = Array.isArray(result?.results) ? result.results : [];
    const total = Math.max(0, Number(result?.total) || 0);
    return json({
      auditEntries,
      page,
      pageSize,
      total,
      totalPages: total ? Math.ceil(total / pageSize) : 0,
    }, 200, request, env);
  }

  function storeFor(env) {
    const store = getDatabase(env)?.projectAccess;
    if (!store) throw new Error("Project access storage is unavailable for the selected database provider");
    return store;
  }

  function forbidden(request, env) {
    return json({ message: "Project administration access required" }, 403, request, env);
  }

  return { listProjectAudit, listUploaderAccess, setUploaderAccess };
}

function normalizeId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function actorId(actor) {
  return normalizeId(actor?.sub || actor?.id);
}

function rpcBody(result) {
  return result?.body ?? result ?? null;
}

function auditActor(actor = {}, request) {
  return {
    name: String(actor.name || ""),
    email: String(actor.email || ""),
    role: "admin",
    ipAddress: request.headers.get("cf-connecting-ip") || "",
    userAgent: (request.headers.get("user-agent") || "").slice(0, 500),
    requestMetadata: { requestId: request.headers.get("x-request-id") || "" },
  };
}
