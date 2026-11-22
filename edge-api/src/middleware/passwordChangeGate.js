export const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  "/api/auth/session",
  "/api/auth/password",
  "/api/auth/refresh",
  "/api/auth/logout",
  "/api/mobile/auth/login",
  "/api/mobile/auth/refresh",
  "/api/mobile/auth/logout",
]);

// Browser sessions are already held by readActiveUser. This applies the same rule
// to native Bearer sessions, and stays off until each native client is tested.
export function createPasswordChangeGate({ readAuthUser, json }) {
  return async function enforcePasswordChange(request, env) {
    if (String(env?.AUTH_BEARER_PASSWORD_CHANGE_ENFORCED || "").trim().toLowerCase() !== "true") return null;
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/") || PASSWORD_CHANGE_ALLOWED_PATHS.has(pathname)) return null;
    if (!String(request.headers.get("Authorization") || "").startsWith("Bearer ")) return null;
    const user = await readAuthUser(request, env);
    if (!user?.mustChangePassword) return null;
    return json(
      { code: "PASSWORD_CHANGE_REQUIRED", message: "Password change is required before continuing" },
      403,
      request,
      env,
    );
  };
}
