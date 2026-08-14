import { buildClearAuthCookie, getJwtSecret, readAuthTokenFromRequest, verifyJwt } from "../services/authService.js";

export function createAuthRequestHelpers(deps = {}) {
  const {
    fetchImpl = fetch,
    getPrivilegedWorkspaceRolesForEmail = () => [],
    normalizeRoleList = defaultNormalizeRoleList,
    normalizeServerRole = defaultNormalizeServerRole,
    resolveRequestedWorkspaceRole = defaultResolveRequestedWorkspaceRole,
  } = deps;

  async function readAuthUser(request, env) {
    const token = readAuthTokenFromRequest(request);
    if (!token) return null;

    let jwtSecret;
    try {
      jwtSecret = getJwtSecret(env, request);
    } catch {
      jwtSecret = "";
    }

    const legacyPayload = jwtSecret ? await verifyJwt(token, jwtSecret) : null;
    if (legacyPayload) {
      return refreshLegacySessionPayload(legacyPayload, env, fetchImpl);
    }

    const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const publishableKey = String(env.SUPABASE_PUBLISHABLE_KEY || "").trim();
    const secretKey = String(env.SUPABASE_SECRET_KEY || "").trim();
    if (!baseUrl || !publishableKey || !secretKey) return null;

    const authResponse = await fetchImpl(`${baseUrl}/auth/v1/user`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${token}` },
    });
    if (!authResponse.ok) return null;
    const authUser = await authResponse.json().catch(() => null);
    if (!authUser?.id) return null;

    const profileResponse = await fetchImpl(
      `${baseUrl}/rest/v1/users?auth_user_id=eq.${encodeURIComponent(authUser.id)}&select=id,name,email,status,role`,
      { headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` } }
    );
    const profiles = await profileResponse.json().catch(() => []);
    const profile = Array.isArray(profiles) ? profiles[0] : null;
    if (!profileResponse.ok || !profile || String(profile.status || "active") !== "active") return null;

    const rolesResponse = await fetchImpl(
      `${baseUrl}/rest/v1/user_workspace_roles?user_id=eq.${encodeURIComponent(profile.id)}&select=role`,
      { headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` } }
    );
    const assignedRoles = await rolesResponse.json().catch(() => []);
    if (!rolesResponse.ok || !Array.isArray(assignedRoles)) return null;
    const metadataRoles = Array.isArray(authUser.app_metadata?.workspace_roles)
      ? authUser.app_metadata.workspace_roles
      : [];
    const roles = defaultNormalizeRoleList([
      profile.role,
      ...assignedRoles.map((item) => item.role),
      authUser.app_metadata?.role,
      ...metadataRoles,
    ])
      .map((role) => role === "team_manager" ? "operations_manager" : role);

    return {
      sub: String(profile.id),
      email: profile.email || authUser.email || "",
      name: profile.name || authUser.email || "",
      role: roles[0] || "",
      roles,
      workspaceRoles: roles,
      status: "active",
      supabaseUserId: authUser.id,
    };
  }

  async function readActiveUser(request, env) {
    const payload = await readAuthUser(request, env);
    if (!payload || (payload.status || "active") !== "active") {
      return null;
    }

    const availableRoles = normalizeRoleList([
      payload.role,
      ...(Array.isArray(payload.roles) ? payload.roles : []),
      ...(Array.isArray(payload.workspaceRoles) ? payload.workspaceRoles : []),
      ...getPrivilegedWorkspaceRolesForEmail(payload.email),
    ]);
    const requestedRole = resolveRequestedWorkspaceRole(request.headers.get("X-Workspace-Role"), availableRoles);

    return {
      ...payload,
      role: requestedRole,
      roles: availableRoles,
      workspaceRoles: availableRoles,
    };
  }

  async function requireAdmin(request, env) {
    const payload = await readActiveUser(request, env);
    if (!payload || normalizeServerRole(payload.role) !== "admin") {
      return null;
    }

    return { ...payload, role: normalizeServerRole(payload.role) };
  }

  async function requireRoles(request, env, roles = []) {
    const payload = await readActiveUser(request, env);
    const normalizedRole = normalizeServerRole(payload?.role);
    const normalizedAllowedRoles = normalizeRoleList(roles);
    const adminCanAccess =
      normalizedRole === "admin" &&
      normalizedAllowedRoles.some((role) => ["admin", "operations_manager"].includes(role));

    if (!payload || (!normalizedAllowedRoles.includes(normalizedRole) && !adminCanAccess)) {
      return null;
    }

    return { ...payload, role: normalizedRole };
  }

  return {
    readAuthUser,
    readActiveUser,
    requireAdmin,
    requireRoles,
  };
}

export function buildRevokedSessionHeaders(request) {
  return {
    "Set-Cookie": buildClearAuthCookie(request),
    "X-Auth-Invalidated": "true",
  };
}

async function refreshLegacySessionPayload(payload = {}, env = {}, fetchImpl = fetch) {
  const sessionUser = await readLegacySessionUser(payload, env, fetchImpl);
  if (sessionUser === undefined) {
    return payload;
  }
  if (!sessionUser || String(sessionUser.status || "").trim() !== "active") {
    return null;
  }

  const tokenSessionVersion = Number(payload.sessionVersion || payload.session_version || 1) || 1;
  const currentSessionVersion = Number(sessionUser.session_version || 1) || 1;
  if (currentSessionVersion !== tokenSessionVersion) {
    return null;
  }

  return {
    ...payload,
    sub: String(sessionUser.id || payload.sub || ""),
    email: sessionUser.email || payload.email || "",
    name: sessionUser.name || payload.name || sessionUser.email || payload.email || "",
    role: sessionUser.role || payload.role || "",
    status: sessionUser.status || "active",
    sessionVersion: currentSessionVersion,
  };
}

async function readLegacySessionUser(payload = {}, env = {}, fetchImpl = fetch) {
  const userId = String(payload.sub || "").trim();
  if (!userId) return null;

  const provider = String(env.DB_PROVIDER || "").trim().toLowerCase();
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const secretKey = String(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
  if (["supabase", "postgres"].includes(provider) && baseUrl && secretKey) {
    return readSupabaseLegacySessionUser(userId, baseUrl, secretKey, fetchImpl);
  }

  if (env.DB?.prepare) {
    try {
      return await env.DB.prepare(
        "SELECT id, name, email, role, status, COALESCE(session_version, 1) AS session_version FROM users WHERE id = ?"
      )
        .bind(userId)
        .first();
    } catch (error) {
      const message = String(error?.message || error || "").toLowerCase();
      if (!message.includes("session_version")) {
        throw error;
      }
      return env.DB.prepare("SELECT id, name, email, role, status FROM users WHERE id = ?")
        .bind(userId)
        .first();
    }
  }

  return undefined;
}

async function readSupabaseLegacySessionUser(userId, baseUrl, secretKey, fetchImpl = fetch) {
  const commonHeaders = { apikey: secretKey, Authorization: `Bearer ${secretKey}` };
  const encodedUserId = encodeURIComponent(userId);
  let response = await fetchImpl(
    `${baseUrl}/rest/v1/users?id=eq.${encodedUserId}&select=id,name,email,role,status,session_version&limit=1`,
    { headers: commonHeaders }
  );
  let rows = await response.json().catch(() => []);

  if (!response.ok && JSON.stringify(rows).toLowerCase().includes("session_version")) {
    response = await fetchImpl(
      `${baseUrl}/rest/v1/users?id=eq.${encodedUserId}&select=id,name,email,role,status&limit=1`,
      { headers: commonHeaders }
    );
    rows = await response.json().catch(() => []);
  }

  if (!response.ok) {
    return null;
  }
  return Array.isArray(rows) ? rows[0] || null : null;
}

function defaultNormalizeServerRole(role) {
  return String(role || "").trim();
}

function defaultNormalizeRoleList(roles = []) {
  return Array.from(
    new Set(
      (Array.isArray(roles) ? roles : [roles])
        .map((role) => defaultNormalizeServerRole(role))
        .filter(Boolean)
    )
  );
}

function defaultResolveRequestedWorkspaceRole(requestedRole, availableRoles = []) {
  const normalizedRoles = defaultNormalizeRoleList(availableRoles);
  const normalizedRequestedRole = defaultNormalizeServerRole(requestedRole);
  return normalizedRequestedRole && normalizedRoles.includes(normalizedRequestedRole)
    ? normalizedRequestedRole
    : normalizedRoles[0] || "";
}
