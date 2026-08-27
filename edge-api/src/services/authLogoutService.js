import { json } from "../modules/responseHelpers.js";
import {
  buildClearAuthCookie,
  buildClearRefreshCookie,
  readAuthTokenFromRequest,
  readRefreshTokenFromRequest,
} from "./authService.js";
import { buildSupabaseUserHeaders, getSupabasePublicKey } from "./supabaseKeyTransport.js";

export function createAuthLogoutService({ fetchImpl = fetch } = {}) {
  return {
    async logout(request, env) {
      const accessToken = readAuthTokenFromRequest(request);
      const requestBody = await request.clone().json().catch(() => ({}));
      const refreshToken = readRefreshTokenFromRequest(request) || String(requestBody?.refreshToken || "").trim();
      const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
      const publishableKey = getSupabasePublicKey(env);

      if (accessToken && refreshToken && baseUrl && publishableKey) {
        try {
          const providerResponse = await fetchImpl(`${baseUrl}/auth/v1/logout?scope=local`, {
            method: "POST",
            headers: buildSupabaseUserHeaders(publishableKey, accessToken),
          });
          if (!providerResponse.ok) {
            console.warn("Supabase session revocation was not confirmed", { status: providerResponse.status });
          }
        } catch (error) {
          console.warn("Supabase session revocation failed", {
            error: String(error?.message || error || ""),
          });
        }
      }

      const headers = new Headers();
      headers.append("Set-Cookie", buildClearAuthCookie(request));
      headers.append("Set-Cookie", buildClearRefreshCookie(request));
      return json({ ok: true }, 200, request, env, headers);
    },
  };
}
