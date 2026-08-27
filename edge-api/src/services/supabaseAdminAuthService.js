import { buildSupabaseServiceHeaders, getSupabaseBackendKey } from "./supabaseKeyTransport.js";

export const SUPABASE_AUTH_MANAGED_PASSWORD_HASH = "supabase-auth-managed";

export function isRollingAuthMigrationEnabled(env = {}) {
  return String(env.AUTH_ROLLING_MIGRATION_ENABLED || "false").trim().toLowerCase() === "true";
}

export function isManagedAuthLifecycleEnabled(env = {}) {
  return String(env.AUTH_ACCOUNT_LIFECYCLE_ENABLED || "false").trim().toLowerCase() === "true";
}

export function createSupabaseAdminAuthService({ fetchImpl = fetch } = {}) {
  async function request(env, path, { method = "GET", body } = {}) {
    const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const secretKey = getSupabaseBackendKey(env);
    if (!baseUrl || !secretKey) {
      return { ok: false, kind: "configuration", status: 500 };
    }

    let response;
    try {
      response = await fetchImpl(`${baseUrl}/auth/v1/admin/users${path}`, {
        method,
        headers: {
          ...buildSupabaseServiceHeaders(secretKey),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      return { ok: false, kind: "transient", status: 503 };
    }

    const responseBody = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = String(
        responseBody?.msg || responseBody?.message || responseBody?.error_description || "",
      ).toLowerCase();
      const kind = response.status === 404
        ? "not_found"
        : /already|registered|exists|duplicate/.test(message)
        ? "duplicate"
        : /password|weak/.test(message)
          ? "password_policy"
          : response.status >= 500
            ? "transient"
            : "provider";
      return { ok: false, kind, status: response.status };
    }

    return { ok: true, user: responseBody?.user || responseBody };
  }

  return {
    createIdentity(env, { email, password, role, workspaceRoles = [], status = "active" }) {
      return request(env, "", {
        method: "POST",
        body: {
          email,
          password,
          email_confirm: true,
          ban_duration: status === "inactive" ? "876000h" : "none",
          app_metadata: {
            role,
            workspace_roles: workspaceRoles,
          },
        },
      });
    },

    updateIdentity(env, userId, {
      email,
      password,
      role,
      workspaceRoles = [],
      status = "active",
    } = {}) {
      return request(env, `/${encodeURIComponent(String(userId || ""))}`, {
        method: "PUT",
        body: {
          ...(email ? { email, email_confirm: true } : {}),
          ...(password ? { password } : {}),
          ban_duration: status === "inactive" ? "876000h" : "none",
          app_metadata: {
            role,
            workspace_roles: workspaceRoles,
          },
        },
      });
    },

    updatePassword(env, userId, password) {
      return request(env, `/${encodeURIComponent(String(userId || ""))}`, {
        method: "PUT",
        body: { password },
      });
    },

    deleteIdentity(env, userId) {
      return request(env, `/${encodeURIComponent(String(userId || ""))}`, { method: "DELETE" });
    },
  };
}
