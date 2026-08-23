import { json } from "../modules/responseHelpers.js";
import {
  buildAuthCookie,
  buildClearAuthCookie,
  buildClearRefreshCookie,
  buildRefreshCookie,
  readRefreshTokenFromRequest,
} from "./authService.js";
import { getSupabasePublicKey } from "./supabaseKeyTransport.js";

const MIN_ACCESS_COOKIE_AGE_SECONDS = 60;
const MAX_ACCESS_COOKIE_AGE_SECONDS = 60 * 60 * 24;

export function createAuthRefreshService({ fetchImpl = fetch } = {}) {
  const exchangeRefreshToken = async (refreshToken, env) => {
    const baseUrl = String(env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
    const publishableKey = getSupabasePublicKey(env);
    if (!baseUrl || !publishableKey) {
      return { kind: "configuration" };
    }

    let response;
    try {
      response = await fetchImpl(`${baseUrl}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: { apikey: publishableKey, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
    } catch {
      return { kind: "transient" };
    }

    const body = await response.json().catch(() => ({}));
    if ([400, 401, 403].includes(Number(response.status))) {
      return { kind: "invalid" };
    }
    if (!response.ok) {
      return { kind: "transient" };
    }
    if (!body.access_token || !body.refresh_token) {
      return { kind: "invalid" };
    }
    return { kind: "success", body };
  };

  return {
    async refreshAuthSession(request, env) {
      const refreshToken = readRefreshTokenFromRequest(request);
      if (!refreshToken) {
        return invalidRefreshResponse(request, env);
      }

      const result = await exchangeRefreshToken(refreshToken, env);
      if (result.kind === "configuration") {
        return json({ message: "Supabase authentication is not configured" }, 500, request, env);
      }
      if (result.kind === "transient") {
        return json({ message: "Authentication service is temporarily unavailable" }, 503, request, env);
      }
      if (result.kind !== "success") {
        return invalidRefreshResponse(request, env);
      }
      const body = result.body;

      const headers = new Headers();
      headers.append("Set-Cookie", buildAuthCookie(body.access_token, request, {
        maxAge: normalizeAccessCookieAge(body.expires_in),
      }));
      headers.append("Set-Cookie", buildRefreshCookie(body.refresh_token, request));
      return json({ ok: true }, 200, request, env, headers);
    },

    async refreshMobileSession(request, env) {
      const requestBody = await request.json().catch(() => ({}));
      const refreshToken = String(requestBody?.refreshToken || "").trim();
      if (!refreshToken) {
        return invalidMobileRefreshResponse(request, env);
      }

      const result = await exchangeRefreshToken(refreshToken, env);
      if (result.kind === "configuration") {
        return json({ message: "Supabase authentication is not configured" }, 500, request, env);
      }
      if (result.kind === "transient") {
        return json({ message: "Authentication service is temporarily unavailable" }, 503, request, env);
      }
      if (result.kind !== "success") {
        return invalidMobileRefreshResponse(request, env);
      }

      const body = result.body;
      return json({
        accessToken: body.access_token,
        refreshToken: body.refresh_token,
        expiresAt: normalizeExpiresAt(body.expires_at, body.expires_in),
      }, 200, request, env);
    },
  };
}

function invalidRefreshResponse(request, env) {
  const headers = new Headers({ "X-Auth-Invalidated": "true" });
  headers.append("Set-Cookie", buildClearAuthCookie(request));
  headers.append("Set-Cookie", buildClearRefreshCookie(request));
  return json({ message: "Authentication required" }, 401, request, env, headers);
}

function invalidMobileRefreshResponse(request, env) {
  return json(
    { message: "Authentication required" },
    401,
    request,
    env,
    { "X-Auth-Invalidated": "true" }
  );
}

function normalizeExpiresAt(expiresAt, expiresIn) {
  const absolute = Number(expiresAt);
  if (Number.isFinite(absolute) && absolute > 0) {
    return Math.floor(absolute);
  }
  return Math.floor(Date.now() / 1000) + normalizeAccessCookieAge(expiresIn);
}

function normalizeAccessCookieAge(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return 60 * 60;
  }
  return Math.min(MAX_ACCESS_COOKIE_AGE_SECONDS, Math.max(MIN_ACCESS_COOKIE_AGE_SECONDS, Math.floor(seconds)));
}
