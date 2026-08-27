import { json } from "../modules/responseHelpers.js";
import {
  buildClearAuthCookie,
  buildClearRefreshCookie,
  readAuthTokenFromRequest,
} from "./authService.js";
import { buildSupabaseUserHeaders, getSupabasePublicKey } from "./supabaseKeyTransport.js";

const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9\s])\S{12,128}$/;

export function createPasswordChangeService({
  fetchImpl = fetch,
  getDatabase,
  readAuthUser,
  readJson,
  supabaseAdminAuth,
  writeAuditLog = async () => {},
} = {}) {
  async function changePassword(request, env) {
    const user = await readAuthUser(request, env);
    if (!user?.sub || !user?.supabaseUserId) {
      return json({ message: "Authentication required" }, 401, request, env);
    }
    if (!user.mustChangePassword) {
      return json({ message: "Password change is not required", code: "password_change_not_required" }, 409, request, env);
    }

    const body = await readJson(request);
    const newPassword = String(body.newPassword || "");
    const confirmPassword = String(body.confirmPassword || "");
    if (newPassword !== confirmPassword) {
      return json({ message: "Password confirmation does not match", code: "password_confirmation_mismatch" }, 422, request, env);
    }
    if (!PASSWORD_POLICY.test(newPassword)) {
      return json({
        message: "Password must be 12-128 characters and include uppercase, lowercase, number, and symbol",
        code: "password_policy",
      }, 422, request, env);
    }

    const providerResult = await supabaseAdminAuth.updatePassword(env, user.supabaseUserId, newPassword);
    if (!providerResult.ok) {
      const status = providerResult.kind === "password_policy" ? 422 : providerResult.kind === "transient" ? 503 : 502;
      return json({
        message: providerResult.kind === "password_policy" ? "Password does not satisfy the security policy" : "Could not update password",
        code: providerResult.kind || "provider",
      }, status, request, env);
    }

    try {
      await getDatabase(env).identity.completePasswordChange({
        userId: Number(user.sub),
        authUserId: user.supabaseUserId,
      });
    } catch (error) {
      console.error("Password changed at the identity provider but completion could not be persisted", {
        userId: String(user.sub),
        error: String(error?.message || error || ""),
      });
      return json({
        message: "Password was updated, but account finalization must be retried",
        code: "password_change_finalization_failed",
      }, 503, request, env);
    }

    try {
      await writeAuditLog(env, request, {
        eventType: "password_changed",
        actor: user,
        action: "password_changed",
        targetType: "user",
        targetId: String(user.sub),
        targetLabel: String(user.email || user.name || user.sub),
        metadata: { forcedRotation: true },
      });
    } catch (error) {
      console.warn("Password change audit could not be persisted", {
        userId: String(user.sub),
        error: String(error?.message || error || ""),
      });
    }

    await revokeSupabaseSessions(request, env, fetchImpl).catch((error) => {
      console.warn("Supabase session revocation after password change was not confirmed", {
        userId: String(user.sub),
        error: String(error?.message || error || ""),
      });
    });

    const headers = new Headers();
    headers.append("Set-Cookie", buildClearAuthCookie(request));
    headers.append("Set-Cookie", buildClearRefreshCookie(request));
    return json({ passwordChanged: true, mustChangePassword: false }, 200, request, env, headers);
  }

  return { changePassword };
}

async function revokeSupabaseSessions(request, env, fetchImpl) {
  const accessToken = readAuthTokenFromRequest(request);
  const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
  const publishableKey = getSupabasePublicKey(env);
  if (!accessToken || !baseUrl || !publishableKey) return;
  const response = await fetchImpl(`${baseUrl}/auth/v1/logout?scope=global`, {
    method: "POST",
    headers: buildSupabaseUserHeaders(publishableKey, accessToken),
  });
  if (!response.ok) throw new Error(`Supabase logout returned ${response.status}`);
}
