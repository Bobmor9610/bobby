import { buildClearAuthCookie, getJwtSecret, readAuthTokenFromRequest, verifyJwt } from "../services/authService.js";
import {
  buildSupabaseServiceHeaders,
  buildSupabaseUserHeaders,
  getSupabaseBackendKey,
  getSupabasePublicKey,
} from "../services/supabaseKeyTransport.js";
import { recordRequestStage } from "../services/requestObservability.js";

export function createAuthRequestHelpers(deps = {}) {
  const {
    fetchImpl = fetch,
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
    const publishableKey = getSupabasePublicKey(env);
    const secretKey = getSupabaseBackendKey(env);
    if (!baseUrl || !publishableKey || !secretKey) return null;

    const readProfile = (authUserId) => readSupabaseProfileWithRoles(baseUrl, secretKey, authUserId, fetchImpl);

    // The token's `sub` is NOT trusted here: it only lets the profile read start while
    // Supabase Auth verifies the token. The prefetched profile is used only when the
    // verified Auth id equals that `sub`; otherwise it is discarded and re-read by the
    // verified id. This removes one sequential round-trip from every authenticated request.
    const claimedAuthUserId = readUnverifiedJwtSubject(token);
    const prefetchedProfile = claimedAuthUserId ? readProfile(claimedAuthUserId) : null;
    prefetchedProfile?.catch(() => {});

    const authStartedAt = Date.now();
    const authResponse = await fetchImpl(`${baseUrl}/auth/v1/user`, {
      headers: buildSupabaseUserHeaders(publishableKey, token),
    });
    if (!authResponse.ok) return null;
    const authUser = await authResponse.json().catch(() => null);
    recordRequestStage(request, "auth_user", Date.now() - authStartedAt);
    if (!authUser?.id) return null;

    const verifiedAuthUserId = String(authUser.id);
    const profileWaitStartedAt = Date.now();
    const profile = prefetchedProfile && claimedAuthUserId === verifiedAuthUserId
      ? await prefetchedProfile
      : await readProfile(verifiedAuthUserId);
    // Extra wait after Auth verification: ~0 when the prefetch already finished.
    recordRequestStage(request, "auth_profile", Date.now() - profileWaitStartedAt);
    if (!profile || String(profile.status || "active") !== "active") return null;
    if (!Array.isArray(profile.user_workspace_roles)) return null;

    const roles = defaultNormalizeRoleList([
      profile.role,
      ...profile.user_workspace_roles.map((item) => item?.role),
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
      mustChangePassword: Boolean(profile.must_change_password),
    };
  }

  async function readActiveUser(request, env) {
    const payload = await readAuthUser(request, env);
    if (!payload) {
      markUnverifiedBearer(request);
      return null;
    }
    if ((payload.status || "active") !== "active") {
      return null;
    }

    const pathname = new URL(request.url).pathname;
    const passwordChangeAllowedPaths = new Set([
      "/api/auth/session",
      "/api/auth/password",
      "/api/auth/refresh",
      "/api/auth/logout",
    ]);
    const hasNativeBearerSession = String(request.headers.get("Authorization") || "").startsWith("Bearer ");
    if (payload.mustChangePassword && !hasNativeBearerSession && !passwordChangeAllowedPaths.has(pathname)) {
      return null;
    }

    const availableRoles = normalizeRoleList([
      payload.role,
      ...(Array.isArray(payload.roles) ? payload.roles : []),
      ...(Array.isArray(payload.workspaceRoles) ? payload.workspaceRoles : []),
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

// A Bearer token that could not be verified (expired, revoked or malformed) is marked on the
// request itself. Handlers answer any failed role check with 403, but for such a request the
// right answer is 401: it lets the field app rotate its token instead of showing "no access".
// An active account with the wrong role is never marked and keeps its 403.
const UNVERIFIED_BEARER = Symbol("unverifiedBearer");

function markUnverifiedBearer(request) {
  if (!request || typeof request !== "object") return;
  if (!String(request.headers?.get?.("Authorization") || "").startsWith("Bearer ")) return;
  request[UNVERIFIED_BEARER] = true;
}

export function hasUnverifiedBearer(request) {
  return request?.[UNVERIFIED_BEARER] === true;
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
    mustChangePassword: Boolean(sessionUser.must_change_password),
  };
}

async function readLegacySessionUser(payload = {}, env = {}, fetchImpl = fetch) {
  const userId = String(payload.sub || "").trim();
  if (!userId) return null;

  const provider = String(env.DB_PROVIDER || "").trim().toLowerCase();
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const secretKey = getSupabaseBackendKey(env);
  if (["supabase", "postgres"].includes(provider) && baseUrl && secretKey) {
    return readSupabaseLegacySessionUser(userId, baseUrl, secretKey, fetchImpl);
  }

  if (env.DB?.prepare) {
    try {
      return await env.DB.prepare(
        "SELECT id, name, email, role, status, COALESCE(session_version, 1) AS session_version, COALESCE(must_change_password, 0) AS must_change_password FROM users WHERE id = ?"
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
  const commonHeaders = buildSupabaseServiceHeaders(secretKey);
  const encodedUserId = encodeURIComponent(userId);
  let response = await fetchImpl(
    `${baseUrl}/rest/v1/users?id=eq.${encodedUserId}&select=id,name,email,role,status,session_version,must_change_password&limit=1`,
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

// One PostgREST read for the profile and its workspace roles (FK user_workspace_roles.user_id -> users.id).
async function readSupabaseProfileWithRoles(baseUrl, secretKey, authUserId, fetchImpl = fetch) {
  const response = await fetchImpl(
    `${baseUrl}/rest/v1/users?auth_user_id=eq.${encodeURIComponent(authUserId)}&select=id,name,email,status,role,must_change_password,user_workspace_roles(role)&limit=1`,
    { headers: buildSupabaseServiceHeaders(secretKey) }
  );
  const rows = await response.json().catch(() => []);
  if (!response.ok || !Array.isArray(rows)) return null;
  return rows[0] || null;
}

// Reads `sub` from a JWT payload WITHOUT verifying it. Only used as a prefetch key that
// is compared against the identity Supabase Auth verifies; never as an identity itself.
// Skips the prefetch (returns "") for oversized, non-object or expired tokens so that
// stale or junk tokens do not cost an extra service-key read; rate limiting stays the real control.
function readUnverifiedJwtSubject(token, nowSeconds = Math.floor(Date.now() / 1000)) {
  const text = String(token || "");
  if (text.length > 4096) return "";
  const parts = text.split(".");
  if (parts.length !== 3 || !parts[1]) return "";
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return "";
    if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) return "";
    const subject = typeof payload.sub === "string" ? payload.sub.trim().toLowerCase() : "";
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(subject) ? subject : "";
  } catch {
    return "";
  }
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
